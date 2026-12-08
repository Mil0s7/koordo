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

    /// Jak agent nazywa się na liście.
    pub fn title(self) -> &'static str {
        match self {
            Tool::Claude => "Claude",
            Tool::Codex => "ChatGPT",
            Tool::OpenCode => "OpenCode",
        }
    }

    /// Poziomy wysiłku dla modelu „domyślnego”, o którym nic nie wiemy.
    pub fn efforts(self) -> &'static [&'static str] {
        match self {
            Tool::Claude => &["low", "medium", "high", "xhigh", "max"],
            Tool::Codex => &["low", "medium", "high", "xhigh"],
            // wariant dokleja się do nazwy modelu, więc bez modelu go nie ma
            Tool::OpenCode => &[],
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Model {
    /// to, co dostaje narzędzie
    pub id: String,
    /// to, co widzisz
    pub label: String,
    /// poziomy wysiłku, które ten model przyjmuje; puste = żadnych
    pub efforts: Vec<String>,
}

/// Rola to grupa na liście: nazwa i instrukcja dla agentów, którzy ją mają.
#[derive(Clone, Debug, PartialEq)]
pub struct Role {
    pub name: String,
    pub instructions: String,
}

/// Członek zespołu: konkretne narzędzie z modelem i (opcjonalnie) rolą.
#[derive(Clone, Debug, PartialEq)]
pub struct Agent {
    pub name: String,
    pub tool: Tool,
    /// pusty = domyślny model narzędzia
    pub model: String,
    pub effort: String,
    /// pusta = bez roli
    pub role: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Config {
    pub folder: PathBuf,
    pub roles: Vec<Role>,
    pub agents: Vec<Agent>,
}

fn default_config() -> Config {
    let role = |name: &str, instructions: &str| Role { name: name.into(), instructions: instructions.into() };
    let agent = |tool: Tool, model: &str, effort: &str, role: &str| Agent {
        name: tool.title().into(),
        tool,
        model: model.into(),
        effort: effort.into(),
        role: role.into(),
    };
    Config {
        folder: ".".into(),
        roles: vec![
            role("Koordynator", "Jesteś doświadczonym programistą i koordynatorem projektu. Proponuj konkretne \
pomysły, drobiazgi rozstrzygaj sam i mów, co wybrałeś, a o duże decyzje pytaj po jednej."),
            role("Programista", "Planujesz i opisujesz implementację: które pliki zmienić i jak."),
            role("Recenzent", "Szukasz błędów i ryzyk w kodzie oraz w planach. Piszesz konkretnie."),
        ],
        agents: vec![
            agent(Tool::Claude, "sonnet", "medium", "Koordynator"),
            agent(Tool::OpenCode, "opencode-go/deepseek-v4.1-flash", "", "Programista"),
            agent(Tool::Codex, "gpt-6.1-sol", "high", "Recenzent"),
        ],
    }
}

/// Ustawienia wszystkich projektów. Brak pliku to jeden projekt (bieżący folder);
/// zepsuty plik to błąd (nie zgadujemy i nie nadpisujemy).
pub fn load(json: Option<&str>) -> Result<Vec<Config>, String> {
    let Some(text) = json else { return Ok(vec![default_config()]) };
    let v: Value = serde_json::from_str(text).map_err(|e| format!("mysl.json: {e}"))?;
    // starszy plik opisywał jeden projekt bez listy
    let list = v["projekty"].as_array().cloned().unwrap_or_else(|| vec![v.clone()]);
    if list.is_empty() {
        return Ok(vec![default_config()]);
    }
    list.iter().map(Config::from_value).collect()
}

/// Zapis przez plik tymczasowy, żeby przerwany zapis nie zostawił połowy ustawień.
pub fn save(projects: &[Config], path: &Path) -> Result<(), String> {
    let v = json!({ "projekty": projects.iter().map(Config::to_value).collect::<Vec<_>>() });
    let text = serde_json::to_string_pretty(&v).expect("Value zawsze da się zapisać");
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, text)
        .and_then(|()| std::fs::rename(&tmp, path))
        .map_err(|e| format!("Nie udało się zapisać {}: {e}", path.display()))
}

impl Config {
    fn from_value(v: &Value) -> Result<Self, String> {
        let get = |v: &Value| v.as_str().unwrap_or_default().to_string();
        let list = |key: &str| v[key].as_array().cloned().unwrap_or_default();
        let roles = list("role")
            .iter()
            .map(|r| Role { name: get(&r["nazwa"]), instructions: get(&r["instrukcja"]) })
            .collect();
        let mut agents = Vec::new();
        for a in list("agenci") {
            let tool = Tool::ALL
                .into_iter()
                .find(|t| a["narzedzie"] == t.name())
                .ok_or_else(|| format!("mysl.json: nieznane narzędzie {}", a["narzedzie"]))?;
            agents.push(Agent {
                name: get(&a["nazwa"]),
                tool,
                model: get(&a["model"]),
                effort: get(&a["effort"]),
                role: get(&a["rola"]),
            });
        }
        let folder = v["folder"].as_str().unwrap_or(".").into();
        let config = Self { folder, roles, agents };
        config.check()?;
        Ok(config)
    }

    /// Nazwy są kluczami w oknie, więc muszą być niepuste i niepowtarzalne.
    pub fn check(&self) -> Result<(), String> {
        let unique = |names: Vec<&str>, what: &str| {
            for (i, name) in names.iter().enumerate() {
                if name.trim().is_empty() {
                    return Err(format!("{what} musi mieć nazwę."));
                }
                if names[..i].contains(name) {
                    return Err(format!("{what} „{name}” już istnieje."));
                }
            }
            Ok(())
        };
        unique(self.roles.iter().map(|r| r.name.as_str()).collect(), "Rola")?;
        unique(self.agents.iter().map(|a| a.name.as_str()).collect(), "Agent")
    }

    fn to_value(&self) -> Value {
        let roles: Vec<Value> =
            self.roles.iter().map(|r| json!({ "nazwa": r.name, "instrukcja": r.instructions })).collect();
        let agents: Vec<Value> = self
            .agents
            .iter()
            .map(|a| {
                json!({ "nazwa": a.name, "narzedzie": a.tool.name(), "model": a.model,
                        "effort": a.effort, "rola": a.role })
            })
            .collect();
        json!({ "folder": self.folder.to_string_lossy(), "role": roles, "agenci": agents })
    }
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

/// Opis kroku agenta po ludzku: co robi i na czym.
fn step(tool: &str, input: &Value) -> Event {
    let verb = match tool.to_lowercase().as_str() {
        "read" => "Czyta",
        "glob" | "list" => "Szuka plików",
        "grep" => "Szuka w kodzie",
        "bash" | "shell" | "command_execution" => "Uruchamia",
        "reasoning" => "Myśli",
        _ => return Event::Activity(format!("Używa: {tool}")),
    };
    let path = ["file_path", "filePath"].iter().find_map(|key| input[*key].as_str());
    // ze ścieżki wystarczy nazwa pliku
    let target = path.and_then(|p| p.rsplit(['/', '\\']).next());
    let target = target.or_else(|| ["pattern", "command", "path"].iter().find_map(|key| input[*key].as_str()));
    Event::Activity(match target {
        Some(target) => format!("{verb}: {}", target.chars().take(70).collect::<String>()),
        None => verb.to_string(),
    })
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
                Some("tool_use") => Some(step(&text(&block["name"]), &block["input"])),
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
        (Tool::Codex, "item.started") if v["item"]["type"] != "agent_message" => {
            vec![step(&text(&v["item"]["type"]), &v["item"])]
        }
        (Tool::Codex, "turn.failed") => error(&v["error"]["message"]),
        (Tool::OpenCode, "step_start") => vec![Event::Session(text(&v["sessionID"]))],
        (Tool::OpenCode, "text") => vec![Event::Text(text(&v["part"]["text"]))],
        (Tool::OpenCode, "tool_use") => vec![step(&text(&v["part"]["tool"]), &v["part"]["state"]["input"])],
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

/// Czy na tym komputerze da się używać narzędzia i jakie ma modele.
pub struct Account {
    pub logged_in: bool,
    pub models: Vec<Model>,
}

/// Trwa kilka sekund (uruchamia narzędzie), więc woła się to w tle.
pub fn account(tool: Tool) -> Account {
    let models = match tool {
        Tool::Claude => claude_models(&ask_claude().unwrap_or_default()),
        Tool::Codex => codex_models(&home_file(".codex/models_cache.json")),
        Tool::OpenCode => {
            let output = command(tool).args(["models", "--standalone"]).stdin(Stdio::null()).output();
            let list = output.map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
            opencode_models(&list, &home_file(".cache/opencode/models.json"))
        }
    };
    let status = |args: &[&str]| command(tool).args(args).stdin(Stdio::null()).output().ok();
    let logged_in = match tool {
        Tool::Claude => status(&["auth", "status"]).is_some_and(|o| {
            serde_json::from_slice::<Value>(&o.stdout).is_ok_and(|v| v["loggedIn"] == true)
        }),
        Tool::Codex => status(&["login", "status"]).is_some_and(|o| o.status.success()),
        // OpenCode wymienia tylko modele dostawców, których ma podłączonych
        Tool::OpenCode => !models.is_empty(),
    };
    Account { logged_in, models }
}

/// Pyta Claude Code o jego listę modeli (zapytanie sterujące, nie zużywa limitu).
fn ask_claude() -> Option<String> {
    let mut child = command(Tool::Claude)
        .args(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"])
        .arg("--strict-mcp-config")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let request = r#"{"type":"control_request","request_id":"modele","request":{"subtype":"initialize"}}"#;
    // zamknięcie stdin po zapisie kończy proces
    child.stdin.take()?.write_all(format!("{request}\n").as_bytes()).ok()?;
    Some(String::from_utf8_lossy(&child.wait_with_output().ok()?.stdout).into_owned())
}

fn strings(v: &Value, key: Option<&str>) -> Vec<String> {
    let list = v.as_array().into_iter().flatten();
    list.filter_map(|item| key.map_or(item, |k| &item[k]).as_str().map(String::from)).collect()
}

fn claude_models(output: &str) -> Vec<Model> {
    let models = output
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .find_map(|v| v["response"]["response"]["models"].as_array().cloned())
        .unwrap_or_default();
    models
        .iter()
        // „default” to to samo, co nasza pozycja „domyślny”
        .filter(|m| m["value"] != "default")
        .filter_map(|m| {
            let id = m["value"].as_str()?.to_string();
            let label = m["displayName"].as_str().unwrap_or(&id).to_string();
            Some(Model { id, label, efforts: strings(&m["supportedEffortLevels"], None) })
        })
        .collect()
}

/// Plik z katalogu domowego; brak pliku to pusty napis.
fn home_file(path: &str) -> String {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"));
    home.and_then(|home| std::fs::read_to_string(Path::new(&home).join(path)).ok()).unwrap_or_default()
}

fn codex_models(cache: &str) -> Vec<Model> {
    let v: Value = serde_json::from_str(cache).unwrap_or_default();
    v["models"]
        .as_array()
        .into_iter()
        .flatten()
        // ukryte to modele wewnętrzne i wycofywane
        .filter(|m| m["visibility"] != "hide")
        .filter_map(|m| {
            let id = m["slug"].as_str()?.to_string();
            let efforts = strings(&m["supported_reasoning_levels"], Some("effort"));
            Some(Model { label: id.clone(), id, efforts })
        })
        .collect()
}

/// `list` to wynik `opencode models`, `cache` to jego plik z opisami modeli (stąd poziomy wysiłku).
fn opencode_models(list: &str, cache: &str) -> Vec<Model> {
    let cache: Value = serde_json::from_str(cache).unwrap_or_default();
    let mut models: Vec<Model> = list
        .lines()
        .map(str::trim)
        .filter(|l| l.contains('/') && !l.contains(' '))
        .map(|id| {
            let (provider, model) = id.split_once('/').unwrap_or_default();
            let options = cache[provider]["models"][model]["reasoning_options"].as_array();
            let effort = options.into_iter().flatten().find(|o| o["type"] == "effort");
            let efforts = effort.map_or_else(Vec::new, |o| strings(&o["values"], None));
            Model { id: id.into(), label: id.into(), efforts }
        })
        .collect();
    models.sort_by_key(|m| !m.id.starts_with("opencode-go/"));
    models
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
fn args(agent: &Agent, system: &str, session: Option<&str>) -> Vec<String> {
    let mut args: Vec<String> = Vec::new();
    let mut add = |list: &[&str]| args.extend(list.iter().map(|s| s.to_string()));
    let (model, effort) = (agent.model.trim(), agent.effort.as_str());
    match agent.tool {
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
    agent: &Agent,
    instructions: &str,
    prompt: &str,
    session: Option<&str>,
    wake: impl Fn() + Send + 'static,
) -> Result<Run, String> {
    let tool = agent.tool;
    let role = if agent.role.is_empty() { "pomocnik programisty" } else { &agent.role };
    let system = format!(
        "Twoja rola: {role}. {instructions}\nRozmawiasz po polsku w czacie, który nie renderuje markdowna, więc pisz \
zwykłym tekstem. Na tym etapie możesz tylko czytać pliki projektu."
    );
    // Claude ma osobny parametr na instrukcję; pozostałym dokładamy ją do pierwszej wiadomości.
    let prompt = match (tool, session) {
        (Tool::Claude, _) | (_, Some(_)) => prompt.to_string(),
        _ => format!("{system}\n\n{prompt}"),
    };
    let mut child = command(tool)
        .args(args(agent, &system, session))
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
        let reply = r#"{"type":"assistant","message":{"content":[{"type":"text","text":"hej"},{"type":"tool_use","name":"Grep","input":{"pattern":"fn main"}}]}}"#;
        assert_eq!(one(Tool::Claude, reply), [Text("hej".into()), Activity("Szuka w kodzie: fn main".into())]);
        let read = r#"{"type":"tool_use","part":{"tool":"read","state":{"input":{"filePath":"C:\\a\\main.rs"}}}}"#;
        assert_eq!(one(Tool::OpenCode, read), [Activity("Czyta: main.rs".into())]);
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
    fn model_lists() {
        let claude = concat!(
            r#"{"type":"system"}"#,
            "\n",
            r#"{"type":"control_response","response":{"response":{"models":[{"value":"default","displayName":"D"},{"value":"fable","displayName":"Fable 5.2","supportedEffortLevels":["low","max"]}]}}}"#
        );
        let models = claude_models(claude);
        assert_eq!(models.len(), 1);
        assert_eq!((models[0].id.as_str(), models[0].label.as_str()), ("fable", "Fable 5.2"));
        assert_eq!(models[0].efforts, ["low", "max"]);
        let codex = r#"{"models":[{"slug":"a","visibility":"list","supported_reasoning_levels":[{"effort":"ultra"}]},{"slug":"b","visibility":"hide"}]}"#;
        let models = codex_models(codex);
        assert_eq!((models.len(), models[0].efforts.as_slice()), (1, &["ultra".to_string()][..]));
        assert!(claude_models("śmieci").is_empty() && codex_models("śmieci").is_empty());
        let cache = r#"{"go":{"models":{"flash":{"reasoning_options":[{"type":"effort","values":["low","max"]}]}}}}"#;
        let models = opencode_models("go/flash\ngo/inny\n", cache);
        assert_eq!(models[0].efforts, ["low", "max"]);
        assert!(models[1].efforts.is_empty());
    }

    #[test]
    fn config_round_trip() {
        let mut first = load(None).unwrap().remove(0);
        first.roles.push(Role { name: "Tester".into(), instructions: "a\n\"b\"".into() });
        first.agents[0].role.clear();
        let mut second = first.clone();
        second.folder = "C:\\inny projekt".into();
        let projects = vec![first, second];

        let path = std::env::temp_dir().join(format!("mysl-engine-{}.json", std::process::id()));
        save(&projects, &path).unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        let _ = std::fs::remove_file(path);
        assert_eq!(load(Some(&text)).unwrap(), projects);

        let old = load(Some(r#"{"folder":"x","agenci":[{"nazwa":"a","narzedzie":"claude"}]}"#)).unwrap();
        assert_eq!((old.len(), old[0].agents.len()), (1, 1), "stary format");
        let mut twice = projects[0].clone();
        twice.agents[1].name = twice.agents[0].name.clone();
        assert!(twice.check().is_err(), "powtórzona nazwa");
        assert!(load(Some("{zle")).is_err());
        assert!(load(Some(r#"{"agenci":[{"nazwa":"a","narzedzie":"vim"}]}"#)).is_err());
    }

    /// Zależy od tego komputera: `cargo test -- --ignored accounts`
    #[test]
    #[ignore]
    fn live_accounts() {
        for tool in Tool::ALL {
            let account = account(tool);
            println!("{tool:?}: zalogowany={} modeli={}", account.logged_in, account.models.len());
            for model in account.models.iter().take(6) {
                println!("    {} | {} | {:?}", model.id, model.label, model.efforts);
            }
        }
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
            let agent = Agent { name: "Test".into(), tool, model: model.into(), effort: "low".into(), role: String::new() };
            let ask = |prompt: &str, session: Option<&str>| {
                let run = start(Path::new("."), &agent, "", prompt, session, || {}).unwrap();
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
