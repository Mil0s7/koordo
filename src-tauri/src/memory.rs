//! Shared Markdown documents. IPC accepts fixed document names, never relative paths.
use serde::Deserialize;
use std::{
    collections::BTreeMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};

const FILES: [(&str, &str); 5] = [
    ("ideas", "IDEAS.md"),
    ("progress", "PROGRESS.md"),
    ("decisions", "DECISIONS.md"),
    ("agents", "AGENTS.md"),
    ("knowledge", "KNOWLEDGE.md"),
];
const LIMIT: usize = 1024 * 1024;
static WRITER: Mutex<()> = Mutex::new(());
type Snapshot = BTreeMap<String, Option<String>>;

#[derive(Deserialize)]
pub struct Edit {
    before: Snapshot,
    after: BTreeMap<String, String>,
}

fn read(path: &Path) -> Result<Option<String>, String> {
    match fs::symlink_metadata(path) {
        Ok(meta) if !meta.file_type().is_file() || meta.len() > LIMIT as u64 => {
            return Err(format!(
                "{}: expected a regular file up to 1 MiB",
                path.display()
            ));
        }
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    }
    match fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn snapshot(folder: &Path) -> Result<Snapshot, String> {
    FILES
        .iter()
        .map(|(key, name)| Ok((key.to_string(), read(&folder.join(name))?)))
        .collect()
}

fn sync(folder: &Path, edit: Option<Edit>) -> Result<Snapshot, String> {
    let _guard = WRITER.lock().map_err(|e| e.to_string())?;
    if !folder.is_dir() {
        return Err(folder.display().to_string());
    }
    let old = snapshot(folder)?;
    let Some(edit) = edit else { return Ok(old) };
    if old != edit.before {
        return Err("conflict".into());
    }
    for (key, text) in &edit.after {
        if !old.contains_key(key) || text.len() > LIMIT || (key == "agents" && old[key].is_some()) {
            return Err(format!("Cannot write {key}"));
        }
    }
    for (key, name) in FILES {
        let Some(text) = edit.after.get(key) else {
            continue;
        };
        let path = folder.join(name);
        let tmp = folder.join(format!(
            ".koordo-{}.tmp",
            getrandom::u64().map_err(|e| e.to_string())?
        ));
        let mut writer = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&tmp)
            .map_err(|e| e.to_string())?;
        let result = (|| -> Result<(), String> {
            if old[key].is_some() {
                let perms = fs::symlink_metadata(&path)
                    .map_err(|e| e.to_string())?
                    .permissions();
                if perms.readonly() {
                    return Err(format!("{name}: read-only"));
                }
                writer.set_permissions(perms).map_err(|e| e.to_string())?;
            }
            writer
                .write_all(text.as_bytes())
                .and_then(|_| writer.sync_all())
                .map_err(|e| e.to_string())?;
            drop(writer);
            if read(&path)? != old[key] {
                return Err("conflict".into());
            }
            if old[key].is_none() {
                fs::hard_link(&tmp, &path).map_err(|e| e.to_string())?;
            } else {
                fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
            }
            Ok(())
        })();
        let _ = fs::remove_file(tmp);
        result?;
    }
    snapshot(folder)
}

#[tauri::command(async)]
pub fn project_memory(folder: PathBuf, edit: Option<Edit>) -> Result<Snapshot, String> {
    sync(&folder, edit)
}

/// Newly initialized private documents stay out of automatic commits and pushes.
pub fn local_document(folder: &Path, path: &str) -> bool {
    // STATUS.md is no longer used, but older versions left it in projects
    FILES
        .iter()
        .map(|(_, name)| *name)
        .chain(["STATUS.md"])
        .any(|name| path.eq_ignore_ascii_case(name))
        && read(&folder.join(path))
            .ok()
            .flatten()
            .is_some_and(|s| s.starts_with("<!-- koordo:memory -->"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn memory_refuses_stale_writes_and_protects_instructions() {
        let dir = std::env::temp_dir().join(format!("koordo-mem-{}", getrandom::u64().unwrap()));
        fs::create_dir(&dir).unwrap();
        let initial = sync(&dir, None).unwrap();
        let after = BTreeMap::from([("ideas".into(), "new".into())]);
        fs::write(dir.join("IDEAS.md"), "other").unwrap();
        assert!(
            sync(
                &dir,
                Some(Edit {
                    before: initial,
                    after: after.clone()
                })
            )
            .is_err()
        );
        assert_eq!(fs::read_to_string(dir.join("IDEAS.md")).unwrap(), "other");
        let before = snapshot(&dir).unwrap();
        assert_eq!(
            sync(&dir, Some(Edit { before, after })).unwrap()["ideas"].as_deref(),
            Some("new")
        );
        let init = Edit {
            before: snapshot(&dir).unwrap(),
            after: BTreeMap::from([(
                "progress".into(),
                "<!-- koordo:memory -->\n# Progress".into(),
            )]),
        };
        sync(&dir, Some(init)).unwrap();
        assert!(local_document(&dir, "PROGRESS.md"));
        assert!(!local_document(&dir, "IDEAS.md"));
        assert!(
            !crate::publish::safe_changes(&dir)
                .unwrap()
                .contains(&"PROGRESS.md".to_string())
        );
        fs::write(dir.join("AGENTS.md"), "mine").unwrap();
        for key in ["agents", "../private"] {
            let edit = Edit {
                before: snapshot(&dir).unwrap(),
                after: BTreeMap::from([(key.into(), "bad".into())]),
            };
            assert!(sync(&dir, Some(edit)).is_err());
        }
        assert_eq!(fs::read_to_string(dir.join("AGENTS.md")).unwrap(), "mine");
        fs::write(dir.join("STATUS.md"), "<!-- koordo:memory -->\n").unwrap();
        assert!(local_document(&dir, "STATUS.md"));
        fs::write(dir.join("PROGRESS.md"), vec![b'a'; LIMIT + 1]).unwrap();
        assert!(snapshot(&dir).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
}
