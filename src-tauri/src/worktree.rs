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

/// Dodaje pliki do commita. Samo `add -A` odmawia, gdy plik jest już w gicie, a jego folder trafił potem do `.gitignore`,
/// więc śledzone idą przez `-u`, a nowe osobno i bez ignorowanych.
pub(crate) fn stage(folder: &Path, files: &[String]) -> Result<(), String> {
    for chunk in files.chunks(50) {
        let paths: Vec<&str> = chunk.iter().map(String::as_str).collect();
        let run = |args: &[&str], paths: &[&str]| git(folder, &[&["--literal-pathspecs"][..], args, &["--"], paths].concat());
        let tracked = run(&["ls-files", "-z"], &paths)?;
        let new = run(&["ls-files", "-z", "--others", "--exclude-standard"], &paths)?;
        for (how, list) in [("-u", tracked), ("-A", new)] {
            let list: Vec<&str> = list.split('\0').filter(|path| !path.is_empty()).collect();
            if !list.is_empty() {
                run(&["add", how], &list)?;
            }
        }
    }
    Ok(())
}

fn stage_and_commit(folder: &Path, files: &[String], message: &str) -> Result<(), String> {
    let staged = git(folder, &["diff", "--cached", "--no-renames", "--name-only", "-z"])?;
    if staged.split_terminator('\0').any(|path| !files.iter().any(|file| file == path)) {
        return Err(tr("Review excluded files staged for commit.", "Sprawdź wykluczone pliki dodane do commita.", "Revisa los archivos excluidos preparados para el commit.").into());
    }
    stage(folder, files)?;
    commit(folder, &["commit", "-q", "--no-verify", "-m", message]).map(drop)
}

pub(crate) fn slug(task: &str) -> String {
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

/// Gałąź kolejnej rozmowy w tym samym projekcie. Nie zaczyna się od `koordo/`, bo to nie jest zadanie.
const CHAT: &str = "koordo-chat/";

/// Folder projektu, gdy `folder` to kopia robocza kolejnej rozmowy: `<projekt>/.koordo/chats/<numer>`.
pub fn home(folder: &Path) -> Option<&Path> {
    folder.file_name()?.to_str()?.parse::<u32>().ok()?;
    let own = folder.parent().filter(|p| p.ends_with(".koordo/chats"))?;
    own.parent()?.parent()
}

/// Dzień (RRRR-MM-DD) i opis commitów, od najnowszego; bez gita albo commitów pusto.
/// ponytail: 5000 ostatnich, w większym projekcie najstarsze miesiące roku mogą wyjść puste
pub fn commits(folder: &Path) -> Vec<(String, String)> {
    let log = git(folder, &["log", "-5000", "--format=%as%x09%s"]).unwrap_or_default();
    log.lines().filter_map(|line| line.split_once('\t')).map(|(day, text)| (day.into(), text.into())).collect()
}

/// Folder, na który zapisane są połączenia i adresy: kolejna rozmowa korzysta z tych, które ma jej projekt.
pub fn owner(folder: &Path) -> &Path {
    home(folder).unwrap_or(folder)
}

/// Klucz projektu w plikach programu (`supabase.json`, `cloudflare.json`…).
pub fn key(folder: &Path) -> String {
    owner(folder).to_string_lossy().into_owned()
}

/// Nowa rozmowa obok istniejących: osobna kopia plików z ostatniego commita, więc zespoły nie nadpisują sobie pracy.
pub fn chat_open(root: &Path) -> Result<PathBuf, String> {
    let _one = TASK.lock().map_err(|e| e.to_string())?;
    if !root.join(".git").exists() {
        return Err(tr("Another chat needs git in this project. Enable it with the button above the message box.", "Kolejna rozmowa wymaga gita w tym projekcie. Włącz go przyciskiem nad polem wiadomości.", "Otro chat necesita git en este proyecto. Actívalo con el botón sobre el cuadro de mensaje.").into());
    }
    let detached = |_| tr("The project is not on any branch, so there is nothing to merge the new chat into.", "Projekt nie stoi na żadnej gałęzi, więc nowej rozmowy nie byłoby do czego scalać.", "El proyecto no está en ninguna rama, así que no habría dónde fusionar el nuevo chat.").to_string();
    let mut main = git(root, &["symbolic-ref", "--short", "-q", "HEAD"]).map_err(detached)?;
    // projekt w trakcie zadania: rozmowa wychodzi z gałęzi, do której to zadanie wróci
    if main.starts_with("koordo/") {
        main = git(root, &["config", &format!("branch.{main}.koordo-base")]).map_err(detached)?;
    }
    let own = root.join(".koordo");
    std::fs::create_dir_all(own.join("chats")).and_then(|()| std::fs::write(own.join(".gitignore"), "*\n")).map_err(|e| e.to_string())?;
    let taken = |n: &u32| own.join("chats").join(n.to_string()).exists() || git(root, &["rev-parse", "--verify", "-q", &format!("refs/heads/{CHAT}{n}")]).is_ok();
    let n = (2..).find(|n| !taken(n)).unwrap_or(2);
    let (branch, dir) = (format!("{CHAT}{n}"), own.join("chats").join(n.to_string()));
    // domyślnie git kopiuje pliki po jednym; 0 to tyle naraz, ile jest rdzeni
    git(root, &["-c", "checkout.workers=0", "worktree", "add", "-q", "-b", &branch, &dir.to_string_lossy(), &main])?;
    git(root, &["config", &format!("branch.{branch}.koordo-base"), &main])?;
    // pliki .env nie są w gicie, a bez nich projekt zwykle nie wstaje
    for entry in std::fs::read_dir(root).into_iter().flatten().flatten() {
        let name = entry.file_name();
        if name.to_string_lossy().starts_with(".env") && entry.path().is_file() && !dir.join(&name).exists() {
            std::fs::copy(entry.path(), dir.join(&name)).map_err(|e| e.to_string())?;
        }
    }
    let inner = dir.join(".koordo");
    std::fs::create_dir_all(&inner).and_then(|()| std::fs::write(inner.join(".gitignore"), "*\n")).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Usuwa kopię roboczą rozmowy. Odmawia, gdy zginęłaby praca, której nie ma w głównej gałęzi.
pub fn chat_remove(folder: &Path) -> Result<(), String> {
    let _one = TASK.lock().map_err(|e| e.to_string())?;
    let root = home(folder).ok_or("not a chat folder")?;
    // kopii już nie ma (usunięta ręcznie albo drugim kliknięciem): sprzątamy po niej w gicie i rozmowa znika z listy
    if !folder.join(".git").exists() {
        let branch = format!("{CHAT}{}", folder.file_name().unwrap_or_default().to_string_lossy());
        let _ = git(root, &["worktree", "prune"]);
        // gałąź z niescaloną pracą zostaje, bo tylko w niej ta praca jeszcze jest
        if matches!(ahead(root, &branch), Ok(None)) {
            let _ = git(root, &["branch", "-q", "-D", &branch]);
        }
        return Ok(());
    }
    let kept = || tr("This chat has work that is not merged yet, so I kept it. Merge or discard it first.", "Ta rozmowa ma jeszcze niescaloną pracę, więc jej nie usunąłem. Najpierw ją scal albo wycofaj.", "Este chat tiene trabajo sin fusionar, así que lo conservé. Fusiónalo o descártalo primero.").to_string();
    let branch = git(folder, &["symbolic-ref", "--short", "-q", "HEAD"])?;
    if !branch.starts_with(CHAT) || !git(folder, &["status", "--porcelain"])?.is_empty() || ahead(folder, &branch)?.is_some() {
        return Err(kept());
    }
    let cleanup = crate::cargo_cache::pending_cleanup(folder);
    if let Err(problem) = git(root, &["worktree", "remove", &folder.to_string_lossy()]) {
        // Windows nie skasuje folderu, w którym stoi jakiś program: git usuwa wtedy pliki i zgłasza błąd, a kopii już nie ma
        if folder.join(".git").exists() {
            return Err(problem);
        }
    }
    cleanup();
    git(root, &["branch", "-q", "-D", &branch]).map(drop)
}

/// Główna gałąź, gdy rozmowa ma commity, których w niej nie ma.
fn ahead(folder: &Path, branch: &str) -> Result<Option<String>, String> {
    let main = git(folder, &["config", &format!("branch.{branch}.koordo-base")])?;
    Ok((git(folder, &["rev-list", "--count", &format!("{main}..{branch}")])? != "0").then_some(main))
}

/// Dociąga do rozmowy to, co w międzyczasie trafiło do głównej gałęzi. Przy konflikcie zostawia wszystko, jak było.
fn catch_up(folder: &Path, main: &str) -> Result<(), String> {
    commit(folder, &["merge", "-q", "--no-edit", "--no-verify", main]).map(drop).inspect_err(|_| {
        let _ = git(folder, &["merge", "--abort"]);
    })
}

/// Skończona praca rozmowy trafia do głównej gałęzi projektu. Zwraca jej nazwę, gdy było co przenieść.
fn land(folder: &Path) -> Result<Option<String>, String> {
    let Some(root) = home(folder) else { return Ok(None) };
    let branch = git(folder, &["symbolic-ref", "--short", "-q", "HEAD"])?;
    if !branch.starts_with(CHAT) {
        return Ok(None);
    }
    let Some(main) = ahead(folder, &branch)? else { return Ok(None) };
    let failed = |problem: String| format!("{} {main}. {}\n{problem}", tr("Could not merge this chat into", "Nie udało się scalić tej rozmowy do", "No se pudo fusionar este chat en"), tr("The work is safe in this chat.", "Praca jest bezpieczna w tej rozmowie.", "El trabajo está a salvo en este chat."));
    catch_up(folder, &main).map_err(failed)?;
    let list = git(folder, &["worktree", "list", "--porcelain"])?;
    if git(root, &["symbolic-ref", "--short", "-q", "HEAD"]).is_ok_and(|head| head == main) {
        // git sam odmawia, gdy w projekcie leżą niezapisane zmiany w tych samych plikach
        git(root, &["merge", "-q", "--ff-only", &branch]).map_err(failed)?;
    } else if list.lines().any(|line| line == format!("branch refs/heads/{main}")) {
        return Err(failed(tr("The branch is open in another folder.", "Gałąź jest otwarta w innym folderze.", "La rama está abierta en otra carpeta.").into()));
    } else {
        // projekt stoi teraz na gałęzi zadania, więc przesuwamy sam wskaźnik; stary numer chroni przed wyścigiem
        let old = git(root, &["rev-parse", &format!("refs/heads/{main}")])?;
        git(root, &["update-ref", &format!("refs/heads/{main}"), &format!("refs/heads/{branch}"), &old]).map_err(failed)?;
    }
    Ok(Some(main))
}

#[derive(Debug, PartialEq, serde::Serialize)]
pub struct Draft {
    branch: String,
    files: Vec<String>,
    revision: String,
}

// Użytkownik potwierdza konkretne zmiany. Po edycji nawet jednego pliku pytamy ponownie.
fn draft(folder: &Path, branch: String, files: Vec<String>) -> Result<Draft, String> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let mut hash = Sha256::new();
    hash.update(branch.as_bytes());
    hash.update(git(folder, &["rev-parse", "HEAD"])?.as_bytes());
    let mut buf = vec![0; 65536];
    for path in &files {
        hash.update(path.as_bytes());
        hash.update([0]);
        let file = folder.join(path);
        match std::fs::symlink_metadata(&file) {
            Ok(meta) if meta.is_file() => {
                hash.update(meta.len().to_le_bytes());
                let mut input = std::fs::File::open(&file).map_err(|e| e.to_string())?;
                loop {
                    let n = input.read(&mut buf).map_err(|e| e.to_string())?;
                    if n == 0 { break; }
                    hash.update(&buf[..n]);
                }
            }
            Ok(_) => hash.update(git(folder, &["status", "--porcelain", "--", path])?.as_bytes()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => hash.update(b"deleted"),
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(Draft { branch, files, revision: hash.finalize().iter().map(|b| format!("{b:02x}")).collect() })
}

#[cfg(test)]
fn task_start(folder: &Path, task: &str) -> Result<Option<Draft>, String> {
    start_request(folder, task, None, false)
}

/// Bez decyzji zwraca podgląd zmian i nie dotyka indeksu.
pub fn start_request(folder: &Path, task: &str, revision: Option<&str>, keep: bool) -> Result<Option<Draft>, String> {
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
        if !fresh || revision.is_some() {
            let current = draft(folder, base.clone(), dirty)?;
            if revision != Some(current.revision.as_str()) {
                return Ok(Some(current));
            }
            if keep { return Ok(None); }
            stage_and_commit(folder, &current.files, "Save pending changes before Koordo task")?;
        } else {
            stage_and_commit(folder, &dirty, "Project files from before task branches")?;
        }
    }
    if base.starts_with(CHAT) {
        if let Ok(main) = git(folder, &["config", &format!("branch.{base}.koordo-base")]) {
            // konflikt wyjdzie i zostanie opisany przy scalaniu; zadanie może ruszyć bez tych zmian
            let _ = catch_up(folder, &main);
        }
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
/// W kolejnej rozmowie także jej własna gałąź, dopóki ma coś, czego nie ma w głównej.
pub fn task_branch(folder: &Path) -> Option<(String, String)> {
    let branch = folder.join(".git").exists().then(|| git(folder, &["symbolic-ref", "--short", "-q", "HEAD"]).ok()).flatten()?;
    let base = |branch: &str| git(folder, &["config", &format!("branch.{branch}.koordo-base")]).ok();
    if branch.starts_with(CHAT) {
        if home(folder).is_some() && !crate::publish::safe_changes(folder).is_ok_and(|files| files.is_empty()) {
            return Some((branch.clone(), base(&branch)?));
        }
        return ahead(folder, &branch).ok().flatten().map(|main| (branch, main));
    }
    let to = base(&branch).filter(|_| branch.starts_with("koordo/"))?;
    let main = to.starts_with(CHAT).then(|| base(&to)).flatten();
    Some((branch, main.unwrap_or(to)))
}

/// Gałąź przy nazwie rozmowy: zadania albo niescalonej pracy, a poza nimi ta, do której rozmowa scala.
pub fn chat_branch(folder: &Path) -> Option<String> {
    if let Some((branch, _)) = task_branch(folder) {
        return Some(branch);
    }
    let head = folder.join(".git").exists().then(|| git(folder, &["symbolic-ref", "--short", "-q", "HEAD"]).ok()).flatten()?;
    if head.starts_with(CHAT) { git(folder, &["config", &format!("branch.{head}.koordo-base")]).ok() } else { Some(head) }
}

#[derive(serde::Serialize, serde::Deserialize, Debug, PartialEq)]
pub struct MergePreview {
    branch: String,
    base: String,
    revision: String,
    status: String,
}

/// Porównujemy z docelową gałęzią projektu, także gdy HEAD jest gałęzią zadania.
pub fn merge_preview(folder: &Path) -> Result<Option<MergePreview>, String> {
    let root = home(folder).ok_or("Not a chat worktree")?;
    let branch = git(folder, &["symbolic-ref", "--short", "-q", "HEAD"])?;
    let chat = format!("{CHAT}{}", folder.file_name().unwrap().to_string_lossy());
    let base_of = |name: &str| git(folder, &["config", &format!("branch.{name}.koordo-base")]);
    if branch != chat && !(branch.starts_with("koordo/") && base_of(&branch)? == chat) {
        return Err(tr("Unexpected branch", "Nieoczekiwana gałąź", "Rama inesperada").into());
    }
    let base = base_of(&chat)?;
    let revision = git(folder, &["rev-parse", "HEAD"])?;
    let dirty = !crate::publish::safe_changes(folder)?.is_empty();
    if !dirty && git(folder, &["rev-list", "--count", &format!("{base}..HEAD")])? == "0" {
        return Ok(None);
    }
    let status = if git(root, &["symbolic-ref", "--short", "-q", "HEAD"])? != base {
        "blocked"
    } else if dirty {
        "manual"
    } else if git(folder, &["merge-tree", "--write-tree", &base, "HEAD"]).is_err() {
        "conflict"
    } else if branch != chat {
        // Pozostawione zadanie mogło nie przejść recenzji.
        "manual"
    } else {
        "ready"
    };
    Ok(Some(MergePreview { branch, base, revision, status: status.into() }))
}

/// Koniec udanego zadania: commit, scalenie do brancha, z którego wyszło, i sprzątnięcie.
/// `None`, gdy nie ma czego scalać. Przy konflikcie branch zostaje, a baza jest nietknięta.
#[cfg(test)]
fn task_finish(folder: &Path, message: &str) -> Result<Option<String>, String> {
    finish_request(folder, message, None, None)
}

pub fn finish_request(folder: &Path, message: &str, manual_branch: Option<&str>, preview: Option<&MergePreview>) -> Result<Option<String>, String> {
    let _one = TASK.lock().map_err(|e| e.to_string())?;
    if let Some(expected) = preview {
        if !matches!(expected.status.as_str(), "ready" | "manual") || manual_branch != Some(expected.branch.as_str()) || merge_preview(folder)?.as_ref() != Some(expected) {
            return Err(tr("Refresh the branch list before merging.", "Odśwież listę gałęzi przed scaleniem.", "Actualiza las ramas antes de fusionar.").into());
        }
    }
    if let Some(expected) = manual_branch {
        if git(folder, &["symbolic-ref", "--short", "-q", "HEAD"])? != expected {
            return Err(tr("The branch changed. Check it before merging.", "Gałąź się zmieniła. Sprawdź ją przed scaleniem.", "La rama cambió. Revísala antes de fusionar.").into());
        }
    }
    // Solo i praca bez gałęzi zadania mogą zostawić pliki bezpośrednio w kopii rozmowy.
    if home(folder).is_some() {
        let branch = git(folder, &["symbolic-ref", "--short", "-q", "HEAD"])?;
        if branch.starts_with(CHAT) {
            let files = crate::publish::safe_changes(folder)?;
            if !files.is_empty() {
                if manual_branch != Some(branch.as_str()) || message.trim().is_empty() {
                    return Err(tr("Uncommitted changes in this chat. Review them and click Merge.", "W tej rozmowie są niezatwierdzone zmiany. Sprawdź je i kliknij Scal.", "Hay cambios sin confirmar en este chat. Revísalos y pulsa Fusionar.").into());
                }
                let _ = ahead(folder, &branch)?;
                stage_and_commit(folder, &files, message)?;
            }
        }
    }
    let said = finish(folder, message)?;
    // w kolejnej rozmowie praca wraca najpierw na jej gałąź, a stamtąd do głównej
    let landed = land(folder)?;
    if said.is_some() || landed.is_some() {
        crate::cargo_cache::pending_cleanup(folder)();
    }
    let Some(main) = landed else { return Ok(said) };
    let what = message.lines().next().unwrap_or_default().trim();
    Ok(Some(format!("✓ {} {main}{}{}", tr("Merged into", "Scalone do", "Fusionado en"), if what.is_empty() { "" } else { ": " }, what.chars().take(120).collect::<String>())))
}

fn finish(folder: &Path, message: &str) -> Result<Option<String>, String> {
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
        let preview = task_start(&dir, "Coś nowego").unwrap().unwrap();
        assert_eq!(preview.files, ["index.html"]);
        assert_eq!(preview.branch, "main");
        assert_eq!(start_request(&dir, "Next", Some(&preview.revision), true), Ok(None));
        assert_eq!(head(), "main");
        assert_eq!(std::fs::read_to_string(dir.join("index.html")).unwrap(), "my draft");
        write("index.html", "edited after preview");
        let refreshed = start_request(&dir, "Next", Some(&preview.revision), false).unwrap().unwrap();
        assert_ne!(refreshed.revision, preview.revision);
        assert_eq!(head(), "main");
        assert_eq!(git(&dir, &["show", "main:index.html"]).unwrap(), "from user");
        assert_eq!(start_request(&dir, "Next", Some(&refreshed.revision), false), Ok(None));
        assert_eq!(head(), "koordo/next");
        assert_eq!(git(&dir, &["show", "main:index.html"]).unwrap(), "edited after preview");
        assert_eq!(git(&dir, &["ls-files"]).unwrap(), "index.html");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_task_merges_when_a_tracked_folder_became_ignored() {
        let dir = std::env::temp_dir().join(format!("koordo-ignored-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir(&dir).unwrap();
        prepare(&dir, false).unwrap();
        git(&dir, &["config", "core.autocrlf", "false"]).unwrap();
        std::fs::create_dir_all(dir.join("tools/mod")).unwrap();
        for file in ["edited", "removed", "untracked"] {
            std::fs::write(dir.join("tools/mod").join(file), "1").unwrap();
        }
        task_start(&dir, "Start").unwrap();
        task_finish(&dir, "Start").unwrap();
        task_start(&dir, "Mod").unwrap();
        std::fs::write(dir.join(".gitignore"), "tools/mod\n").unwrap();
        std::fs::write(dir.join("tools/mod/edited"), "2").unwrap();
        std::fs::write(dir.join("tools/mod/new"), "x").unwrap();
        std::fs::write(dir.join("żółty [1].txt"), "y").unwrap();
        std::fs::remove_file(dir.join("tools/mod/removed")).unwrap();
        git(&dir, &["rm", "-q", "--cached", "tools/mod/untracked"]).unwrap();
        assert!(task_finish(&dir, "Mod").unwrap().unwrap().contains("main: Mod"));
        assert_eq!(git(&dir, &["show", "main:tools/mod/edited"]).unwrap(), "2");
        assert_eq!(git(&dir, &["-c", "core.quotepath=false", "ls-files"]).unwrap().lines().collect::<Vec<_>>(), [".gitignore", "tools/mod/edited", "żółty [1].txt"]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn lists_commits_from_the_newest() {
        let dir = std::env::temp_dir().join(format!("koordo-commits-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir(&dir).unwrap();
        assert!(commits(&dir).is_empty());
        git(&dir, &["init", "-q"]).unwrap();
        assert!(commits(&dir).is_empty());
        for (day, text) in [("2026-12-21", "Pierwszy"), ("2026-12-22", "Żółty\tprzycisk")] {
            let date = format!("--date={day}T12:00:00");
            git(&dir, &["-c", "user.name=a", "-c", "user.email=a@b.c", "commit", "-q", "--no-verify", "--allow-empty", &date, "-m", text]).unwrap();
        }
        assert_eq!(commits(&dir), [("2026-12-22".into(), "Żółty\tprzycisk".into()), ("2026-12-21".into(), "Pierwszy".into())]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn main_merges_ready_chats_and_rejects_stale_previews() {
        let root = std::env::temp_dir().join(format!("koordo-board-{}", std::process::id()));
        std::fs::create_dir(&root).unwrap();
        prepare(&root, false).unwrap();
        let a = chat_open(&root).unwrap();
        let b = chat_open(&root).unwrap();
        for (dir, file) in [(&a, "a.txt"), (&b, "b.txt")] {
            std::fs::write(dir.join(file), "ok").unwrap();
            stage_and_commit(dir, &[file.into()], file).unwrap();
        }
        let first = merge_preview(&a).unwrap().unwrap();
        let second = merge_preview(&b).unwrap().unwrap();
        assert_eq!(first.status, "ready");
        std::fs::write(a.join("new.txt"), "extra").unwrap();
        assert!(finish_request(&a, "A", Some(&first.branch), Some(&first)).is_err());
        stage_and_commit(&a, &["new.txt".into()], "extra").unwrap();
        assert!(finish_request(&a, "A", Some(&first.branch), Some(&first)).is_err());
        let refreshed = merge_preview(&a).unwrap().unwrap();
        for (dir, item) in [(&a, refreshed), (&b, second)] {
            finish_request(dir, "Merge", Some(&item.branch), Some(&item)).unwrap();
            assert!(merge_preview(dir).unwrap().is_none());
        }
        assert!(root.join("a.txt").exists() && root.join("b.txt").exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn solo_chat_can_merge_uncommitted_files_alongside_main_work() {
        let root = std::env::temp_dir().join(format!("koordo-solo-{}", std::process::id()));
        std::fs::create_dir(&root).unwrap();
        prepare(&root, false).unwrap();
        let chat = chat_open(&root).unwrap();
        task_start(&root, "First").unwrap();
        std::fs::write(root.join("first.txt"), "one").unwrap();
        std::fs::write(chat.join("second.txt"), "two").unwrap();
        let branch = "koordo-chat/2";
        assert_eq!(task_branch(&chat), Some((branch.into(), "main".into())));
        task_finish(&root, "First").unwrap();
        assert!(task_finish(&chat, "Second").is_err());
        let preview = merge_preview(&chat).unwrap().unwrap();
        assert_eq!(preview.status, "manual");
        assert!(finish_request(&chat, "Second", Some("koordo-chat/3"), Some(&preview)).is_err());
        std::fs::write(chat.join(".env"), "LOCAL=1").unwrap();
        git(&chat, &["add", "-f", ".env"]).unwrap();
        assert!(finish_request(&chat, "Second", Some(branch), Some(&preview)).is_err());
        git(&chat, &["restore", "--staged", ".env"]).unwrap();
        assert!(!root.join("second.txt").exists());
        finish_request(&chat, "Second", Some(branch), Some(&preview)).unwrap();
        assert!(merge_preview(&chat).unwrap().is_none());
        assert_eq!(std::fs::read_to_string(root.join("first.txt")).unwrap(), "one");
        assert_eq!(std::fs::read_to_string(root.join("second.txt")).unwrap(), "two");
        assert_eq!(task_branch(&chat), None);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_chat_is_removed_while_a_program_holds_its_folder() {
        let dir = std::env::temp_dir().join(format!("koordo-held-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir(&dir).unwrap();
        prepare(&dir, false).unwrap();
        let chat = chat_open(&dir).unwrap();
        let mut program = std::process::Command::new("ping").args(["-n", "60", "127.0.0.1"]).current_dir(&chat).stdout(std::process::Stdio::null()).spawn().unwrap();
        let removed = chat_remove(&chat);
        let held = chat.exists();
        program.kill().unwrap();
        program.wait().unwrap();
        assert!(held, "program miał trzymać folder");
        removed.unwrap();
        assert!(git(&dir, &["rev-parse", "--verify", "-q", "koordo-chat/2"]).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn another_chat_works_in_its_own_copy_and_lands_on_main() {
        let dir = std::env::temp_dir().join(format!("koordo-chats-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir(&dir).unwrap();
        assert!(chat_open(&dir).is_err(), "bez gita nie ma kopii");
        prepare(&dir, false).unwrap();
        git(&dir, &["config", "core.autocrlf", "false"]).unwrap();
        std::fs::write(dir.join("a.txt"), "1").unwrap();
        std::fs::write(dir.join(".gitignore"), ".env\n").unwrap();
        std::fs::write(dir.join(".env"), "SECRET=1").unwrap();
        task_start(&dir, "start").unwrap();
        task_finish(&dir, "Start").unwrap();
        let show = |file: &str| git(&dir, &["show", &format!("main:{file}")]);
        let (two, three) = (chat_open(&dir).unwrap(), chat_open(&dir).unwrap());
        assert!(two.ends_with(".koordo/chats/2") && three.ends_with(".koordo/chats/3"));
        assert_eq!((home(&two), home(&dir)), (Some(dir.as_path()), None));
        assert!(two.join("a.txt").exists() && two.join(".env").exists());
        // połączenia projektu widać też w rozmowie, choć tych plików nie ma w jej kopii
        assert_eq!((key(&two), key(&dir)), (key(&dir), dir.to_string_lossy().into_owned()));
        git(&dir, &["remote", "add", "origin", "https://github.com/koordo-test/demo.git"]).unwrap();
        std::fs::write(dir.join(".git/info/exclude"), ".mcp.json\nnode_modules\n.vercel\n").unwrap();
        std::fs::write(dir.join(".mcp.json"), r#"{"mcpServers":{"moj":{"command":"x"}}}"#).unwrap();
        std::fs::create_dir_all(dir.join(".vercel")).unwrap();
        std::fs::write(dir.join(".vercel/project.json"), r#"{"projectId":"prj_1"}"#).unwrap();
        assert!(crate::publish::has_repo(&two));
        assert_eq!(crate::vercel::project_id(&two).as_deref(), Some("prj_1"));
        assert!(crate::mcp::servers(&two).iter().any(|s| s.name == "moj"));
        assert_eq!(git(&dir, &["status", "--porcelain"]).unwrap(), "", "kopie są niewidoczne dla gita projektu");
        // projekt stoi na main: pliki pojawiają się w nim od razu
        task_start(&two, "Dwa").unwrap();
        std::fs::write(two.join("b.txt"), "b").unwrap();
        assert_eq!(task_branch(&two), Some(("koordo/dwa".into(), "main".into())));
        assert_eq!([&dir, &two, &three].map(|chat| chat_branch(chat).unwrap()), ["main", "koordo/dwa", "main"]);
        assert!(chat_remove(&two).is_err(), "niescalona praca zostaje");
        assert!(task_finish(&two, "Add b").unwrap().unwrap().contains("main: Add b"));
        assert_eq!(std::fs::read_to_string(dir.join("b.txt")).unwrap(), "b");
        assert_eq!(task_branch(&two), None);
        // projekt w trakcie własnego zadania: main idzie dalej, a jego pliki zostają nietknięte
        task_start(&dir, "Glowne").unwrap();
        std::fs::write(dir.join("d.txt"), "d").unwrap();
        task_start(&three, "Trzy").unwrap();
        assert!(three.join("b.txt").exists(), "zadanie zaczyna od świeżego main");
        std::fs::write(three.join("c.txt"), "c").unwrap();
        task_finish(&three, "Add c").unwrap();
        assert!(show("c.txt").is_ok() && !dir.join("c.txt").exists());
        task_finish(&dir, "Add d").unwrap();
        assert!(show("d.txt").is_ok() && dir.join("c.txt").exists() && git(&dir, &["status", "--porcelain"]).unwrap().is_empty());
        // konflikt: main nietknięty, praca zostaje w rozmowie i czeka na „Scal”
        task_start(&two, "Konflikt").unwrap();
        std::fs::write(two.join("a.txt"), "z rozmowy").unwrap();
        task_start(&dir, "Inne").unwrap();
        std::fs::write(dir.join("a.txt"), "z projektu").unwrap();
        task_finish(&dir, "Project a").unwrap();
        assert!(task_finish(&two, "Chat a").is_err());
        assert_eq!(show("a.txt").unwrap(), "z projektu");
        assert_eq!(std::fs::read_to_string(two.join("a.txt")).unwrap(), "z rozmowy");
        assert_eq!(task_branch(&two), Some(("koordo-chat/2".into(), "main".into())));
        assert_eq!(chat_branch(&two).as_deref(), Some("koordo-chat/2"));
        assert_eq!(merge_preview(&two).unwrap().unwrap().status, "conflict");
        assert!(chat_remove(&two).is_err());
        // pusta rozmowa znika razem z gałęzią, a jej numer wraca do użycia
        chat_remove(&three).unwrap();
        assert!(!three.exists());
        chat_remove(&three).unwrap();
        assert!(chat_open(&dir).unwrap().ends_with("3"));
        // folder zniknął poza programem: rozmowę da się usunąć, a niescalona praca zostaje w gałęzi
        let has = |branch: &str| git(&dir, &["rev-parse", "--verify", "-q", branch]).is_ok();
        std::fs::remove_dir_all(&three).unwrap();
        assert!(!git(&three, &["status"]).unwrap_err().contains("os error"));
        chat_remove(&three).unwrap();
        assert!(!has("koordo-chat/3"));
        std::fs::remove_dir_all(&two).unwrap();
        chat_remove(&two).unwrap();
        assert!(has("koordo-chat/2"));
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
