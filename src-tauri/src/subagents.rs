// Podagenci: pomocnicy, których agent uruchamia sam w trakcie swojej tury. Claude, Qwen, Cursor i OpenCode mówią o nich
// w strumieniu. Codex i Antigravity podają tylko numer rozmowy, więc nazwę, kroki i koniec czytamy z jej dziennika na dysku.
use crate::engine::{home, step, Event, Tool};
use serde::Serialize;
use serde_json::{json, Value};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Working,
    Done,
    Failed,
}

/// Nowina o podagencie. Okno skleja je po `id`; brak pola znaczy „bez zmian”.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Sub {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// rodzaj podagenta, np. „Explore”
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state: Option<State>,
    /// co robi w tej chwili
    #[serde(skip_serializing_if = "Option::is_none")]
    pub step: Option<String>,
}

/// Niepusty napis, skrócony do jednego krótkiego wiersza.
fn short(v: &Value) -> Option<String> {
    let line = v.as_str()?.split_whitespace().collect::<Vec<_>>().join(" ");
    (!line.is_empty()).then(|| line.chars().take(120).collect())
}

pub fn started(id: &str, title: &Value, role: &Value) -> Event {
    Event::Sub(Sub { id: id.into(), title: Some(short(title).unwrap_or_default()), role: short(role), state: Some(State::Working), step: None })
}

pub fn state(id: &str, state: State) -> Event {
    Event::Sub(Sub { id: id.into(), state: Some(state), ..Sub::default() })
}

/// Krok podagenta: ten sam opis co kroku agenta, tylko trafia do wiersza podagenta.
pub fn doing(id: &str, tool: &str, input: &Value) -> Option<Event> {
    let Event::Activity(text) = step(tool, input) else { return None };
    Some(Event::Sub(Sub { id: id.into(), step: Some(text), ..Sub::default() }))
}

/// Czy to narzędzie uruchamia podagenta (Claude: `Agent`, dawniej `Task`; Qwen: `agent`, dawniej `task`).
pub fn launches(tool: &str) -> bool {
    matches!(tool, "Agent" | "Task" | "agent" | "task")
}

/// Dziennik rozmowy podagenta. `None`, dopóki program go nie założył.
fn log_of(tool: Tool, id: &str) -> Option<PathBuf> {
    // numer trafia do ścieżki, więc tylko to, z czego składa się UUID
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return None;
    }
    if tool == Tool::Agy {
        return Some(home(&format!(".gemini/antigravity-cli/brain/{id}/.system_generated/logs/transcript.jsonl"))).filter(|p| p.is_file());
    }
    codex_log(&home(".codex/sessions"), id)
}

/// `sessions/RRRR/MM/DD/rollout-…-<numer>.jsonl`; podagent powstał przed chwilą, więc wystarczą dwa ostatnie dni (praca bywa przez północ).
fn codex_log(root: &Path, id: &str) -> Option<PathBuf> {
    let inside = |dirs: Vec<PathBuf>| -> Vec<PathBuf> {
        let mut all: Vec<PathBuf> = dirs.iter().filter_map(|dir| std::fs::read_dir(dir).ok()).flatten().flatten().map(|e| e.path()).collect();
        all.sort();
        all
    };
    let days = inside(inside(inside(vec![root.into()])));
    let recent = days.into_iter().rev().filter(|p| p.is_dir()).take(2).collect();
    let end = format!("-{id}.jsonl");
    inside(recent).into_iter().find(|p| p.file_name().is_some_and(|name| name.to_string_lossy().ends_with(&end)))
}

/// Co z dziennika już przeczytane.
#[derive(Default)]
struct Log {
    /// Codex zaczyna dziennik podagenta kopią rozmowy szefa; jego własne wpisy są od tego numeru
    from: u64,
    named: bool,
}

impl Log {
    fn codex(&mut self, id: &str, v: &Value) -> Option<Event> {
        let p = &v["payload"];
        if v["type"] == "session_meta" {
            // drugi taki wpis opisuje rozmowę szefa
            if p["id"] != id || std::mem::replace(&mut self.named, true) {
                return None;
            }
            self.from = p["subagent_history_start_ordinal"].as_u64().unwrap_or(0);
            let title = p["agent_path"].as_str().and_then(|path| path.rsplit('/').next()).map(|name| name.replace('_', " "));
            let title = title.or_else(|| short(&p["agent_nickname"]));
            return Some(Event::Sub(Sub { id: id.into(), title, role: short(&p["source"]["subagent"]["thread_spawn"]["agent_role"]), ..Sub::default() }));
        }
        if v["type"] != "event_msg" || v["ordinal"].as_u64().is_some_and(|n| n < self.from) {
            return None;
        }
        match p["type"].as_str()? {
            // podagent bywa budzony ponownie, więc liczy się ostatni wpis
            "task_started" => Some(state(id, State::Working)),
            "task_complete" => Some(state(id, State::Done)),
            "turn_aborted" => Some(state(id, State::Failed)),
            "exec_command_end" if p["exit_code"].as_i64().is_some_and(|code| code != 0) => {
                Some(Event::SubFailure { id: id.into(), step: v["ordinal"].as_u64(), exit_code: p["exit_code"].as_i64(), why: "Command exited with nonzero status".into() })
            }
            "item_completed" if p["item"]["type"] == "CommandExecution" => {
                let command = p["item"]["command"].as_array().and_then(|parts| parts.last()).cloned().unwrap_or_default();
                doing(id, "command_execution", &json!({ "command": command }))
            }
            "item_completed" if p["item"]["type"] == "FileChange" => Some(Event::Sub(Sub { id: id.into(), step: Some(crate::engine::tr("Edits files", "Zmienia pliki", "Edita archivos").into()), ..Sub::default() })),
            _ => None,
        }
    }

    fn agy(&mut self, id: &str, v: &Value) -> Vec<Event> {
        let exit_code = v["exit_code"].as_i64();
        if v["type"] == "ERROR_MESSAGE" || v["status"] == "ERROR" || v["status"] == "FAILED"
            || (v["type"] == "GENERIC" && exit_code.is_some_and(|code| code != 0)) {
            // Never copy the transcript, reasoning, tool inputs or command output.
            let reason = v["error"].as_str().or_else(|| v["error"]["message"].as_str())
                .or_else(|| v["error_code"].as_str()).unwrap_or("Subagent step failed");
            return vec![Event::SubFailure { id: id.into(), step: v["step_index"].as_u64(), exit_code, why: reason.into() }];
        }
        if v["type"] != "PLANNER_RESPONSE" || v["status"] != "DONE" {
            return vec![];
        }
        let Some(calls) = v["tool_calls"].as_array().filter(|calls| !calls.is_empty()) else {
            // odpowiedź bez narzędzi kończy pracę podagenta
            return vec![state(id, State::Done)];
        };
        calls.iter().filter_map(|call| Self::agy_call(id, call)).collect()
    }

    fn agy_call(id: &str, call: &Value) -> Option<Event> {
        let name = call["name"].as_str()?;
        if name == "send_message" {
            return None;
        }
        // argumenty są tu zapisane jako JSON w napisie
        let mut args = call["args"].clone();
        for value in args.as_object_mut().into_iter().flat_map(|map| map.values_mut()) {
            if let Some(inner) = value.as_str().and_then(|text| serde_json::from_str(text).ok()) {
                *value = inner;
            }
        }
        let Some(Event::Sub(mut sub)) = doing(id, name, &args) else { return None };
        sub.state = Some(State::Working);
        Some(Event::Sub(sub))
    }
}

/// Pełne linie dopisane od `at`. Niedokończona czeka na następny raz.
fn fresh(path: &Path, at: &mut u64) -> Vec<Value> {
    let mut bytes = Vec::new();
    let read = std::fs::File::open(path).and_then(|mut file| {
        file.seek(SeekFrom::Start(*at))?;
        file.read_to_end(&mut bytes)
    });
    let Some(end) = read.ok().and_then(|_| bytes.iter().rposition(|b| *b == b'\n')) else { return vec![] };
    *at += end as u64 + 1;
    bytes[..end].split(|b| *b == b'\n').filter_map(|line| serde_json::from_slice(line).ok()).collect()
}

/// Śledzi dziennik jednego podagenta, aż agent skończy (`over`), i czyta go wtedy jeszcze raz do końca.
pub fn follow(tool: Tool, id: String, over: &AtomicBool, emit: impl Fn(Event)) {
    let (mut path, mut at, mut log) = (None, 0, Log::default());
    loop {
        let last = over.load(Ordering::Relaxed);
        path = path.or_else(|| log_of(tool, &id));
        for v in path.iter().flat_map(|path| fresh(path, &mut at)) {
            if tool == Tool::Agy {
                log.agy(&id, &v).into_iter().for_each(&emit);
            } else if let Some(event) = log.codex(&id, &v) {
                emit(event);
            }
        }
        if last {
            return;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codex_log_skips_the_copied_history_of_the_boss() {
        let mut log = Log::default();
        let mut read = |line: &str| log.codex("k1", &serde_json::from_str(line).unwrap());
        let Some(Event::Sub(named)) = read(r#"{"ordinal":0,"type":"session_meta","payload":{"id":"k1","agent_path":"/root/read_a","subagent_history_start_ordinal":18}}"#) else { panic!() };
        assert_eq!(named.title.as_deref(), Some("read a"));
        assert!(read(r#"{"ordinal":12,"type":"event_msg","payload":{"type":"exec_command_end","exit_code":1}}"#).is_none());
        assert_eq!(read(r#"{"ordinal":19,"type":"event_msg","payload":{"type":"exec_command_end","exit_code":2,"stderr":"private"}}"#),
            Some(Event::SubFailure { id: "k1".into(), step: Some(19), exit_code: Some(2), why: "Command exited with nonzero status".into() }));
        assert_eq!(read(r#"{"ordinal":1,"type":"session_meta","payload":{"id":"szef"}}"#), None);
        assert_eq!(read(r#"{"ordinal":5,"type":"event_msg","payload":{"type":"task_complete"}}"#), None, "to koniec tury szefa");
        assert_eq!(read(r#"{"ordinal":20,"type":"event_msg","payload":{"type":"task_started"}}"#), Some(state("k1", State::Working)));
        let run = read(r#"{"ordinal":21,"type":"event_msg","payload":{"type":"item_completed","item":{"type":"CommandExecution","command":["sh","-c","ls"]}}}"#);
        assert!(matches!(run, Some(Event::Sub(Sub { step: Some(step), .. })) if step.ends_with(": ls")));
        assert_eq!(read(r#"{"ordinal":22,"type":"event_msg","payload":{"type":"task_complete"}}"#), Some(state("k1", State::Done)));
    }

    #[test]
    fn agy_log_gives_steps_and_the_end() {
        let mut log = Log::default();
        let mut read = |line: &str| log.agy("g1", &serde_json::from_str(line).unwrap());
        let step = read(r#"{"type":"PLANNER_RESPONSE","status":"DONE","tool_calls":[{"name":"read_file","args":{"Path":"\"C:\\\\a\\\\x.txt\""}}]}"#);
        assert!(matches!(step.as_slice(), [Event::Sub(Sub { step: Some(step), .. })] if step.ends_with(": x.txt")));
        assert!(read(r#"{"type":"GENERIC","status":"DONE"}"#).is_empty());
        assert_eq!(read(r#"{"type":"PLANNER_RESPONSE","status":"DONE","tool_calls":[{"name":"send_message"},{"name":"generate_image"},{"name":"generate_image"}]}"#).len(), 2);
        assert_eq!(read(r#"{"type":"GENERIC","status":"ERROR","step_index":7,"error":"no image generated in response","content":"private"}"#),
            [Event::SubFailure { id: "g1".into(), step: Some(7), exit_code: None, why: "no image generated in response".into() }]);
        assert!(matches!(read(r#"{"type":"ERROR_MESSAGE","status":"DONE","error":"quota"}"#).as_slice(), [Event::SubFailure { .. }]));
        assert!(matches!(read(r#"{"type":"GENERIC","status":"DONE","exit_code":1}"#).as_slice(), [Event::SubFailure { exit_code: Some(1), .. }]));
        assert_eq!(read(r#"{"type":"PLANNER_RESPONSE","status":"DONE","content":"ok"}"#), [state("g1", State::Done)]);
    }

    #[test]
    fn half_written_lines_wait_and_the_log_is_found_by_its_number() {
        let root = std::env::temp_dir().join(format!("koordo-subagents-{}", std::process::id()));
        let day = root.join("2026/12/23");
        std::fs::create_dir_all(&day).unwrap();
        std::fs::create_dir_all(root.join("2026/12/22")).unwrap();
        let path = day.join("rollout-2026-12-23T02-34-04-k1.jsonl");
        std::fs::write(&path, "{\"a\":1}\n{\"a\":").unwrap();
        assert_eq!(codex_log(&root, "k1"), Some(path.clone()));
        assert_eq!(codex_log(&root, "k2"), None);
        let mut at = 0;
        assert_eq!(fresh(&path, &mut at), [json!({"a":1})]);
        assert!(fresh(&path, &mut at).is_empty());
        std::fs::write(&path, "{\"a\":1}\n{\"a\":2}\n").unwrap();
        assert_eq!(fresh(&path, &mut at), [json!({"a":2})]);
        std::fs::remove_dir_all(root).unwrap();
        assert_eq!(log_of(Tool::Agy, "../x"), None);
    }
}
