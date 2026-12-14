//! Resend: klucz API wklejasz na karcie, a agenci dostają go dopiero przy starcie, tylko dla serwera MCP Resend.

use crate::engine::tr;
use std::collections::HashMap;
use std::path::Path;

pub const URL: &str = "https://mcp.resend.com/mcp";

/// Folder projektu → klucz API, obok koordo.json (poza projektem, więc nie trafi na GitHuba).
// ponytail: zwykły tekst, jak w plikach logowania innych CLI; magazyn kluczy systemu, gdyby to nie wystarczało
const KEYS: &str = "resend.json";

fn keys() -> HashMap<String, String> {
    std::fs::read_to_string(KEYS).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

pub fn key(folder: &Path) -> Option<String> {
    keys().remove(folder.to_string_lossy().as_ref())
}

fn valid(key: &str) -> bool {
    key.strip_prefix("re_").is_some_and(|rest| !rest.is_empty() && rest.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))
}

/// `None` rozłącza. Kluczy innych projektów nie ruszamy.
pub fn save(folder: &Path, key: Option<&str>) -> Result<(), String> {
    let key = key.map(str::trim);
    if key.is_some_and(|key| !valid(key)) {
        return Err(tr("That is not a Resend API key (it starts with re_).", "To nie jest klucz API Resend (zaczyna się od re_).", "Esa no es una clave de API de Resend (empieza por re_).").into());
    }
    let mut all = keys();
    let folder = folder.to_string_lossy().into_owned();
    match key {
        Some(key) => all.insert(folder, key.into()),
        None => all.remove(&folder),
    };
    std::fs::write(KEYS, serde_json::to_string_pretty(&all).unwrap_or_default()).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    let _ = std::fs::set_permissions(KEYS, std::os::unix::fs::PermissionsExt::from_mode(0o600));
    Ok(())
}

/// Czy projekt wysyła przez Resend: paczka `resend` albo zmienna w `.env*`. Z plików `.env` czytamy tylko nazwy.
pub fn prepared(folder: &Path) -> bool {
    let package = std::fs::read_to_string(folder.join("package.json")).is_ok_and(|text| text.contains("\"resend\""));
    let env = std::fs::read_dir(folder).into_iter().flatten().flatten().any(|entry| {
        entry.file_name().to_string_lossy().starts_with(".env")
            && std::fs::read_to_string(entry.path()).is_ok_and(|text| text.lines().any(|l| l.split('=').next().is_some_and(|name| name.to_ascii_uppercase().contains("RESEND"))))
    });
    package || env
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_bad_keys_and_detects_a_project() {
        assert!(valid("re_Ab1_c2"));
        assert!(!valid("re_") && !valid("sk_abc") && !valid("re_a\"; calc"));
        let dir = std::env::temp_dir().join(format!("koordo-resend-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!prepared(&dir));
        std::fs::write(dir.join(".env.local"), "RESEND_API_KEY=\n").unwrap();
        assert!(prepared(&dir));
        std::fs::remove_file(dir.join(".env.local")).unwrap();
        std::fs::write(dir.join("package.json"), r#"{"dependencies":{"resend":"^6"}}"#).unwrap();
        assert!(prepared(&dir));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
