//! Usuwanie na prośbę agenta, który nie ma do tego narzędzia (OpenCode). Nic nie znika na stałe:
//! pliki trafiają do `.koordo/usuniete`.

use crate::engine::tr;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

/// Co i kiedy usunięto, żeby sprawdzenia i recenzent też o tym wiedzieli.
static LOG: Mutex<Vec<(PathBuf, SystemTime, String)>> = Mutex::new(Vec::new());

/// Ścieżki z bloku `{"usun": [...]}` w odpowiedzi agenta.
pub fn wanted(text: &str) -> Vec<String> {
    text.split("```koordo")
        .skip(1)
        .filter_map(|rest| serde_json::from_str::<serde_json::Value>(rest.split("```").next()?.trim()).ok())
        .flat_map(|block| block["usun"].as_array().cloned().unwrap_or_default())
        .filter_map(|path| path.as_str().map(String::from))
        .take(50)
        .collect()
}

/// Przenosi plik albo folder projektu do `.koordo/usuniete`. Zwraca ścieżkę względem projektu.
fn remove(folder: &Path, path: &str) -> Result<String, String> {
    let refuse = || tr("only files inside the project, never .git", "tylko pliki z projektu, nigdy .git", "solo archivos dentro del proyecto, nunca .git").to_string();
    // rozwinięta ścieżka ujawnia „..”, dowiązania i inne zapisy tej samej nazwy
    let root = folder.canonicalize().map_err(|e| e.to_string())?;
    let full = root.join(path).canonicalize().map_err(|_| tr("not found", "nie ma takiego pliku", "no encontrado").to_string())?;
    let relative = full.strip_prefix(&root).map_err(|_| refuse())?.to_path_buf();
    let protected = |part: &std::ffi::OsStr| [".git", ".koordo"].iter().any(|name| part.eq_ignore_ascii_case(name));
    if relative.as_os_str().is_empty() || relative.iter().any(protected) {
        return Err(refuse());
    }
    let own = root.join(".koordo");
    let stamp = std::time::UNIX_EPOCH.elapsed().map_err(|e| e.to_string())?.as_micros();
    let target = own.join("usuniete").join(stamp.to_string()).join(&relative);
    std::fs::create_dir_all(target.parent().ok_or_else(refuse)?)
        .and_then(|()| std::fs::write(own.join(".gitignore"), "*\n"))
        .and_then(|()| std::fs::rename(&full, &target))
        .map_err(|e| e.to_string())?;
    Ok(relative.to_string_lossy().replace('\\', "/"))
}

/// Usuwa wszystko, o co poprosił agent, i zwraca zdanie na czat.
pub fn apply(folder: &Path, text: &str) -> Option<String> {
    let (mut gone, mut kept) = (Vec::new(), Vec::new());
    for path in wanted(text) {
        match remove(folder, &path) {
            Ok(relative) => {
                if let Ok(mut log) = LOG.lock() {
                    log.push((folder.to_path_buf(), SystemTime::now(), relative.clone()));
                }
                gone.push(relative);
            }
            Err(why) => kept.push(format!("{path} ({why})")),
        }
    }
    let mut lines = Vec::new();
    if !gone.is_empty() {
        lines.push(format!("{} {}", tr("Removed (kept in .koordo):", "Usunięte (kopia w .koordo):", "Eliminado (copia en .koordo):"), gone.join(", ")));
    }
    if !kept.is_empty() {
        lines.push(format!("{} {}", tr("Not removed:", "Nie usunięte:", "No eliminado:"), kept.join(", ")));
    }
    (!lines.is_empty()).then(|| lines.join("\n"))
}

pub fn since(folder: &Path, since: SystemTime) -> Vec<String> {
    let Ok(log) = LOG.lock() else { return Vec::new() };
    log.iter()
        .filter(|(from, at, _)| from == folder && *at >= since)
        .map(|(_, _, path)| format!("{path} ({})", tr("deleted", "usunięty", "eliminado")))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removes_only_inside_the_project() {
        let root = std::env::temp_dir().join(format!("koordo-remove-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let project = root.join("project");
        std::fs::create_dir_all(project.join("app/licencja")).unwrap();
        std::fs::create_dir_all(project.join(".git")).unwrap();
        std::fs::write(project.join("app/licencja/page.js"), "x").unwrap();
        std::fs::write(root.join("obcy.txt"), "x").unwrap();
        let before = SystemTime::now();
        let text = "ok\n```koordo\n{\"usun\":[\"app/licencja\",\"../obcy.txt\",\".git\",\".GIT/\",\".\",\"nie-ma\"]}\n```";
        let said = apply(&project, text).unwrap();
        assert!(!project.join("app/licencja").exists() && project.join(".git").exists() && root.join("obcy.txt").exists());
        assert!(said.lines().next().unwrap().ends_with("app/licencja"), "{said}");
        let kept = std::fs::read_dir(project.join(".koordo/usuniete")).unwrap().next().unwrap().unwrap().path();
        assert!(kept.join("app/licencja/page.js").is_file());
        assert_eq!(since(&project, before).len(), 1);
        assert_eq!(apply(&project, "bez bloku usun"), None);
        let _ = std::fs::remove_dir_all(root);
    }
}
