//! Supabase przez `supabase` CLI. Logowanie i zakładanie projektu uruchamia program po Twoim kliknięciu, nigdy agent.

use crate::engine::{hidden, tr};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::sync::mpsc::{channel, Receiver};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use std::collections::{hash_map::RandomState, HashMap};
use std::hash::{BuildHasher, Hasher};
use std::io::{Read, Write};
use std::path::Path;
use std::process::Stdio;

/// Folder projektu → wybrany projekt Supabase, obok koordo.json.
const LINKS: &str = "supabase.json";

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Project {
    pub id: String,
    pub name: String,
}

/// Wywołanie `supabase` (a bez niego `npx supabase`).
fn cli(args: &[&str]) -> Result<String, String> {
    let installed = crate::check::output(hidden("supabase").arg("--version"), 30).is_ok();
    let mut command = if installed {
        hidden("supabase")
    } else {
        crate::check::fetched(&std::env::temp_dir(), "supabase")?;
        let mut npx = hidden(if cfg!(windows) { "npx.cmd" } else { "npx" });
        npx.args(["--yes", "supabase"]);
        npx
    };
    // z folderu tymczasowego: CLI zostawia po sobie `supabase/.temp`, a to nie ma trafić do folderów projektów
    let out = crate::check::output(command.current_dir(std::env::temp_dir()).args(args), 180).map_err(|e| e.to_string())?;
    if out.status.success() {
        return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
    }
    let err = String::from_utf8_lossy(&out.stderr);
    let lines: Vec<&str> = err.lines().filter(|l| !l.trim().is_empty() && !l.contains("new version of Supabase CLI") && !l.starts_with("We recommend updating")).collect();
    Err(lines.join("\n"))
}

/// Lista z wyjścia CLI: sama tablica, `{"projects": [...]}` (CLI 3 z `--output-format json`) albo JSON między innymi liniami,
/// np. „Cannot find project ref”, które niektóre wersje piszą na stdout.
fn items(text: &str) -> Vec<Value> {
    let found = serde_json::from_str::<Value>(text).ok().or_else(|| {
        text.char_indices().filter(|&(_, c)| c == '[' || c == '{').find_map(|(i, _)| serde_json::Deserializer::from_str(&text[i..]).into_iter::<Value>().next()?.ok())
    });
    match found {
        Some(Value::Array(all)) => all,
        Some(Value::Object(map)) => map.into_values().find_map(|v| match v { Value::Array(all) => Some(all), _ => None }).unwrap_or_default(),
        _ => Vec::new(),
    }
}

fn parse(list: &str) -> Vec<Project> {
    let all = items(list);
    all.iter().filter_map(|p| Some(Project { id: p["ref"].as_str()?.to_string(), name: p["name"].as_str()?.to_string() })).collect()
}

/// `None`: nie zalogowano (albo brak sieci). Lista jest pusta, gdy konto nie ma jeszcze projektów.
pub fn projects() -> Option<Vec<Project>> {
    cli(&["projects", "list", "-o", "json"]).ok().map(|list| parse(&list))
}

/// `supabase login` czekający na kod z przeglądarki.
struct Pending {
    child: Box<dyn Child + Send + Sync>,
    writer: Box<dyn Write + Send>,
    screen: Receiver<String>,
    // zamknięcie terminala kończy CLI, więc trzymamy go do końca logowania
    _master: Box<dyn MasterPty + Send>,
}

static PENDING: Mutex<Option<Pending>> = Mutex::new(None);

pub fn login_cancel() {
    if let Some(mut pending) = PENDING.lock().ok().and_then(|mut held| held.take()) {
        let _ = pending.child.kill();
    }
}

fn failed(screen: &str) -> String {
    let text = tr("The Supabase sign-in did not finish.", "Logowanie do Supabase nie doszło do końca.", "El inicio de sesión en Supabase no terminó.");
    format!("{text}\n{}", screen.trim())
}

/// Adres strony logowania z ekranu CLI; kończy się na spacji albo sekwencji sterującej.
fn link(screen: &str) -> Option<String> {
    let rest = &screen[screen.find("https://supabase.com/dashboard/cli/login?")?..];
    Some(rest[..rest.find(|c: char| c.is_whitespace() || c.is_control())?].to_string())
}

/// CLI loguje przez przeglądarkę tylko w terminalu, więc dostaje udawany. Zwraca adres strony, na której jest kod.
pub fn login_start() -> Result<String, String> {
    login_cancel();
    // szeroki, żeby długi adres się nie łamał
    let pair = native_pty_system().openpty(PtySize { rows: 50, cols: 1000, pixel_width: 0, pixel_height: 0 }).map_err(|e| e.to_string())?;
    let installed = crate::check::output(hidden("supabase").arg("--version"), 30).is_ok();
    if !installed {
        crate::check::fetched(&std::env::temp_dir(), "supabase")?;
    }
    let mut command = if cfg!(windows) {
        let mut shell = CommandBuilder::new("cmd");
        shell.arg("/C");
        shell
    } else {
        CommandBuilder::new("env")
    };
    command.args(if installed { &["supabase"][..] } else { &["npx", "--yes", "supabase"][..] });
    command.args(["login", "--no-browser"]);
    command.cwd(std::env::temp_dir());
    let child = pair.slave.spawn_command(command).map_err(|e| e.to_string())?;
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let mut writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let (send, screen) = channel();
    std::thread::spawn(move || {
        let mut buffer = [0; 4096];
        while let Ok(read @ 1..) = reader.read(&mut buffer) {
            if send.send(String::from_utf8_lossy(&buffer[..read]).into_owned()).is_err() {
                break;
            }
        }
    });
    let mut seen = String::new();
    let (mut answered, mut entered) = (false, false);
    let until = Instant::now() + Duration::from_secs(120);
    let url = loop {
        let Ok(part) = screen.recv_timeout(until.saturating_duration_since(Instant::now())) else { break None };
        seen.push_str(&part);
        // Windows pyta terminal o pozycję kursora i czeka na odpowiedź
        if !answered && seen.contains("\x1b[6n") {
            answered = writer.write_all(b"\x1b[1;1R").is_ok();
        }
        if !entered && seen.contains("Press Enter") {
            entered = writer.write_all(b"\r").is_ok();
        }
        if let Some(url) = link(&seen) {
            break Some(url);
        }
    };
    let mut pending = Pending { child, writer, screen, _master: pair.master };
    let Some(url) = url else {
        let _ = pending.child.kill();
        return Err(failed(&seen));
    };
    *PENDING.lock().map_err(|e| e.to_string())? = Some(pending);
    Ok(url)
}

/// Kod z przeglądarki, wpisany w karcie.
pub fn login_code(code: &str) -> Result<(), String> {
    let code = code.trim();
    if code.is_empty() || !code.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(tr("That is not the code from the browser.", "To nie jest kod z przeglądarki.", "Ese no es el código del navegador.").into());
    }
    let mut pending = PENDING.lock().map_err(|e| e.to_string())?.take().ok_or_else(|| failed(""))?;
    pending.writer.write_all(format!("{code}\r").as_bytes()).map_err(|e| e.to_string())?;
    let until = Instant::now() + Duration::from_secs(60);
    let mut seen = String::new();
    while Instant::now() < until {
        seen.extend(pending.screen.try_iter());
        if let Some(status) = pending.child.try_wait().map_err(|e| e.to_string())? {
            return status.success().then_some(()).ok_or_else(|| failed(&seen));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let _ = pending.child.kill();
    Err(failed(&seen))
}

/// E-mail konta; gdy nie da się go odczytać, nazwy organizacji (CLI nie podaje loginu ani e-maila).
pub fn account() -> Option<String> {
    if let Some(email) = profile() {
        return Some(email);
    }
    let list = cli(&["orgs", "list", "-o", "json"]).ok()?;
    let all: Vec<Value> = serde_json::from_str(&list).ok()?;
    Some(all.iter().filter_map(|o| o["name"].as_str()).collect::<Vec<_>>().join(", ")).filter(|names| !names.is_empty())
}

/// `/v1/profile` z tokenem, który trzyma CLI. Nagłówek idzie przez stdin, żeby nie było go widać na liście procesów.
fn profile() -> Option<String> {
    let token = token().filter(|t| t.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))?;
    let mut child = hidden("curl")
        .args(["-sf", "--max-time", "10", "-A", "Koordo", "-K", "-", "https://api.supabase.com/v1/profile"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    child.stdin.take()?.write_all(format!("header = \"Authorization: Bearer {token}\"\n").as_bytes()).ok()?;
    email(&String::from_utf8_lossy(&child.wait_with_output().ok()?.stdout))
}

fn email(profile: &str) -> Option<String> {
    let v: Value = serde_json::from_str(profile).ok()?;
    v["primary_email"].as_str().or_else(|| v["username"].as_str()).filter(|name| !name.is_empty()).map(String::from)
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
    links().remove(&crate::worktree::key(folder))
}

/// Zapamiętuje projekt tylko z listy konta, więc do pliku nie trafi nic wpisanego z ręki.
pub fn connect(folder: &Path, id: &str) -> Result<Project, String> {
    let project = projects().and_then(|all| all.into_iter().find(|p| p.id == id)).ok_or_else(|| tr("No such project on this account.", "Takiego projektu nie ma na tym koncie.", "No existe ese proyecto en esta cuenta.").to_string())?;
    keep(folder, project)
}

/// Zapisuje wybrany projekt dla tego folderu.
fn keep(folder: &Path, project: Project) -> Result<Project, String> {
    let mut all = links();
    all.insert(crate::worktree::key(folder), project.clone());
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
    let out = crate::check::output(hidden("powershell").args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"]).arg(&file), 30).ok()?;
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
/// Świeże konto nie ma żadnej organizacji, więc wtedy najpierw zakładamy darmową.
pub fn create(folder: &Path, name: &str) -> Result<Project, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control) {
        return Err(tr("Give the project a name of up to 60 characters.", "Podaj nazwę projektu do 60 znaków.", "Da al proyecto un nombre de hasta 60 caracteres.").into());
    }
    // projekt o tej nazwie już jest (np. poprzednie „Załóż” go założyło): łączymy go zamiast zakładać drugi
    if let Some(project) = projects().and_then(|all| all.into_iter().find(|p| p.name == name)) {
        return keep(folder, project);
    }
    let first = || -> Result<Option<String>, String> {
        let orgs = items(&cli(&["orgs", "list", "-o", "json"])?);
        Ok(orgs.first().and_then(|o| o["id"].as_str()).map(str::to_string))
    };
    let org = match first()? {
        Some(org) => org,
        None => {
            // od CLI 3 bez `--yes` nic nie zakłada, bo program nie działa w terminalu i nie może zapytać
            cli(&["orgs", "create", tr("Personal", "Prywatna", "Personal"), "--yes"])?;
            first()?.ok_or_else(|| tr("Could not create an organization in Supabase.", "Nie udało się założyć organizacji w Supabase.", "No se pudo crear una organización en Supabase.").to_string())?
        }
    };
    let made = cli(&["projects", "create", name, "--org-id", &org, "--region", "eu-central-1", "--db-password", &password(), "-o", "json", "--yes"])?;
    let id = serde_json::from_str::<Value>(&made).ok().and_then(|v| v["ref"].as_str().or(v["id"].as_str()).map(str::to_string)).ok_or(made)?;
    // świeży projekt pojawia się na liście projektów dopiero po chwili, więc nie szukamy go tam
    keep(folder, Project { id, name: name.to_string() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_lists_between_other_lines() {
        let list = r#"[{"ref":"abc","name":"pro1"}]"#;
        for text in [list.to_string(), format!("Cannot find project ref. Have you run supabase link?\n{list}\n"), format!(r#"{{"projects":{list}}}"#)] {
            assert_eq!(parse(&text).first().map(|p| p.id.as_str()), Some("abc"), "{text}");
        }
        assert!(parse("Cannot find project ref.").is_empty());
    }

    #[test]
    fn finds_the_login_link() {
        assert_eq!(link("open \x1b[36mhttps://supabase.com/dashboard/cli/login?session_id=a&public_key=b\x1b[0m\r\n").as_deref(), Some("https://supabase.com/dashboard/cli/login?session_id=a&public_key=b"));
        // urwany w połowie odczytu jeszcze się nie liczy
        assert_eq!(link("https://supabase.com/dashboard/cli/login?session_id=a"), None);
    }

    /// Prawdziwe CLI w udawanym terminalu, bez kończenia logowania: `cargo test -- --ignored live_login_link --nocapture`
    #[test]
    #[ignore]
    fn live_login_link() {
        let url = login_start();
        login_cancel();
        assert!(url.as_deref().is_ok_and(|u| u.contains("session_id=")), "{url:?}");
    }

    #[test]
    fn reads_the_account_from_the_profile() {
        assert_eq!(email(r#"{"gotrue_id":"x","primary_email":"a@b.pl","username":"ala"}"#).as_deref(), Some("a@b.pl"));
        assert_eq!(email(r#"{"primary_email":null,"username":"ala"}"#).as_deref(), Some("ala"));
        assert_eq!(email("not json"), None);
    }

    #[test]
    fn reads_projects() {
        let list = r#"[{"ref":"abc","name":"Shop","status":"ACTIVE"},{"name":"no ref"}]"#;
        assert_eq!(parse(list), [Project { id: "abc".into(), name: "Shop".into() }]);
        assert!(parse("not json").is_empty());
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
