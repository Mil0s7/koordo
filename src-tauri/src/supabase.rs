//! Supabase przez `supabase` CLI. Logowanie i zakładanie projektu uruchamia program po Twoim kliknięciu, nigdy agent.

use crate::engine::{hidden, tr};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{hash_map::RandomState, HashMap};
use std::hash::{BuildHasher, Hasher};
use std::io::Write;
use std::path::Path;
use std::process::Stdio;

/// Folder projektu → wybrany projekt Supabase, obok koordo.json.
const LINKS: &str = "supabase.json";

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Project {
    pub id: String,
    pub name: String,
}

/// Wywołanie `supabase` (a bez niego `npx supabase`). Dane poufne idą przez stdin, nie przez argumenty.
fn cli(args: &[&str], stdin: &str) -> Result<String, String> {
    let installed = hidden("supabase").arg("--version").output().is_ok();
    let mut command = if installed {
        hidden("supabase")
    } else {
        let mut npx = hidden(if cfg!(windows) { "npx.cmd" } else { "npx" });
        npx.args(["--yes", "supabase"]);
        npx
    };
    // z folderu tymczasowego: CLI zostawia po sobie `supabase/.temp`, a to nie ma trafić do folderów projektów
    let mut child = command.current_dir(std::env::temp_dir()).args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    if let Some(mut pipe) = child.stdin.take() {
        let _ = pipe.write_all(stdin.as_bytes());
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if out.status.success() {
        return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
    }
    let err = String::from_utf8_lossy(&out.stderr);
    let lines: Vec<&str> = err.lines().filter(|l| !l.trim().is_empty() && !l.contains("new version of Supabase CLI") && !l.starts_with("We recommend updating")).collect();
    Err(lines.join("\n"))
}

fn parse(list: &str) -> Vec<Project> {
    let all: Vec<Value> = serde_json::from_str(list).unwrap_or_default();
    all.iter().filter_map(|p| Some(Project { id: p["ref"].as_str()?.to_string(), name: p["name"].as_str()?.to_string() })).collect()
}

/// `None`: nie zalogowano (albo brak sieci). Lista jest pusta, gdy konto nie ma jeszcze projektów.
pub fn projects() -> Option<Vec<Project>> {
    cli(&["projects", "list", "-o", "json"], "").ok().map(|list| parse(&list))
}

/// Token z dashboard/account/tokens; `supabase login` czyta go ze stdin.
pub fn login(token: &str) -> Result<(), String> {
    let token = token.trim();
    if !token.starts_with("sbp_") || !token.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err(tr("That is not a Supabase access token (it starts with sbp_).", "To nie jest token dostępu Supabase (zaczyna się od sbp_).", "Ese no es un token de acceso de Supabase (empieza por sbp_).").into());
    }
    cli(&["login", "--no-browser"], token).map(drop)
}

fn links() -> HashMap<String, Project> {
    std::fs::read_to_string(LINKS).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

/// Czy projekt jest przygotowany pod Supabase: pakiet, folder `supabase` albo zmienna w `.env*`. Z plików `.env` czytamy tylko nazwy.
pub fn prepared(folder: &Path) -> bool {
    let package = std::fs::read_to_string(folder.join("package.json")).is_ok_and(|text| text.contains("\"@supabase/"));
    let env = std::fs::read_dir(folder).into_iter().flatten().flatten().any(|entry| {
        let file = entry.file_name().to_string_lossy().into_owned();
        file.starts_with(".env") && std::fs::read_to_string(entry.path()).is_ok_and(|text| text.lines().any(|l| l.split('=').next().is_some_and(|name| name.to_ascii_uppercase().contains("SUPABASE"))))
    });
    package || env || folder.join("supabase/config.toml").is_file()
}

pub fn linked(folder: &Path) -> Option<Project> {
    links().remove(folder.to_string_lossy().as_ref())
}

/// Zapamiętuje projekt tylko z listy konta, więc do pliku nie trafi nic wpisanego z ręki.
pub fn connect(folder: &Path, id: &str) -> Result<Project, String> {
    let project = projects().and_then(|all| all.into_iter().find(|p| p.id == id)).ok_or_else(|| tr("No such project on this account.", "Takiego projektu nie ma na tym koncie.", "No existe ese proyecto en esta cuenta.").to_string())?;
    let mut all = links();
    all.insert(folder.to_string_lossy().into_owned(), project.clone());
    std::fs::write(LINKS, serde_json::to_string_pretty(&all).unwrap_or_default()).map_err(|e| e.to_string())?;
    Ok(project)
}

/// Token zalogowanego CLI z Menedżera poświadczeń Windows. Czytany przy starcie agenta, tylko dla serwera MCP; nigdzie go nie zapisujemy.
pub fn token() -> Option<String> {
    // ponytail: PowerShell przy każdym starcie agenta (ok. pół sekundy); zapamiętać, gdyby przeszkadzało
    const SCRIPT: &str = r#"
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public class Cred {
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredRead(string t, int type, int f, out IntPtr p);
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct C { public int Flags, Type; public string Target, Comment; public long Written; public int Size; public IntPtr Blob; public int Persist, Count; public IntPtr Attrs; public string Alias, User; }
  public static string Hex() { IntPtr p; if (!CredRead("Supabase CLI:supabase", 1, 0, out p)) return ""; C c = (C)Marshal.PtrToStructure(p, typeof(C)); byte[] b = new byte[c.Size]; Marshal.Copy(c.Blob, b, 0, c.Size); return BitConverter.ToString(b).Replace("-", ""); }
}
"@
[Cred]::Hex()
"#;
    let file = std::env::temp_dir().join("koordo-cred.ps1");
    std::fs::write(&file, SCRIPT).ok()?;
    let out = hidden("powershell").args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"]).arg(&file).output().ok()?;
    let _ = std::fs::remove_file(&file);
    let hex = String::from_utf8_lossy(&out.stdout);
    let bytes: Vec<u8> = (0..hex.trim().len() / 2).filter_map(|i| u8::from_str_radix(&hex.trim()[i * 2..i * 2 + 2], 16).ok()).collect();
    find_token(&bytes)
}

/// Token `sbp_…` w zawartości wpisu, zapisanej jako UTF-16 (Windows) albo UTF-8.
fn find_token(bytes: &[u8]) -> Option<String> {
    let wide: Vec<u16> = bytes.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    [String::from_utf16_lossy(&wide), String::from_utf8_lossy(bytes).into_owned()].iter().find_map(|text| {
        let start = text.find("sbp_")?;
        Some(text[start..].chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_').collect())
    })
}

/// Hasło bazy: nowe, losowe i nigdzie nie zapisane; w panelu Supabase można je zresetować.
fn password() -> String {
    (0..3).map(|_| format!("{:016x}", RandomState::new().build_hasher().finish())).collect()
}

/// Zakłada nowy projekt w pierwszej organizacji konta (Frankfurt) i od razu go wybiera.
pub fn create(folder: &Path, name: &str) -> Result<Project, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control) {
        return Err(tr("Give the project a name of up to 60 characters.", "Podaj nazwę projektu do 60 znaków.", "Da al proyecto un nombre de hasta 60 caracteres.").into());
    }
    let orgs: Vec<Value> = serde_json::from_str(&cli(&["orgs", "list", "-o", "json"], "")?).unwrap_or_default();
    let org = orgs.first().and_then(|o| o["id"].as_str()).ok_or_else(|| tr("The account has no organization.", "Konto nie ma organizacji.", "La cuenta no tiene ninguna organización.").to_string())?;
    let made = cli(&["projects", "create", name, "--org-id", org, "--region", "eu-central-1", "--db-password", &password(), "-o", "json"], "")?;
    let id = serde_json::from_str::<Value>(&made).ok().and_then(|v| v["ref"].as_str().or(v["id"].as_str()).map(str::to_string)).ok_or(made)?;
    connect(folder, &id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_projects_and_rejects_bad_tokens() {
        let list = r#"[{"ref":"abc","name":"Shop","status":"ACTIVE"},{"name":"no ref"}]"#;
        assert_eq!(parse(list), [Project { id: "abc".into(), name: "Shop".into() }]);
        assert!(parse("not json").is_empty());
        assert!(login("hello").is_err());
        assert!(login("sbp_x\"; calc").is_err());
        assert_eq!(password().len(), 48);
    }

    #[test]
    fn finds_the_token_in_both_encodings() {
        let wide: Vec<u8> = "sbp_abc123".encode_utf16().flat_map(u16::to_le_bytes).collect();
        assert_eq!(find_token(&wide).as_deref(), Some("sbp_abc123"));
        assert_eq!(find_token(b"x sbp_abc123 y").as_deref(), Some("sbp_abc123"));
        assert_eq!(find_token(b"nothing"), None);
    }

    /// Wymaga zalogowanego CLI: `cargo test -- --ignored reads_the_cli_token`
    #[test]
    #[ignore]
    fn reads_the_cli_token() {
        assert!(token().is_some_and(|t| t.starts_with("sbp_") && t.len() > 20));
    }

    #[test]
    fn detects_a_prepared_project() {
        let dir = std::env::temp_dir().join(format!("koordo-sb-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!prepared(&dir));
        std::fs::write(dir.join(".env.local.example"), "# komentarz
NEXT_PUBLIC_SUPABASE_URL=
").unwrap();
        assert!(prepared(&dir));
        std::fs::remove_file(dir.join(".env.local.example")).unwrap();
        std::fs::write(dir.join("package.json"), r#"{"dependencies":{"@supabase/supabase-js":"^2"}}"#).unwrap();
        assert!(prepared(&dir));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
