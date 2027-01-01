//! Cloudflare przez `wrangler`. Logowanie i wdrożenie uruchamia program po Twoim kliknięciu, nigdy agent.

use crate::{check, engine::tr};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::collections::HashMap;
use std::io::Write;
use std::process::Stdio;
use std::time::Duration;

/// Folder projektu → adres wdrożenia, obok koordo.json. Pusty adres: wdrożone, ale bez linku.
const SITES: &str = "cloudflare.json";

fn sites() -> HashMap<String, String> {
    std::fs::read_to_string(SITES).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

pub fn site(folder: &Path) -> Option<String> {
    sites().remove(&crate::worktree::key(folder))
}

const CONFIGS: [&str; 3] = ["wrangler.toml", "wrangler.json", "wrangler.jsonc"];

/// Folder z konfiguracją wranglera: sam projekt albo jeden niżej.
pub fn config_dir(folder: &Path) -> Option<PathBuf> {
    let has = |dir: &Path| CONFIGS.iter().any(|f| dir.join(f).is_file());
    if has(folder) {
        return Some(folder.to_path_buf());
    }
    let mut below: Vec<PathBuf> = std::fs::read_dir(folder).ok()?.flatten().map(|e| e.path()).collect();
    below.sort();
    // paczki w node_modules mają własne pliki wranglera, a te o projekcie nic nie mówią
    below.into_iter().find(|dir| !dir.ends_with("node_modules") && has(dir))
}

fn worker_name(config: &str) -> Option<&str> {
    config.lines().find_map(|line| {
        let line = line.trim().trim_start_matches('{').trim_start();
        let rest = line.strip_prefix("\"name\"").or_else(|| line.strip_prefix("name"))?;
        let name = rest.trim_start().strip_prefix([':', '='])?.trim_start().strip_prefix('"')?.split('"').next()?;
        (!name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')).then_some(name)
    })
}

/// Strona w panelu Cloudflare, gdzie raz podłącza się repozytorium (Settings → Builds).
pub fn settings_page(folder: &Path) -> Option<String> {
    let dir = config_dir(folder)?;
    let config = CONFIGS.iter().find_map(|file| std::fs::read_to_string(dir.join(file)).ok())?;
    let name = worker_name(&config)?;
    Some(format!("https://dash.cloudflare.com/?to=/:account/workers/services/view/{name}/production/settings"))
}

fn wrangler(dir: &Path, command: &[&str]) -> check::Check {
    let npx = if cfg!(windows) { "npx.cmd" } else { "npx" };
    // npx pobiera wranglera przy pierwszym użyciu, jeśli projekt go nie ma
    let args: Vec<&str> = ["--yes", "wrangler"].into_iter().chain(command.iter().copied()).collect();
    check::run(dir, npx, &args, false, Duration::from_secs(300))
}

pub fn identity(folder: &Path) -> (bool, Option<String>, Option<&'static str>) {
    let npx = if cfg!(windows) { "npx.cmd" } else { "npx" };
    let args = ["--yes", "wrangler", "whoami", "--json"];
    if let Some(value) = check::run_json(folder, npx, &args, Duration::from_secs(30)) {
        let logged_in = value["loggedIn"].as_bool().or_else(|| value["authenticated"].as_bool());
        if logged_in == Some(false) {
            return (false, None, None);
        }
        let address = value["email"].as_str().or_else(|| value["user"]["email"].as_str());
        let address = address.filter(|address| address.contains('@')).map(str::to_owned);
        let method = match value["authType"].as_str().unwrap_or_default().to_ascii_lowercase().as_str() {
            "oauth" | "oauth token" | "oauth_token" => Some("OAuth"),
            "api token" | "api_token" | "apitoken" => Some("API token"),
            "api key" | "api_key" | "apikey" | "global api key" => Some("API key"),
            _ => None,
        };
        if logged_in == Some(true) || address.is_some() {
            return (true, address, method);
        }
    }
    let who = wrangler(folder, &["whoami"]);
    let logged_in = who.ok && !who.output.contains("not authenticated");
    (logged_in, email(&who.output).filter(|_| logged_in), None)
}

fn email(output: &str) -> Option<String> {
    let address = output.split_once("associated with the email ")?.1.split_whitespace().next()?
        .trim_matches(['.', '!', ',', '"', '\'', '<', '>', '`']);
    address.contains('@').then(|| address.to_string())
}

/// Wrangler sam otwiera przeglądarkę i czeka na zgodę; hasła program nie widzi.
/// Wrangler tylko wypisuje adres (`--browser=false`), a otwiera go Koordo: logowanie nie zależy od tego, czy nowa wersja sama otworzy przeglądarkę.
pub fn login(folder: &Path, open: impl Fn(String)) -> Result<(), String> {
    let npx = if cfg!(windows) { "npx.cmd" } else { "npx" };
    check::sign_in(folder, npx, &["--yes", "wrangler", "login", "--browser=false"], false, "https://dash.cloudflare.com/", open)
}

/// Oficjalny serwer MCP całego API Cloudflare; przyjmuje token z logowania wranglera.
pub const MCP_URL: &str = "https://mcp.cloudflare.com/mcp";

/// Czy wrangler ma zapisane logowanie. Sam plik, bo lista serwerów nie może czekać na `whoami`.
pub fn signed_in() -> bool {
    let var = |name: &str| std::env::var_os(name).map(PathBuf::from);
    let home = var("HOME").or_else(|| var("USERPROFILE"));
    // Windows, Linux, macOS i starsze wersje wranglera
    let roots = [var("APPDATA").map(|d| d.join("xdg.config")), var("XDG_CONFIG_HOME"), home.as_ref().map(|h| h.join(".config")), home.as_ref().map(|h| h.join("Library/Preferences")), home.clone()];
    roots.into_iter().flatten().any(|root| root.join(".wrangler/config/default.toml").is_file())
}

/// Token zalogowanego wranglera (sam go odświeża). Czytany przy starcie agenta, nigdzie go nie zapisujemy.
pub fn token(folder: &Path) -> Option<String> {
    let npx = if cfg!(windows) { "npx.cmd" } else { "npx" };
    let result = check::run(folder, npx, &["--yes", "wrangler", "auth", "token", "--json"], false, Duration::from_secs(15));
    result.ok.then(|| find_token(&result.output)).flatten()
}

/// Unieważnia logowanie wranglera (robi to sam wrangler przy wylogowaniu, ale nie sprawdza wyniku). `true`: ostatni krótki token jeszcze działa.
pub fn revoke(folder: &Path) -> Result<bool, String> {
    let old = token(folder);
    let npx = if cfg!(windows) { "npx.cmd" } else { "npx" };
    let result = check::run(folder, npx, &["--yes", "wrangler", "logout"], false, Duration::from_secs(60));
    if !result.ok || !["Successfully logged out", "Not logged in"].iter().any(|done| result.output.contains(done)) {
        return Err(result.output);
    }
    Ok(old.is_some_and(|token| accepted(Some(token))))
}

/// Czy serwer MCP przyjmie agenta: powitanie (`initialize`) z tym samym tokenem, który agent dostanie.
pub fn mcp_answers(folder: &Path) -> bool {
    accepted(token(folder))
}

fn accepted(token: Option<String>) -> bool {
    // token trafia do pliku ustawień curl, więc nie może zawierać nic, co go rozbije
    let Some(token) = token.filter(|t| t.chars().all(|c| c.is_ascii_graphic() && c != '"' && c != '\\')) else { return false };
    const HELLO: &str = r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"koordo","version":"0.1"}}}"#;
    let null = if cfg!(windows) { "NUL" } else { "/dev/null" };
    let child = crate::engine::hidden("curl")
        .args(["-s", "--max-time", "10", "-A", "Koordo", "-o", null, "-w", "%{http_code}", "-H", "Content-Type: application/json", "-H", "Accept: application/json, text/event-stream", "-d", HELLO, "-K", "-", MCP_URL])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let Ok(mut child) = child else { return false };
    // przez stdin, żeby tokenu nie było widać na liście procesów
    let sent = child.stdin.take().is_some_and(|mut input| input.write_all(format!("header = \"Authorization: Bearer {token}\"\n").as_bytes()).is_ok());
    sent && child.wait_with_output().is_ok_and(|out| out.stdout == b"200")
}

/// `--json` wranglera; dookoła bywają komunikaty npm.
fn find_token(output: &str) -> Option<String> {
    let json = output.get(output.find('{')?..=output.rfind('}')?)?;
    serde_json::from_str::<serde_json::Value>(json).ok()?["token"].as_str().map(String::from)
}

#[derive(Serialize)]
pub struct Deploy {
    ok: bool,
    url: Option<String>,
    log: String,
}

fn address(output: &str) -> Option<String> {
    // przy własnej domenie wrangler wypisuje „  nazwa.pl (custom domain)” bez adresu workers.dev
    if let Some(host) = output.lines().find_map(|line| line.trim().strip_suffix(" (custom domain)")) {
        return Some(format!("https://{host}"));
    }
    let start = output.split_whitespace().find(|word| word.starts_with("https://") && word.trim_end_matches('/').ends_with(".workers.dev"))?;
    Some(start.to_string())
}

/// Zmienne z plików `.env*` projektu (późniejszy plik wygrywa), tylko z niepustą wartością.
pub(crate) fn local_env(dir: &Path) -> std::collections::BTreeMap<String, String> {
    let mut vars = std::collections::BTreeMap::new();
    for file in [".env", ".env.local", ".env.production", ".env.production.local"] {
        for line in std::fs::read_to_string(dir.join(file)).unwrap_or_default().lines() {
            let Some((name, value)) = line.trim().trim_start_matches("export ").split_once('=') else { continue };
            let value = value.trim().trim_matches(['"', '\'']);
            if !value.is_empty() {
                vars.insert(name.trim().to_string(), value.to_string());
            }
        }
    }
    vars
}

/// Prywatna zmienna, która jest sekretem: nie publiczna, nie ustawienie narzędzi ani serwera.
/// ponytail: lista przedrostków na oko; dopisać, gdy jakiś projekt wyśle coś, co nie jest sekretem
pub(crate) fn is_secret(name: &str) -> bool {
    !is_public(name) && !["NEXT_", "CLOUDFLARE_", "WRANGLER_", "NODE_", "VERCEL", "SENTRY_", "NETLIFY"].iter().any(|p| name.starts_with(p)) && !["PORT", "CI", "HOST"].contains(&name)
}

pub(crate) fn is_public(name: &str) -> bool {
    ["NEXT_PUBLIC_", "VITE_", "PUBLIC_", "REACT_APP_", "NUXT_PUBLIC_"].iter().any(|p| name.starts_with(p))
}

/// Nazwy publicznych zmiennych z plików `.env` (`NEXT_PUBLIC_*`, `VITE_*`…), które mają wartość. Same nazwy, nigdy wartości.
/// Pliki `.env*` nie trafiają do repozytorium, więc budowanie z GitHuba tych kluczy nie widzi; budowanie z Koordo tak.
pub fn env_names(folder: &Path) -> Vec<String> {
    let Some(dir) = config_dir(folder) else { return vec![] };
    local_env(&dir).into_keys().filter(|name| is_public(name)).collect()
}

/// Odpowiedź wranglera jako JSON (sam stdout; pełny, bo lista wdrożeń jest długa).
fn wrangler_json(dir: &Path, command: &[&str]) -> Option<Vec<serde_json::Value>> {
    let npx = if cfg!(windows) { "npx.cmd" } else { "npx" };
    let args: Vec<&str> = ["--yes", "wrangler"].into_iter().chain(command.iter().copied()).collect();
    check::run_json(dir, npx, &args, Duration::from_secs(120))?.as_array().cloned()
}

/// Sekrety Workera, które już są w Cloudflare (`wrangler secret list`).
fn worker_secrets(dir: &Path) -> Option<Vec<String>> {
    Some(wrangler_json(dir, &["secret", "list"])?.iter().filter_map(|s| s["name"].as_str().map(String::from)).collect())
}

/// Nazwy prywatnych zmiennych z `.env`, których Worker jeszcze nie ma jako sekretów. Same nazwy.
/// Pomijamy publiczne (idą w kod przy budowaniu), zmienne narzędzi i te, które projekt ma jawnie w configu wranglera.
/// ponytail: lista przedrostków na oko; dopisać, gdy jakiś projekt wyśle coś, co nie jest sekretem
pub fn secret_names(folder: &Path) -> Vec<String> {
    let Some(dir) = config_dir(folder) else { return vec![] };
    let config = CONFIGS.iter().find_map(|file| std::fs::read_to_string(dir.join(file)).ok()).unwrap_or_default();
    let local: Vec<String> = local_env(&dir)
        .into_keys()
        .filter(|n| is_secret(n) && !config.contains(&format!("\"{n}\"")))
        .collect();
    if local.is_empty() {
        return local;
    }
    // bez odpowiedzi z Cloudflare nie zgadujemy, co już tam jest
    let Some(existing) = worker_secrets(&dir) else { return vec![] };
    local.into_iter().filter(|n| !existing.contains(n)).collect()
}

/// Ile wdrożeń ma Worker (`wrangler deployments list`).
fn deployments(dir: &Path) -> Option<usize> {
    Some(wrangler_json(dir, &["deployments", "list", "--json"])?.len())
}

/// Czeka (do ok. 6 minut), aż Cloudflare zbuduje i wdroży stronę z GitHuba po pushu; wtedy wdrożenie z Koordo ma ostatnie słowo
/// i strona zostaje z Twoimi kluczami. Zwraca, czy wdrożenie z GitHuba się pojawiło.
/// ponytail: liczymy wdrożenia, bo `wrangler` nie mówi, skąd przyszło; wystarczy, dopóki nikt inny nie wdraża w tym samym czasie
pub fn wait_for_build(folder: &Path) -> bool {
    let Some(dir) = config_dir(folder) else { return false };
    let Some(before) = deployments(&dir) else { return false };
    for _ in 0..18 {
        std::thread::sleep(Duration::from_secs(20));
        if deployments(&dir).is_some_and(|now| now > before) {
            return true;
        }
    }
    false
}

/// Wysyła wskazane zmienne jako sekrety Workera (`wrangler secret bulk`). Wartości idą przez stdin, nie trafiają do repozytorium ani do logu.
/// Wysyłamy tylko to, co nadal jest na liście brakujących, więc istniejących sekretów nie nadpisujemy.
pub fn send_secrets(folder: &Path, names: &[String]) -> Result<usize, String> {
    let dir = config_dir(folder).ok_or("no wrangler config")?;
    let missing = secret_names(folder);
    let env = local_env(&dir);
    let body = selected_secrets(names, &missing, &env);
    send_selected(&dir, body)
}

fn selected_secrets(names: &[String], missing: &[String], env: &std::collections::BTreeMap<String, String>) -> serde_json::Map<String, serde_json::Value> {
    names.iter().filter(|n| missing.contains(n))
        .filter_map(|n| Some((n.clone(), env.get(n).filter(|v| !v.is_empty())?.clone().into())))
        .collect()
}

#[test]
fn selects_only_requested_missing_secrets() {
    let env = [("A".into(),"demo".into()),("B".into(),"other".into()),("C".into(),"existing".into()),("D".into(),String::new())].into();
    let got = selected_secrets(&["A".into(),"C".into(),"D".into(),"E".into()], &["A".into(),"B".into(),"D".into(),"E".into()], &env);
    assert_eq!(serde_json::Value::Object(got), serde_json::json!({"A":"demo"}));
}

fn send_selected(dir: &Path, body: serde_json::Map<String, serde_json::Value>) -> Result<usize, String> {
    if body.is_empty() {
        return Ok(0);
    }
    let npx = if cfg!(windows) { "npx.cmd" } else { "npx" };
    let mut child = crate::engine::hidden(npx)
        .args(["--yes", "wrangler", "secret", "bulk"])
        .current_dir(&dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    child.stdin.take().ok_or("no stdin")?.write_all(serde_json::Value::Object(body.clone()).to_string().as_bytes()).map_err(|e| e.to_string())?;
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(body.len())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).chars().take(400).collect())
    }
}

pub fn deploy(folder: &Path) -> Result<Deploy, String> {
    let dir = config_dir(folder).ok_or_else(|| tr("The project has no wrangler config yet.", "Projekt nie ma jeszcze pliku wrangler.", "El proyecto aún no tiene configuración de wrangler.").to_string())?;
    if let Some(failed) = check::before_deploy(&dir).into_iter().find(|c| !c.ok) {
        let why = tr("Not deployed, a check fails", "Nie wdrażam, nie przechodzi sprawdzenie", "No desplegado, una comprobación falla");
        return Ok(Deploy { ok: false, url: None, log: format!("{why}: {}\n{}", failed.name, failed.output) });
    }
    let result = wrangler(&dir, &["deploy"]);
    let url = address(&result.output).filter(|_| result.ok);
    if result.ok {
        let mut all = sites();
        all.insert(crate::worktree::key(folder), url.clone().unwrap_or_default());
        // nieudany zapis kosztuje tylko etykietę „wdrożone”
        let _ = std::fs::write(SITES, serde_json::to_string_pretty(&all).unwrap_or_default());
    }
    Ok(Deploy { ok: result.ok, url, log: result.output })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Prawdziwe logowanie i serwer: `KOORDO_FOLDER=… cargo test -- --ignored mcp_answers`
    #[test]
    #[ignore]
    fn live_mcp_answers() {
        assert!(mcp_answers(Path::new(&std::env::var("KOORDO_FOLDER").unwrap())));
    }

    /// Prawdziwe konto, tylko odczyt: `KOORDO_FOLDER=… cargo test -- --ignored live_secret_names --nocapture`
    #[test]
    #[ignore]
    fn live_secret_names() {
        let folder = PathBuf::from(std::env::var("KOORDO_FOLDER").unwrap());
        let dir = config_dir(&folder).unwrap();
        println!("w Cloudflare: {:?}, wdrożeń: {:?}", worker_secrets(&dir), deployments(&dir));
        println!("brakujące sekrety: {:?}, publiczne: {:?}", secret_names(&folder), env_names(&folder));
    }

    #[test]
    fn reads_the_account_email() {
        assert_eq!(email("👋 You are logged in with an OAuth Token, associated with the email a@b.pl.").as_deref(), Some("a@b.pl"));
        assert_eq!(email("npm notice wrangler@4"), None);
    }

    #[test]
    fn lists_only_public_names_with_values() {
        let dir = std::env::temp_dir().join(format!("koordo-env-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("wrangler.toml"), "name = \"x\"").unwrap();
        std::fs::write(dir.join(".env.local"), "NEXT_PUBLIC_A=1\nSECRET_B=2\nNEXT_PUBLIC_EMPTY=\nexport VITE_C=\"3\"").unwrap();
        assert_eq!(env_names(&dir), ["NEXT_PUBLIC_A", "VITE_C"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_the_worker_name() {
        assert_eq!(worker_name("{\n  \"$schema\": \"x\",\n  \"name\": \"koordo\",\n}"), Some("koordo"));
        assert_eq!(worker_name("name = \"my-site\""), Some("my-site"));
        assert_eq!(worker_name("name = \"a/../b\""), None);
    }

    #[test]
    fn reads_the_token_between_npm_notices() {
        let output = "npm notice run x\n{\n  \"type\": \"oauth\",\n  \"token\": \"abc\"\n}";
        assert_eq!(find_token(output).as_deref(), Some("abc"));
        assert_eq!(find_token("Not logged in"), None);
    }

    #[test]
    fn config_and_address() {
        let dir = std::env::temp_dir().join(format!("koordo-cloud-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("node_modules")).unwrap();
        std::fs::create_dir_all(dir.join("website")).unwrap();
        std::fs::write(dir.join("node_modules/wrangler.toml"), "").unwrap();
        assert_eq!(config_dir(&dir), None);
        std::fs::write(dir.join("website/wrangler.jsonc"), "{}").unwrap();
        assert_eq!(config_dir(&dir), Some(dir.join("website")));
        std::fs::remove_dir_all(dir).unwrap();
        assert_eq!(address("Uploaded\n  https://moja.ktos.workers.dev\nDone").as_deref(), Some("https://moja.ktos.workers.dev"));
        assert_eq!(address("https://developers.cloudflare.com/workers"), None);
        assert_eq!(address("Deployed demo triggers
  example.com (custom domain)
").as_deref(), Some("https://example.com"));
    }
}
