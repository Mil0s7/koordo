//! Vercel przez `vercel` CLI. Logowanie i wdrożenie uruchamia program po Twoim kliknięciu, nigdy agent.

use crate::{check, engine::tr};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

/// Folder projektu → adres wdrożenia, obok koordo.json.
const SITES: &str = "vercel-sites.json";

fn sites() -> HashMap<String, String> {
    std::fs::read_to_string(SITES).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

pub fn site(folder: &Path) -> Option<String> {
    sites().remove(&crate::worktree::key(folder))
}

fn remember(folder: &Path, url: &str) {
    let mut all = sites();
    all.insert(crate::worktree::key(folder), url.to_string());
    // nieudany zapis kosztuje tylko etykietę „wdrożone”
    let _ = std::fs::write(SITES, serde_json::to_string_pretty(&all).unwrap_or_default());
}

/// Adres pytany u Vercela: aktualizuje zapamiętany, a projekt wdrażany spoza programu (np. po pushu) też go dostaje.
pub fn refresh(folder: &Path) -> Option<String> {
    let stored = site(folder).filter(|url| !url.is_empty());
    // domenę ma też projekt nigdy nie wdrożony, więc bez wpisu pytamy jeszcze o działające wdrożenie
    if stored.is_none() && !live(folder) {
        return None;
    }
    let current = domain(folder)?;
    if stored.as_deref() != Some(current.as_str()) {
        remember(folder, &current);
    }
    Some(current)
}

/// Numer projektu z `.vercel/project.json`; trafia do adresu API, więc tylko bezpieczne znaki.
pub(crate) fn project_id(folder: &Path) -> Option<String> {
    let link: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(crate::worktree::owner(folder).join(".vercel/project.json")).ok()?).ok()?;
    link["projectId"].as_str().filter(|id| id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')).map(String::from)
}

fn has_deployment(api: &str) -> bool {
    check::json_in(api).is_some_and(|v| v["deployments"].as_array().is_some_and(|list| !list.is_empty()))
}

fn live(folder: &Path) -> bool {
    // `&` w adresie rozbiłby wywołanie `npx.cmd` na Windowsie, więc adres idzie w cudzysłowie
    project_id(folder).is_some_and(|id| has_deployment(&cli(folder, &["api", &format!("/v6/deployments?projectId={id}&target=production&state=READY&limit=1")], 60).output))
}

pub(crate) fn cli(dir: &Path, args: &[&str], limit: u64) -> check::Check {
    let npx = if cfg!(windows) { "npx.cmd" } else { "npx" };
    let mut all = vec!["--yes", "vercel"];
    all.extend(args);
    // npx pobiera CLI przy pierwszym użyciu, jeśli projekt go nie ma
    check::run(dir, npx, &all, false, Duration::from_secs(limit))
}

pub fn logged_in(folder: &Path) -> bool {
    cli(folder, &["whoami"], 60).ok
}

/// Nazwa konta z `whoami --json`; starsze CLI bez `--json` dają ostatnią linię z samym słowem.
pub fn account(folder: &Path) -> Option<String> {
    let json = cli(folder, &["whoami", "--json"], 60);
    if let Some(name) = json.ok.then(|| check::json_in(&json.output)).flatten().and_then(|v| v["username"].as_str().map(String::from)) {
        return Some(name);
    }
    let who = cli(folder, &["whoami"], 60);
    who.ok.then(|| who.output.lines().rev().map(str::trim).find(|l| !l.is_empty() && !l.contains(' ')).map(String::from)).flatten()
}

/// CLI czeka, aż zatwierdzisz logowanie w przeglądarce; hasła program nie widzi.
pub fn login(folder: &Path, open: impl Fn(String)) -> Result<(), String> {
    let npx = if cfg!(windows) { "npx.cmd" } else { "npx" };
    check::sign_in(folder, npx, &["--yes", "vercel", "login"], false, "https://vercel.com/", open)
}

/// Podpina repozytorium z GitHuba, żeby każdy push wdrażał stronę (wymaga wdrożonego już projektu).
pub fn connect_git(folder: &Path) -> Result<(), String> {
    let result = cli(folder, &["git", "connect", "--yes"], 120);
    // repozytorium już podpięte do projektu: CLI kończy się błędem, choć to właśnie to, o co prosimy; sprawdzamy w API, nie po treści błędu
    (result.ok || git_linked(folder)).then_some(()).ok_or(result.output)?;
    // budowanie z GitHuba nie ma plików .env, więc publiczne klucze muszą być w ustawieniach projektu
    crate::hostenv::sync_public(crate::hostenv::Host::Vercel, folder);
    Ok(())
}

/// Czy projekt na Vercelu ma już podpięte repozytorium.
fn git_linked(folder: &Path) -> bool {
    project_id(folder).and_then(|id| check::json_in(&cli(folder, &["api", &format!("/v9/projects/{id}")], 60).output)).is_some_and(|v| v["link"]["type"].is_string())
}

#[derive(Serialize)]
pub struct Deploy {
    ok: bool,
    url: Option<String>,
    log: String,
}

/// Wszystkie adresy `*.vercel.app` z wyniku CLI.
fn urls(output: &str) -> Vec<String> {
    output.split_whitespace().map(|w| w.trim_end_matches('/')).filter(|w| w.starts_with("https://") && w.ends_with(".vercel.app")).map(String::from).collect()
}

/// Adres jednego wdrożenia Vercel chroni logowaniem. Publiczna jest domena produkcyjna projektu:
/// własna, a bez niej `nazwa.vercel.app`. Odpowiedź API `/v9/projects/{id}/domains`.
fn production_domain(api: &str) -> Option<String> {
    // `npx` dopisuje do wyniku własne linie („npm notice …”), więc bierzemy samą linię z JSON-em
    let v: serde_json::Value = serde_json::from_str(api.lines().find(|l| l.trim_start().starts_with('{'))?).ok()?;
    let mut names: Vec<&str> = v["domains"].as_array()?.iter().filter(|d| d["verified"] == true && d["redirect"].is_null() && d["gitBranch"].is_null()).filter_map(|d| d["name"].as_str()).collect();
    names.sort_by_key(|name| name.ends_with(".vercel.app"));
    names.first().map(|name| format!("https://{name}"))
}

fn domain(folder: &Path) -> Option<String> {
    let id = project_id(folder)?;
    production_domain(&cli(folder, &["api", &format!("/v9/projects/{id}/domains")], 60).output)
}

/// Najpierw sprawdzenia projektu; niesprawdzone nie trafia do sieci.
pub fn deploy(folder: &Path) -> Result<Deploy, String> {
    if let Some(failed) = check::before_deploy(folder).into_iter().find(|c| !c.ok) {
        let why = tr("Not deployed, a check fails", "Nie wdrażam, nie przechodzi sprawdzenie", "No desplegado, una comprobación falla");
        return Ok(Deploy { ok: false, url: None, log: format!("{why}: {}\n{}", failed.name, failed.output) });
    }
    crate::publish::sign_for_deploy(folder);
    // projekt już jest: publiczne klucze z .env trafiają do ustawień przed budowaniem (Vercel CLI pomija .env.local)
    let before = crate::hostenv::sync_public(crate::hostenv::Host::Vercel, folder);
    let mut result = cli(folder, &["deploy", "--prod", "--yes"], 600);
    // pierwsze wdrożenie dopiero zakłada projekt, więc klucze dochodzą po nim i strona buduje się jeszcze raz
    if result.ok && before == 0 && crate::hostenv::sync_public(crate::hostenv::Host::Vercel, folder) > 0 {
        result = cli(folder, &["deploy", "--prod", "--yes"], 600);
    }
    let url = urls(&result.output).into_iter().next().filter(|_| result.ok);
    // gdy nie da się ustalić domeny, zostaje adres wdrożenia (może wymagać logowania)
    let url = url.map(|one| domain(folder).unwrap_or(one));
    if let Some(url) = &url {
        remember(folder, url);
    }
    Ok(Deploy { ok: result.ok, url, log: result.output })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sees_a_live_deployment() {
        assert!(has_deployment("npm notice x\n{\"deployments\":[{\"state\":\"READY\"}]}"));
        assert!(!has_deployment(r#"{"deployments":[]}"#) && !has_deployment("Error: not found"));
    }

    /// Prawdziwy projekt: `KOORDO_FOLDER=… cargo test -- --ignored live_vercel_site`
    #[test]
    #[ignore]
    fn live_vercel_site() {
        let folder = std::env::var("KOORDO_FOLDER").unwrap();
        assert!(live(Path::new(&folder)));
        println!("{:?}", domain(Path::new(&folder)));
    }

    #[test]
    fn finds_the_address() {
        assert_eq!(urls("Inspect: https://vercel.com/a/b [1s]\nProduction: https://b-x1-a.vercel.app [20s]\n"), ["https://b-x1-a.vercel.app"]);
        let api = r#"{"domains":[{"name":"b.vercel.app","verified":true,"redirect":null,"gitBranch":null},{"name":"b.pl","verified":true,"redirect":null,"gitBranch":null},{"name":"www.b.pl","verified":true,"redirect":"b.pl","gitBranch":null},{"name":"b-git-dev.vercel.app","verified":true,"redirect":null,"gitBranch":"dev"}]}"#;
        assert_eq!(production_domain(api).as_deref(), Some("https://b.pl"));
        assert_eq!(production_domain(&api.replace("b.pl", "b.vercel.app")).as_deref(), Some("https://b.vercel.app"));
        assert_eq!(production_domain("błąd"), None);
        // wynik z `npx` ma przed i po JSON-ie linie z komunikatami
        let noisy = format!("npm notice run vc\n{}\nnpm notice done", api.replace("b.pl", "b.vercel.app"));
        assert_eq!(production_domain(&noisy).as_deref(), Some("https://b.vercel.app"));
    }
}
