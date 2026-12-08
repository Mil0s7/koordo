//! Cienka warstwa między oknem (React) a silnikiem agentów.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engine;

use engine::{Account, Agent, Config, Event, Tool};
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Emitter, Manager, State};

const CONFIG: &str = "mysl.json";
/// Rozmowy i identyfikatory sesji; jego treść zna tylko okno.
const HISTORY: &str = "historia.json";

/// Działające procesy; usunięcie wpisu zabija proces.
#[derive(Default)]
struct Runs(Mutex<HashMap<u64, engine::Run>>);

#[derive(Serialize)]
struct Loaded {
    projects: Vec<Config>,
    /// błąd wczytania: okno niczego wtedy nie zapisuje, żeby nie nadpisać pliku
    error: Option<String>,
}

#[derive(Clone, Serialize)]
struct AgentEvent<'a> {
    run: u64,
    #[serde(flatten)]
    event: &'a Event,
}

#[tauri::command]
fn load() -> Loaded {
    let (mut projects, error) = match engine::load(std::fs::read_to_string(CONFIG).ok().as_deref()) {
        Ok(projects) => (projects, None),
        Err(error) => (engine::load(None).expect("ustawienia domyślne"), Some(error)),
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
fn save(projects: Vec<Config>) -> Result<(), String> {
    projects.iter().try_for_each(Config::check)?;
    engine::save(&projects, CONFIG.as_ref())
}

/// Brak pliku to pusta historia; inny błąd trafia do okna, żeby nie nadpisało pliku.
#[tauri::command]
fn load_history() -> Result<Option<String>, String> {
    match std::fs::read_to_string(HISTORY) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("{HISTORY}: {error}")),
    }
}

/// Zapis przez plik tymczasowy, żeby przerwany zapis nie uciął historii.
#[tauri::command]
fn save_history(text: String) -> Result<(), String> {
    let tmp = format!("{HISTORY}.tmp");
    std::fs::write(&tmp, text)
        .and_then(|()| std::fs::rename(&tmp, HISTORY))
        .map_err(|e| format!("Nie udało się zapisać {HISTORY}: {e}"))
}

/// `async`, bo uruchamia narzędzie i trwa kilka sekund.
#[tauri::command(async)]
fn account(tool: Tool) -> Account {
    engine::account(tool)
}

#[tauri::command(async)]
fn send(
    app: tauri::AppHandle,
    runs: State<Runs>,
    run: u64,
    folder: PathBuf,
    agent: Agent,
    instructions: String,
    prompt: String,
    session: Option<String>,
) -> Result<(), String> {
    // blokada na czas startu, żeby „Done” nie wyprzedziło wpisania procesu na listę
    let mut running = runs.0.lock().map_err(|e| e.to_string())?;
    let handle = app.clone();
    let on_event = move |event: Event| {
        let _ = handle.emit("agent", AgentEvent { run, event: &event });
        if event == Event::Done {
            if let Ok(mut running) = handle.state::<Runs>().0.lock() {
                running.remove(&run);
            }
        }
    };
    let process = engine::start(&folder, &agent, &instructions, &prompt, session.as_deref(), on_event)?;
    running.insert(run, process);
    Ok(())
}

#[tauri::command]
fn stop(runs: State<Runs>, ids: Vec<u64>) {
    if let Ok(mut running) = runs.0.lock() {
        running.retain(|id, _| !ids.contains(id));
    }
}

#[tauri::command(async)]
fn pick_folder(window: tauri::WebviewWindow) -> Option<PathBuf> {
    rfd::FileDialog::new().set_title("Wybierz folder projektu").set_parent(&window).pick_folder()
}

/// Windows sam przyciemnia pasek tytułu nieaktywnego okna, więc ustawiamy mu stały kolor (Windows 11).
#[cfg(windows)]
fn paint_title_bar(window: &impl raw_window_handle::HasWindowHandle, [r, g, b]: [u8; 3]) {
    use raw_window_handle::RawWindowHandle;
    #[link(name = "dwmapi")]
    unsafe extern "system" {
        fn DwmSetWindowAttribute(hwnd: isize, attribute: u32, value: *const u32, size: u32) -> i32;
    }
    const CAPTION_COLOR: u32 = 35;
    let Ok(handle) = window.window_handle() else { return };
    let RawWindowHandle::Win32(handle) = handle.as_raw() else { return };
    let bgr = u32::from_le_bytes([r, g, b, 0]);
    // starszy Windows zwraca błąd i zostawia swój kolor, co jest w porządku
    // SAFETY: uchwyt pochodzi z żywego okna, a wskaźnik pokazuje na 4 bajty
    unsafe { DwmSetWindowAttribute(handle.hwnd.get(), CAPTION_COLOR, &bgr, 4) };
}

fn main() {
    // `tauri dev` startuje w src-tauri, a mysl.json leży w folderze projektu
    if std::env::current_dir().is_ok_and(|dir| dir.ends_with("src-tauri")) {
        let _ = std::env::set_current_dir("..");
    }
    tauri::Builder::default()
        .manage(Runs::default())
        .invoke_handler(tauri::generate_handler![load, save, load_history, save_history, account, send, stop, pick_folder])
        .setup(|app| {
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                // ten sam kolor co pasek projektów (--bar w styles.css)
                paint_title_bar(&window, [0x20, 0x20, 0x20]);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("nie udało się uruchomić okna")
        .run(|app, event| {
            // agenci nie mogą przeżyć zamknięcia okna
            if let tauri::RunEvent::Exit = event {
                if let Ok(mut running) = app.state::<Runs>().0.lock() {
                    running.clear();
                }
            }
        });
}
