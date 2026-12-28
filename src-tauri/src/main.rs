//! Cienka warstwa między oknem (React) a silnikiem agentów.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod check;
mod install;
mod cloud;
mod drop;
mod engine;
mod lan;
#[cfg(test)]
mod live;
mod memory;
mod private;
mod publish;
mod railway;
mod sentry;
mod resend;
mod oauth;
mod opencode;
mod remove;
mod reports;
mod update;
mod mcp;
mod gcloud;
mod hostenv;
mod netlify;
mod server;
mod signin;
mod skills;
mod spending;
mod stack;
mod subagents;
mod smtp;
mod supabase;
mod trace;
mod vercel;
#[cfg_attr(not(windows), path = "keyring.rs")]
mod vault;
mod worktree;

use engine::{Account, Agent, Config, Event, Tool};
use serde::Serialize;
use serde_json::Value;
use server::Servers;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{Emitter, Manager, State};

const CONFIG: &str = "koordo.json";
/// Rozmowy i identyfikatory sesji; jego treść zna tylko okno.
const HISTORY: &str = "historia.json";
const SCRIPTS: &str = "scripts.json";

/// Działające procesy; usunięcie wpisu zabija proces.
#[derive(Default)]
struct Runs(Mutex<HashMap<u64, engine::Run>>);

/// Skrypty sprzed pracy agentów dla folderu, w pliku, żeby przetrwały zamknięcie programu. Wpis znika, gdy agent ich
/// nie zmienił albo gdy sam uruchomisz projekt; inaczej kolejna poprawka uznałaby zmienione za swoje.
/// Drugie pole: skrypty sprzed każdego uruchomienia agenta (zob. `check::verify`).
struct Held(Mutex<HashMap<PathBuf, serde_json::Value>>, Mutex<HashMap<u64, (PathBuf, serde_json::Value)>>);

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
    fn get(&self, folder: &std::path::Path) -> Option<serde_json::Value> {
        self.change(|all| all.get(folder).cloned()).flatten()
    }
    fn keep(&self, folder: &std::path::Path, scripts: &serde_json::Value) {
        self.change(|all| all.entry(folder.to_path_buf()).or_insert_with(|| scripts.clone()).clone());
    }
    fn settle(&self, folder: &std::path::Path) {
        if self.get(folder).is_some_and(|old| old == check::scripts(folder)) {
            self.change(|all| all.remove(folder));
        }
    }
    /// Kliknąłeś coś, co uruchamia skrypty projektu, więc je przyjmujesz. Także w trakcie pracy agenta:
    /// jego sprawdzenie porówna skrypty z tymi, które przyjąłeś, a nie z tymi sprzed pracy.
    fn accept(&self, folder: &std::path::Path) {
        if let Ok(mut runs) = self.1.lock() {
            let now = check::scripts(folder);
            runs.values_mut().filter(|(at, _)| at == folder).for_each(|(_, old)| *old = now.clone());
        }
        self.change(|all| all.remove(folder));
    }
    fn begin(&self, run: u64, folder: &std::path::Path, scripts: serde_json::Value) {
        if let Ok(mut runs) = self.1.lock() {
            runs.insert(run, (folder.to_path_buf(), scripts));
        }
    }
    /// Skrypty sprzed uruchomienia; po restarcie programu zostaje tylko kopia z pliku.
    fn before(&self, run: u64, folder: &std::path::Path) -> Option<serde_json::Value> {
        self.1.lock().ok().and_then(|mut runs| runs.remove(&run)).map(|(_, old)| old).or_else(|| self.get(folder))
    }
}
#[derive(Default)]
struct Verifications(Mutex<HashMap<u64, std::sync::Arc<std::sync::atomic::AtomicBool>>>);

#[tauri::command]
fn stop_verification(active: State<Verifications>, run: u64) {
    if let Ok(mut entries) = active.0.lock() {
        entries.entry(run).or_default().store(true, Ordering::Relaxed);
    }
}

/// Sprawdzenia po pracy programisty: co zmienił od `since` (ms) i czy projekt nadal przechodzi.
#[tauri::command(async)]
fn verify(active: State<Verifications>, held: State<Held>, servers: State<Servers>, folder: PathBuf, run: u64, since: u64, trusted: Option<bool>) -> check::Report {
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
fn trace(folder: PathBuf, kind: String, data: Value) {
    trace::write(&folder, &kind, data);
}

// folderem programu jest bieżący folder: tam leżą ustawienia i start.bat
#[tauri::command(async)]
fn release_notes(version: Option<String>) -> Result<String, String> {
    update::notes(version.as_deref())
}

#[tauri::command(async)]
fn update_check(app: tauri::AppHandle) -> Result<update::Update, String> {
    update::check(".".as_ref(), &app.package_info().version.to_string())
}

#[tauri::command]
fn reports_ready() -> bool {
    reports::ready()
}

#[tauri::command]
fn reports_allow(on: bool, version: String) {
    reports::allow(on, version);
}

/// Błąd okna: nazwa i miejsca w plikach Koordo.
#[tauri::command]
fn report_window(name: String, frames: Vec<String>) {
    let words: Vec<&str> = std::iter::once(&name).chain(frames.iter().take(3)).map(String::as_str).collect();
    reports::send("window", &words);
}

#[tauri::command(async)]
fn update_apply(app: tauri::AppHandle) -> Result<(), String> {
    apply_update(app).inspect_err(|_| reports::send("update", &[]))
}

fn apply_update(app: tauri::AppHandle) -> Result<(), String> {
    // zainstalowany z instalatora: pobieramy nowy instalator i zamykamy program
    if !update::installed_from_git(".".as_ref()) {
        // zbudowany samemu na Linuksie: nie ma czego podmienić, więc otwieramy stronę z wydaniem
        if !update::in_place() {
            return open_url("https://github.com/Mil0s7/koordo/releases/latest".into());
        }
        update::install(&app.package_info().version.to_string())?;
        app.exit(0);
        return Ok(());
    }
    update::apply(".".as_ref())?;
    // w trybie dev narzędzia same przebudują zmienione pliki
    if !cfg!(debug_assertions) {
        update::rebuild(".".as_ref())?;
        app.exit(0);
    }
    Ok(())
}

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

/// Zespół na pierwszy projekt i czy na komputerze nie ma żadnego programu agenta.
#[tauri::command(async)]
fn first_team() -> (Config, bool) {
    let installed = engine::installed();
    (engine::first_team(&installed), installed.is_empty())
}

#[tauri::command]
fn default_roles() -> Vec<engine::Role> {
    engine::default_roles()
}

#[tauri::command]
fn load(runs: State<Runs>, lang: String) -> Loaded {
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
        .map_err(|e| format!("{} {HISTORY}: {e}", engine::tr("Could not save", "Nie udało się zapisać", "No se pudo guardar")))
}

/// `async`, bo uruchamia narzędzie i trwa kilka sekund.
#[tauri::command(async)]
fn account(tool: Tool) -> Account {
    engine::account(tool)
}

/// Zainstalowani agenci z informacją o nowszych wersjach; każdy sprawdzany osobnym wątkiem.
#[tauri::command(async)]
fn cli_versions() -> Vec<engine::Cli> {
    std::thread::scope(|scope| {
        let checks: Vec<_> = Tool::ALL.into_iter().map(|tool| scope.spawn(move || engine::cli(tool))).collect();
        checks.into_iter().filter_map(|check| check.join().ok().flatten()).collect()
    })
}

#[tauri::command(async)]
fn missing_programs(folder: Option<PathBuf>) -> Vec<Value> {
    engine::missing(folder.as_deref())
}

/// Polecenie, którym karta zainstaluje program; bez niego zostaje przycisk ze stroną.
#[tauri::command]
fn install_plan(program: String) -> Option<String> {
    install::plan(&program).map(|plan| plan.join(" ").replace(install::GET, "get.sh").replace(install::GET_OPENCODE, "https://registry.npmjs.org/@opencode/cli"))
}

#[tauri::command(async)]
fn install_program(program: String, update: Option<bool>) -> Result<(), String> {
    install::run(&program, update.unwrap_or(false)).inspect_err(|_| reports::send(if update == Some(true) { "program-update" } else { "install" }, &[&program]))
}

/// Node albo Python w wersji, której ten projekt nie przyjmie.
#[tauri::command(async)]
fn outdated_programs(folder: PathBuf) -> Vec<Value> {
    install::outdated(&folder)
}

/// Logowanie do agenta z przycisku; `true`, gdy już się udało.
#[tauri::command(async)]
fn agent_login(tool: Tool) -> Result<bool, String> {
    signin::run(tool)
}

/// Logowanie OpenCode w oknie (opencode.rs); poświadczenia zapisuje samo OpenCode.
#[tauri::command(async)]
fn opencode_providers() -> Result<Vec<Value>, String> {
    opencode::providers()
}

#[tauri::command(async)]
fn opencode_key(provider: String, key: String, form: Value) -> Result<(), String> {
    opencode::key(&provider, &key, form)
}

#[tauri::command(async)]
fn opencode_oauth(provider: String, method: String, form: Value) -> Result<Value, String> {
    opencode::oauth(&provider, &method, form)
}

#[tauri::command(async)]
fn opencode_oauth_code(provider: String, attempt: String, code: String) -> Result<(), String> {
    opencode::code(&provider, &attempt, &code)
}

#[tauri::command(async)]
fn opencode_oauth_wait(provider: String, attempt: String) -> Result<(), String> {
    opencode::wait(&provider, &attempt)
}

#[tauri::command(async)]
fn opencode_oauth_cancel(provider: String, attempt: String) -> Result<(), String> {
    opencode::cancel(&provider, &attempt)
}

#[tauri::command(async)]
fn opencode_close() {
    opencode::close();
}

#[tauri::command(async)]
fn cli_update(tool: Tool) -> Result<engine::Cli, String> {
    engine::cli_update(tool)
}

#[tauri::command(async)]
fn usage() -> (String, String, String, String) {
    engine::usage()
}

#[tauri::command(async)]
fn spending() -> spending::Spending {
    spending::read()
}

#[tauri::command(async)]
fn mcp_servers(folder: PathBuf) -> Vec<mcp::Entry> {
    mcp::entries(&folder)
}

#[tauri::command(async)]
fn blender_status() -> Value {
    mcp::blender_status()
}

#[tauri::command(async)]
fn blender_connect() -> Result<(), String> {
    mcp::blender_connect()
}

#[tauri::command(async)]
fn blender_open() -> Result<(), String> {
    mcp::blender_open()
}

#[tauri::command]
fn roblox_status() -> Value {
    mcp::roblox_status()
}

#[tauri::command]
fn roblox_open() -> Result<(), String> {
    mcp::roblox_open(None)
}

#[tauri::command(async)]
fn project_skills(folder: PathBuf) -> Vec<skills::Skill> {
    skills::list(&folder, &engine::home(""))
}

/// Które ze ścieżek wpisanych na czacie to foldery udostępniane agentom (bez tych z samego projektu).
#[tauri::command(async)]
fn shared_folders(folder: PathBuf, dirs: Vec<PathBuf>) -> Vec<PathBuf> {
    engine::shared(&dirs).filter(|dir| !dir.starts_with(&folder)).cloned().collect()
}

/// Ikona projektu z typowych miejsc: (typ, zawartość). Duże pliki pomijamy.
#[tauri::command(async)]
fn project_icon(folder: PathBuf) -> Option<(&'static str, Vec<u8>)> {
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

/// Projekt przygotowany pod Vercel, ale jeszcze niewdrożony: typowa strona nie ma `vercel.json`, a tylko `.vercel` w `.gitignore`
/// albo paczkę Vercela. Szablony (np. Next.js) dopisują `.vercel` same, więc konfiguracja innego hostingu ma pierwszeństwo.
fn for_vercel(folder: &Path) -> bool {
    if ["netlify.toml", "railway.json", "railway.toml", "wrangler.toml", "wrangler.json", "wrangler.jsonc"].iter().any(|name| folder.join(name).is_file()) {
        return false;
    }
    let ignored = std::fs::read_to_string(folder.join(".gitignore")).is_ok_and(|text| text.lines().any(|line| line.trim().trim_matches('/') == ".vercel"));
    let package = check::package(folder);
    ignored || ["dependencies", "devDependencies"].iter().any(|key| package[*key].as_object().is_some_and(|all| all.keys().any(|name| name.starts_with("@vercel/"))))
}

/// Czy projekt jest podpięty pod Vercel: nazwa z `.vercel/project.json`, a bez niej pusta. Tylko odczyt plików.
#[tauri::command]
fn vercel(folder: PathBuf) -> Option<String> {
    let link = std::fs::read_to_string(worktree::owner(&folder).join(".vercel/project.json")).ok();
    if link.is_none() && !folder.join("vercel.json").is_file() && !for_vercel(&folder) {
        return None;
    }
    let v: serde_json::Value = link.and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default();
    Some(v["projectName"].as_str().unwrap_or_default().to_string())
}

/// Czy projekt ma konfigurację Cloudflare (wrangler) w swoim folderze albo o jeden niżej. Tylko nazwy plików.
#[tauri::command(async)]
fn cloudflare(folder: PathBuf) -> Site {
    Site { config: cloud::config_dir(&folder).is_some(), url: cloud::site(&folder), turnstile: turnstile(&folder) }
}

/// Turnstile (ochrona formularzy Cloudflare) działa na każdym hostingu; zdradzają go nazwy zmiennych albo paczka.
pub(crate) fn turnstile(folder: &Path) -> bool {
    [".env.example", ".env.local", ".env", "package.json"].iter().any(|name| std::fs::read_to_string(folder.join(name)).is_ok_and(|text| text.to_lowercase().contains("turnstile")))
}

#[derive(Serialize)]
struct Site {
    config: bool,
    /// `None`: jeszcze nie wdrożone
    url: Option<String>,
    turnstile: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CloudStatus {
    auth_type: Option<&'static str>,
    config: bool,
    turnstile: bool,
    logged_in: bool,
    email: Option<String>,
    url: Option<String>,
    /// gdzie włączyć wdrażanie po pushu; tylko gdy projekt jest już na GitHubie
    connect: Option<String>,
}

#[tauri::command(async)]
fn cloud_status(folder: PathBuf) -> CloudStatus {
    let (logged_in, email, auth_type) = cloud::identity(&folder);
    let connect = github(folder.clone()).and_then(|_| cloud::settings_page(&folder));
    CloudStatus {
        auth_type,
        config: cloud::config_dir(&folder).is_some(),
        turnstile: turnstile(&folder),
        logged_in,
        email,
        url: cloud::site(&folder),
        connect,
    }
}

/// Osobno od `cloud_status`, bo pyta przez sieć i karta nie powinna na to czekać.
#[tauri::command(async)]
fn cloud_mcp(folder: PathBuf) -> bool {
    cloud::mcp_answers(&folder)
}

#[tauri::command(async)]
fn repo_status(site: publish::Site, folder: PathBuf) -> Result<publish::Status, String> {
    publish::status(site, &folder)
}

#[tauri::command(async)]
fn repo_login(site: publish::Site, folder: PathBuf) -> Result<String, String> {
    publish::login(site, &folder)
}

#[tauri::command(async)]
fn repo_publish(held: State<Held>, site: publish::Site, folder: PathBuf, name: String, private: bool, message: String, hold: bool) -> Result<publish::Published, String> {
    held.accept(&folder);
    // push może od razu zmienić stronę (Workers Builds), więc najpierw sprawdzenia
    if let Some(dir) = cloud::config_dir(&folder) {
        if let Some(failed) = check::before_deploy(&dir).into_iter().find(|c| !c.ok) {
            let why = engine::tr("Not sent, a check fails", "Nie wysyłam, nie przechodzi sprawdzenie", "No enviado, una comprobación falla");
            return Err(format!("{why}: {}\n{}", failed.name, failed.output));
        }
    }
    publish::publish(site, &folder, &name, private, &message, hold)
}

#[tauri::command(async)]
fn github_runs(folder: PathBuf, follow: Vec<u64>) -> Result<Vec<serde_json::Value>, String> {
    publish::runs(&folder, &follow)
}

#[tauri::command(async)]
fn github_issues(folder: PathBuf) -> Result<serde_json::Value, String> {
    publish::issues(&folder)
}

#[tauri::command(async)]
fn github_ci(folder: PathBuf, sha: String) -> Result<publish::Ci, String> {
    publish::ci(&folder, &sha)
}

#[derive(Serialize)]
struct SupabaseStatus {
    account: Option<String>,
    /// `None`: nie zalogowano
    projects: Option<Vec<supabase::Project>>,
    linked: Option<supabase::Project>,
}

#[tauri::command(async)]
fn supabase_status(folder: PathBuf) -> SupabaseStatus {
    let projects = supabase::projects();
    let account = projects.as_ref().and_then(|_| supabase::account());
    SupabaseStatus { projects, account, linked: supabase::linked(&folder) }
}

#[derive(Serialize)]
struct SupabaseSide {
    prepared: bool,
    linked: Option<supabase::Project>,
}

/// Bez sieci: tylko pliki projektu i to, co program zapamiętał, więc wystarczy do paska bocznego.
#[tauri::command(async)]
fn supabase_linked(folder: PathBuf) -> SupabaseSide {
    SupabaseSide { prepared: supabase::prepared(&folder), linked: supabase::linked(&folder) }
}

/// Konta Koordo. Klucz jest jawny (ten sam wysyła koordo.dev), a dostępu pilnują reguły w bazie. Nigdy nie wpisuj tu `sb_secret_` ani `service_role`.
const ACCOUNTS: &str = r#"{"url":"https://ojhgrbcfranralodgjao.supabase.co","anonKey":"sb_publishable_1onb76eWBJfb7iw-WadlXw_aTZHUmfs"}"#;

/// Adres i klucz publiczny Supabase, przez który komputer łączy się z przeglądarką. `remote.json` obok koordo.json wskazuje własny projekt.
#[tauri::command(async)]
fn remote_config() -> Option<Value> {
    remote_from(std::fs::read_to_string("remote.json"))
}

/// Tylko brak pliku oznacza konta Koordo: zepsuty plik nie może po cichu przełączyć na cudzy serwer.
fn remote_from(file: std::io::Result<String>) -> Option<Value> {
    let text = match file {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => ACCOUNTS.to_string(),
        other => other.ok()?,
    };
    let config: Value = serde_json::from_str(&text).ok()?;
    let url = config["url"].as_str().filter(|u| u.starts_with("https://") && u.ends_with(".supabase.co"))?;
    Some(serde_json::json!({ "url": url, "anonKey": config["anonKey"].as_str()?, "vault": vault::available(REMOTE) }))
}

const REMOTE: &str = "Koordo/Remote";

#[tauri::command(async)]
fn remote_session(text: String, seal: bool) -> Result<String, String> {
    if seal { vault::seal(REMOTE, &text) } else { vault::open(REMOTE, &text) }
}

#[tauri::command(async)]
fn account_start(account: State<oauth::Account>) -> Result<String, String> {
    account.start()
}

#[tauri::command(async)]
fn account_wait(account: State<oauth::Account>) -> Result<String, String> {
    account.wait()
}

#[tauri::command]
fn account_cancel(account: State<oauth::Account>) {
    account.cancel()
}

/// Polecenia z przeglądarki, które czekają na odpowiedź okna.
#[derive(Default)]
struct Asked(Mutex<HashMap<u64, std::sync::mpsc::Sender<String>>>, AtomicU64);

#[tauri::command(async)]
fn lan_start(app: tauri::AppHandle, lan: State<lan::Lan>) -> Result<lan::Link, String> {
    let assets = app.clone();
    lan.start(lan::Host {
        // to okno zna stan, więc ono wykonuje polecenie; tu tylko czekamy na odpowiedź
        call: Box::new(move |body| {
            let asked = app.state::<Asked>();
            let id = asked.1.fetch_add(1, Ordering::SeqCst);
            let (answer, wait) = std::sync::mpsc::channel();
            asked.0.lock().ok()?.insert(id, answer);
            let got = app.emit("remote-request", serde_json::json!({ "id": id, "body": body })).ok().and_then(|()| wait.recv_timeout(std::time::Duration::from_secs(600)).ok());
            asked.0.lock().ok()?.remove(&id);
            got
        }),
        asset: Box::new(move |path| assets.asset_resolver().get(path.into()).map(|a| (a.mime_type, a.bytes))),
    })
}

#[tauri::command]
fn lan_reply(asked: State<Asked>, id: u64, body: String) {
    if let Some(answer) = asked.0.lock().ok().and_then(|mut waiting| waiting.remove(&id)) {
        let _ = answer.send(body);
    }
}

#[tauri::command]
fn lan_current(lan: State<lan::Lan>) -> Option<lan::Link> {
    lan.current()
}

/// Foldery do wyboru projektu z przeglądarki, gdzie nie widać systemowego okna.
#[tauri::command(async)]
fn list_dirs(path: String) -> Result<Value, String> {
    let dir = if path.trim().is_empty() { engine::home("") } else { PathBuf::from(path) };
    let mut dirs: Vec<String> = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| !name.starts_with('.') && !name.starts_with('$'))
        .collect();
    dirs.sort_by_key(|name| name.to_lowercase());
    Ok(serde_json::json!({ "path": dir, "parent": dir.parent(), "dirs": dirs }))
}

/// Klikalny adres w karcie telefonu: otwiera tylko ten, który sami podaliśmy.
#[tauri::command]
fn lan_open(lan: State<lan::Lan>) -> Result<(), String> {
    lan.url().map_or(Ok(()), browse)
}

#[tauri::command]
fn lan_publish(lan: State<lan::Lan>, shot: String) {
    lan.publish(shot);
}

#[tauri::command(async)]
fn lan_stop(lan: State<lan::Lan>) {
    lan.stop();
}

#[tauri::command(async)]
fn supabase_login_cancel() {
    supabase::login_cancel()
}

#[tauri::command(async)]
fn supabase_login_start() -> Result<String, String> {
    supabase::login_start()
}

#[tauri::command(async)]
fn supabase_login_code(code: String) -> Result<(), String> {
    supabase::login_code(&code)
}

#[tauri::command(async)]
fn supabase_connect(folder: PathBuf, id: String) -> Result<supabase::Project, String> {
    supabase::connect(&folder, &id)
}

#[tauri::command(async)]
fn supabase_create(folder: PathBuf, name: String) -> Result<supabase::Project, String> {
    supabase::create(&folder, &name)
}

#[tauri::command(async)]
fn smtp_status(folder: PathBuf) -> Result<Option<smtp::Status>, String> {
    smtp::status(&folder)
}

#[tauri::command(async)]
fn smtp_domains(folder: PathBuf) -> Result<Vec<smtp::Listed>, String> {
    smtp::domains(&folder)
}

#[tauri::command(async)]
fn smtp_domain(folder: PathBuf, id: String) -> Result<smtp::Details, String> {
    smtp::domain(&folder, &id)
}

#[tauri::command(async)]
fn smtp_domain_add(folder: PathBuf, name: String) -> Result<smtp::Details, String> {
    smtp::add(&folder, &name)
}

#[tauri::command(async)]
fn smtp_domain_verify(folder: PathBuf, id: String) -> Result<(), String> {
    smtp::verify(&folder, &id)
}

#[tauri::command(async)]
fn smtp_enable(folder: PathBuf, domain: String, sender: String, name: String, seen: Option<String>) -> Result<(), String> {
    smtp::enable(&folder, &domain, &sender, &name, seen.as_deref())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ResendStatus {
    account_key: Option<String>,
    prepared: bool,
    connected: bool,
    logged_in: bool,
    sender: Option<String>,
}

#[derive(serde::Serialize)]
struct StripeStatus {
    prepared: bool,
    connected: bool,
    #[serde(rename = "loggedIn")]
    logged_in: bool,
}

#[tauri::command]
fn stripe_status(folder: PathBuf) -> StripeStatus {
    let stripe = &oauth::STRIPE;
    StripeStatus { prepared: stripe.prepared(&folder), connected: stripe.connected(&folder), logged_in: stripe.logged_in() }
}

/// Neon: projekt z paczką Neon albo zmienną NEON_* w .env.
#[tauri::command]
fn neon_status(folder: PathBuf) -> StripeStatus {
    let neon = &oauth::NEON;
    StripeStatus { prepared: neon.prepared(&folder), connected: neon.connected(&folder), logged_in: neon.logged_in() }
}

#[tauri::command]
fn magic_status(folder: PathBuf) -> StripeStatus {
    let magic = &oauth::MAGIC;
    StripeStatus { prepared: mcp::uses_21st(&folder), connected: magic.connected(&folder), logged_in: magic.logged_in() }
}

#[tauri::command]
fn resend_status(folder: PathBuf) -> ResendStatus {
    let service = &oauth::RESEND;
    let connected = service.connected(&folder);
    ResendStatus {
        account_key: service.account_key(),
        prepared: service.prepared(&folder),
        connected,
        logged_in: service.logged_in(),
        sender: if connected { resend::sender(&folder) } else { None },
    }
}

/// Logowanie usługi i to, czy ten projekt z niego korzysta.
#[tauri::command]
fn oauth_status(service: String, folder: PathBuf) -> Result<serde_json::Value, String> {
    let service = oauth::find(&service)?;
    Ok(serde_json::json!({ "connected": service.connected(&folder), "loggedIn": service.logged_in() }))
}

#[tauri::command]
fn oauth_migrate() -> Result<(), String> {
    oauth::migrate()
}

#[tauri::command]
fn oauth_connect(service: String, folder: PathBuf) -> Result<(), String> {
    oauth::find(&service)?.connect(&folder)
}

#[tauri::command]
fn oauth_disconnect(service: String, folder: PathBuf) -> Result<(), String> {
    oauth::find(&service)?.disconnect(&folder)
}

#[tauri::command(async)]
fn oauth_login_start(service: String) -> Result<String, String> {
    oauth::find(&service)?.login_start()
}

#[tauri::command(async)]
fn oauth_login_wait(service: String, folder: PathBuf) -> Result<(), String> {
    oauth::find(&service)?.login_wait(&folder)
}

#[tauri::command]
fn oauth_login_cancel(service: String) -> Result<(), String> {
    oauth::find(&service).map(|s| s.cancel())
}

/// Czy projekt ma konfigurację Railwaya albo był już z programu wdrażany; adres, gdy jest.
#[tauri::command]
fn railway(folder: PathBuf) -> Option<String> {
    railway::site(&folder).or_else(|| railway::configured(&folder).then(String::new))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RailwayStatus {
    installed: bool,
    logged_in: bool,
}

#[tauri::command(async)]
fn railway_status(folder: PathBuf) -> RailwayStatus {
    let installed = railway::installed(&folder);
    RailwayStatus { installed, logged_in: installed && railway::logged_in(&folder) }
}

#[tauri::command(async)]
fn railway_install() -> Result<(), String> {
    railway::install()
}

#[tauri::command(async)]
fn railway_login(folder: PathBuf) -> Result<(), String> {
    railway::login(&folder, |url| drop(browse(url)))
}

#[tauri::command(async)]
fn railway_deploy(held: State<Held>, folder: PathBuf) -> Result<railway::Deploy, String> {
    held.accept(&folder);
    let done = railway::deploy(&folder);
    // nowa strona: Sentry przyjmuje błędy tylko z niej (bez Sentry albo bez uprawnienia nic się nie dzieje)
    let _ = sentry::allow_sites(&folder);
    done
}

/// Technologie projektu odczytane z jego plików.
#[tauri::command]
fn project_stack(folder: PathBuf) -> Vec<stack::Tech> {
    stack::detect(&folder)
}

/// Technologie, dla których rejestr npm ma nowszą wersję; sieć, więc poza wątkiem okna.
#[tauri::command(async)]
fn project_updates(folder: PathBuf) -> Vec<stack::Update> {
    stack::updates(&folder)
}

/// Sprawdzenia projektu po aktualizacji paczek (te same co przed wdrożeniem): ile ich było, a przy błędzie nazwa i wynik pierwszego, który nie przeszedł.
#[tauri::command(async)]
fn project_checks(folder: PathBuf) -> Result<usize, String> {
    let checks = check::before_deploy(&folder);
    match checks.iter().find(|c| !c.ok) {
        Some(failed) => Err(format!("{}\n{}", failed.name, failed.output)),
        None => Ok(checks.len()),
    }
}

/// Podnosi technologię do najnowszej wersji; zmienia `package.json` i lockfile projektu, po Twoim kliknięciu.
#[tauri::command(async)]
fn project_update(held: State<Held>, folder: PathBuf, names: Vec<String>) -> Result<String, String> {
    held.accept(&folder);
    stack::update(&folder, &names)
}

/// Czy projekt jest podpięty pod Netlify albo był już z programu wdrażany; adres, gdy jest.
#[tauri::command]
fn netlify(folder: PathBuf) -> Option<String> {
    netlify::site(&folder).or_else(|| netlify::configured(&folder).then(String::new))
}

#[tauri::command(async)]
fn netlify_status(folder: PathBuf) -> netlify::Status {
    netlify::status(&folder)
}

#[tauri::command(async)]
fn netlify_login(folder: PathBuf) -> Result<(), String> {
    netlify::login(&folder)
}

#[tauri::command(async)]
fn netlify_deploy(held: State<Held>, folder: PathBuf) -> Result<netlify::Deploy, String> {
    held.accept(&folder);
    let done = netlify::deploy(&folder);
    // nowa strona: Sentry przyjmuje błędy tylko z niej (bez Sentry albo bez uprawnienia nic się nie dzieje)
    let _ = sentry::allow_sites(&folder);
    done
}

/// Adres wdrożenia na Vercelu, jeśli program już tam wdrażał ten projekt.
#[tauri::command]
fn vercel_site(folder: PathBuf) -> Option<String> {
    vercel::site(&folder)
}

/// Czy projekt używa Sentry i jaka to organizacja i projekt. Tylko odczyt plików.
#[tauri::command]
fn sentry(folder: PathBuf) -> Option<sentry::Setup> {
    sentry::detect(&folder)
}

#[tauri::command(async)]
fn sentry_status(folder: PathBuf) -> sentry::Status {
    sentry::status(&folder)
}

#[tauri::command(async)]
fn sentry_domains(folder: PathBuf) -> Result<sentry::Domains, String> {
    sentry::domains(&folder)
}

#[tauri::command(async)]
fn sentry_allow(folder: PathBuf) -> Result<Vec<String>, String> {
    sentry::allow_sites(&folder)
}

#[tauri::command(async)]
fn sentry_projects(folder: PathBuf) -> Result<Vec<sentry::Choice>, String> {
    sentry::projects(&folder)
}

#[tauri::command]
fn sentry_choose(folder: PathBuf, projects: Vec<String>) -> Result<(), String> {
    sentry::choose(&folder, &projects)
}

/// Logowanie przez przeglądarkę (OAuth) na Twoje kliknięcie.
#[tauri::command(async)]
fn sentry_login(create: Option<bool>) -> Result<(), String> {
    sentry::login(create.unwrap_or(false))
}

/// Nierozwiązane błędy projektu z Sentry; sieć, więc poza wątkiem okna.
#[tauri::command(async)]
fn sentry_trace(folder: PathBuf, id: String) -> Result<String, String> {
    sentry::trace(&folder, &id)
}

#[tauri::command(async)]
fn cloud_env_names(folder: PathBuf) -> Vec<String> {
    cloud::env_names(&folder)
}

#[tauri::command(async)]
fn cloud_wait_build(folder: PathBuf) -> bool {
    cloud::wait_for_build(&folder)
}

#[tauri::command(async)]
fn cloud_secret_names(folder: PathBuf) -> Vec<String> {
    cloud::secret_names(&folder)
}

/// Prywatne zmienne z .env, których strona na Vercelu albo Netlify jeszcze nie ma. Same nazwy.
#[tauri::command(async)]
fn host_secret_names(host: hostenv::Host, folder: PathBuf) -> Vec<String> {
    hostenv::missing(host, &folder, false)
}

#[tauri::command(async)]
fn host_send_secrets(host: hostenv::Host, folder: PathBuf, names: Vec<String>) -> Result<usize, String> {
    hostenv::send(host, &folder, &names)
}

#[tauri::command(async)]
fn cloud_send_secrets(folder: PathBuf, names: Vec<String>) -> Result<usize, String> {
    cloud::send_secrets(&folder, &names)
}

#[tauri::command(async)]
fn sentry_wired(folder: PathBuf) -> Result<serde_json::Value, String> {
    sentry::wired(&folder)
}

#[tauri::command(async)]
fn sentry_create(folder: PathBuf, org: String, name: String) -> Result<serde_json::Value, String> {
    sentry::create(&folder, &org, &name)
}

#[tauri::command(async)]
fn sentry_issues(folder: PathBuf) -> Result<Vec<sentry::Issue>, String> {
    sentry::issues(&folder)
}

/// Zgoda użytkownika na paczki, które npm domyślnie blokuje; zapis tylko w `.npmrc` jego projektu.
#[tauri::command]
fn npm_allow(folder: PathBuf, setting: String) -> Result<(), String> {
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
fn vercel_refresh(folder: PathBuf) -> Option<String> {
    vercel::refresh(&folder)
}

#[tauri::command(async)]
fn vercel_login(folder: PathBuf) -> Result<(), String> {
    vercel::login(&folder, |url| drop(browse(url)))
}

#[tauri::command(async)]
fn vercel_deploy(held: State<Held>, folder: PathBuf) -> Result<vercel::Deploy, String> {
    held.accept(&folder);
    let done = vercel::deploy(&folder);
    // nowa strona: Sentry przyjmuje błędy tylko z niej (bez Sentry albo bez uprawnienia nic się nie dzieje)
    let _ = sentry::allow_sites(&folder);
    done
}

#[tauri::command(async)]
fn vercel_connect(folder: PathBuf) -> Result<(), String> {
    vercel::connect_git(&folder)
}

/// Na jakim koncie jest CLI usługi.
#[tauri::command(async)]
fn account_name(folder: PathBuf, service: String) -> Option<String> {
    match service.as_str() {
        "vercel" => vercel::account(&folder),
        "cloudflare" => cloud::identity(&folder).1,
        "railway" => railway::account(&folder),
        "netlify" => netlify::status(&folder).account,
        "sentry" => sentry::account(&folder),
        _ => None,
    }
}

/// Logowanie na inne konto, po Twoim kliknięciu.
#[tauri::command(async)]
fn account_switch(folder: PathBuf, service: String) -> Result<(), String> {
    match service.as_str() {
        "vercel" => vercel::login(&folder, |url| drop(browse(url))),
        "cloudflare" => cloud::login(&folder, |url| drop(browse(url))),
        "railway" => railway::switch(&folder, |url| drop(browse(url))),
        "netlify" => netlify::switch(&folder),
        "sentry" => sentry::switch(),
        other => Err(other.to_string()),
    }
}

#[tauri::command(async)]
fn git_prepare(folder: PathBuf, create: bool) -> Result<bool, String> {
    worktree::prepare(&folder, create)
}

#[tauri::command(async)]
fn commits(folder: PathBuf) -> Vec<(String, String)> {
    worktree::commits(&folder)
}

#[tauri::command(async)]
fn chat_open(folder: PathBuf) -> Result<PathBuf, String> {
    worktree::chat_open(&folder)
}

#[tauri::command(async)]
fn chat_remove(servers: State<Servers>, folder: PathBuf) -> Result<(), String> {
    // działający serwer trzyma pliki kopii
    servers.stop(&folder);
    worktree::chat_remove(&folder)
}

#[tauri::command(async)]
fn task_start(folder: PathBuf, task: String) -> Result<Option<String>, String> {
    worktree::task_start(&folder, &task)
}

#[tauri::command(async)]
fn task_branch(folder: PathBuf) -> Option<(String, String)> {
    worktree::task_branch(&folder)
}

#[tauri::command(async)]
fn task_finish(folder: PathBuf, message: String) -> Result<Option<String>, String> {
    worktree::task_finish(&folder, &message)
}

#[tauri::command(async)]
fn vercel_logged_in(folder: PathBuf) -> bool {
    vercel::logged_in(&folder)
}

#[tauri::command(async)]
fn cloud_login(folder: PathBuf) -> Result<(), String> {
    cloud::login(&folder, |url| drop(browse(url)))
}

#[tauri::command(async)]
fn cloud_deploy(held: State<Held>, folder: PathBuf) -> Result<cloud::Deploy, String> {
    held.accept(&folder);
    let done = cloud::deploy(&folder);
    // nowa strona: Sentry przyjmuje błędy tylko z niej (bez Sentry albo bez uprawnienia nic się nie dzieje)
    let _ = sentry::allow_sites(&folder);
    done
}

/// „właściciel/nazwa”, gdy origin projektu jest na GitHubie. Tylko odczyt `.git/config`.
#[tauri::command]
fn github(folder: PathBuf) -> Option<String> {
    publish::Site::Github.repo(&folder)
}

/// Jak `github`, dla gitlab.com; projekt może leżeć w podgrupie („grupa/podgrupa/nazwa”).
#[tauri::command]
fn gitlab(folder: PathBuf) -> Option<String> {
    publish::Site::Gitlab.repo(&folder)
}

/// Zwraca samą nazwę repozytorium, więc hasło lub token z adresu nie trafia do okna.
fn origin_repo(config: &str, domain: &str) -> Option<String> {
    let origin = config.split(r#"[remote "origin"]"#).nth(1)?.split("
[").next()?;
    let url = origin.lines().find_map(|line| line.trim().strip_prefix("url")?.trim_start().strip_prefix('='))?.trim();
    let path = url.split_once(domain).filter(|(before, _)| before.ends_with(['/', '@']))?.1;
    let repo = path.strip_prefix([':', '/'])?.trim_end_matches('/').trim_end_matches(".git");
    repo.contains('/').then(|| repo.to_string())
}

#[cfg(test)]
mod tests {

    #[test]
    fn clone_signs_in_without_remote_json() {
        let own = super::remote_from(Err(std::io::ErrorKind::NotFound.into())).unwrap();
        assert!(own["anonKey"].as_str().unwrap().starts_with("sb_publishable_"));
        let other = super::remote_from(Ok(r#"{"url":"https://x.supabase.co","anonKey":"k"}"#.into())).unwrap();
        assert_eq!(other["url"], "https://x.supabase.co");
        assert!(super::remote_from(Ok("{".into())).is_none());
        assert!(super::remote_from(Err(std::io::ErrorKind::PermissionDenied.into())).is_none());
    }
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
    fn opens_only_web_addresses() {
        use super::web_address;
        for url in ["https://raw.githubusercontent.com/a/b.svg", "http://localhost:3001/x?a=1#b", "https://koordo.dev/"] {
            assert_eq!(web_address(url).as_deref(), Some(url));
        }
        for url in ["file:///C:/Windows/System32/calc.exe", "C:\\Windows\\System32\\calc.exe", "javascript:alert(1)", "ms-settings:", "https://github.com@zly.pl/", "calc.exe", ""] {
            assert_eq!(web_address(url), None, "{url}");
        }
        assert_eq!(web_address("https://x.pl/\" --a").as_deref(), Some("https://x.pl/%22%20--a"));
    }

    #[test]
    fn project_prepared_for_vercel() {
        let dir = std::env::temp_dir().join(format!("koordo-vercel-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let write = |name: &str, text: &str| std::fs::write(dir.join(name), text).unwrap();
        write(".gitignore", "node_modules\n# .vercel\n");
        assert!(!super::for_vercel(&dir));
        write(".gitignore", "node_modules\r\n/.vercel/\r\n");
        assert!(super::for_vercel(&dir));
        write("netlify.toml", "");
        assert!(!super::for_vercel(&dir), "wybrany inny hosting");
        std::fs::remove_file(dir.join("netlify.toml")).unwrap();
        write(".gitignore", "");
        write("package.json", r#"{"dependencies":{"@vercel/analytics":"^1"}}"#);
        assert!(super::for_vercel(&dir));
        std::fs::remove_dir_all(&dir).unwrap();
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

    #[test]
    fn images() {
        let dir = std::env::temp_dir().join("koordo-obrazy");
        std::fs::create_dir_all(&dir).unwrap();
        let path = super::save_image(dir.clone(), "png".into(), vec![1, 2]).unwrap();
        assert_eq!(super::read_image(path), Some(vec![1, 2]));
        assert!(super::save_image(dir.clone(), "exe".into(), vec![1]).is_err());
        // pliki z „+”: obraz tam, gdzie wklejone, reszta pod własną nazwą
        for name in ["Umowa 1.pdf", "Foto.JPEG"] {
            std::fs::write(dir.join(name), "x").unwrap();
        }
        let pdf = super::attach(&dir, &dir.join("Umowa 1.pdf")).unwrap();
        assert!(pdf.parent().unwrap().ends_with(".koordo/files") && pdf.to_string_lossy().ends_with("-Umowa 1.pdf") && pdf.is_file());
        assert_eq!(super::read_image(super::attach(&dir, &dir.join("Foto.JPEG")).unwrap()), Some(b"x".to_vec()));
        assert!(super::attach(&dir, &dir.join("brak.pdf")).is_err());
        std::fs::write(dir.join("sekret.png"), "x").unwrap();
        assert_eq!(super::read_image(dir.join("sekret.png")), None);
        assert_eq!(super::read_image(dir.join(".koordo/obrazy/../../sekret.png")), None);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn github_origin() {
        let at = |domain: &str, url: &str| super::origin_repo(&format!("[core]
[remote \"origin\"]
	url = {url}
	fetch = x
[branch \"main\"]
"), domain);
        let repo = |url: &str| at("github.com", url);
        let lab = |url: &str| at("gitlab.com", url);
        assert_eq!(lab("https://gitlab.com/group/sub/b.git").as_deref(), Some("group/sub/b"));
        assert_eq!(lab("git@gitlab.com:a/b.git").as_deref(), Some("a/b"));
        assert_eq!(lab("https://oauth2:token@gitlab.com/a/b.git").as_deref(), Some("a/b"));
        assert_eq!(lab("https://github.com/a/b.git"), None);
        assert_eq!(repo("https://github.com/a/b.git").as_deref(), Some("a/b"));
        assert_eq!(repo("git@github.com:a/b").as_deref(), Some("a/b"));
        assert_eq!(repo("https://user:token@github.com/a/b.git").as_deref(), Some("a/b"));
        assert_eq!(repo("https://gitlab.com/a/b.git"), None);
        assert_eq!(repo("https://notgithub.com/a/b"), None);
    }
}

#[tauri::command(async)]
fn server_status(servers: State<Servers>, folders: Vec<PathBuf>) -> Vec<server::Status> {
    servers.status(folders)
}

#[tauri::command(async)]
fn server_start(servers: State<Servers>, held: State<Held>, folder: PathBuf) -> Result<(), String> {
    held.accept(&folder);
    servers.start(&folder).inspect_err(|_| reports::send("start", &[]))
}

#[tauri::command(async)]
fn server_stop(servers: State<Servers>, folder: PathBuf) {
    servers.stop(&folder);
}

/// Adres strony, który wolno przekazać systemowi: tylko http i https, żeby odnośnik z czatu nie uruchomił programu ani pliku.
/// Adres z loginem (`https://github.com@zly.pl`) udaje inną stronę, więc odpada.
fn web_address(url: &str) -> Option<String> {
    let url = tauri::Url::parse(url).ok()?;
    (matches!(url.scheme(), "http" | "https") && url.username().is_empty() && url.password().is_none()).then(|| url.to_string())
}

/// Otwiera stronę w domyślnej przeglądarce.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    let url = web_address(&url).ok_or_else(|| engine::tr("I only open http and https addresses.", "Otwieram tylko adresy http i https.", "Solo abro direcciones http y https."))?;
    browse(url)
}

/// Otwiera adres w domyślnej przeglądarce; wołający pilnuje, co wolno.
fn browse(url: String) -> Result<(), String> {
    #[cfg(windows)]
    let mut command = std::process::Command::new("rundll32.exe");
    #[cfg(windows)]
    command.arg("url.dll,FileProtocolHandler");
    #[cfg(not(windows))]
    let mut command = std::process::Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" });
    command.arg(url).spawn().map(drop).map_err(|e| e.to_string())
}

/// Otwiera folder projektu w Eksploratorze; tylko istniejący folder, nic innego.
#[tauri::command]
fn open_folder(folder: PathBuf) -> Result<(), String> {
    if !folder.is_dir() {
        return Err(engine::tr("That folder does not exist.", "Ten folder nie istnieje.", "Esa carpeta no existe.").into());
    }
    std::process::Command::new(if cfg!(windows) { "explorer.exe" } else if cfg!(target_os = "macos") { "open" } else { "xdg-open" }).arg(folder).spawn().map(drop).map_err(|e| e.to_string())
}

const IMAGES: [&str; 4] = ["png", "jpg", "gif", "webp"];

/// Obraz z czatu ląduje w projekcie, bo tylko tam wszystkie narzędzia mogą czytać.
#[tauri::command(async)]
fn save_image(folder: PathBuf, ext: String, bytes: Vec<u8>) -> Result<PathBuf, String> {
    if !IMAGES.contains(&ext.as_str()) || bytes.len() > 10_000_000 || !folder.is_dir() {
        return Err(engine::tr("Only PNG, JPG, GIF and WebP images up to 10 MB.", "Przyjmuję obrazy PNG, JPG, GIF i WebP do 10 MB.", "Solo imágenes PNG, JPG, GIF y WebP de hasta 10 MB.").into());
    }
    let own = folder.join(".koordo");
    let dir = own.join("obrazy");
    let time = std::time::UNIX_EPOCH.elapsed().map_err(|e| e.to_string())?.as_micros();
    let path = dir.join(format!("{time}.{ext}"));
    std::fs::create_dir_all(&dir)
        // obrazy z czatu nie mają trafiać do repozytorium
        .and_then(|()| std::fs::write(own.join(".gitignore"), "*\n"))
        .and_then(|()| std::fs::write(&path, bytes))
        .map_err(|e| format!("{}: {e}", engine::tr("Could not save the image", "Nie udało się zapisać obrazu", "No se pudo guardar la imagen")))?;
    Ok(path)
}

/// Kopiuje wybrany plik do projektu, bo tylko tam wszystkie narzędzia mogą czytać. Obraz idzie tam, gdzie wklejone, więc ma miniaturę.
fn attach(folder: &Path, file: &Path) -> Result<PathBuf, String> {
    let name = file.file_name().unwrap_or_default().to_string_lossy();
    let failed = |e: std::io::Error| format!("{} {name}: {e}", engine::tr("Could not attach", "Nie udało się dołączyć", "No se pudo adjuntar"));
    let size = file.metadata().map_err(failed)?.len();
    let ext = file.extension().unwrap_or_default().to_string_lossy().to_lowercase().replace("jpeg", "jpg");
    if IMAGES.contains(&ext.as_str()) && size <= 10_000_000 {
        return save_image(folder.into(), ext, std::fs::read(file).map_err(failed)?);
    }
    if size > 50_000_000 {
        return Err(format!("{name}: {}", engine::tr("files can have up to 50 MB.", "pliki mogą mieć do 50 MB.", "los archivos pueden tener hasta 50 MB.")));
    }
    let own = folder.join(".koordo");
    let time = std::time::UNIX_EPOCH.elapsed().map_err(|e| e.to_string())?.as_micros();
    let path = own.join("files").join(format!("{time}-{name}"));
    std::fs::create_dir_all(own.join("files"))
        // załączniki z czatu nie mają trafiać do repozytorium
        .and_then(|()| std::fs::write(own.join(".gitignore"), "*\n"))
        .and_then(|()| std::fs::copy(file, &path))
        .map_err(failed)?;
    Ok(path)
}

/// Pliki z „+” w czacie: ścieżki kopii i pierwszy błąd, jeśli któregoś nie dało się dołączyć.
#[tauri::command(async)]
fn pick_files(window: tauri::WebviewWindow, folder: PathBuf) -> (Vec<PathBuf>, Option<String>) {
    let title = engine::tr("Add files to the message", "Dodaj pliki do wiadomości", "Añadir archivos al mensaje");
    let picked = rfd::FileDialog::new().set_title(title).set_parent(&window).pick_files().unwrap_or_default();
    let (done, failed): (Vec<_>, Vec<_>) = picked.iter().map(|file| attach(&folder, file)).partition(Result::is_ok);
    (done.into_iter().flatten().collect(), failed.into_iter().find_map(Result::err))
}

/// Okno czyta tylko obrazy zapisane przez `save_image`.
#[tauri::command(async)]
fn read_image(path: PathBuf) -> Option<Vec<u8>> {
    let ours = path.parent()?.ends_with(".koordo/obrazy") && IMAGES.contains(&path.extension()?.to_str()?);
    ours.then(|| std::fs::read(path).ok())?
}

/// Czy agent poprosił w bloku koordo o włączenie serwera.
fn wants_server(text: &str) -> bool {
    engine::blocks(text).iter().any(|v| v["uruchom"] == true)
}

/// Czy agent jest bez prawa zapisu i czy program usuwa pliki na jego prośbę.
/// Zdanie w instrukcji własnej roli może tylko odebrać pisanie, nigdy go nie przywraca.
fn limits(tool: engine::Tool, read_only: bool, instructions: &str) -> (bool, bool) {
    let read_only = read_only || engine::hands_off(instructions);
    // tylko OpenCode nie umie sam usuwać; rola bez pisania plików nie usuwa wcale
    let removes = matches!(tool, engine::Tool::OpenCode | engine::Tool::Ollama | engine::Tool::LlamaCpp) && !read_only;
    (read_only, removes)
}

/// Agent nie uruchomi w ten sposób skryptów, które sam podmienił.
fn serve_unchanged(accepted: &serde_json::Value, folder: &Path, start: impl FnOnce(&Path)) {
    if *accepted == check::scripts(folder) {
        start(folder);
    }
}

#[tauri::command(async)]
fn send(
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
    dirs: Vec<PathBuf>,
) -> Result<(), String> {
    let tree = worktree::watch(&folder, app.clone(), run);
    // blokada na czas startu, żeby „Done” nie wyprzedziło wpisania procesu na listę
    // z włączoną przeglądarką agent musi znać adres strony i wiedzieć, że wolno mu ją otworzyć
    let instructions = if mcp::enabled(&mcp::servers(&folder), &mcp).iter().any(|name| name == mcp::BROWSER) {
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
    let instructions = instructions + &engine::absent() + &server::hint(&folder);
    let mut running = runs.0.lock().map_err(|e| e.to_string())?;
    let handle = app.clone();
    let project = folder.clone();
    let (read_only, removes) = limits(agent.engine(), read_only, &instructions);
    let baseline = held.get(&folder).unwrap_or_else(|| check::scripts(&folder));
    let accepted = baseline.clone();
    held.keep(&folder, &baseline);
    let tool = agent.tool;
    let on_event = move |event: Event| {
        if matches!(event, Event::Text(_) | Event::Done) {
            tree.refresh();
        }
        let _ = handle.emit("agent", AgentEvent { run, event: &event });
        if !matches!(event, Event::Live(_)) {
            trace::write(&project, "event", serde_json::json!({ "run": run, "event": AgentEvent { run, event: &event } }));
        }
        if let Event::Error(error) = &event {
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
    trace::write(&folder, "send", serde_json::json!({ "run": run, "agent": agent, "read_only": read_only, "session": session, "mcp": mcp, "dirs": dirs, "instructions": instructions, "prompt": prompt }));
    let process = engine::start(&folder, &agent, read_only, &instructions, &prompt, session.as_deref(), &mcp, &dirs, on_event).inspect_err(|error| reports::agent(tool, error))?;
    running.insert(run, process);
    Ok(())
}

#[tauri::command]
fn stop(runs: State<Runs>, ids: Vec<u64>) {
    if let Ok(mut running) = runs.0.lock() {
        running.retain(|id, _| !ids.contains(id));
    }
}

/// `parent`: wybierasz miejsce na nowy projekt, a nie sam projekt; `share`: folder, który pokazujesz agentowi.
#[tauri::command(async)]
fn pick_folder(window: tauri::WebviewWindow, parent: Option<bool>, share: Option<bool>) -> Option<PathBuf> {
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
fn project_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or_default().to_ascii_lowercase();
    let reserved = ["con", "prn", "aux", "nul"].contains(&stem.as_str())
        || (stem.len() == 4 && (stem.starts_with("com") || stem.starts_with("lpt")) && stem.ends_with(|c: char| ('1'..='9').contains(&c)));
    name.starts_with(char::is_alphanumeric)
        && name.chars().count() <= 60
        && name.chars().all(|c| c.is_alphanumeric() || " ._-".contains(c))
        && !name.ends_with(['.', ' '])
        && !reserved
}

/// Zakłada pusty folder nowego projektu. Istniejącego nie rusza; gita dokłada potem `git_prepare`.
#[tauri::command(async)]
fn project_create(parent: PathBuf, name: String) -> Result<PathBuf, String> {
    let name = name.trim();
    if !project_name(name) {
        return Err(engine::tr("The name may contain letters, digits, spaces, dots, hyphens and underscores. It must start with a letter or digit.", "Nazwa może mieć litery, cyfry, spacje, kropki, myślniki i podkreślenia. Musi zaczynać się literą lub cyfrą.", "El nombre puede tener letras, números, espacios, puntos, guiones y guiones bajos. Debe empezar por una letra o un número.").into());
    }
    if !parent.is_absolute() || !parent.is_dir() {
        return Err(engine::tr("That location does not exist.", "To miejsce nie istnieje.", "Esa ubicación no existe.").into());
    }
    let folder = parent.join(name);
    std::fs::create_dir(&folder).map_err(|e| match e.kind() {
        std::io::ErrorKind::AlreadyExists => engine::tr("A folder with this name already exists there. Choose another name or add it as an existing project.", "Jest tam już folder o tej nazwie. Podaj inną nazwę albo dodaj go jako istniejący projekt.", "Ya existe una carpeta con ese nombre. Elige otro nombre o añádela como proyecto existente.").into(),
        _ => format!("{}: {e}", engine::tr("Could not create the folder", "Nie udało się założyć folderu", "No se pudo crear la carpeta")),
    })?;
    Ok(folder)
}

/// Karta „czeka na Ciebie” w prawym dolnym rogu ekranu. To nasze okienko, a nie dymek systemu,
/// więc „Nie przeszkadzać” go nie połyka. Nie zabiera klawiatury i pojawia się tylko, gdy Koordo nie jest na wierzchu.
/// `async`, bo tworzenie okna z komendy synchronicznej zawiesza Windows.
#[tauri::command]
async fn card_show(app: tauri::AppHandle, card: serde_json::Value) -> Result<(), String> {
    const SIZE: (f64, f64) = (340.0, 72.0);
    let Some(main) = app.get_webview_window("main") else { return Ok(()) };
    if main.is_focused().unwrap_or(false) {
        return Ok(());
    }
    let _ = main.request_user_attention(Some(tauri::UserAttentionType::Informational));
    card_close(app.clone());
    // osobna etykieta dla każdej karty: przy wspólnej dwa powiadomienia naraz zostawiały okno, którego nic nie zamykało
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let label = format!("card-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    let monitor = main.primary_monitor().map_err(|e| e.to_string())?.ok_or("no monitor")?;
    let (area, scale) = (monitor.work_area(), monitor.scale_factor());
    let x = f64::from(area.position.x + area.size.width as i32) / scale - SIZE.0 - 12.0;
    let y = f64::from(area.position.y + area.size.height as i32) / scale - SIZE.1 - 12.0;
    tauri::WebviewWindowBuilder::new(&app, label, tauri::WebviewUrl::App("index.html".into()))
        .initialization_script(format!("window.__CARD__ = {card};"))
        .title("Koordo")
        .inner_size(SIZE.0, SIZE.1)
        .position(x, y)
        .theme(Some(tauri::Theme::Dark))
        .decorations(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn card_close(app: tauri::AppHandle) {
    for (label, card) in app.webview_windows() {
        if label.starts_with("card-") {
            let _ = card.destroy();
        }
    }
}

#[tauri::command]
fn card_open(app: tauri::AppHandle, folder: String, channel: String) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
        let _ = main.emit_to("main", "card-open", (folder, channel));
    }
    card_close(app);
}

/// Motyw wybiera okno; tu dostają go rzeczy rysowane przez system: ramka, menu i pasek tytułu.
#[tauri::command]
fn set_theme(app: tauri::AppHandle, theme: String) {
    let Some(main) = app.get_webview_window("main") else { return };
    let light = theme == "light";
    let _ = main.set_theme(Some(if light { tauri::Theme::Light } else { tauri::Theme::Dark }));
    // te same kolory co --bar w styles.css
    #[cfg(windows)]
    paint_title_bar(&main, match theme.as_str() {
        "light" => [0xeb, 0xed, 0xf1],
        "plum" => [0x1a, 0x0e, 0x1e],
        _ => [0x22, 0x23, 0x27],
    });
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

/// Wynik kroku testu klikającego po oknie (ui-test/run.mjs); ostatni kończy program.
#[cfg(feature = "ui-test")]
#[tauri::command]
fn ui_report(app: tauri::AppHandle, text: String) {
    println!("UI {text}");
    if text.starts_with("DONE") || text.starts_with("FAIL") {
        app.exit(i32::from(text.starts_with("FAIL")));
    }
}

fn main() {
    if std::env::args().nth(1).as_deref() == Some("--blender-mcp") {
        std::process::exit(mcp::blender_bridge());
    }
    // ten sam program służy agentom jako strażnik poleceń
    if std::env::args().nth(1).as_deref() == Some("--guard") {
        engine::set_lang(std::env::args().nth(2).as_deref().unwrap_or_default());
        std::process::exit(engine::guard());
    }
    // ten sam program jest też serwerem MCP strażnika danych
    let cli: Vec<String> = std::env::args().skip(1).collect();
    if let [flag, tool, model, folder] = cli.as_slice() {
        if flag == "--private-data" {
            private::serve(tool, model, std::path::Path::new(folder));
            return;
        }
    }
    reports::watch_panics();
    // cmd szuka programów najpierw w bieżącym folderze, więc `npx.bat` albo `node.exe` z obcego projektu zastąpiłby
    // prawdziwe. Ta zmienna to wyłącza, a dziedziczą ją wszyscy uruchamiani stąd agenci i ich serwery MCP.
    // bezpieczne: to pierwsze linie programu, przed jakimkolwiek wątkiem
    unsafe { std::env::set_var(engine::NO_CWD, "1") };
    // uruchomione przez `npm run` (dev.bat) dostaje ustawienia npm jako zmienne; `npm install` w projekcie użytkownika
    // bierze je za opcje z wiersza poleceń i np. przy `allow-scripts` odmawia instalacji
    if std::env::var_os("npm_execpath").is_some() {
        for (name, _) in std::env::vars_os().filter(|(name, _)| name.to_string_lossy().to_lowercase().starts_with("npm_")) {
            unsafe { std::env::remove_var(name) };
        }
    }
    if cfg!(not(windows)) {
        install::refresh_path();
    }
    // `tauri dev` startuje w src-tauri, a koordo.json leży w folderze projektu
    if std::env::current_dir().is_ok_and(|dir| dir.ends_with("src-tauri")) {
        let _ = std::env::set_current_dir("..");
    }
    // aplikacja z Findera startuje w „/”, gdzie nie da się zapisać ustawień; trzymamy je u użytkownika
    #[cfg(target_os = "macos")]
    if std::env::current_exe().is_ok_and(|exe| exe.to_string_lossy().contains(".app/Contents/")) {
        let data = std::path::Path::new(&std::env::var_os("HOME").unwrap_or_default()).join("Library/Application Support/Koordo");
        if std::fs::create_dir_all(&data).is_ok() {
            let _ = std::env::set_current_dir(data);
        }
    }
    // z AppImage albo z paczki w /usr (ikona w menu) nie ma gdzie zapisywać w bieżącym folderze; trzymamy ustawienia u użytkownika
    #[cfg(target_os = "linux")]
    if std::env::var_os("APPIMAGE").is_some() || std::env::current_exe().is_ok_and(|exe| exe.starts_with("/usr")) {
        let base = std::env::var_os("XDG_DATA_HOME").map(std::path::PathBuf::from).or_else(|| std::env::var_os("HOME").map(|h| std::path::Path::new(&h).join(".local/share"))).unwrap_or_default();
        let data = base.join("koordo");
        if std::fs::create_dir_all(&data).is_ok() {
            let _ = std::env::set_current_dir(data);
        }
    }
    // program nazywał się „keld”; jego ustawienia przechodzą pod nową nazwę
    if !std::path::Path::new(CONFIG).exists() {
        let _ = std::fs::rename("keld.json", CONFIG);
    }
    tauri::Builder::default()
        .manage(Runs::default())
        .manage(Verifications::default())
        .manage(Held::default())
        .manage(Servers::default())
        .manage(lan::Lan::default())
        .manage(Asked::default())
        .manage(oauth::Account::default())
        .invoke_handler(tauri::generate_handler![#[cfg(feature = "ui-test")] ui_report, commits, chat_open, chat_remove, drop::dropped, memory::project_memory, gitlab, load, first_team, default_roles, save, load_history, save_history, account, cli_versions, missing_programs, install_plan, install_program, outdated_programs, agent_login, opencode_providers, opencode_key, opencode_oauth, opencode_oauth_code, opencode_oauth_wait, opencode_oauth_cancel, opencode_close, cli_update, usage, spending, mcp_servers, gcloud::gcloud_status, gcloud::gcloud_select, blender_status, blender_connect, blender_open, roblox_status, roblox_open, github, vercel, cloudflare, project_icon, project_skills, shared_folders, send, trace, stop, pick_files, pick_folder, project_create, server_status, server_start, server_stop, open_url, open_folder, save_image, read_image, verify, stop_verification, update_check, update_apply, release_notes, cloud_status, cloud_mcp, cloud_login, cloud_deploy, vercel_site, vercel_refresh, npm_allow, sentry, sentry_status, sentry_projects, sentry_domains, sentry_allow, sentry_choose, sentry_login, sentry_create, sentry_wired, cloud_env_names, cloud_secret_names, cloud_send_secrets, host_secret_names, host_send_secrets, cloud_wait_build, sentry_issues, sentry_trace, vercel_login, vercel_deploy, vercel_connect, vercel_logged_in, git_prepare, task_start, task_branch, task_finish, account_name, account_switch, railway, railway_status, railway_install, railway_login, railway_deploy, netlify, netlify_status, netlify_login, netlify_deploy, project_stack, project_updates, project_update, project_checks, remote_config, remote_session, account_start, account_wait, account_cancel, reports_ready, reports_allow, report_window, list_dirs, lan_start, lan_reply, lan_current, lan_open, lan_publish, lan_stop, supabase_status, supabase_linked, supabase_login_cancel, supabase_login_start, supabase_login_code, supabase_connect, supabase_create, smtp_status, smtp_domains, smtp_domain, smtp_domain_add, smtp_domain_verify, smtp_enable, resend_status, stripe_status, magic_status, neon_status, oauth_migrate, oauth_connect, oauth_disconnect, oauth_login_start, oauth_login_wait, oauth_login_cancel, oauth_status, repo_status, repo_login, repo_publish, github_ci, github_issues, github_runs, card_show, card_open, card_close, set_theme])
        // karta w rogu nie może sama trzymać programu przy życiu po zamknięciu okna
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                card_close(window.app_handle().clone());
            }
        })
        .setup(|app| {
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                // ten sam kolor co pasek projektów (--bar w styles.css)
                paint_title_bar(&window, [0x22, 0x23, 0x27]);
                drop::watch(&window);
            }
            #[cfg(target_os = "linux")]
            if let Some(window) = app.get_webview_window("main") {
                drop::watch(&window);
            }
            #[cfg(feature = "ui-test")]
            if let Some(window) = app.get_webview_window("main") {
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(3));
                    let _ = window.eval(include_str!("../../ui-test/page.js"));
                });
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("nie udało się uruchomić okna")
        .run(|app, event| {
            // agenci nie mogą przeżyć zamknięcia okna
            if let tauri::RunEvent::Exit = event {
                app.state::<Servers>().clear();
                opencode::close();
                if let Ok(mut running) = app.state::<Runs>().0.lock() {
                    running.clear();
                }
            }
        });
}
