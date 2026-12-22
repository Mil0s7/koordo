use crate::{engine::tr, update::git};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::Emitter;

struct Location {
    root: PathBuf,
    head: Option<PathBuf>,
}

impl Location {
    fn detect(folder: &Path) -> Self {
        // Git sam rozwiązuje plik .git podłączonego worktree i podfoldery projektu.
        if let Ok(paths) = git(folder, &["rev-parse", "--show-toplevel", "--absolute-git-dir"]) {
            if let Some((root, dir)) = paths.split_once('\n') {
                return Self { root: root.trim_end().into(), head: Some(Path::new(dir).join("HEAD")) };
            }
        }
        Self { root: folder.into(), head: None }
    }

    fn branch(&self) -> Option<String> {
        let head = std::fs::read_to_string(self.head.as_ref()?).ok()?;
        let value = head.trim();
        if let Some(name) = value.strip_prefix("ref: refs/heads/") {
            return Some(name.to_string());
        }
        if value.len() >= 8 && value.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Some(format!("HEAD @ {}", &value[..8]));
        }
        None
    }
}

pub struct Watch {
    location: Location,
    last: Mutex<Option<Option<String>>>,
    app: tauri::AppHandle,
    run: u64,
}

impl Watch {
    pub fn refresh(&self) {
        let Ok(mut last) = self.last.lock() else { return };
        let branch = self.location.branch();
        if last.as_ref() == Some(&branch) { return; }
        let root = &self.location.root;
        let name = root.file_name().unwrap_or(root.as_os_str()).to_string_lossy();
        let data = serde_json::json!({ "name": name, "branch": branch });
        let _ = self.app.emit("agent", serde_json::json!({ "run": self.run, "kind": "worktree", "data": data }));
        *last = Some(branch);
    }
}

pub fn watch(folder: &Path, app: tauri::AppHandle, run: u64) -> Arc<Watch> {
    let tree = Arc::new(Watch { location: Location::detect(folder), last: Mutex::new(None), app, run });
    tree.refresh();
    if tree.location.head.is_some() {
        let weak = Arc::downgrade(&tree);
        std::thread::spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_secs(2));
            let Some(tree) = weak.upgrade() else { break };
            tree.refresh();
        });
    }
    tree
}

/// Autor commitów, które Koordo robi samo, zanim projekt trafi na GitHuba. Adres donikąd, więc wysyłka nie ujawni Twojego.
pub const EMAIL: &str = "koordo@localhost";

fn commit(folder: &Path, args: &[&str]) -> Result<String, String> {
    // po pierwszej wysyłce: adres noreply konta, które wysyła (zapisuje go publish), bo Vercel nie wdroży commita od nieznanego autora
    let own = |key: &str| git(folder, &["config", "--get", key]).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    let name = format!("user.name={}", own("koordo.name").unwrap_or_else(|| "Koordo".into()));
    let email = format!("user.email={}", own("koordo.email").unwrap_or_else(|| EMAIL.into()));
    git(folder, &[&["-c", &name, "-c", &email, "-c", "commit.gpgsign=false"][..], args].concat())
}

fn stage_and_commit(folder: &Path, files: &[String], message: &str) -> Result<(), String> {
    for chunk in files.chunks(50) {
        let paths: Vec<&str> = chunk.iter().map(String::as_str).collect();
        git(folder, &[&["--literal-pathspecs", "add", "-A", "--"][..], &paths[..]].concat())?;
    }
    commit(folder, &["commit", "-q", "--no-verify", "-m", message]).map(drop)
}

fn slug(task: &str) -> String {
    let plain: String = task
        .lines()
        .find(|line| !line.trim().is_empty())
        .unwrap_or_default()
        .to_lowercase()
        .chars()
        .map(|c| match c {
            'ą' | 'á' => 'a', 'ć' => 'c', 'ę' | 'é' => 'e', 'ł' => 'l', 'ń' | 'ñ' => 'n', 'ó' => 'o', 'ś' => 's', 'ź' | 'ż' => 'z', 'í' => 'i', 'ú' | 'ü' => 'u',
            c if c.is_ascii_alphanumeric() => c,
            _ => ' ',
        })
        .collect();
    let words: Vec<&str> = plain.split_whitespace().take(5).collect();
    let name: String = words.join("-").chars().take(48).collect();
    if name.is_empty() { "task".into() } else { name }
}

/// Programiści z jednej paczki startują naraz, a git ma jeden HEAD.
static TASK: Mutex<()> = Mutex::new(());

/// Początek zadania: nowy branch `koordo/…`. Gdy jakiś już trwa, praca idzie dalej na nim.
/// Zwraca słowo do pokazania, gdy brancha celowo nie ma.
pub fn task_start(folder: &Path, task: &str) -> Result<Option<String>, String> {
    let _one = TASK.lock().map_err(|e| e.to_string())?;
    // tylko projekt, który sam jest repozytorium; folder w cudzym repo zostaje, jak jest
    if !folder.join(".git").exists() {
        return Ok(None);
    }
    // bez brancha (odłączony HEAD) nie ma do czego scalać
    let Ok(base) = git(folder, &["symbolic-ref", "--short", "-q", "HEAD"]) else { return Ok(None) };
    if base.starts_with("koordo/") {
        return Ok(None);
    }
    let dirty = crate::publish::safe_changes(folder)?;
    if !dirty.is_empty() {
        // świeży projekt: poza naszym pustym commitem nie ma historii, więc to, co leży, jest jej początkiem
        let fresh = git(folder, &["log", "--format=%ae"]).is_ok_and(|log| log == EMAIL);
        if !fresh {
            return Ok(Some(format!("{} ({}). {}", tr("This task runs without its own branch: you have uncommitted changes", "To zadanie idzie bez własnego brancha: masz niezacommitowane zmiany", "Esta tarea va sin rama propia: tienes cambios sin commit"), dirty.len(), tr("Commit them and the next task will get one.", "Zrób commit, a następne już go dostanie.", "Haz commit y la siguiente la tendrá."))));
        }
        stage_and_commit(folder, &dirty, "Project files from before task branches")?;
    }
    let slug = slug(task);
    let mut name = format!("koordo/{slug}");
    let mut n = 1;
    while git(folder, &["rev-parse", "--verify", "-q", &format!("refs/heads/{name}")]).is_ok() {
        n += 1;
        name = format!("koordo/{slug}-{n}");
    }
    git(folder, &["switch", "-q", "-c", &name])?;
    git(folder, &["config", &format!("branch.{name}.koordo-base"), &base])?;
    Ok(None)
}

/// Gałąź zadania, na której stoi projekt, i ta, do której wróci: dla paska „Scal” w oknie.
pub fn task_branch(folder: &Path) -> Option<(String, String)> {
    let branch = folder.join(".git").exists().then(|| git(folder, &["symbolic-ref", "--short", "-q", "HEAD"]).ok()).flatten().filter(|b| b.starts_with("koordo/"))?;
    let base = git(folder, &["config", &format!("branch.{branch}.koordo-base")]).ok()?;
    Some((branch, base))
}

/// Koniec udanego zadania: commit, scalenie do brancha, z którego wyszło, i sprzątnięcie.
/// `None`, gdy nie ma czego scalać. Przy konflikcie branch zostaje, a baza jest nietknięta.
pub fn task_finish(folder: &Path, message: &str) -> Result<Option<String>, String> {
    let _one = TASK.lock().map_err(|e| e.to_string())?;
    let Ok(branch) = git(folder, &["symbolic-ref", "--short", "-q", "HEAD"]) else { return Ok(None) };
    if !branch.starts_with("koordo/") {
        return Ok(None);
    }
    let Ok(base) = git(folder, &["config", &format!("branch.{branch}.koordo-base")]) else { return Ok(None) };
    let files = crate::publish::safe_changes(folder)?;
    if message.is_empty() && (!files.is_empty() || git(folder, &["rev-list", "--count", &format!("{base}..{branch}")])? != "0") {
        return Err(tr("Unverified changes. Kept the task branch.", "Niesprawdzone zmiany. Zachowano gałąź zadania.", "Cambios sin verificar. Se conserva la rama.").into());
    }
    let message = match message.lines().next().unwrap_or_default().trim() {
        "" => branch.clone(),
        line => line.chars().take(120).collect(),
    };
    if !files.is_empty() {
        stage_and_commit(folder, &files, &message)?;
    }
    let empty = git(folder, &["rev-list", "--count", &format!("{base}..{branch}")])? == "0";
    git(folder, &["switch", "-q", &base])?;
    if !empty {
        if let Err(problem) = commit(folder, &["merge", "-q", "--no-ff", "--no-verify", "-m", &message, &branch]) {
            let _ = git(folder, &["merge", "--abort"]);
            git(folder, &["switch", "-q", &branch])?;
            return Err(format!("{} {base}. {} {branch}.\n{problem}", tr("Could not merge into", "Nie udało się scalić do", "No se pudo fusionar en"), tr("The work is safe on", "Praca jest bezpieczna na", "El trabajo está a salvo en")));
        }
    }
    git(folder, &["branch", "-q", "-d", &branch])?;
    Ok((!empty).then(|| format!("✓ {} {base}: {message}", tr("Merged into", "Scalone do", "Fusionado en"))))
}

/// Czy projekt ma gita. Pusty folder dostaje go od razu, folder z plikami dopiero na życzenie (`create`),
/// a folder wewnątrz istniejącego repozytorium zostaje, jak jest.
pub fn prepare(folder: &Path, create: bool) -> Result<bool, String> {
    if Location::detect(folder).head.is_some() {
        return Ok(true);
    }
    let empty = std::fs::read_dir(folder).map_err(|e| e.to_string())?.flatten().all(|e| e.file_name() == ".koordo");
    if !create && !empty {
        return Ok(false);
    }
    git(folder, &["init", "-q", "-b", "main"])?;
    // bez pierwszego commita nie da się dodać worktree na innym branchu; pusty, więc żaden plik do niego nie trafia
    commit(folder, &["commit", "-q", "--allow-empty", "--no-verify", "-m", "Initial commit"])?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_task_gets_a_branch_and_comes_back_merged() {
        let dir = std::env::temp_dir().join(format!("koordo-task-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        prepare(&dir, false).unwrap();
        git(&dir, &["config", "core.autocrlf", "false"]).unwrap();
        let head = || git(&dir, &["symbolic-ref", "--short", "HEAD"]).unwrap();
        let write = |name: &str, text: &str| std::fs::write(dir.join(name), text).unwrap();
        // pliki sprzed branchy w świeżym projekcie trafiają na main
        write("index.html", "v1");
        write(".env", "SECRET=1");
        assert_eq!(task_start(&dir, "Zrób żółtą nawigację\nszczegóły"), Ok(None));
        assert_eq!(head(), "koordo/zrob-zolta-nawigacje");
        assert_eq!(task_branch(&dir), Some(("koordo/zrob-zolta-nawigacje".into(), "main".into())));
        // recenzja i poprawki zostają na tym samym branchu
        assert_eq!(task_start(&dir, "Popraw to"), Ok(None));
        assert_eq!(head(), "koordo/zrob-zolta-nawigacje");
        write("index.html", "v2");
        assert!(task_finish(&dir, "").is_err(), "empty task cleanup must not merge unverified files");
        assert_eq!(head(), "koordo/zrob-zolta-nawigacje");
        assert!(task_finish(&dir, "Add yellow nav").unwrap().unwrap().contains("main"));
        assert_eq!(head(), "main");
        assert_eq!(task_branch(&dir), None);
        assert_eq!(git(&dir, &["show", "main:index.html"]).unwrap(), "v2");
        assert_eq!(git(&dir, &["ls-files"]).unwrap(), "index.html");
        assert_eq!(git(&dir, &["branch", "--list", "koordo/*"]).unwrap(), "");
        // zadanie bez zmian nie zostawia po sobie brancha
        task_start(&dir, "Tylko sprawdź").unwrap();
        assert_eq!(task_finish(&dir, ""), Ok(None));
        assert_eq!(head(), "main");
        // konflikt: main nietknięty, praca zostaje na branchu
        task_start(&dir, "Konflikt").unwrap();
        write("index.html", "from task");
        commit(&dir, &["commit", "-q", "-a", "-m", "task"]).unwrap();
        git(&dir, &["switch", "-q", "main"]).unwrap();
        write("index.html", "from user");
        commit(&dir, &["commit", "-q", "-a", "-m", "user"]).unwrap();
        git(&dir, &["switch", "-q", "koordo/konflikt"]).unwrap();
        assert!(task_finish(&dir, "Clash").is_err());
        assert_eq!(head(), "koordo/konflikt");
        assert_eq!(git(&dir, &["show", "main:index.html"]).unwrap(), "from user");
        // cudze niezacommitowane zmiany w projekcie z historią zostają nietknięte
        git(&dir, &["switch", "-q", "main"]).unwrap();
        write("index.html", "my draft");
        assert!(task_start(&dir, "Coś nowego").unwrap().is_some());
        assert_eq!(head(), "main");
        assert_eq!(std::fs::read_to_string(dir.join("index.html")).unwrap(), "my draft");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn prepares_only_empty_folders_on_its_own() {
        let dir = std::env::temp_dir().join(format!("koordo-prepare-{}", std::process::id()));
        std::fs::create_dir_all(dir.join(".koordo")).unwrap();
        assert_eq!(prepare(&dir, false), Ok(true));
        git(&dir, &["worktree", "add", "-q", "-b", "other", ".koordo/other"]).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        std::fs::create_dir(&dir).unwrap();
        std::fs::write(dir.join("index.html"), "x").unwrap();
        assert_eq!(prepare(&dir, false), Ok(false));
        assert!(!dir.join(".git").exists());
        assert_eq!(prepare(&dir, true), Ok(true));
        assert_eq!(git(&dir, &["ls-files"]).unwrap(), "");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reads_the_current_worktree_from_a_subfolder() {
        let dir = std::env::temp_dir().join(format!("koordo-tree-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        assert_eq!(Location::detect(&dir).branch(), None);
        git(&dir, &["init", "-b", "main"]).unwrap();
        let sub = dir.join("src");
        std::fs::create_dir(&sub).unwrap();
        let location = Location::detect(&sub);
        assert_eq!(location.root.file_name(), dir.file_name());
        assert_eq!(location.branch().as_deref(), Some("main"));
        git(&dir, &["symbolic-ref", "HEAD", "refs/heads/koordo/landing"]).unwrap();
        assert_eq!(location.branch().as_deref(), Some("koordo/landing"));
        git(&dir, &["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "--no-gpg-sign", "-m", "base"]).unwrap();
        git(&dir, &["worktree", "add", "-b", "koordo/menu", "menu"]).unwrap();
        let linked = Location::detect(&dir.join("menu"));
        assert_eq!(linked.root.file_name().unwrap(), "menu");
        assert_eq!(linked.branch().as_deref(), Some("koordo/menu"));
        git(&dir.join("menu"), &["checkout", "--detach"]).unwrap();
        // commity Koordo: adres donikąd, a po pierwszej wysyłce noreply konta, także w osobnej kopii (wspólna konfiguracja)
        commit(&dir, &["commit", "--allow-empty", "-q", "-m", "a"]).unwrap();
        assert_eq!(git(&dir, &["log", "-1", "--format=%ae"]).unwrap().trim(), EMAIL);
        git(&dir, &["config", "--local", "koordo.email", "1+me@users.noreply.github.com"]).unwrap();
        commit(&dir.join("menu"), &["commit", "--allow-empty", "-q", "-m", "b"]).unwrap();
        assert_eq!(git(&dir.join("menu"), &["log", "-1", "--format=%ae"]).unwrap().trim(), "1+me@users.noreply.github.com");
        assert!(linked.branch().unwrap().starts_with("HEAD @ "));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
