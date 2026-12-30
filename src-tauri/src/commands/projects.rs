//! Projekty: lista, historia, foldery, rozmowy, zadania i technologie.

use super::run::{Runs, Held};
use crate::engine::Config;
use crate::{check, engine, skills, stack, worktree};
use crate::server::Servers;
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::State;

pub(crate) const CONFIG: &str = "koordo.json";

/// Rozmowy i identyfikatory sesji; jego treść zna tylko okno.
pub(crate) const HISTORY: &str = "historia.json";

#[derive(Serialize)]
pub(crate) struct Loaded {
    projects: Vec<Config>,
    /// błąd wczytania: okno niczego wtedy nie zapisuje, żeby nie nadpisać pliku
    error: Option<String>,
}

/// Zespół na pierwszy projekt i czy na komputerze nie ma żadnego programu agenta.
#[tauri::command(async)]
pub(crate) fn first_team() -> (Config, bool) {
    let installed = engine::installed();
    (engine::first_team(&installed), installed.is_empty())
}

#[tauri::command]
pub(crate) fn default_roles() -> Vec<engine::Role> {
    engine::default_roles()
}

#[tauri::command]
pub(crate) fn load(runs: State<Runs>, lang: String) -> Loaded {
    // okno wczytuje się od nowa (start, F5, zmiana języka): starych uruchomień nie da się już ani śledzić,
    // ani zatrzymać, a „Wznów” odpaliłoby obok nich drugie
    if let Ok(mut running) = runs.0.lock() {
        running.clear();
    }
    engine::set_lang(&lang);
    // z błędem okno niczego nie zapisuje, więc istniejącej listy projektów nie da się nadpisać
    let broken = |error: String| (engine::load(None).expect("ustawienia domyślne"), Some(error));
    let (mut projects, error) = match std::fs::read_to_string(CONFIG) {
        // pierwsze uruchomienie: bez projektu, bo bieżący folder to folder programu
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => (Vec::new(), None),
        Err(error) => broken(format!("{CONFIG}: {error}")),
        Ok(text) => match engine::load(Some(&text)) {
            Ok(projects) => (projects, None),
            Err(error) => broken(error),
        },
    };
    // „.” zamieniamy na pełną ścieżkę, żeby projekt miał nazwę
    for project in &mut projects {
        if let Ok(full) = std::path::absolute(&project.folder) {
            project.folder = full;
        }
    }
    Loaded { projects, error }
}

#[tauri::command]
pub(crate) fn save(projects: Vec<Config>) -> Result<(), String> {
    projects.iter().try_for_each(Config::check)?;
    engine::save(&projects, CONFIG.as_ref())
}

/// Brak pliku to pusta historia; inny błąd trafia do okna, żeby nie nadpisało pliku.
#[tauri::command]
pub(crate) fn load_history() -> Result<Option<String>, String> {
    match std::fs::read_to_string(HISTORY) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("{HISTORY}: {error}")),
    }
}

/// Zapis przez plik tymczasowy, żeby przerwany zapis nie uciął historii.
#[tauri::command]
pub(crate) fn save_history(text: String) -> Result<(), String> {
    let tmp = format!("{HISTORY}.tmp");
    std::fs::write(&tmp, text)
        .and_then(|()| std::fs::rename(&tmp, HISTORY))
        .map_err(|e| format!("{} {HISTORY}: {e}", engine::tr("Could not save", "Nie udało się zapisać", "No se pudo guardar")))
}

#[tauri::command(async)]
pub(crate) fn project_skills(folder: PathBuf) -> Vec<skills::Skill> {
    skills::list(&folder, &engine::home(""))
}

/// Które ze ścieżek wpisanych na czacie to foldery udostępniane agentom (bez tych z samego projektu).
#[tauri::command(async)]
pub(crate) fn shared_folders(folder: PathBuf, dirs: Vec<PathBuf>) -> Vec<PathBuf> {
    engine::shared(&dirs).filter(|dir| !dir.starts_with(&folder)).cloned().collect()
}

/// Ikona projektu z typowych miejsc: (typ, zawartość). Duże pliki pomijamy.
#[tauri::command(async)]
pub(crate) fn project_icon(folder: PathBuf) -> Option<(&'static str, Vec<u8>)> {
    const PLACES: [&str; 15] = [
        "src-tauri/icons/icon.png", "public/favicon.svg", "public/favicon.png", "public/favicon.ico",
        "public/logo.svg", "public/logo.png", "app/icon.svg", "app/icon.png", "app/favicon.ico",
        "src/app/icon.svg", "src/app/icon.png", "src/app/favicon.ico", "icon.png", "logo.png", "logo.svg",
    ];
    let path = PLACES.iter().map(|p| folder.join(p)).find(|p| p.metadata().is_ok_and(|m| m.is_file() && m.len() < 512_000))?;
    let mime = match path.extension()?.to_str()? {
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        _ => "image/png",
    };
    Some((mime, std::fs::read(path).ok()?))
}

/// Technologie projektu odczytane z jego plików.
#[tauri::command]
pub(crate) fn project_stack(folder: PathBuf) -> Vec<stack::Tech> {
    stack::detect(&folder)
}

/// Technologie, dla których rejestr npm ma nowszą wersję; sieć, więc poza wątkiem okna.
#[tauri::command(async)]
pub(crate) fn project_updates(folder: PathBuf) -> Vec<stack::Update> {
    stack::updates(&folder)
}

/// Sprawdzenia projektu po aktualizacji paczek (te same co przed wdrożeniem): ile ich było, a przy błędzie nazwa i wynik pierwszego, który nie przeszedł.
#[tauri::command(async)]
pub(crate) fn project_checks(folder: PathBuf) -> Result<usize, String> {
    let checks = check::before_deploy(&folder);
    match checks.iter().find(|c| !c.ok) {
        Some(failed) => Err(format!("{}\n{}", failed.name, failed.output)),
        None => Ok(checks.len()),
    }
}

/// Podnosi technologię do najnowszej wersji; zmienia `package.json` i lockfile projektu, po Twoim kliknięciu.
#[tauri::command(async)]
pub(crate) fn project_update(held: State<Held>, folder: PathBuf, names: Vec<String>) -> Result<String, String> {
    held.accept(&folder);
    stack::update(&folder, &names)
}

/// Zgoda użytkownika na paczki, które npm domyślnie blokuje; zapis tylko w `.npmrc` jego projektu.
#[tauri::command]
pub(crate) fn npm_allow(folder: PathBuf, setting: String) -> Result<(), String> {
    if !["allow-remote", "allow-git"].contains(&setting.as_str()) || !folder.join("package.json").is_file() {
        return Err(engine::tr("Not an npm project.", "To nie jest projekt npm.", "No es un proyecto npm.").into());
    }
    let path = folder.join(".npmrc");
    let old = std::fs::read_to_string(&path).unwrap_or_default();
    if old.lines().any(|line| line.trim().starts_with(&format!("{setting}="))) {
        return Ok(());
    }
    let sep = if old.is_empty() || old.ends_with('\n') { "" } else { "\n" };
    std::fs::write(&path, format!("{old}{sep}{setting}=all\n")).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub(crate) fn git_prepare(folder: PathBuf, create: bool) -> Result<bool, String> {
    worktree::prepare(&folder, create)
}

#[tauri::command(async)]
pub(crate) fn commits(folder: PathBuf) -> Vec<(String, String)> {
    worktree::commits(&folder)
}

#[tauri::command(async)]
pub(crate) fn chat_open(folder: PathBuf) -> Result<PathBuf, String> {
    worktree::chat_open(&folder)
}

#[tauri::command(async)]
pub(crate) fn chat_remove(servers: State<Servers>, folder: PathBuf) -> Result<(), String> {
    // działający serwer trzyma pliki kopii
    servers.stop(&folder);
    worktree::chat_remove(&folder)
}

#[tauri::command(async)]
pub(crate) fn task_start(folder: PathBuf, task: String, revision: Option<String>, keep: Option<bool>) -> Result<Option<worktree::Draft>, String> {
    worktree::start_request(&folder, &task, revision.as_deref(), keep.unwrap_or(false))
}

#[tauri::command(async)]
pub(crate) fn task_branch(folder: PathBuf) -> Option<(String, String)> {
    worktree::task_branch(&folder)
}

#[tauri::command(async)]
pub(crate) fn merge_preview(folder: PathBuf) -> Result<Option<worktree::MergePreview>, String> {
    worktree::merge_preview(&folder)
}

#[tauri::command(async)]
pub(crate) fn task_finish(folder: PathBuf, message: String, manual_branch: Option<String>, preview: Option<worktree::MergePreview>) -> Result<Option<String>, String> {
    worktree::finish_request(&folder, &message, manual_branch.as_deref(), preview.as_ref())
}

/// Otwiera folder projektu w Eksploratorze; tylko istniejący folder, nic innego.
#[tauri::command]
pub(crate) fn open_folder(folder: PathBuf) -> Result<(), String> {
    if !folder.is_dir() {
        return Err(engine::tr("That folder does not exist.", "Ten folder nie istnieje.", "Esa carpeta no existe.").into());
    }
    std::process::Command::new(if cfg!(windows) { "explorer.exe" } else if cfg!(target_os = "macos") { "open" } else { "xdg-open" }).arg(folder).spawn().map(drop).map_err(|e| e.to_string())
}

/// `parent`: wybierasz miejsce na nowy projekt, a nie sam projekt; `share`: folder, który pokazujesz agentowi.
#[tauri::command(async)]
pub(crate) fn pick_folder(window: tauri::WebviewWindow, parent: Option<bool>, share: Option<bool>) -> Option<PathBuf> {
    let title = if parent == Some(true) {
        engine::tr("Where should the new project go?", "Gdzie założyć nowy projekt?", "¿Dónde crear el proyecto nuevo?")
    } else if share == Some(true) {
        engine::tr("Pick a folder to share with the agent", "Wybierz folder dla agenta", "Elige una carpeta para el agente")
    } else {
        engine::tr("Pick a project folder", "Wybierz folder projektu", "Elige la carpeta de un proyecto")
    };
    rfd::FileDialog::new().set_title(title).set_parent(&window).pick_folder()
}

/// Nazwa folderu bez ścieżki i bez tego, czego Windows nie przyjmuje (znaki, kropka na końcu, `CON`, `NUL`).
pub(crate) fn project_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or_default().to_ascii_lowercase();
    let reserved = ["con", "prn", "aux", "nul"].contains(&stem.as_str())
        || (stem.len() == 4 && (stem.starts_with("com") || stem.starts_with("lpt")) && stem.ends_with(|c: char| ('1'..='9').contains(&c)));
    name.starts_with(char::is_alphanumeric)
        && name.chars().count() <= 60
        && name.chars().all(|c| c.is_alphanumeric() || " ._-".contains(c))
        && !name.ends_with(['.', ' '])
        && !reserved
}

fn err_name() -> String {
    engine::tr("The name may contain letters, digits, spaces, dots, hyphens and underscores. It must start with a letter or digit.", "Nazwa może mieć litery, cyfry, spacje, kropki, myślniki i podkreślenia. Musi zaczynać się literą lub cyfrą.", "El nombre puede tener letras, números, espacios, puntos, guiones y guiones bajos. Debe empezar por una letra o un número.").into()
}

fn err_location() -> String {
    engine::tr("That location does not exist.", "To miejsce nie istnieje.", "Esa ubicación no existe.").into()
}

fn err_exists() -> String {
    engine::tr("A folder with this name already exists there. Choose another name or add it as an existing project.", "Jest tam już folder o tej nazwie. Podaj inną nazwę albo dodaj go jako istniejący projekt.", "Ya existe una carpeta con ese nombre. Elige otro nombre o añádela como proyecto existente.").into()
}

/// Zakłada pusty folder nowego projektu. Istniejącego nie rusza; gita dokłada potem `git_prepare`.
#[tauri::command(async)]
pub(crate) fn project_create(parent: PathBuf, name: String) -> Result<PathBuf, String> {
    let name = name.trim();
    if !project_name(name) {
        return Err(err_name());
    }
    if !parent.is_absolute() || !parent.is_dir() {
        return Err(err_location());
    }
    let folder = parent.join(name);
    std::fs::create_dir(&folder).map_err(|e| match e.kind() {
        std::io::ErrorKind::AlreadyExists => err_exists(),
        _ => format!("{}: {e}", engine::tr("Could not create the folder", "Nie udało się założyć folderu", "No se pudo crear la carpeta")),
    })?;
    Ok(folder)
}

/// Szablon z nazwy `koordo-starter-<id>`; żaden inny adres nie przechodzi, więc nie da się wcisnąć innego serwera.
fn template_url(template: &str) -> Result<String, String> {
    let rest = template.strip_prefix("koordo-starter-").filter(|id| !id.is_empty() && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')).ok_or_else(|| engine::tr("Unknown template.", "Nieznany szablon.", "Plantilla desconocida.").to_string())?;
    Ok(format!("https://github.com/Mil0s7/koordo-starter-{rest}.git"))
}

fn clone_template(parent: &Path, name: &str, url: &str) -> Result<(), String> {
    crate::update::git(parent, &["clone", "--depth", "1", url, name])
        .map(drop)
        .map_err(|e| format!("{}: {e}", engine::tr("Could not download the template", "Nie udało się pobrać szablonu", "No se pudo descargar la plantilla")))
}

/// Klonuje template projektu w wybrane miejsce; folder musi być nowy, a nazwa taka sama jak przy zwykłym projekcie.
#[tauri::command(async)]
pub(crate) fn starter_clone(parent: PathBuf, name: String, template: String) -> Result<PathBuf, String> {
    let name = name.trim();
    if !project_name(name) {
        return Err(err_name());
    }
    let url = template_url(&template)?;
    if !parent.is_absolute() || !parent.is_dir() {
        return Err(err_location());
    }
    let folder = parent.join(name);
    if folder.exists() {
        return Err(err_exists());
    }
    clone_template(&parent, name, &url)?;
    Ok(folder)
}

#[cfg(test)]
mod tests {
    #[test]
    fn creates_a_new_project_folder_only_once() {
        let parent = std::env::temp_dir().join(format!("koordo-new-{}", std::process::id()));
        std::fs::create_dir_all(&parent).unwrap();
        let made = super::project_create(parent.clone(), " mój sklep 2 ".into()).unwrap();
        assert!(made == parent.join("mój sklep 2") && made.is_dir());
        assert!(super::project_create(parent.clone(), "mój sklep 2".into()).is_err());
        for name in ["", "..", "../zly", "a\\b", "a/b", "C:x", "a:b", "x.", ".ukryty", "con", "NUL.txt", "Com1", &"a".repeat(61)] {
            assert!(super::project_create(parent.clone(), name.into()).is_err(), "{name}");
        }
        assert!(super::project_create(parent.join("brak"), "ok".into()).is_err() && super::project_create("wzgledny".into(), "ok".into()).is_err());
        assert_eq!(std::fs::read_dir(&parent).unwrap().count(), 1);
        std::fs::remove_dir_all(&parent).unwrap();
    }

    #[test]
    fn clones_a_template_into_a_new_folder_only() {
        let parent = std::env::temp_dir().join(format!("koordo-starter-{}", std::process::id()));
        std::fs::create_dir_all(&parent).unwrap();
        let seed = parent.join("seed");
        std::fs::create_dir(&seed).unwrap();
        crate::update::git(&seed, &["init", "-q"]).unwrap();
        std::fs::write(seed.join("AGENTS.md"), "# team\n").unwrap();
        crate::update::git(&seed, &["add", "."]).unwrap();
        crate::update::git(&seed, &["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"]).unwrap();
        super::clone_template(&parent, "nowy", seed.to_str().unwrap()).unwrap();
        assert!(parent.join("nowy").join("AGENTS.md").is_file());
        assert!(super::clone_template(&parent, "nowy", seed.to_str().unwrap()).is_err());
        assert!(super::template_url("koordo-starter-saas").unwrap().starts_with("https://github.com/Mil0s7/koordo-starter-saas.git"));
        assert!(super::template_url("https://zly.pl/x").is_err());
        assert!(super::template_url("koordo-starter-../zly").is_err());
        std::fs::remove_dir_all(&parent).unwrap();
    }
}
