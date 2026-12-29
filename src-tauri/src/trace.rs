//! Flow log: one JSON line per event in `<project>/.koordo/log.jsonl`, English keys.
//! Only operational metadata belongs here. Chat history is stored separately.

use serde_json::{json, Value};
use std::io::Write;
use std::path::Path;

/// Appends `{"ts": ms, "type": kind, "data": metadata}`. A log must never break the work, so errors are ignored.
pub fn write(folder: &Path, kind: &str, data: Value) {
    let dir = folder.join(".koordo");
    let mut metadata = json!({});
    for key in ["run", "round", "mine", "report", "review", "resumed", "blockLeftInText"] {
        if data[key].is_boolean() || data[key].is_u64() {
            metadata[key] = data[key].clone();
        }
    }
    if let Some(event) = data["event"]["kind"].as_str().filter(|s| matches!(*s, "session" | "text" | "activity" | "sub" | "usage" | "error" | "done")) {
        metadata["event"] = json!(event);
    }
    if data["event"]["kind"] == "usage" {
        for key in ["input", "read", "write", "output"] {
            metadata["tokens"][key] = json!(data["event"]["data"][key].as_u64());
        }
    }
    if let Some(checks) = data["report"]["checks"].as_array() {
        metadata["checks"] = json!(checks.iter().map(|c| c["ok"].as_bool()).collect::<Vec<_>>());
    }
    let ready = std::fs::create_dir_all(&dir).is_ok() && (dir.join(".gitignore").exists() || std::fs::write(dir.join(".gitignore"), "*\n").is_ok());
    if !ready {
        return;
    }
    let ts = std::time::UNIX_EPOCH.elapsed().map(|d| d.as_millis() as u64).unwrap_or_default();
    let line = json!({ "ts": ts, "type": kind, "data": metadata }).to_string();
    // ponytail: no rotation; cut or delete the file when it grows into the hundreds of MB
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("log.jsonl")) {
        let _ = writeln!(file, "{line}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appends_lines_and_ignores_the_folder() {
        let dir = std::env::temp_dir().join(format!("koordo-trace-{}", std::process::id()));
        write(&dir, "a", json!({ "x": 1 }));
        write(&dir, "b", json!({"run": 42, "prompt": "private", "event": {"data": "private"}, "report": {"output": "private"}}));
        write(&dir, "c", json!({"event": {"kind": "usage", "data": {"input": 7, "other": "private"}}}));
        let text = std::fs::read_to_string(dir.join(".koordo/log.jsonl")).unwrap();
        let lines: Vec<Value> = text.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!(lines.iter().map(|l| l["type"].as_str().unwrap()).collect::<Vec<_>>(), ["a", "b", "c"]);
        assert_eq!(lines[2]["data"]["tokens"]["input"], 7);
        assert!(!text.contains("private"));
        assert_eq!(lines[1]["data"]["run"], 42);
        assert_eq!(std::fs::read_to_string(dir.join(".koordo/.gitignore")).unwrap(), "*\n");
        let _ = std::fs::remove_dir_all(dir);
    }
}
