//! Netlify przez `netlify-cli` (pobierane przez npx). Logowanie i wdrożenie uruchamia program po Twoim kliknięciu, nigdy agent.

use crate::{check, engine::tr};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

/// Folder projektu → adres wdrożenia, obok koordo.json.
const SITES: &str = "netlify-sites.json";

fn sites() -> HashMap<String, String> {
    std::fs::read_to_string(SITES).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

pub fn site(folder: &Path) -> Option<String> {
    sites().remove(&crate::worktree::key(folder))
}

/// Projekt podpięty pod Netlify: powiązanie CLI (`.netlify/state.json`) albo konfiguracja. Tylko nazwy plików.
pub fn configured(folder: &Path) -> bool {
    crate::worktree::owner(folder).join(".netlify/state.json").is_file() || folder.join("netlify.toml").is_file()
}

pub(crate) fn cli(dir: &Path, args: &[&str], limit: u64) -> check::Check {
    let npx = if cfg!(windows) { "npx.cmd" } else { "npx" };
    let mut all = vec!["--yes", "netlify-cli"];
    all.extend(args);
    // npx pobiera CLI przy pierwszym użyciu, jeśli projekt go nie ma
    check::run(dir, npx, &all, false, Duration::from_secs(limit))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub logged_in: bool,
    pub account: Option<String>,
}

/// Konto: adres e-mail, a bez niego nazwa; zależnie od wersji CLI to tekst albo obiekt, z kluczami małą albo wielką literą (`Email`).
fn account_of(v: &serde_json::Value) -> Option<String> {
    let a = &v["account"];
    a.as_str().or_else(|| ["email", "Email", "name", "Name"].iter().find_map(|k| a[*k].as_str())).filter(|n| !n.is_empty()).map(String::from)
}

fn status_of(v: &serde_json::Value) -> Status {
    let account = account_of(v);
    Status { logged_in: v["loggedIn"] == true || account.is_some(), account }
}

pub fn status(folder: &Path) -> Status {
    // w folderze bez strony CLI kończy się błędem, choć podaje konto, więc liczy się treść, nie kod wyjścia
    let json = check::json_in(&cli(folder, &["status", "--json"], 60).output);
    json.as_ref().map_or(Status { logged_in: false, account: None }, status_of)
}

/// CLI samo otwiera przeglądarkę i czeka na zgodę; hasła program nie widzi.
pub fn login(folder: &Path) -> Result<(), String> {
    let result = cli(folder, &["login"], 300);
    result.ok.then_some(()).ok_or(result.output)
}

/// Inne konto: CLI nie zaloguje nowego, dopóki stare jest zalogowane.
pub fn switch(folder: &Path) -> Result<(), String> {
    cli(folder, &["logout"], 60);
    login(folder)
}

#[derive(Serialize)]
pub struct Deploy {
    ok: bool,
    url: Option<String>,
    log: String,
}

/// Adres produkcyjny `*.netlify.app` z wyniku CLI. Podglądy mają w nazwie `--` (`id--strona.netlify.app`), więc je pomijamy.
fn address(output: &str) -> Option<String> {
    output
        .split(|c: char| c.is_whitespace() || c == '"' || c == ',')
        .map(|w| w.trim_end_matches(['/', '.']))
        .find(|w| w.starts_with("https://") && w.ends_with(".netlify.app") && !w.contains("--"))
        .map(String::from)
}

/// Nazwa nowej strony: małe litery, cyfry i myślniki, z końcówką, bo nazwy są wspólne dla całego Netlify.
fn site_name(folder: &Path, salt: u64) -> String {
    let name: String = folder.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let name = name.trim_matches('-');
    format!("{}-{:x}", if name.is_empty() { "koordo-site" } else { name }, salt & 0xfffff)
}

/// Najpierw sprawdzenia projektu; niesprawdzone nie trafia do sieci.
pub fn deploy(folder: &Path) -> Result<Deploy, String> {
    if let Some(failed) = check::before_deploy(folder).into_iter().find(|c| !c.ok) {
        let why = tr("Not deployed, a check fails", "Nie wdrażam, nie przechodzi sprawdzenie", "No desplegado, una comprobación falla");
        return Ok(Deploy { ok: false, url: None, log: format!("{why}: {}\n{}", failed.name, failed.output) });
    }
    let salt = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos() as u64);
    let name = site_name(folder, salt);
    let mut args = vec!["deploy", "--prod", "--json"];
    // pierwszy raz: nowa strona na Netlify, powiązana z tym folderem
    // ponytail: przy kilku zespołach na koncie CLI zapyta o zespół i padnie; wtedy dodać `--team`
    if !configured(folder) {
        args.extend(["--site-name", &name]);
    }
    let result = cli(folder, &args, 900);
    let url = address(&result.output).filter(|_| result.ok);
    if url.is_some() {
        // budowanie u Ciebie widzi .env, ale funkcje i budowanie na Netlify już nie
        crate::hostenv::sync_public(crate::hostenv::Host::Netlify, folder);
    }
    if let Some(url) = &url {
        let mut all = sites();
        all.insert(crate::worktree::key(folder), url.clone());
        // nieudany zapis kosztuje tylko etykietę „wdrożone”
        let _ = std::fs::write(SITES, serde_json::to_string_pretty(&all).unwrap_or_default());
    }
    Ok(Deploy { ok: result.ok, url, log: result.output })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_status_and_address() {
        let off = serde_json::json!({ "loggedIn": false, "account": null });
        assert!(!status_of(&off).logged_in && status_of(&off).account.is_none());
        let on = serde_json::json!({ "account": { "name": "Team", "email": "a@b.c" } });
        assert_eq!((status_of(&on).logged_in, status_of(&on).account.as_deref()), (true, Some("a@b.c")));
        let unlinked = serde_json::json!({ "loggedIn": true, "linked": false, "account": { "Name": "Ola", "Email": "a@b.c", "Teams": ["x"] } });
        assert_eq!((status_of(&unlinked).logged_in, status_of(&unlinked).account.as_deref()), (true, Some("a@b.c")));
        assert_eq!(account_of(&serde_json::json!({ "account": "ola" })).as_deref(), Some("ola"));
        let out = "{\n  \"deploy_url\": \"https://5f3a--moja.netlify.app\",\n  \"url\": \"https://moja.netlify.app\"\n}";
        assert_eq!(address(out).as_deref(), Some("https://moja.netlify.app"));
        assert_eq!(address("https://app.netlify.com/projects/moja"), None);
        assert_eq!(site_name(Path::new("C:/x/Moja Strona"), 0xabc), "moja-strona-abc");
        assert_eq!(site_name(Path::new("/"), 1), "koordo-site-1");
    }
}
