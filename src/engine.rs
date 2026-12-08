//! Uruchamia Claude Code w tle i zamienia jego strumień JSON na zdarzenia. Nie wie nic o oknie.

use serde_json::Value;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex};

#[derive(Clone)]
pub struct Config {
    pub folder: PathBuf,
    pub model: String,
    pub effort: String,
}

impl Config {
    /// Brak pliku to ustawienia domyślne; zepsuty plik to błąd (nie zgadujemy za użytkownika).
    pub fn parse(json: Option<&str>) -> Result<Self, String> {
        let v: Value = match json {
            Some(text) => serde_json::from_str(text).map_err(|e| format!("mysl.json: {e}"))?,
            None => Value::Null,
        };
        let get = |v: &Value, default: &str| v.as_str().unwrap_or(default).to_string();
        Ok(Self {
            folder: get(&v["folder"], ".").into(),
            model: get(&v["koordynator"]["model"], "sonnet"),
            effort: get(&v["koordynator"]["effort"], "medium"),
        })
    }
}

#[derive(Debug, PartialEq)]
pub enum Event {
    Session(String),
    Text(String),
    /// nazwa narzędzia, którego agent właśnie używa
    Tool(String),
    Error(String),
    Done,
}

/// Jedna linia `--output-format stream-json`.
fn parse(line: &str) -> Vec<Event> {
    let Ok(v) = serde_json::from_str::<Value>(line) else { return vec![] };
    let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
    match v["type"].as_str() {
        Some("system") if v["subtype"] == "init" => vec![Event::Session(text(&v["session_id"]))],
        Some("assistant") => v["message"]["content"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|block| match block["type"].as_str() {
                Some("text") => Some(Event::Text(text(&block["text"]))),
                Some("tool_use") => Some(Event::Tool(text(&block["name"]))),
                _ => None,
            })
            .collect(),
        Some("result") if v["is_error"] == true => {
            let message = v["result"].as_str().or(v["subtype"].as_str()).unwrap_or("nieznany błąd");
            vec![Event::Error(message.into())]
        }
        _ => vec![],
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

/// `wake` jest wołane po każdym zdarzeniu, żeby okno się przerysowało.
pub fn start(
    config: &Config,
    system: &str,
    prompt: &str,
    session: Option<&str>,
    wake: impl Fn() + Send + 'static,
) -> Result<Run, String> {
    let mut command = Command::new("claude");
    command
        .args(["-p", "--output-format", "stream-json", "--verbose"])
        .args(["--model", &config.model, "--effort", &config.effort])
        // krok 1: tylko czytanie, bez serwerów MCP z ustawień użytkownika
        .args(["--tools", "Read,Glob,Grep", "--strict-mcp-config"])
        .args(["--append-system-prompt", system])
        .current_dir(&config.folder)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(id) = session {
        command.args(["--resume", id]);
    }
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // bez okna konsoli

    let mut child = command.spawn().map_err(|e| format!("Nie udało się uruchomić claude: {e}"))?;
    // Prompt idzie przez stdin, żeby Windows nie psuł cudzysłowów i długich tekstów.
    let mut stdin = child.stdin.take().expect("stdin jest potokiem");
    let stdout = child.stdout.take().expect("stdout jest potokiem");
    let mut stderr = child.stderr.take().expect("stderr jest potokiem");
    let child = Arc::new(Mutex::new(child));
    let (tx, events) = channel();
    let prompt = prompt.to_string();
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
        let mut failed = false;
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            for event in parse(&line) {
                failed |= matches!(event, Event::Error(_));
                let _ = tx.send(event);
                wake();
            }
        }
        // stdout zamknięty, więc proces kończy pracę
        let status = waiting.lock().ok().and_then(|mut c| c.wait().ok());
        let text = errors.join().unwrap_or_default();
        if !failed && !status.is_some_and(|s| s.success()) {
            let _ = tx.send(Event::Error(format!("claude zakończył się błędem. {}", text.trim())));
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
        assert_eq!(parse(r#"{"type":"system","subtype":"init","session_id":"a1"}"#), [Event::Session("a1".into())]);
        let reply = r#"{"type":"assistant","message":{"content":[{"type":"text","text":"hej"},{"type":"tool_use","name":"Grep"}]}}"#;
        assert_eq!(parse(reply), [Event::Text("hej".into()), Event::Tool("Grep".into())]);
        assert_eq!(parse(r#"{"type":"result","is_error":true,"result":"limit"}"#), [Event::Error("limit".into())]);
        assert!(parse("nie json").is_empty());
        assert!(Config::parse(Some("{zle")).is_err());
        assert_eq!(Config::parse(None).unwrap().model, "sonnet");
    }

    /// Prawdziwe wywołanie (zużywa trochę limitu): `cargo test -- --ignored`
    #[test]
    #[ignore]
    fn live_claude_remembers_session() {
        let config = Config { folder: ".".into(), model: "haiku".into(), effort: "low".into() };
        let ask = |prompt: &str, session: Option<&str>| {
            let run = start(&config, "Odpowiadaj krótko.", prompt, session, || {}).unwrap();
            let (mut text, mut id) = (String::new(), String::new());
            for event in run.events.iter() {
                match event {
                    Event::Text(t) => text += &t,
                    Event::Session(s) => id = s,
                    Event::Error(e) => panic!("{e}"),
                    Event::Done => break,
                    Event::Tool(_) => {}
                }
            }
            (text, id)
        };
        let (_, id) = ask("Zapamiętaj słowo: \"żuraw\". Napisz tylko OK.", None);
        let (text, _) = ask("Jakie słowo kazałem zapamiętać?", Some(&id));
        assert!(text.to_lowercase().contains("żuraw"), "{text}");
    }
}
