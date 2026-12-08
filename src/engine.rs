//! Role i uruchamianie agentów (Claude Code, Codex, OpenCode) w tle. Nie wie nic o oknie.

use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Tool {
    Claude,
    Codex,
    OpenCode,
}

impl Tool {
    pub const ALL: [Tool; 3] = [Tool::Claude, Tool::Codex, Tool::OpenCode];

    pub fn name(self) -> &'static str {
        match self {
            Tool::Claude => "claude",
            Tool::Codex => "codex",
            Tool::OpenCode => "opencode",
        }
    }

    /// Pusty wysiłek oznacza domyślny dla narzędzia.
    pub fn efforts(self) -> &'static [&'static str] {
        match self {
            Tool::Claude => &["", "low", "medium", "high", "xhigh", "max"],
            _ => &["", "low", "medium", "high", "xhigh"],
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Role {
    pub name: String,
    pub tool: Tool,
    /// pusty = domyślny model narzędzia
    pub model: String,
    pub effort: String,
    pub instructions: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Config {
    pub folder: PathBuf,
    pub roles: Vec<Role>,
}

fn default_role() -> Role {
    Role {
        name: "Koordynator".into(),
        tool: Tool::Claude,
        model: "sonnet".into(),
        effort: "medium".into(),
        instructions: "Jesteś doświadczonym programistą i koordynatorem projektu. Proponuj konkretne \
pomysły, drobiazgi rozstrzygaj sam i mów, co wybrałeś, a o duże decyzje pytaj po jednej."
            .into(),
    }
}

impl Config {
    /// Brak pliku to ustawienia domyślne; zepsuty plik to błąd (nie zgadujemy i nie nadpisujemy).
    pub fn parse(json: Option<&str>) -> Result<Self, String> {
        let v: Value = match json {
            Some(text) => serde_json::from_str(text).map_err(|e| format!("mysl.json: {e}"))?,
            None => Value::Null,
        };
        let get = |v: &Value| v.as_str().unwrap_or_default().to_string();
        let mut roles = Vec::new();
        for r in v["role"].as_array().into_iter().flatten() {
            let tool = Tool::ALL
                .into_iter()
                .find(|t| r["narzedzie"] == t.name())
                .ok_or_else(|| format!("mysl.json: nieznane narzędzie {}", r["narzedzie"]))?;
            roles.push(Role {
                name: get(&r["nazwa"]),
                tool,
                model: get(&r["model"]),
                effort: get(&r["effort"]),
                instructions: get(&r["instrukcja"]),
            });
        }
        if roles.is_empty() {
            roles.push(default_role());
        }
        check(&roles)?;
        let folder = v["folder"].as_str().unwrap_or(".").into();
        Ok(Self { folder, roles })
    }

    pub fn to_json(&self) -> String {
        let roles: Vec<Value> = self
            .roles
            .iter()
            .map(|r| {
                json!({ "nazwa": r.name, "narzedzie": r.tool.name(), "model": r.model,
                        "effort": r.effort, "instrukcja": r.instructions })
            })
            .collect();
        let v = json!({ "folder": self.folder.to_string_lossy(), "role": roles });
        serde_json::to_string_pretty(&v).expect("Value zawsze da się zapisać")
    }

    /// Zapis przez plik tymczasowy, żeby przerwany zapis nie zostawił połowy ustawień.
    pub fn save(&self, path: &Path) -> Result<(), String> {
        check(&self.roles)?;
        let tmp = path.with_extension("tmp");
        std::fs::write(&tmp, self.to_json())
            .and_then(|()| std::fs::rename(&tmp, path))
            .map_err(|e| format!("Nie udało się zapisać {}: {e}", path.display()))
    }
}

/// Nazwa jest kluczem roli w oknie, więc musi być niepusta i niepowtarzalna.
pub fn check(roles: &[Role]) -> Result<(), String> {
    if roles.is_empty() {
        return Err("Musi zostać przynajmniej jedna rola.".into());
    }
    for (i, role) in roles.iter().enumerate() {
        if role.name.trim().is_empty() {
            return Err("Każda rola musi mieć nazwę.".into());
        }
        if roles[..i].iter().any(|r| r.name == role.name) {
            return Err(format!("Dwie role nazywają się „{}”.", role.name));
        }
    }
    Ok(())
}

#[derive(Debug, PartialEq)]
pub enum Event {
    Session(String),
    Text(String),
    /// co agent właśnie robi
    Activity(String),
    Error(String),
    Done,
}

/// Jedna linia strumienia JSON danego narzędzia.
fn parse(tool: Tool, line: &str) -> Vec<Event> {
    let Ok(v) = serde_json::from_str::<Value>(line) else { return vec![] };
    let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
    let error = |v: &Value| vec![Event::Error(v.as_str().unwrap_or("nieznany błąd").into())];
    let kind = v["type"].as_str().unwrap_or_default();
    match (tool, kind) {
        (Tool::Claude, "system") if v["subtype"] == "init" => vec![Event::Session(text(&v["session_id"]))],
        (Tool::Claude, "assistant") => v["message"]["content"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|block| match block["type"].as_str() {
                Some("text") => Some(Event::Text(text(&block["text"]))),
                Some("tool_use") => Some(Event::Activity(format!("używa: {}", text(&block["name"])))),
                _ => None,
            })
            .collect(),
        (Tool::Claude, "result") if v["is_error"] == true => {
            error(if v["result"].is_string() { &v["result"] } else { &v["subtype"] })
        }
        (Tool::Codex, "thread.started") => vec![Event::Session(text(&v["thread_id"]))],
        (Tool::Codex, "item.completed") if v["item"]["type"] == "agent_message" => {
            vec![Event::Text(text(&v["item"]["text"]))]
        }
        (Tool::Codex, "item.started") => vec![Event::Activity(format!("używa: {}", text(&v["item"]["type"])))],
        (Tool::Codex, "turn.failed") => error(&v["error"]["message"]),
        (Tool::OpenCode, "step_start") => vec![Event::Session(text(&v["sessionID"]))],
        (Tool::OpenCode, "text") => vec![Event::Text(text(&v["part"]["text"]))],
        (Tool::OpenCode, "tool_use") => vec![Event::Activity(format!("używa: {}", text(&v["part"]["tool"])))],
        (Tool::OpenCode, "error") => error(&v["error"]["message"]),
        _ => vec![],
    }
}

/// Pełna ścieżka do .exe. OpenCode z npm to skrypt .cmd, więc sięgamy do jego .exe,
/// żeby argumenty nie przechodziły przez cmd.exe.
fn program(tool: Tool) -> PathBuf {
    let exe = format!("{}.exe", tool.name());
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path)
        .flat_map(|dir| [dir.join(&exe), dir.join("node_modules/@opencode/cli/bin").join(&exe)])
        .find(|candidate| candidate.is_file())
        .unwrap_or_else(|| tool.name().into())
}

fn command(tool: Tool) -> Command {
    let mut command = Command::new(program(tool));
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // bez okna konsoli
    command
}

/// Modele do podpowiedzi. OpenCode i Codex pytane na miejscu; woła się to w tle, bo trwa.
pub fn models(tool: Tool) -> Vec<String> {
    match tool {
        Tool::Claude => ["fable", "opus", "sonnet", "haiku"].map(String::from).to_vec(),
        Tool::Codex => {
            let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"));
            let cache = home.and_then(|h| std::fs::read_to_string(Path::new(&h).join(".codex/models_cache.json")).ok());
            let v: Value = cache.and_then(|c| serde_json::from_str(&c).ok()).unwrap_or_default();
            let list = v["models"].as_array().into_iter().flatten();
            list.filter_map(|m| m["slug"].as_str().map(String::from)).collect()
        }
        Tool::OpenCode => {
            let output = command(tool).args(["models", "--standalone"]).stdin(Stdio::null()).output();
            let text = output.map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
            let mut list: Vec<String> =
                text.lines().map(str::trim).filter(|l| l.contains('/') && !l.contains(' ')).map(String::from).collect();
            list.sort_by_key(|m| !m.starts_with("opencode-go/"));
            list
        }
    }
}

/// Działający agent. Upuszczenie zatrzymuje proces.
pub struct Run {
    pub events: Receiver<Event>,
    child: Arc<Mutex<Child>>,
}

impl Drop for Run {
    fn drop(&mut self) {
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
        }
    }
}

/// Argumenty wywołania. Na tym etapie każde narzędzie działa tylko do odczytu.
fn args(role: &Role, system: &str, session: Option<&str>) -> Vec<String> {
    let mut args: Vec<String> = Vec::new();
    let mut add = |list: &[&str]| args.extend(list.iter().map(|s| s.to_string()));
    let (model, effort) = (role.model.trim(), role.effort.as_str());
    match role.tool {
        Tool::Claude => {
            add(&["-p", "--output-format", "stream-json", "--verbose"]);
            add(&["--tools", "Read,Glob,Grep", "--strict-mcp-config", "--append-system-prompt", system]);
            if !model.is_empty() {
                add(&["--model", model]);
            }
            if !effort.is_empty() {
                add(&["--effort", effort]);
            }
            if let Some(id) = session {
                add(&["--resume", id]);
            }
        }
        Tool::Codex => {
            add(&["exec", "--json", "-s", "read-only", "--skip-git-repo-check"]);
            if !model.is_empty() {
                add(&["-m", model]);
            }
            if !effort.is_empty() {
                add(&["-c", &format!("model_reasoning_effort=\"{effort}\"")]);
            }
            if let Some(id) = session {
                add(&["resume", id]);
            }
            add(&["-"]);
        }
        Tool::OpenCode => {
            add(&["run", "--standalone", "--format", "json", "--agent", "plan"]);
            // wysiłek w OpenCode to wariant modelu, więc wymaga wybranego modelu
            if !model.is_empty() {
                let variant = if effort.is_empty() { String::new() } else { format!("#{effort}") };
                add(&["-m", &format!("{model}{variant}")]);
            }
            if let Some(id) = session {
                add(&["--session", id]);
            }
        }
    }
    args
}

/// `wake` jest wołane po każdym zdarzeniu, żeby okno się przerysowało.
pub fn start(
    folder: &Path,
    role: &Role,
    prompt: &str,
    session: Option<&str>,
    wake: impl Fn() + Send + 'static,
) -> Result<Run, String> {
    let tool = role.tool;
    let system = format!(
        "Twoja rola: {}. {}\nRozmawiasz po polsku w czacie, który nie renderuje markdowna, więc pisz \
zwykłym tekstem. Na tym etapie możesz tylko czytać pliki projektu.",
        role.name, role.instructions
    );
    // Claude ma osobny parametr na instrukcję; pozostałym dokładamy ją do pierwszej wiadomości.
    let prompt = match (tool, session) {
        (Tool::Claude, _) | (_, Some(_)) => prompt.to_string(),
        _ => format!("{system}\n\n{prompt}"),
    };
    let mut child = command(tool)
        .args(args(role, &system, session))
        .current_dir(folder)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Nie udało się uruchomić {}: {e}", tool.name()))?;
    // Prompt idzie przez stdin, żeby Windows nie psuł cudzysłowów i długich tekstów.
    let mut stdin = child.stdin.take().expect("stdin jest potokiem");
    let stdout = child.stdout.take().expect("stdout jest potokiem");
    let mut stderr = child.stderr.take().expect("stderr jest potokiem");
    let child = Arc::new(Mutex::new(child));
    let (tx, events) = channel();
    std::thread::spawn(move || {
        let _ = stdin.write_all(prompt.as_bytes());
    });
    let errors = std::thread::spawn(move || {
        let mut text = String::new();
        let _ = stderr.read_to_string(&mut text);
        text
    });
    let waiting = child.clone();
    std::thread::spawn(move || {
        let (mut failed, mut session_sent) = (false, false);
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            for event in parse(tool, &line) {
                // OpenCode powtarza identyfikator sesji w każdym kroku
                if matches!(event, Event::Session(_)) && std::mem::replace(&mut session_sent, true) {
                    continue;
                }
                failed |= matches!(event, Event::Error(_));
                let _ = tx.send(event);
                wake();
            }
        }
        // stdout zamknięty, więc proces kończy pracę
        let status = waiting.lock().ok().and_then(|mut c| c.wait().ok());
        let text = errors.join().unwrap_or_default();
        if !failed && !status.is_some_and(|s| s.success()) {
            let _ = tx.send(Event::Error(format!("{} zakończył się błędem. {}", tool.name(), text.trim())));
        }
        let _ = tx.send(Event::Done);
        wake();
    });
    Ok(Run { events, child })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parsing() {
        use Event::*;
        let one = |tool, line| parse(tool, line);
        assert_eq!(one(Tool::Claude, r#"{"type":"system","subtype":"init","session_id":"a1"}"#), [Session("a1".into())]);
        let reply = r#"{"type":"assistant","message":{"content":[{"type":"text","text":"hej"},{"type":"tool_use","name":"Grep"}]}}"#;
        assert_eq!(one(Tool::Claude, reply), [Text("hej".into()), Activity("używa: Grep".into())]);
        assert_eq!(one(Tool::Claude, r#"{"type":"result","is_error":true,"result":"limit"}"#), [Error("limit".into())]);
        assert_eq!(one(Tool::Codex, r#"{"type":"thread.started","thread_id":"t1"}"#), [Session("t1".into())]);
        let item = r#"{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}"#;
        assert_eq!(one(Tool::Codex, item), [Text("OK".into())]);
        let text = r#"{"type":"text","sessionID":"s","part":{"text":"OK"}}"#;
        assert_eq!(one(Tool::OpenCode, text), [Text("OK".into())]);
        let failed = r#"{"type":"error","error":{"message":"region"}}"#;
        assert_eq!(one(Tool::OpenCode, failed), [Error("region".into())]);
        assert!(one(Tool::Codex, "nie json").is_empty());
    }

    #[test]
    fn config_round_trip() {
        let mut config = Config::parse(None).unwrap();
        config.roles.push(Role { name: "Tester".into(), tool: Tool::Codex, model: "m".into(), effort: String::new(), instructions: "a\n\"b\"".into() });
        assert_eq!(Config::parse(Some(&config.to_json())).unwrap(), config);
        config.roles[1].name = "Koordynator".into();
        assert!(check(&config.roles).is_err(), "powtórzona nazwa");
        assert!(Config::parse(Some("{zle")).is_err());
        assert!(Config::parse(Some(r#"{"role":[{"nazwa":"a","narzedzie":"vim"}]}"#)).is_err());
    }

    /// Prawdziwe wywołania (zużywają trochę limitu): `cargo test -- --ignored`
    #[test]
    #[ignore]
    fn live_every_tool_remembers_session() {
        for (tool, model) in [
            (Tool::Claude, "haiku"),
            (Tool::Codex, "gpt-6-luna"),
            (Tool::OpenCode, "opencode-go/deepseek-v4.1-flash"),
        ] {
            let role = Role { name: "Test".into(), tool, model: model.into(), effort: "low".into(), instructions: String::new() };
            let ask = |prompt: &str, session: Option<&str>| {
                let run = start(Path::new("."), &role, prompt, session, || {}).unwrap();
                let (mut text, mut id) = (String::new(), String::new());
                for event in run.events.iter() {
                    match event {
                        Event::Text(t) => text += &t,
                        Event::Session(s) => id = s,
                        Event::Error(e) => panic!("{tool:?}: {e}"),
                        Event::Done => break,
                        Event::Activity(_) => {}
                    }
                }
                (text, id)
            };
            let (_, id) = ask("Zapamiętaj słowo: \"żuraw\". Napisz tylko OK.", None);
            let (text, _) = ask("Jakie słowo kazałem zapamiętać?", Some(&id));
            assert!(text.to_lowercase().contains("żuraw"), "{tool:?}: {text}");
        }
    }
}
