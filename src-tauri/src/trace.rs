//! Flow log: one JSON line per event in `<project>/.koordo/log.jsonl`, English keys.
//! It records what happened, from the prompt to the verdict, and assumes nothing about what is wrong.

use serde_json::{json, Value};
use std::io::Write;
use std::path::Path;

/// Appends `{"ts": ms, "type": kind, "data": data}`. A log must never break the work, so errors are ignored.
pub fn write(folder: &Path, kind: &str, data: Value) {
    let dir = folder.join(".koordo");
    // the log holds full prompts, so it stays out of the repository
    let ready = std::fs::create_dir_all(&dir).is_ok() && (dir.join(".gitignore").exists() || std::fs::write(dir.join(".gitignore"), "*\n").is_ok());
    if !ready {
        return;
    }
    let ts = std::time::UNIX_EPOCH.elapsed().map(|d| d.as_millis() as u64).unwrap_or_default();
    let line = json!({ "ts": ts, "type": kind, "data": data }).to_string();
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
        write(&dir, "b", json!("two\nlines"));
        let text = std::fs::read_to_string(dir.join(".koordo/log.jsonl")).unwrap();
        let lines: Vec<Value> = text.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!(lines.iter().map(|l| l["type"].as_str().unwrap()).collect::<Vec<_>>(), ["a", "b"]);
        assert_eq!(lines[1]["data"], "two\nlines");
        assert_eq!(std::fs::read_to_string(dir.join(".koordo/.gitignore")).unwrap(), "*\n");
        let _ = std::fs::remove_dir_all(dir);
    }
}
