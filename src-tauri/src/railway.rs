//! Railway przez `railway` CLI (musi być zainstalowane). Logowanie i wdrożenie po Twoim kliknięciu, nigdy agent.

use crate::{check, engine::tr};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

/// Folder projektu → adres wdrożenia, obok koordo.json.
const SITES: &str = "railway-sites.json";

fn sites() -> HashMap<String, String> {
    std::fs::read_to_string(SITES).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

pub fn site(folder: &Path) -> Option<String> {
    sites().remove(folder.to_string_lossy().as_ref())
}

/// Konfiguracja Railwaya w projekcie. Tylko nazwy plików.
pub fn configured(folder: &Path) -> bool {
    ["railway.json", "railway.toml", "railway.jsonc"].iter().any(|f| folder.join(f).is_file())
}

/// CLI pobrane przez program, obok jego ustawień.
fn bundled() -> Option<std::path::PathBuf> {
    let path = std::path::absolute(Path::new("tools/railway").join(if cfg!(windows) { "railway.exe" } else { "railway" })).ok()?;
    path.is_file().then_some(path)
}

/// Jak uruchomić CLI jako serwer MCP.
pub fn command() -> Vec<String> {
    match bundled() {
        Some(program) => vec![program.to_string_lossy().into_owned()],
        None if cfg!(windows) => ["cmd", "/c", "railway"].map(String::from).to_vec(),
        None => vec!["railway".into()],
    }
}

/// Program i początek polecenia: CLI dołączone do Koordo albo to z PATH.
fn program() -> (String, Vec<&'static str>) {
    match bundled() {
        Some(program) => (program.to_string_lossy().into_owned(), vec![]),
        // na Windowsie CLI z npm to skrypt .cmd, a z innych źródeł .exe; `cmd /C` znajduje oba
        None if cfg!(windows) => ("cmd".into(), vec!["/C", "railway"]),
        None => ("railway".into(), vec![]),
    }
}

fn cli(dir: &Path, args: &[&str], limit: u64) -> check::Check {
    let (program, mut all) = program();
    all.extend(args);
    check::run(dir, &program, &all, true, Duration::from_secs(limit))
}

fn target() -> &'static str {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", _) => "x86_64-pc-windows-msvc",
        ("macos", "aarch64") => "aarch64-apple-darwin",
        ("macos", _) => "x86_64-apple-darwin",
        _ => "x86_64-unknown-linux-gnu",
    }
}

/// Adres archiwum dla tego systemu z wydania Railwaya; pobrany program zostanie uruchomiony, więc tylko z ich repozytorium.
fn asset(release: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(release).ok()?;
    let end = format!("-{}.tar.gz", target());
    v["assets"].as_array()?.iter().filter_map(|a| a["browser_download_url"].as_str()).find(|u| u.ends_with(&end) && u.starts_with("https://github.com/railwayapp/cli/releases/download/")).map(String::from)
}

/// Pobiera CLI z oficjalnych wydań na GitHubie na Twoje kliknięcie. Omija npm, którego nowe wersje blokują skrypt pobierający program.
pub fn install() -> Result<(), String> {
    let fail = |text: String| -> Result<(), String> { Err(text) };
    let out = crate::engine::hidden("curl").args(["-sL", "--max-time", "15", "-A", "Koordo", "https://api.github.com/repos/railwayapp/cli/releases/latest"]).output().map_err(|e| e.to_string())?;
    let Some(url) = asset(&String::from_utf8_lossy(&out.stdout)) else {
        return fail(tr("Could not find the Railway CLI for this system on GitHub.", "Nie znalazłem CLI Railway dla tego systemu na GitHubie.", "No se encontró en GitHub la Railway CLI para este sistema.").into());
    };
    let dir = std::path::absolute("tools/railway").map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let archive = dir.join("railway.tar.gz");
    let got = crate::engine::hidden("curl").args(["-sfL", "--max-time", "300", "-o"]).arg(&archive).arg(&url).status().map_err(|e| e.to_string())?;
    if !got.success() {
        return fail(tr("Could not download the Railway CLI.", "Nie udało się pobrać CLI Railway.", "No se pudo descargar Railway CLI.").into());
    }
    // tar jest w Windows 10 i nowszych oraz w macOS
    let unpacked = crate::check::output(crate::engine::hidden("tar").arg("-xzf").arg(&archive).arg("-C").arg(&dir), 120).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&archive);
    if !unpacked.status.success() || bundled().is_none() {
        return fail(format!("{}\n{}", tr("Could not unpack the Railway CLI.", "Nie udało się rozpakować CLI Railway.", "No se pudo descomprimir Railway CLI."), String::from_utf8_lossy(&unpacked.stderr)));
    }
    Ok(())
}

pub fn installed(folder: &Path) -> bool {
    cli(folder, &["--version"], 30).ok
}

pub fn logged_in(folder: &Path) -> bool {
    cli(folder, &["whoami"], 60).ok
}

pub fn account(folder: &Path) -> Option<String> {
    // `--json` nie zależy od zdań; starsze CLI bez niego czytamy po napisie „Logged in as”
    let json = cli(folder, &["whoami", "--json"], 60);
    if let Some(v) = json.ok.then(|| check::json_in(&json.output)).flatten() {
        let email = v["email"].as_str()?;
        return Some(match v["name"].as_str().filter(|n| !n.is_empty()) {
            Some(name) => format!("{name} ({email})"),
            None => email.to_string(),
        });
    }
    let who = cli(folder, &["whoami"], 60);
    let name = who.output.split_once("Logged in as ")?.1.lines().next()?;
    Some(name.trim_matches(|c: char| !c.is_alphanumeric() && c != ')').to_string()).filter(|n| who.ok && !n.is_empty())
}

/// Inne konto: CLI nie zaloguje nowego, dopóki stare jest zalogowane.
pub fn switch(folder: &Path, open: impl Fn(String)) -> Result<(), String> {
    cli(folder, &["logout"], 60);
    login(folder, open)
}

/// CLI czeka na zgodę w przeglądarce; hasła program nie widzi. Od 5.9 tylko wypisuje adres z kodem, więc otwiera go `open`.
pub fn login(folder: &Path, open: impl Fn(String)) -> Result<(), String> {
    let (program, mut all) = program();
    all.push("login");
    check::sign_in(folder, &program, &all, true, "https://railway.com/", open)
}

#[derive(Serialize)]
pub struct Deploy {
    ok: bool,
    url: Option<String>,
    log: String,
}

fn address(output: &str) -> Option<String> {
    output.split_whitespace().map(|w| w.trim_end_matches(['/', '.'])).find(|w| w.starts_with("https://") && w.ends_with(".up.railway.app")).map(String::from)
}

/// Nazwa projektu na Railway z nazwy folderu: małe litery, cyfry i myślniki.
fn project_name(folder: &Path) -> String {
    let name: String = folder.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    if name.trim_matches('-').is_empty() { "koordo-project".into() } else { name }
}

/// Najpierw sprawdzenia projektu; niesprawdzone nie trafia do sieci.
pub fn deploy(folder: &Path) -> Result<Deploy, String> {
    if let Some(failed) = check::before_deploy(folder).into_iter().find(|c| !c.ok) {
        let why = tr("Not deployed, a check fails", "Nie wdrażam, nie przechodzi sprawdzenie", "No desplegado, una comprobación falla");
        return Ok(Deploy { ok: false, url: None, log: format!("{why}: {}\n{}", failed.name, failed.output) });
    }
    let mut log = String::new();
    // pierwszy raz: nowy projekt na Railway, połączony z tym folderem
    if !cli(folder, &["status"], 60).ok {
        let init = cli(folder, &["init", "--name", &project_name(folder)], 120);
        log += &init.output;
        if !init.ok {
            return Ok(Deploy { ok: false, url: None, log });
        }
    }
    // `--ci` czeka na koniec budowania i wypisuje jego log
    let up = cli(folder, &["up", "--ci"], 900);
    log += &format!("\n{}", up.output);
    if !up.ok {
        return Ok(Deploy { ok: false, url: None, log });
    }
    // publiczny adres: pierwszy raz tworzy domenę, potem podaje istniejącą
    let domain = cli(folder, &["domain"], 60);
    log += &format!("\n{}", domain.output);
    let url = address(&domain.output).or_else(|| site(folder));
    if let Some(url) = &url {
        let mut all = sites();
        all.insert(folder.to_string_lossy().into_owned(), url.clone());
        // nieudany zapis kosztuje tylko etykietę „wdrożone”
        let _ = std::fs::write(SITES, serde_json::to_string_pretty(&all).unwrap_or_default());
    }
    Ok(Deploy { ok: true, url, log })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_address_and_names() {
        assert_eq!(address("Service Domain created:\n🚀 https://app-production-1a2b.up.railway.app\n").as_deref(), Some("https://app-production-1a2b.up.railway.app"));
        assert_eq!(address("https://railway.com/project/x"), None);
        assert_eq!(project_name(Path::new("C:/x/Moja Strona")), "moja-strona");
        assert_eq!(project_name(Path::new("/")), "koordo-project");
        let release = format!(r#"{{"assets":[{{"browser_download_url":"https://github.com/railwayapp/cli/releases/download/v5/railway-v5-{0}.tar.gz"}},{{"browser_download_url":"https://evil.example/railway-v5-{0}.tar.gz"}}]}}"#, target());
        assert!(asset(&release).unwrap().starts_with("https://github.com/railwayapp/"));
        assert_eq!(asset(r#"{"assets":[]}"#), None);
    }
}
