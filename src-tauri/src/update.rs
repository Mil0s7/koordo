//! Aktualizacja z GitHuba. Koordo instaluje się przez `git clone`, więc aktualizacja to pobranie
//! nowych commitów i przebudowanie przez `start.bat`.

use crate::engine::{hidden, tr};
use serde::Serialize;
use serde_json::Value;
use std::path::Path;
use std::process::Command;

#[derive(Serialize, Debug)]
pub struct Update {
    /// skrót commita, na którym działa program
    current: String,
    /// tematy commitów, których jeszcze tu nie ma
    news: Vec<String>,
}

pub fn git(root: &Path, args: &[&str]) -> Result<String, String> {
    let mut command = Command::new("git");
    // publiczne repozytorium nie wymaga hasła; bez okna nie ma gdzie o nie pytać
    command.args(args).current_dir(root).env("GIT_TERMINAL_PROMPT", "0");
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
    // sieć dostaje więcej czasu; zawieszony push albo pytanie o hasło nie blokują programu na zawsze
    let limit = if matches!(args.first(), Some(&("push" | "fetch" | "pull" | "clone" | "ls-remote"))) { 300 } else { 120 };
    let out = crate::check::output(&mut command, limit).map_err(|e| format!("git: {e}"))?;
    if !out.status.success() {
        return Err(format!("git: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim_end().to_string())
}

/// Wersja i adres instalatora z najnowszego wydania na GitHubie. Adres musi wskazywać wydanie tego repozytorium, bo pobrany plik zostanie uruchomiony.
fn pick(release: &str) -> Option<(String, String, String)> {
    let v: Value = serde_json::from_str(release).ok()?;
    let tag = v["tag_name"].as_str()?.trim_start_matches('v').to_string();
    if tag.split('.').count() != 3 || !tag.split('.').all(|n| n.parse::<u32>().is_ok()) {
        return None;
    }
    let base = format!("https://github.com/Mil0s7/koordo/releases/download/v{tag}/");
    let asset = v["assets"].as_array()?.iter().find(|a| {
        a["browser_download_url"].as_str().and_then(|u| u.strip_prefix(&base))
            .is_some_and(|name| name.ends_with("-setup.exe") && !name.contains(['/', '\\', '?', '#']))
    })?;
    let hash = asset["digest"].as_str()?.strip_prefix("sha256:")?;
    if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some((tag, asset["browser_download_url"].as_str()?.into(), hash.to_ascii_lowercase()))
}

fn latest() -> Result<(String, String, String), String> {
    let out = hidden("curl").args(["-q", "-sfL", "--proto", "=https", "--max-time", "15", "-A", "Koordo", "https://api.github.com/repos/Mil0s7/koordo/releases/latest"]).output().map_err(|e| e.to_string())?;
    pick(&String::from_utf8_lossy(&out.stdout)).ok_or_else(|| tr("Could not read the latest release from GitHub.", "Nie udało się odczytać najnowszego wydania z GitHuba.", "No se pudo leer la última versión desde GitHub.").to_string())
}

/// Opis wydania: bez wersji najnowszego, z wersją tego o takim numerze.
pub fn notes(version: Option<&str>) -> Result<String, String> {
    let tail = match version {
        Some(v) if !v.is_empty() && v.chars().all(|c| c.is_ascii_digit() || c == '.') => format!("tags/v{v}"),
        Some(v) => return Err(v.to_string()),
        None => "latest".into(),
    };
    let out = hidden("curl").args(["-sfL", "--max-time", "15", "-A", "Koordo", &format!("https://api.github.com/repos/Mil0s7/koordo/releases/{tail}")]).output().map_err(|e| e.to_string())?;
    let v: Value = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    Ok(v["body"].as_str().unwrap_or_default().replace('\r', ""))
}

fn newer(latest: &str, current: &str) -> bool {
    let parts = |v: &str| v.split('.').map(|n| n.parse::<u32>().unwrap_or(0)).collect::<Vec<_>>();
    parts(latest) > parts(current)
}

/// Zainstalowany program nie ma `.git`, więc patrzymy na wydania; z kodu (`git clone`) na nowe commity.
pub fn check(root: &Path, version: &str) -> Result<Update, String> {
    if !installed_from_git(root) {
        let (tag, _, _) = latest()?;
        return Ok(Update { current: version.into(), news: if newer(&tag, version) { vec![format!("Koordo {tag}")] } else { vec![] } });
    }
    git(root, &["fetch", "--quiet"])?;
    let news = git(root, &["log", "--format=%s", "HEAD..@{u}"])?;
    Ok(Update { current: git(root, &["rev-parse", "--short", "HEAD"])?, news: news.lines().map(String::from).collect() })
}

pub fn installed_from_git(root: &Path) -> bool {
    root.join(".git").exists()
}

fn matches_digest(file: &Path, expected: &str) -> bool {
    use sha2::{Digest, Sha256};
    let Ok(mut input) = std::fs::File::open(file) else { return false };
    let mut hash = Sha256::new();
    let mut buf = [0u8; 16384];
    loop {
        match std::io::Read::read(&mut input, &mut buf) {
            Ok(0) => break,
            Ok(n) => hash.update(&buf[..n]),
            Err(_) => return false,
        }
    }
    hash.finalize().iter().map(|b| format!("{b:02x}")).collect::<String>() == expected
}

/// Pobiera instalator najnowszego wydania i go uruchamia; program zamyka się zaraz potem, bo instalator podmienia jego plik.
pub fn install(current: &str) -> Result<(), String> {
    let (version, url, expected) = latest()?;
    if !newer(&version, current) {
        return Err(tr("No newer version.", "Brak nowszej wersji.", "No hay una versión más reciente.").into());
    }
    let mut bytes = [0; 16];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    let dir = std::env::temp_dir().join(format!("koordo-{:032x}", u128::from_le_bytes(bytes)));
    std::fs::create_dir(&dir).map_err(|e| e.to_string())?;
    let file = dir.join("setup.exe");
    let done = hidden("curl").args(["-q", "-sfL", "--proto", "=https", "--max-time", "300", "-o"]).arg(&file).arg(&url).status().map_err(|e| e.to_string())?;
    if !done.success() || !matches_digest(&file, &expected) {
        let _ = std::fs::remove_file(&file);
        let _ = std::fs::remove_dir(&dir);
        return Err(tr("Could not download the installer.", "Nie udało się pobrać lub zweryfikować instalatora.", "No se pudo descargar el instalador.").into());
    }
    // bez kreatora: sam pasek postępu, a po instalacji program uruchamia się ponownie
    Command::new(&file).args(["/P", "/UPDATE", "/R"]).spawn().map(drop).map_err(|e| e.to_string())
}

/// Tylko do przodu: własnych zmian w kodzie nie nadpisze, zamiast tego zwróci błąd.
pub fn apply(root: &Path) -> Result<(), String> {
    git(root, &["merge", "--ff-only", "--quiet", "@{u}"]).map(drop)
}

/// Okno z budowaniem czeka, aż ten program się zamknie, bo działającego pliku .exe nie da się podmienić.
pub fn rebuild(root: &Path) -> Result<(), String> {
    let mut command = Command::new("cmd");
    command.args(["/c", "start.bat", "-Wait", &std::process::id().to_string()]).current_dir(root);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0000_0010); // własne okno: widać postęp i błędy
    command.spawn().map(drop).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_and_takes_news() {
        let base = std::env::temp_dir().join(format!("koordo-update-{}", std::process::id()));
        let (origin, clone) = (base.join("origin"), base.join("clone"));
        std::fs::create_dir_all(&origin).unwrap();
        let commit = |name: &str| {
            std::fs::write(origin.join(name), name).unwrap();
            git(&origin, &["add", "-A"]).unwrap();
            git(&origin, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", name]).unwrap();
        };
        git(&origin, &["init", "-q"]).unwrap();
        commit("pierwszy");
        git(&base, &["clone", "-q", "origin", "clone"]).unwrap();
        assert!(check(&clone, "0").unwrap().news.is_empty());
        commit("nowość");
        assert_eq!(check(&clone, "0").unwrap().news, ["nowość"]);
        apply(&clone).unwrap();
        assert!(clone.join("nowość").is_file() && check(&clone, "0").unwrap().news.is_empty());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn reads_the_release_and_compares_versions() {
        let ok = r#"{"tag_name":"v0.0.34","assets":[{"browser_download_url":"https://github.com/Mil0s7/koordo/releases/download/v0.0.34/koordo_0.0.34_x64-setup.exe"}]}"#;
        assert!(pick(ok).is_none(), "missing digest");
        let valid = ok.replace("\"browser_download_url\"", &format!(r#""digest":"sha256:{}","browser_download_url""#, "a".repeat(64)));
        assert_eq!(pick(&valid).map(|r| r.0).as_deref(), Some("0.0.34"));
        assert!(pick(&valid.replace("sha256:", "md5:")).is_none());
        assert!(pick(&valid.replace("/v0.0.34/", "/v0.0.31/")).is_none());
        // plik spoza tego repozytorium nie zostanie uruchomiony
        assert!(pick(r#"{"tag_name":"v1","assets":[{"browser_download_url":"https://example.com/x-setup.exe"}]}"#).is_none());
        assert!(newer("0.0.34", "0.0.33") && newer("0.1.0", "0.0.99") && !newer("0.0.33", "0.0.33") && !newer("0.0.9", "0.0.10"));
    }

    #[test]
    fn checks_installer_bytes() {
        let file = std::env::temp_dir().join(format!("koordo-digest-{}", std::process::id()));
        std::fs::write(&file, "abc").unwrap();
        let digest = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert!(matches_digest(&file, digest));
        std::fs::write(&file, "abd").unwrap();
        assert!(!matches_digest(&file, digest));
        std::fs::remove_file(file).unwrap();
    }

    /// Wymaga sieci: `cargo test -- --ignored reads_the_live_release`
    #[test]
    #[ignore]
    fn reads_the_live_release() {
        assert!(latest().is_ok_and(|(tag, url, _)| !tag.is_empty() && url.ends_with("-setup.exe")));
    }
}
