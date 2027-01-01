//! Kolejne konta tego samego agenta. Claude Code i Codex trzymają logowanie w jednym folderze i dają go wskazać
//! zmienną, więc jeden folder to jedno konto. Pierwsze konto to własny folder programu, tego Koordo nie rusza.
//! Antigravity trzyma token w pęku kluczy systemu, a Cursor w wspólnym folderze aplikacji, więc mają po jednym koncie.

use crate::engine::{self, home, tr, Tool};
use crate::signin;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

/// Ile kont może mieć jeden agent, razem z pierwszym.
pub const MAX: usize = 3;

struct Layout {
    env: &'static str,
    own: &'static str,
    /// foldery wspólne dla wszystkich kont; pierwszy to rozmowy, więc po zmianie konta agent pracuje dalej od tego samego miejsca
    shared: &'static [&'static str],
    /// ustawienia kopiowane przy każdym wyborze konta
    copied: &'static [&'static str],
    logout: &'static [&'static str],
}

fn layout(tool: Tool) -> Option<Layout> {
    match tool {
        Tool::Claude => Some(Layout { env: "CLAUDE_CONFIG_DIR", own: ".claude", shared: &["projects", "skills", "plugins", "agents", "commands"], copied: &["settings.json", "CLAUDE.md"], logout: &["auth", "logout"] }),
        Tool::Codex => Some(Layout { env: "CODEX_HOME", own: ".codex", shared: &["sessions", "skills", "prompts", "rules"], copied: &["config.toml", "AGENTS.md"], logout: &["logout"] }),
        _ => None,
    }
}

fn root() -> PathBuf {
    home(".local/share/koordo/accounts")
}

fn folder(tool: Tool, slot: usize) -> PathBuf {
    match layout(tool) {
        Some(layout) if slot < 2 => home(layout.own),
        _ => root().join(format!("{}-{slot}", tool.name())),
    }
}

fn read(path: &Path) -> Value {
    std::fs::read_to_string(path).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

/// Które konto jest w użyciu (`claude`, `codex`) i ostatni pomiar limitów Codeksa sprzed zmiany konta (`codexSeen`).
fn chosen() -> Value {
    let chosen = read(&root().join("active.json"));
    if chosen.is_object() { chosen } else { json!({}) }
}

pub fn active(tool: Tool) -> usize {
    let slot = chosen()[tool.name()].as_u64().unwrap_or(1) as usize;
    if layout(tool).is_some() && (2..=MAX).contains(&slot) && folder(tool, slot).is_dir() { slot } else { 1 }
}

/// Plik z folderu konta, które jest w użyciu.
pub fn file(tool: Tool, name: &str) -> PathBuf {
    folder(tool, active(tool)).join(name)
}

pub fn codex_seen() -> String {
    chosen()["codexSeen"].as_str().unwrap_or_default().to_string()
}

/// Uruchamia program na wskazanym koncie; pierwsze nie potrzebuje zmiennej.
pub fn apply(command: &mut Command, tool: Tool, slot: usize) {
    if let (Some(layout), true) = (layout(tool), slot > 1) {
        command.env(layout.env, folder(tool, slot));
    }
}

#[derive(Debug, PartialEq)]
struct Who {
    email: Option<String>,
    /// ten sam e-mail może mieć kilka organizacji, a każda to osobne konto
    org: Option<String>,
}

/// `None`: niezalogowany. `config` to `.claude.json`; pierwsze konto ma go obok folderu, kolejne w środku.
fn claude(dir: &Path, config: &Path) -> Option<Who> {
    let text = |v: &Value| v.as_str().map(String::from);
    let login = &read(config)["oauthAccount"];
    let email = text(&login["emailAddress"]);
    (email.is_some() || dir.join(".credentials.json").is_file()).then(|| Who { email, org: text(&login["organizationUuid"]) })
}

/// Treść tokenu tożsamości Codexa; bierzemy z niej tylko e-mail i plan.
fn codex_claims(auth: &Value) -> Value {
    let body = auth["tokens"]["id_token"].as_str().and_then(|jwt| URL_SAFE_NO_PAD.decode(jwt.split('.').nth(1)?.trim_end_matches('=')).ok());
    body.and_then(|body| serde_json::from_slice(&body).ok()).unwrap_or_default()
}

fn codex_plan_in(dir: &Path) -> Option<String> {
    codex_claims(&read(&dir.join("auth.json")))["https://api.openai.com/auth"]["chatgpt_plan_type"].as_str().map(String::from)
}

/// Plan ChatGPT konta w użyciu, np. „free” albo „plus”. `None` przy kluczu API i bez logowania.
pub fn codex_plan() -> Option<String> {
    codex_plan_in(&folder(Tool::Codex, active(Tool::Codex)))
}

fn codex(dir: &Path) -> Option<Who> {
    let auth = read(&dir.join("auth.json"));
    let tokens = &auth["tokens"];
    let claims = codex_claims(&auth);
    (tokens["access_token"].is_string() || auth["OPENAI_API_KEY"].is_string())
        .then(|| Who { email: claims["email"].as_str().map(String::from), org: tokens["account_id"].as_str().map(String::from) })
}

/// Antigravity podaje e-mail tylko w swoim dzienniku; ostatni wpis mówi, kto jest zalogowany.
fn agy_email(log: &str) -> Option<String> {
    let rest = log.rsplit_once("authenticated successfully as ")?.1;
    rest.split_whitespace().next().map(|word| word.trim_end_matches(['.', ',']).to_string()).filter(|word| word.contains('@'))
}

fn agy() -> Option<String> {
    let mut logs: Vec<PathBuf> = std::fs::read_dir(home(".gemini/antigravity-cli/log")).ok()?.flatten().map(|e| e.path()).collect();
    // nazwa pliku to data
    logs.sort();
    logs.iter().rev().take(5).find_map(|path| agy_email(&String::from_utf8_lossy(&std::fs::read(path).ok()?)))
}

fn who(tool: Tool, slot: usize) -> Option<Who> {
    let dir = folder(tool, slot);
    match tool {
        Tool::Claude => claude(&dir, &if slot < 2 { home(".claude.json") } else { dir.join(".claude.json") }),
        Tool::Codex => codex(&dir),
        Tool::Agy => Some(Who { email: agy(), org: None }),
        Tool::Cursor => Some(Who { email: read(&home(".cursor/cli-config.json"))["authInfo"]["email"].as_str().map(String::from), org: None }),
        _ => None,
    }
}

#[derive(Serialize)]
pub struct Login {
    slot: usize,
    email: Option<String>,
    active: bool,
}

#[derive(Serialize)]
pub struct Logins {
    /// 1: ten agent nie obsługuje kolejnych kont
    max: usize,
    logins: Vec<Login>,
}

/// Konta agenta. E-maile idą tylko do okna ustawień, nigdy do podglądu na telefonie.
pub fn list(tool: Tool) -> Logins {
    let max = if layout(tool).is_some() { MAX } else { 1 };
    let active = active(tool);
    let logins = (1..=max).filter_map(|slot| who(tool, slot).map(|who| Login { slot, email: who.email, active: slot == active })).collect();
    Logins { max, logins }
}

#[cfg(windows)]
fn link(target: &Path, path: &Path) -> Result<(), String> {
    // zwykłe dowiązanie wymaga na Windowsie uprawnień administratora, a to nie
    let made = crate::check::output(engine::hidden("cmd").args(["/c", "mklink", "/J"]).arg(path).arg(target), 10).map_err(|e| e.to_string())?;
    if made.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&made.stderr).trim().to_string()) }
}

#[cfg(not(windows))]
fn link(target: &Path, path: &Path) -> Result<(), String> {
    std::os::unix::fs::symlink(target, path).map_err(|e| e.to_string())
}

/// Folder kolejnego konta: wspólne rozmowy i te same ustawienia co na pierwszym.
fn prepare(from: &Path, to: &Path, layout: &Layout) -> Result<(), String> {
    std::fs::create_dir_all(to).map_err(|e| e.to_string())?;
    for (i, name) in layout.shared.iter().enumerate() {
        let (target, path) = (from.join(name), to.join(name));
        if i == 0 {
            std::fs::create_dir_all(&target).map_err(|e| e.to_string())?;
        }
        if target.is_dir() && path.symlink_metadata().is_err() {
            link(&target, &path)?;
        }
    }
    for name in layout.copied.iter().filter(|name| from.join(name).is_file()) {
        std::fs::copy(from.join(name), to.join(name)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn one_account(tool: Tool) -> String {
    format!("{}: {}", tool.title(), tr("this agent supports one account.", "ten agent obsługuje jedno konto.", "este agente admite una sola cuenta."))
}

fn logout(tool: Tool, slot: usize, layout: &Layout) -> Result<(), String> {
    let mut command = engine::command(tool);
    apply(&mut command, tool, slot);
    let _ = crate::check::output(command.args(layout.logout), 30).map_err(|e| e.to_string())?;
    if who(tool, slot).is_none() {
        return Ok(());
    }
    Err(format!("{}: {}", tool.title(), tr("could not sign out of this account.", "nie udało się wylogować tego konta.", "no se pudo cerrar la sesión de esta cuenta.")))
}

/// Logowanie na kolejne konto. Nie przełącza na nie: to robi dopiero Twój wybór.
pub fn add(tool: Tool) -> Result<bool, String> {
    let layout = layout(tool).ok_or_else(|| one_account(tool))?;
    let slot = (2..=MAX).find(|slot| who(tool, *slot).is_none()).ok_or_else(|| {
        format!("{}: {} {MAX}.", tool.title(), tr("the account limit is", "limit kont to", "el límite de cuentas es"))
    })?;
    prepare(&home(layout.own), &folder(tool, slot), &layout)?;
    if !signin::run(tool, Some(slot))? {
        return Ok(false);
    }
    let Some(new) = who(tool, slot) else {
        return Err(format!("{}: {}", tool.title(), tr("sign-in did not finish. Try again.", "logowanie nie doszło do końca. Spróbuj jeszcze raz.", "el inicio de sesión no terminó. Inténtalo de nuevo.")));
    };
    // przeglądarka chętnie sama potwierdza konto, na którym już jest
    if new.email.is_some() && (1..=MAX).any(|other| other != slot && who(tool, other).as_ref() == Some(&new)) {
        logout(tool, slot, &layout)?;
        return Err(format!("{} {}", new.email.unwrap_or_default(), tr("is already added. Switch to another account in the browser and try again.", "jest już dodane. Przełącz się w przeglądarce na inne konto i spróbuj ponownie.", "ya está añadida. Cambia a otra cuenta en el navegador e inténtalo de nuevo.")));
    }
    Ok(true)
}

/// Od następnego zadania agent pracuje na tym koncie; trwające kończą na poprzednim.
pub fn choose(tool: Tool, slot: usize) -> Result<(), String> {
    static WRITING: Mutex<()> = Mutex::new(());
    let layout = layout(tool).ok_or_else(|| one_account(tool))?;
    if slot != 1 && !((2..=MAX).contains(&slot) && who(tool, slot).is_some()) {
        return Err(format!("{}: {}", tool.title(), tr("this account is signed out.", "to konto jest wylogowane.", "esta cuenta no tiene la sesión iniciada.")));
    }
    if slot > 1 {
        prepare(&home(layout.own), &folder(tool, slot), &layout)?;
    }
    let _one = WRITING.lock().map_err(|e| e.to_string())?;
    let mut chosen = chosen();
    chosen[tool.name()] = json!(slot);
    if tool == Tool::Codex {
        chosen["codexSeen"] = json!(engine::codex_newest(&home(".codex/sessions")).map(|(at, _)| at));
    }
    std::fs::create_dir_all(root()).and_then(|()| std::fs::write(root().join("active.json"), chosen.to_string())).map_err(|e| e.to_string())?;
    if tool == Tool::Claude {
        engine::forget_claude_usage();
    }
    Ok(())
}

/// Wylogowuje dodane konto. Pierwszego nie: korzysta z niego też sam program poza Koordo.
pub fn remove(tool: Tool, slot: usize) -> Result<(), String> {
    let layout = layout(tool).ok_or_else(|| one_account(tool))?;
    if !(2..=MAX).contains(&slot) {
        return Err(one_account(tool));
    }
    if active(tool) == slot {
        choose(tool, 1)?;
    }
    logout(tool, slot, &layout)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("koordo-accounts-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn reads_who_is_signed_in() {
        let dir = temp("who");
        let config = dir.join(".claude.json");
        assert_eq!((claude(&dir, &config), codex(&dir)), (None, None));

        std::fs::write(&config, r#"{"oauthAccount":{"emailAddress":"a@example.com","organizationUuid":"o"}}"#).unwrap();
        assert_eq!(claude(&dir, &config), Some(Who { email: Some("a@example.com".into()), org: Some("o".into()) }));
        // po wylogowaniu plik zostaje, ale bez konta
        std::fs::write(&config, r#"{"hasCompletedOnboarding":true}"#).unwrap();
        assert_eq!(claude(&dir, &config), None);

        let token = format!("h.{}.s", URL_SAFE_NO_PAD.encode(r#"{"email":"b@example.com","https://api.openai.com/auth":{"chatgpt_plan_type":"free"}}"#));
        std::fs::write(dir.join("auth.json"), json!({"OPENAI_API_KEY": null, "tokens": {"id_token": token, "access_token": "x", "account_id": "c"}}).to_string()).unwrap();
        assert_eq!(codex(&dir), Some(Who { email: Some("b@example.com".into()), org: Some("c".into()) }));
        assert_eq!(codex_plan_in(&dir).as_deref(), Some("free"));
        std::fs::write(dir.join("auth.json"), r#"{"OPENAI_API_KEY":"k"}"#).unwrap();
        assert_eq!(codex(&dir), Some(Who { email: None, org: None }));
        assert_eq!(codex_plan_in(&dir), None);

        assert_eq!(agy_email("x authenticated successfully as old@example.com\ny authenticated successfully as new@example.com\n"), Some("new@example.com".into()));
        assert_eq!(agy_email("nothing here"), None);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn accounts_share_conversations_but_not_sign_in() {
        let dir = temp("share");
        let (from, to) = (dir.join("own"), dir.join("second"));
        std::fs::create_dir_all(from.join("skills")).unwrap();
        std::fs::write(from.join("config.toml"), "a = 1").unwrap();
        std::fs::write(from.join("auth.json"), "{}").unwrap();
        let layout = layout(Tool::Codex).unwrap();
        prepare(&from, &to, &layout).unwrap();
        std::fs::write(from.join("config.toml"), "a = 2").unwrap();
        // ponowny wybór konta odświeża ustawienia i nie potyka się o gotowe dowiązania
        prepare(&from, &to, &layout).unwrap();
        std::fs::write(to.join("sessions/talk.jsonl"), "x").unwrap();
        assert!(from.join("sessions/talk.jsonl").is_file() && to.join("skills").is_dir());
        assert_eq!(std::fs::read_to_string(to.join("config.toml")).unwrap(), "a = 2");
        assert!(!to.join("auth.json").exists() && !to.join("prompts").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn only_added_accounts_change_the_environment() {
        let folder_of = |tool, slot| {
            let mut command = Command::new("x");
            apply(&mut command, tool, slot);
            let env = command.get_envs().next().map(|(name, value)| (name.to_string_lossy().into_owned(), value.unwrap().to_string_lossy().into_owned()));
            env
        };
        assert_eq!((folder_of(Tool::Codex, 1), folder_of(Tool::Agy, 2)), (None, None));
        let (name, value) = folder_of(Tool::Claude, 2).unwrap();
        assert!(name == "CLAUDE_CONFIG_DIR" && value.ends_with("claude-2"));
        assert!(add(Tool::Cursor).is_err() && remove(Tool::Claude, 1).is_err() && choose(Tool::Codex, MAX + 1).is_err());
    }
}
