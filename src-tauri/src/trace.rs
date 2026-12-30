//! Flow log: one JSON line per event in `<project>/.koordo/log.jsonl`, English keys.
//! It holds the whole course of the work, so it never leaves the computer. Passwords and keys are cut out before writing.

use serde_json::{json, Value};
use std::io::Write;
use std::path::Path;

/// Longer texts keep their beginning and end.
const LONGEST: usize = 8000;
/// A full file becomes `log.old.jsonl` and replaces the previous one.
const FULL: u64 = 10_000_000;
const HIDDEN: &str = "[hidden]";

/// Appends `{"ts": ms, "type": kind, "data": data}`. A log must never break the work, so errors are ignored.
pub fn write(folder: &Path, kind: &str, data: Value) {
    write_up_to(folder, kind, data, FULL);
}

fn write_up_to(folder: &Path, kind: &str, data: Value, full: u64) {
    let dir = folder.join(".koordo");
    let ready = std::fs::create_dir_all(&dir).is_ok() && (dir.join(".gitignore").exists() || std::fs::write(dir.join(".gitignore"), "*\n").is_ok());
    if !ready {
        return;
    }
    let ts = std::time::UNIX_EPOCH.elapsed().map(|d| d.as_millis() as u64).unwrap_or_default();
    // one write per line: the command guard is a separate process and appends to the same file
    let line = format!("{}\n", json!({ "ts": ts, "type": kind, "data": clean(data) }));
    let path = dir.join("log.jsonl");
    if path.metadata().is_ok_and(|m| m.len() >= full) {
        let _ = std::fs::rename(&path, dir.join("log.old.jsonl"));
    }
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = file.write_all(line.as_bytes());
    }
}

fn clean(value: Value) -> Value {
    match value {
        Value::String(text) => Value::String(shorten(&redact(&text))),
        Value::Array(list) => Value::Array(list.into_iter().map(clean).collect()),
        Value::Object(map) => Value::Object(map.into_iter().map(|(key, value)| {
            let value = if value.is_string() && names_secret(&key) { json!(HIDDEN) } else { clean(value) };
            (key, value)
        }).collect()),
        other => other,
    }
}

fn shorten(text: &str) -> String {
    let count = text.chars().count();
    if count <= LONGEST {
        return text.to_owned();
    }
    let head: String = text.chars().take(LONGEST / 2).collect();
    let tail: String = text.chars().skip(count - LONGEST / 2).collect();
    format!("{head}\n[{} characters cut]\n{tail}", count - LONGEST / 2 * 2)
}

fn names_secret(name: &str) -> bool {
    let name = name.to_lowercase().replace('-', "_");
    ["password", "passwd", "secret", "apikey", "api_key", "authorization", "credential", "hasło", "haslo", "contraseña"].iter().any(|part| name.contains(part))
        || ["token", "_key", "_pass", "_dsn", "bearer"].iter().any(|end| name.ends_with(end))
}

fn looks_secret(word: &str) -> bool {
    const STARTS: [&str; 22] = [
        "sk-", "sk_", "pk_live_", "rk_", "ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_", "glpat-", "AKIA", "ASIA", "xox", "eyJ", "sbp_",
        "sb_secret_", "re_", "AIza", "whsec_", "npm_", "vcp_",
    ];
    let has = |test: fn(&char) -> bool| word.chars().any(|c| test(&c));
    let digit = has(char::is_ascii_digit);
    // commit hashes and UUIDs are lower case, so they stay readable
    (word.len() >= 16 && digit && STARTS.iter().any(|start| word.starts_with(start)))
        || (word.len() >= 32 && digit && has(char::is_ascii_uppercase) && has(char::is_ascii_lowercase))
}

/// ponytail: known shapes, `NAME=value` pairs and passwords in addresses; a real scanner before this log is ever sent anywhere.
fn redact(text: &str) -> String {
    let (mut out, mut rest) = (String::with_capacity(text.len()), text);
    // the previous word named a secret, so what follows `:` or `=` is its value
    let (mut named, mut assigned) = (false, false);
    while let Some(first) = rest.chars().next() {
        if rest.starts_with("-----BEGIN ") && rest.lines().next().is_some_and(|line| line.contains("PRIVATE KEY")) {
            let end = rest.find("-----END ").map_or(rest.len(), |at| rest[at..].find('\n').map_or(rest.len(), |line| at + line));
            out.push_str(HIDDEN);
            rest = &rest[end..];
            continue;
        }
        if let Some(after) = rest.strip_prefix("://") {
            out.push_str("://");
            let host = after.split(|c: char| c.is_whitespace() || "/\"'`<>".contains(c)).next().unwrap_or_default();
            rest = match host.rfind('@') {
                Some(at) if host[..at].contains(':') => {
                    out.push_str(HIDDEN);
                    &after[at..]
                }
                _ => after,
            };
            (named, assigned) = (false, false);
            continue;
        }
        let part = |c: char| c.is_alphanumeric() || c == '_' || c == '-';
        if named && assigned && !first.is_whitespace() && !"\"'`\\:=".contains(first) {
            let end = rest.find(|c: char| c.is_whitespace() || "\"'`\\,;&".contains(c)).unwrap_or(rest.len()).max(first.len_utf8());
            let value = &rest[..end];
            rest = &rest[end..];
            // `Authorization: Bearer <value>`
            if ["bearer", "basic"].contains(&value.to_lowercase().as_str()) {
                out.push_str(value);
                continue;
            }
            out.push_str(HIDDEN);
            (named, assigned) = (false, false);
            continue;
        }
        if part(first) {
            let end = rest.find(|c: char| !part(c)).unwrap_or(rest.len());
            let word = &rest[..end];
            out.push_str(if looks_secret(word) { HIDDEN } else { word });
            named = names_secret(word);
            assigned = word.eq_ignore_ascii_case("bearer");
            rest = &rest[end..];
            continue;
        }
        if first == ':' || first == '=' {
            assigned = named;
        } else if first == '\n' || !(first.is_whitespace() || "\"'`\\".contains(first)) {
            (named, assigned) = (false, false);
        }
        out.push(first);
        rest = &rest[first.len_utf8()..];
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fresh(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("koordo-trace-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn keeps_the_reason_and_hides_secrets() {
        let dir = fresh("lines");
        write(&dir, "blocked", json!({ "command": "npm run dev", "why": "the app does this itself" }));
        write(&dir, "event", json!({ "run": 42, "event": { "kind": "usage", "data": { "input": 7 } }, "token": "abc" }));
        let text = std::fs::read_to_string(dir.join(".koordo/log.jsonl")).unwrap();
        let lines: Vec<Value> = text.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!(lines[0]["data"]["why"], "the app does this itself");
        assert_eq!((&lines[1]["data"]["run"], &lines[1]["data"]["event"]["data"]["input"]), (&json!(42), &json!(7)));
        assert_eq!(lines[1]["data"]["token"], HIDDEN);
        assert_eq!(std::fs::read_to_string(dir.join(".koordo/.gitignore")).unwrap(), "*\n");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn cuts_secrets_out_of_text() {
        for (text, want) in [
            ("STRIPE_KEY=abc!def next", "STRIPE_KEY=[hidden] next"),
            (r#"{"password": "a b", "x": 1}"#, r#"{"password": "[hidden] b", "x": 1}"#),
            (r#"{\"api_key\":\"short\"}"#, r#"{\"api_key\":\"[hidden]\"}"#),
            ("Authorization: Bearer abc.def", "Authorization: Bearer [hidden]"),
            ("curl -H 'Bearer: zz'", "curl -H 'Bearer: [hidden]'"),
            ("postgres://admin:p@ss@db.example.com/x", "postgres://[hidden]@db.example.com/x"),
            ("use ghp_abcdefghij0123456789 now", "use [hidden] now"),
            ("a\n-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----\nb", "a\n[hidden]\nb"),
        ] {
            assert_eq!(redact(text), want);
        }
    }

    #[test]
    fn leaves_ordinary_text_alone() {
        for text in [
            "commit 0123456789abcdef0123456789abcdef01234567",
            "ROBLOX_LOCAL_FILE_DENIED: C:\\gra\\assets\\kura.glb",
            "https://example.com/a?b=c and jan@example.com",
            "The token expired. Zażółć gęślą jaźń: 5 kroków",
            "session 550e8400-e29b-41d4-a716-446655440000",
        ] {
            assert_eq!(redact(text), text);
        }
    }

    #[test]
    fn long_text_and_full_file_stay_bounded() {
        let long = "ż".repeat(LONGEST + 10);
        assert!(shorten(&long).contains("[10 characters cut]"));
        let dir = fresh("full");
        for step in 0..3 {
            write_up_to(&dir, "step", json!({ "step": step }), 1);
        }
        let read = |name: &str| std::fs::read_to_string(dir.join(".koordo").join(name)).unwrap();
        assert!(read("log.jsonl").contains("\"step\":2") && read("log.old.jsonl").contains("\"step\":1"));
        let _ = std::fs::remove_dir_all(dir);
    }
}
