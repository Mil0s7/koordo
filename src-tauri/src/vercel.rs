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
    sites().remove(folder.to_string_lossy().as_ref())
}

fn remember(folder: &Path, url: &str) {
    let mut all = sites();
    all.insert(folder.to_string_lossy().into_owned(), url.to_string());
    // nieudany zapis kosztuje tylko etykietę „wdrożone”
    let _ = std::fs::write(SITES, serde_json::to_string_pretty(&all).unwrap_or_default());
}

/// Wpis z adresem wdrożenia (sprzed ustalania domeny) zamieniamy na domenę produkcyjną projektu.
pub fn refresh(folder: &Path) -> Option<String> {
    let stored = site(folder).filter(|url| !url.is_empty())?;
    let current = domain(folder)?;
    if current != stored {
        remember(folder, &current);
    }
    Some(current)
}

fn cli(dir: &Path, args: &[&str], limit: u64) -> check::Check {
    let npx = if cfg!(windows) { "npx.cmd" } else { "npx" };
    let mut all = vec!["--yes", "vercel"];
    all.extend(args);
    // npx pobiera CLI przy pierwszym użyciu, jeśli projekt go nie ma
    check::run(dir, npx, &all, false, Duration::from_secs(limit))
}

pub fn logged_in(folder: &Path) -> bool {
    cli(folder, &["whoami"], 60).ok
}

/// CLI samo otwiera przeglądarkę i czeka na zgodę; hasła program nie widzi.
pub fn login(folder: &Path) -> Result<(), String> {
    let result = cli(folder, &["login"], 300);
    result.ok.then_some(()).ok_or(result.output)
}

/// Podpina repozytorium z GitHuba, żeby każdy push wdrażał stronę (wymaga wdrożonego już projektu).
pub fn connect_git(folder: &Path) -> Result<(), String> {
    let result = cli(folder, &["git", "connect", "--yes"], 120);
    result.ok.then_some(()).ok_or(result.output)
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
    let link: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(folder.join(".vercel/project.json")).ok()?).ok()?;
    let id = link["projectId"].as_str().filter(|id| id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))?;
    production_domain(&cli(folder, &["api", &format!("/v9/projects/{id}/domains")], 60).output)
}

/// Najpierw sprawdzenia projektu; niesprawdzone nie trafia do sieci.
pub fn deploy(folder: &Path) -> Result<Deploy, String> {
    if let Some(failed) = check::before_deploy(folder).into_iter().find(|c| !c.ok) {
        let why = tr("Not deployed, a check fails", "Nie wdrażam, nie przechodzi sprawdzenie", "No desplegado, una comprobación falla");
        return Ok(Deploy { ok: false, url: None, log: format!("{why}: {}\n{}", failed.name, failed.output) });
    }
    let result = cli(folder, &["deploy", "--prod", "--yes"], 600);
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
