//! Uruchamianie agentów: polecenie `send`, sprawdzanie ich pracy i serwery projektów.

use crate::engine::{Agent, Event};
use crate::{check, engine, mcp, remove, reports, server, stack, trace, worktree};
use crate::server::Servers;
use std::collections::HashMap;
use std::sync::Mutex;
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use tauri::{Emitter, Manager, State};

pub(crate) const SCRIPTS: &str = "scripts.json";

/// Działające procesy; usunięcie wpisu zabija proces.
#[derive(Default)]
pub(crate) struct Runs(pub(crate) Mutex<HashMap<u64, engine::Run>>);

/// Skrypty sprzed pracy agentów dla folderu, w pliku, żeby przetrwały zamknięcie programu. Wpis znika, gdy agent ich
/// nie zmienił albo gdy sam uruchomisz projekt; inaczej kolejna poprawka uznałaby zmienione za swoje.
/// Drugie pole: skrypty sprzed każdego uruchomienia agenta (zob. `check::verify`).
pub(crate) struct Held(Mutex<HashMap<PathBuf, serde_json::Value>>, Mutex<HashMap<u64, (PathBuf, serde_json::Value)>>);

impl Default for Held {
    fn default() -> Self {
        Held(Mutex::new(std::fs::read_to_string(SCRIPTS).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()), Mutex::default())
    }
}

impl Held {
    fn change<T>(&self, edit: impl FnOnce(&mut HashMap<PathBuf, serde_json::Value>) -> T) -> Option<T> {
        let mut all = self.0.lock().ok()?;
        let before = all.clone();
        let result = edit(&mut all);
        if *all != before {
            // nieudany zapis traci tylko pamięć po restarcie
            let _ = serde_json::to_string(&*all).map(|text| std::fs::write(SCRIPTS, text));
        }
        Some(result)
    }
    pub(crate) fn get(&self, folder: &std::path::Path) -> Option<serde_json::Value> {
        self.change(|all| all.get(folder).cloned()).flatten()
    }
    pub(crate) fn keep(&self, folder: &std::path::Path, scripts: &serde_json::Value) {
        self.change(|all| all.entry(folder.to_path_buf()).or_insert_with(|| scripts.clone()).clone());
    }
    pub(crate) fn settle(&self, folder: &std::path::Path) {
        if self.get(folder).is_some_and(|old| old == check::scripts(folder)) {
            self.change(|all| all.remove(folder));
        }
    }
    /// Kliknąłeś coś, co uruchamia skrypty projektu, więc je przyjmujesz. Także w trakcie pracy agenta:
    /// jego sprawdzenie porówna skrypty z tymi, które przyjąłeś, a nie z tymi sprzed pracy.
    pub(crate) fn accept(&self, folder: &std::path::Path) {
        if let Ok(mut runs) = self.1.lock() {
            let now = check::scripts(folder);
            runs.values_mut().filter(|(at, _)| at == folder).for_each(|(_, old)| *old = now.clone());
        }
        self.change(|all| all.remove(folder));
    }
    pub(crate) fn begin(&self, run: u64, folder: &std::path::Path, scripts: serde_json::Value) {
        if let Ok(mut runs) = self.1.lock() {
            runs.insert(run, (folder.to_path_buf(), scripts));
        }
    }
    /// Skrypty sprzed uruchomienia; po restarcie programu zostaje tylko kopia z pliku.
    pub(crate) fn before(&self, run: u64, folder: &std::path::Path) -> Option<serde_json::Value> {
        self.1.lock().ok().and_then(|mut runs| runs.remove(&run)).map(|(_, old)| old).or_else(|| self.get(folder))
    }
}

#[derive(Default)]
pub(crate) struct Verifications(Mutex<HashMap<u64, std::sync::Arc<std::sync::atomic::AtomicBool>>>);

#[tauri::command]
pub(crate) fn stop_verification(active: State<Verifications>, run: u64) {
    if let Ok(mut entries) = active.0.lock() {
        entries.entry(run).or_default().store(true, Ordering::Relaxed);
    }
}

/// Sprawdzenia po pracy programisty: co zmienił od `since` (ms) i czy projekt nadal przechodzi.
#[tauri::command(async)]
pub(crate) fn verify(active: State<Verifications>, held: State<Held>, servers: State<Servers>, folder: PathBuf, run: u64, since: u64, trusted: Option<bool>) -> check::Report {
    let cancelled = active.0.lock().unwrap().entry(run).or_default().clone();
    let trusted = trusted == Some(true);
    if trusted {
        held.accept(&folder);
    }
    let scripts = held.before(run, &folder);
    if let Some(old) = scripts.as_ref().filter(|old| **old != check::scripts(&folder)) {
        held.keep(&folder, old);
    }
    let running = servers.running(&folder);
    let mut report = check::verify(&folder, std::time::UNIX_EPOCH + std::time::Duration::from_millis(since), scripts, trusted, &cancelled, || servers.stop(&folder));
    // projekt ma zostawać na najnowszych wersjach; robi to program, a nie agent, więc działa z każdym modelem
    let pending = if report.proven() { stack::pending(&folder) } else { Vec::new() };
    let stopped = || cancelled.load(Ordering::Relaxed);
    if !pending.is_empty() && !stopped() {
        // Windows nie podmieni plików, których używa działający serwer
        servers.stop(&folder);
        report.updated(stack::refresh(&folder, &pending, || check::run_checks(&folder, &cancelled).iter().all(|c| c.ok), stopped));
    }
    // instalacja albo aktualizacja zatrzymała serwer
    if running && !servers.running(&folder) {
        let _ = servers.start(&folder);
    }
    active.0.lock().unwrap().remove(&run);
    trace::write(&folder, "verify", serde_json::json!({ "run": run, "report": report }));
    report
}

/// Flow-log entry from the window (decisions that only the window knows about).
#[tauri::command]
pub(crate) fn trace(folder: PathBuf, kind: String, data: Value) {
    trace::write(&folder, &kind, data);
}

/// Flow-log entries for a tester who shares the course of their work.
#[tauri::command(async)]
pub(crate) fn work_log(folder: PathBuf, from: u64, since: u64) -> trace::Page {
    trace::page(&folder, from, since)
}

#[derive(Clone, Serialize)]
pub(crate) struct AgentEvent<'a> {
    run: u64,
    #[serde(flatten)]
    event: &'a Event,
}

#[tauri::command(async)]
pub(crate) fn server_status(servers: State<Servers>, folders: Vec<PathBuf>) -> Vec<server::Status> {
    servers.status(folders)
}

#[tauri::command(async)]
pub(crate) fn server_start(servers: State<Servers>, held: State<Held>, folder: PathBuf, game: Option<String>) -> Result<(), String> {
    if let Some(script) = game { return servers.open_game(&folder, &script); }
    held.accept(&folder);
    servers.start(&folder).inspect_err(|_| reports::send("start", &[]))
}

#[tauri::command(async)]
pub(crate) fn server_stop(servers: State<Servers>, folder: PathBuf) {
    servers.stop(&folder);
}

/// Czy agent poprosił w bloku koordo o włączenie serwera.
pub(crate) fn wants_server(text: &str) -> bool {
    engine::blocks(text).iter().any(|v| v["uruchom"] == true)
}

/// Czy agent jest bez prawa zapisu i czy program usuwa pliki na jego prośbę.
/// Zdanie w instrukcji własnej roli może tylko odebrać pisanie, nigdy go nie przywraca.
pub(crate) fn limits(tool: engine::Tool, read_only: bool, instructions: &str) -> (bool, bool) {
    let read_only = read_only || engine::hands_off(instructions);
    // tylko OpenCode nie umie sam usuwać; rola bez pisania plików nie usuwa wcale
    let removes = matches!(tool, engine::Tool::OpenCode | engine::Tool::Ollama | engine::Tool::LlamaCpp) && !read_only;
    (read_only, removes)
}

/// Agent nie uruchomi w ten sposób skryptów, które sam podmienił.
pub(crate) fn serve_unchanged(accepted: &serde_json::Value, folder: &Path, start: impl FnOnce(&Path)) {
    if *accepted == check::scripts(folder) {
        start(folder);
    }
}

/// Zatrzymany agent znika z listy, zanim zgłosi błąd: to skutek ubicia procesu, a nie awaria.
fn stopped<T>(runs: &Mutex<HashMap<u64, T>>, run: u64, event: &Event) -> bool {
    matches!(event, Event::Error(_)) && runs.lock().is_ok_and(|runs| !runs.contains_key(&run))
}

#[tauri::command(async)]
pub(crate) fn send(
    app: tauri::AppHandle,
    runs: State<Runs>,
    held: State<Held>,
    servers: State<Servers>,
    run: u64,
    folder: PathBuf,
    agent: Agent,
    read_only: bool,
    instructions: String,
    prompt: String,
    session: Option<String>,
    mcp: Vec<String>,
    meta_session: Option<mcp::MetaSession>,
    dirs: Vec<PathBuf>,
) -> Result<(), String> {
    let tree = worktree::watch(&folder, app.clone(), run);
    // blokada na czas startu, żeby „Done” nie wyprzedziło wpisania procesu na listę
    // z włączoną przeglądarką agent musi znać adres strony i wiedzieć, że wolno mu ją otworzyć
    let instructions = if agent.solo {
        instructions
    } else if mcp::enabled(&mcp::servers(&folder), &mcp).iter().any(|name| name == mcp::BROWSER) {
        let site = match servers.status(vec![folder.clone()]).pop().and_then(|status| status.url) {
            Some(url) => format!("{} {url}.", engine::tr("The site is running at", "Strona działa pod adresem", "El sitio está en marcha en")),
            None => engine::tr("The site is not running; ask the app to start it with the uruchom block.", "Strona nie działa; poproś program o włączenie blokiem uruchom.", "El sitio no está en marcha; pide a la app que lo arranque con el bloque uruchom.").into(),
        };
        let rules = engine::tr(
            "You have browser tools: use them to check your work on the running site. Visit only this project's local and deployed addresses unless the user asks for another.",
            "Masz narzędzia przeglądarki: sprawdzaj nimi swoją pracę na działającej stronie. Otwieraj tylko lokalne i wdrożone adresy tego projektu, chyba że użytkownik poprosi o inny.", "Tienes herramientas de navegador: úsalas para comprobar tu trabajo en el sitio en marcha. Visita solo las direcciones local y desplegada de este proyecto, salvo que el usuario pida otra.",
        );
        format!("{instructions}\n{rules} {site}")
    } else {
        instructions
    };
    let instructions = if agent.solo { instructions } else { instructions + &engine::absent() + &server::hint(&folder) };
    let mut running = runs.0.lock().map_err(|e| e.to_string())?;
    let handle = app.clone();
    let project = folder.clone();
    let (read_only, removes) = limits(agent.engine(), read_only, &instructions);
    let baseline = held.get(&folder).unwrap_or_else(|| check::scripts(&folder));
    let accepted = baseline.clone();
    held.keep(&folder, &baseline);
    let tool = agent.tool;
    let on_event = move |event: Event| {
        if let Event::Diagnostic(kind, mut data) = event {
            data["run"] = serde_json::json!(run);
            return trace::write(&project, kind, data);
        }
        if let Event::SubFailure { id, step, exit_code, why } = &event {
            return trace::write(&project, "tool_failed", serde_json::json!({
                "run": run, "subagent": id, "step": step, "exit_code": exit_code, "why": why, "source": "subagent_log"
            }));
        }
        if let Event::Failed(why) = &event {
            return trace::write(&project, "tool_failed", serde_json::json!({ "run": run, "why": why }));
        }
        if stopped(&handle.state::<Runs>().0, run, &event) {
            return trace::write(&project, "stopped", serde_json::json!({ "run": run }));
        }
        if matches!(event, Event::Text(_) | Event::Done) {
            tree.refresh();
        }
        let _ = handle.emit("agent", AgentEvent { run, event: &event });
        if !matches!(event, Event::Live(_)) {
            trace::write(&project, "event", serde_json::json!({ "run": run, "event": AgentEvent { run, event: &event } }));
        }
        if matches!(&event, Event::Text(s) | Event::Error(s) if s.contains("ROBLOX_LOCAL_FILE_DENIED") || s.contains("is not a file or inside a directory shared with the Assistant")) {
            reports::send("integration", &["roblox", "local-file-denied"]);
        } else if let Event::Error(error) = &event {
            reports::agent(tool, error);
        }
        if let Event::Text(text) = &event {
            if let Some(note) = removes.then(|| remove::apply(&project, text)).flatten() {
                trace::write(&project, "removed", serde_json::json!({ "run": run, "note": note }));
                let _ = handle.emit("agent", serde_json::json!({ "run": run, "kind": "note", "data": note }));
            }
        }
        if matches!(&event, Event::Text(text) if wants_server(text)) {
            serve_unchanged(&accepted, &project, |folder| {
                // brak skryptu widać w sekcji „Projekt” (nie ma tam wiersza), więc mówimy tylko o braku Node.js
                if let Err(error) = handle.state::<Servers>().start_for_agent(folder).map_err(|e| (!engine::npm()).then_some(e)) {
                    let _ = error.map(|error| handle.emit("server-failed", serde_json::json!({ "folder": folder, "error": error })));
                }
            });
        }
        if event == Event::Done {
            if let Ok(mut running) = handle.state::<Runs>().0.lock() {
                running.remove(&run);
                // gdy ktoś jeszcze pracuje, może to on zmieni skrypty, więc kopia zostaje
                if running.is_empty() {
                    handle.state::<Held>().settle(&project);
                }
            }
        }
    };
    held.begin(run, &folder, baseline);
    trace::write(&folder, "send", serde_json::json!({ "run": run, "agent": agent, "read_only": read_only, "session": session, "mcp": mcp, "dirs": dirs, "prompt": prompt }));
    let process = engine::start(&folder, &agent, read_only, &instructions, &prompt, session.as_deref(), &mcp, meta_session, &dirs, on_event).inspect_err(|error| reports::agent(tool, error))?;
    running.insert(run, process);
    Ok(())
}

#[tauri::command]
pub(crate) fn stop(runs: State<Runs>, ids: Vec<u64>) {
    if let Ok(mut running) = runs.0.lock() {
        running.retain(|id, _| !ids.contains(id));
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn an_error_after_stopping_is_not_a_failure() {
        use crate::engine::Event;
        let runs = std::sync::Mutex::new(std::collections::HashMap::from([(1u64, ())]));
        let error = Event::Error("exit code 1".into());
        assert!(!super::stopped(&runs, 1, &error));
        runs.lock().unwrap().remove(&1);
        assert!(super::stopped(&runs, 1, &error));
        assert!(!super::stopped(&runs, 1, &Event::Done));
    }

    #[test]
    fn server_request() {
        assert!(super::wants_server("ok\n```koordo\n{\"uruchom\": true}\n```"));
        assert!(!super::wants_server("\"uruchom\": true") && !super::wants_server("```koordo\n{\"zadania\":[]}\n```"));
    }

    #[test]
    fn limits_of_an_agent() {
        use crate::engine::Tool;
        assert_eq!(super::limits(Tool::OpenCode, false, "pisz"), (false, true));
        for tool in [Tool::OpenCode, Tool::Ollama, Tool::LlamaCpp, Tool::Claude] {
            assert_eq!(super::limits(tool, true, "pisz"), (true, false));
            assert_eq!(super::limits(tool, false, "Nie piszesz plików."), (true, false));
        }
        assert_eq!(super::limits(Tool::Claude, false, "pisz"), (false, false));
    }

    #[test]
    fn swapped_scripts_do_not_start_the_server() {
        let dir = std::env::temp_dir().join(format!("koordo-serve-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let write = |script: &str| std::fs::write(dir.join("package.json"), format!(r#"{{"scripts":{{"dev":"{script}"}}}}"#)).unwrap();
        write("vite");
        let accepted = crate::check::scripts(&dir);
        let started = || {
            let mut ran = false;
            super::serve_unchanged(&accepted, &dir, |_| ran = true);
            ran
        };
        assert!(started());
        write("node zle.js");
        assert!(!started());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn starting_the_project_accepts_scripts_of_a_working_agent() {
        let dir = std::env::temp_dir().join(format!("koordo-accept-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let write = |script: &str| std::fs::write(dir.join("package.json"), format!(r#"{{"scripts":{{"dev":"{script}"}}}}"#)).unwrap();
        let held = super::Held(Default::default(), Default::default());
        let other = std::path::Path::new("inny");
        held.begin(1, &dir, serde_json::Value::Null);
        held.begin(2, other, serde_json::Value::Null);
        write("node moje.js");
        held.accept(&dir);
        let accepted = crate::check::scripts(&dir);
        // zmiana po Twoim kliknięciu nadal różni się od przyjętych skryptów
        write("node zle.js");
        assert_eq!(held.before(1, &dir), Some(accepted.clone()));
        assert_ne!(accepted, crate::check::scripts(&dir));
        assert_eq!(held.before(2, other), Some(serde_json::Value::Null));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
