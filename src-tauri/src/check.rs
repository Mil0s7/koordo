//! Sprawdzenia po pracy programisty. Uruchamia je koordo, bo model potrafi napisać „działa” bez sprawdzenia.

use crate::engine;
use serde::Serialize;
use std::io::Read;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, TryLockError};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime};

#[derive(Serialize)]
pub struct Check {
    pub name: String,
    pub ok: bool,
    /// końcówka wyjścia
    pub output: String,
}

#[derive(Serialize)]
pub struct Report {
    files: Vec<String>,
    checks: Vec<Check>,
    note: Option<String>,
    /// ile wierszy zmieniono; brak, gdy nie da się policzyć
    lines: Option<usize>,
    /// dodane i usunięte wiersze każdego z `files`
    counts: Vec<Option<(usize, usize)>>,
    /// treść zmienionych wierszy, gdy zmiana jest mała; z niej okno poznaje, czy zmiana jest ryzykowna
    changed: Option<String>,
}

impl Report {
    /// Projekt przeszedł coś, co wykryje zepsutą aktualizację; sam lint tego nie zrobi.
    pub fn proven(&self) -> bool {
        self.checks.iter().all(|c| c.ok) && self.checks.iter().any(|c| c.name != "lint")
    }
    pub fn updated(&mut self, note: String) {
        if !note.is_empty() {
            self.note = Some(note);
        }
        if !self.files.iter().any(|f| f == "package.json") {
            self.files.push("package.json".into());
        }
    }
}

pub fn package(folder: &Path) -> serde_json::Value {
    let text = std::fs::read_to_string(folder.join("package.json")).unwrap_or_default();
    serde_json::from_str(text.trim_start_matches('\u{feff}')).unwrap_or_default()
}

/// Paczek brakuje albo nie pasują do `package.json`.
pub fn needs_install(folder: &Path) -> bool {
    missing(folder) || stale(folder)
}

/// Paczki są zainstalowane, ale `package.json`, lockfile i `node_modules` się rozjechały, np. gdy agent bez powłoki zmienił wersję.
/// ponytail: tylko npm i tylko paczki wpisane wprost; inne menedżery `verify` uruchamia po każdej zmianie `package.json`
fn stale(folder: &Path) -> bool {
    if crate::stack::manager(folder) != "npm" {
        return false;
    }
    let read = |file: &str| std::fs::read_to_string(folder.join(file)).ok().and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok());
    let (Some(lock), Some(installed)) = (read("package-lock.json"), read("node_modules/.package-lock.json")) else { return false };
    // stary format lockfile (npm 6) nie ma tej listy
    let Some(root) = lock["packages"].get("") else { return false };
    let wanted = package(folder);
    ["dependencies", "devDependencies"].iter().any(|key| {
        let list = |v: &serde_json::Value| v[*key].as_object().cloned().unwrap_or_default();
        let deps = list(&wanted);
        deps != list(root) || deps.keys().any(|dep| {
            let at = format!("node_modules/{dep}");
            lock["packages"][&at]["version"] != installed["packages"][&at]["version"]
        })
    })
}

/// Projekt ma zależności, których nikt jeszcze nie zainstalował.
fn missing(folder: &Path) -> bool {
    let v = package(folder);
    let wanted = ["dependencies", "devDependencies"].iter().any(|key| v[*key].as_object().is_some_and(|list| !list.is_empty()));
    // pusty folder zostaje po nieudanej instalacji, a nie jest zainstalowanymi paczkami
    wanted && std::fs::read_dir(folder.join("node_modules")).map_or(true, |mut dir| dir.next().is_none())
}

/// Skrypty z package.json; zapamiętane przed pracą agenta.
pub fn scripts(folder: &Path) -> serde_json::Value {
    package(folder)["scripts"].take()
}

/// Zwykłe polecenia frameworków. Dokładne dopasowanie: każdy dopisek może wskazać inny plik do uruchomienia.
/// ponytail: krótka lista; inne skrypty czekają, aż sam uruchomisz projekt
const ORDINARY: [&str; 32] = [
    "next dev", "next dev --turbopack", "next build", "next build --turbopack", "next start", "next lint",
    "vite", "vite dev", "vite build", "vite preview", "astro", "astro dev", "astro build", "astro preview", "astro check",
    "tsc", "tsc -b", "tsc --noEmit", "tsc --noEmit --incremental false", "eslint", "eslint .", "vitest", "vitest run", "biome check", "biome check .",
    "tauri", "tauri dev", "tauri build", "tauri icon app-icon.svg", "tauri icon app-icon.png",
    "cargo test --manifest-path src-tauri/Cargo.toml", "cargo check --manifest-path src-tauri/Cargo.toml",
];

/// `npm run nazwa`: samo w sobie nic nie robi, a wskazany skrypt przechodzi tę samą kontrolę.
fn runs_another(command: &str) -> bool {
    command.strip_prefix("npm run ").is_some_and(|name| !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || "-_:".contains(c)))
}

/// Czy wszystko, co agent zmienił w skryptach, to zwykłe polecenia. Obejmuje też `prebuild` i podobne, bo npm uruchamia je sam.
fn ordinary(before: &serde_json::Value, now: &serde_json::Value) -> bool {
    now.as_object().is_some_and(|all| {
        all.iter().filter(|(name, script)| before[name.as_str()] != **script).all(|(_, script)| {
            script.as_str().is_some_and(|text| text.split("&&").all(|part| ORDINARY.contains(&part.trim()) || runs_another(part.trim())))
        })
    })
}

const SKIP: [&str; 12] = [".astro", ".git", ".koordo", ".netlify", ".next", ".turbo", ".vercel", "build", "coverage", "dist", "node_modules", "target"];

/// Pliki zmienione od `since`, bez zależności i wyników budowania.
fn changed(root: &Path, dir: &Path, since: SystemTime, found: &mut Vec<String>) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        // ponytail: pierwsze 50 wystarcza recenzentowi; resztę zobaczy przez git
        if found.len() >= 50 {
            return;
        }
        let (name, path) = (entry.file_name().to_string_lossy().into_owned(), entry.path());
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            if !SKIP.contains(&name.as_str()) {
                changed(root, &path, since, found);
            }
        } else if !name.ends_with(".tsbuildinfo") && !["next-env.d.ts", "historia.json", "scripts.json", "koordo.json", "cloudflare.json", "vercel-sites.json", "railway-sites.json", "netlify-sites.json", "sentry-projects.json", "supabase.json", "resend.json", "stripe-login.json", "magic-login.json", "forgegui-login.json", "higgsfield-login.json", "remote.json"].contains(&name.as_str()) && meta.modified().is_ok_and(|at| at >= since) {
            found.push(path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/"));
        }
    }
}

/// Ile wierszy dodano i usunięto w każdym z `files` oraz treść tych wierszy. Plik, którego git nie pokazuje jako zmieniony (nowy, już w commicie albo bez repozytorium), liczy się w całości.
/// Treści nie ma, gdy choć jednego pliku nie da się przeczytać albo zmiana jest duża: taka i tak dostaje pełną recenzję.
/// ponytail: wcześniejsze niezacommitowane zmiany w tych samych plikach też się liczą, więc wynik bywa za duży, nigdy za mały
fn changes(folder: &Path, files: &[String]) -> (Vec<Option<(usize, usize)>>, Option<String>) {
    const LIMIT: usize = 64 * 1024;
    let diff = |args: &[&str]| crate::update::git(folder, &[&["--literal-pathspecs", "-c", "core.fsmonitor=false", "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--relative"], args].concat());
    let numbers = diff(&["--numstat", "-z", "HEAD"]).unwrap_or_default();
    let known: std::collections::HashMap<&str, Option<(usize, usize)>> = numbers.split('\0').filter_map(|row| {
        let mut parts = row.trim_start().splitn(3, '\t');
        let (added, removed, path) = (parts.next()?, parts.next()?, parts.next()?);
        // pliki binarne mają tu „-”
        Some((path, added.parse().ok().zip(removed.parse().ok())))
    }).collect();
    let (mut tracked, mut text) = (vec!["-U0", "HEAD", "--"], String::new());
    let counts: Vec<_> = files.iter().map(|file| match known.get(file.as_str()) {
        Some(count) => {
            tracked.push(file);
            *count
        }
        None => std::fs::read_to_string(folder.join(file)).ok().map(|whole| {
            if text.len() <= LIMIT {
                text += &whole;
                text.push('\n');
            }
            (whole.lines().count(), 0)
        }),
    }).collect();
    if counts.contains(&None) || text.len() > LIMIT {
        return (counts, None);
    }
    if tracked.len() > 3 {
        let Ok(patch) = diff(&tracked) else { return (counts, None) };
        // nagłówek pliku kończy się na pierwszym `@@`
        let mut inside = false;
        for line in patch.lines() {
            if line.starts_with("diff --git ") {
                inside = false;
            } else if line.starts_with("@@") {
                inside = true;
            } else if let Some(changed) = line.strip_prefix(['+', '-']).filter(|_| inside) {
                text += changed;
                text.push('\n');
            }
        }
    }
    let text = (text.len() <= LIMIT).then_some(text);
    (counts, text)
}

/// Paczki pobrane już przez `npx`; blokada trwa przez całe pobieranie.
static FETCHED: [(&str, Mutex<bool>); 5] = [("wrangler", Mutex::new(false)), ("vercel", Mutex::new(false)), ("netlify-cli", Mutex::new(false)), ("sentry", Mutex::new(false)), ("supabase", Mutex::new(false))];

/// Pobiera paczkę raz, zanim ruszy polecenie z krótkim limitem. Kilka `npx` naraz instaluje do tego samego folderu,
/// a zatrzymanie w połowie zostawia go zepsutego; na Windowsie kończy się to błędem EPERM.
pub fn fetched(folder: &Path, package: &str) -> Result<(), String> {
    let Some((_, done)) = FETCHED.iter().find(|(name, _)| *name == package) else { return Ok(()) };
    // własna wersja projektu nie korzysta ze wspólnego folderu
    if folder.ancestors().any(|dir| dir.join("node_modules").join(package).is_dir()) {
        return Ok(());
    }
    once(done, || {
        let mut npx = engine::hidden(if cfg!(windows) { "npx.cmd" } else { "npx" });
        let out = output(npx.args(["--yes", package, "--version"]).current_dir(folder), 600).map_err(|e| e.to_string())?;
        if out.status.success() {
            return Ok(());
        }
        let text = String::from_utf8_lossy(&out.stderr);
        // ostrzeżenia o sprzątaniu zasłaniają właściwy błąd
        let errors: Vec<&str> = text.lines().filter(|l| l.starts_with("npm error") || l.starts_with("npm ERR!")).collect();
        Err(if errors.is_empty() { text.trim().to_string() } else { errors.join("\n") })
    })
}

/// Nieudane pobranie nie liczy się jako zrobione, więc następne wywołanie spróbuje znowu.
fn once(done: &Mutex<bool>, fetch: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
    let mut done = done.lock().unwrap_or_else(|e| e.into_inner());
    if !*done {
        fetch()?;
        *done = true;
    }
    Ok(())
}

/// Czy paczka właśnie się pobiera; karta pokazuje to zamiast „Sprawdzam logowanie”.
pub fn fetching(package: &str) -> bool {
    FETCHED.iter().any(|(name, done)| *name == package && matches!(done.try_lock(), Err(TryLockError::WouldBlock)))
}

/// Paczka z wywołania `npx --yes <paczka> …`.
fn npx_package<'a>(program: &str, args: &[&'a str]) -> Option<&'a str> {
    match args {
        ["--yes", package, ..] if program.starts_with("npx") => Some(package),
        _ => None,
    }
}

/// Strona zgody ostatniego logowania każdej usługi (klucz: początek adresu), żeby dało się ją otworzyć ponownie.
static PAGES: Mutex<std::collections::BTreeMap<String, String>> = Mutex::new(std::collections::BTreeMap::new());

pub fn sign_in_page(site: &str) -> Option<String> {
    PAGES.lock().ok()?.get(site).cloned()
}

/// Logowanie przez CLI, które wypisuje adres strony z kodem i czeka na zgodę. Vercel od 69 i Railway od 5.9 przeglądarki same nie otwierają (a Wranglerowi wyłączamy to sami),
/// więc pierwszy adres zaczynający się od `site` otwiera `open`. Po 5 minutach bez zgody kończymy i pokazujemy, co wypisało CLI.
pub fn sign_in(folder: &Path, program: &str, args: &[&str], ci: bool, site: &str, open: impl Fn(String)) -> Result<(), String> {
    sign_in_answering(folder, program, args, ci, site, open, None)
}

/// `answer`: odpowiedź na pytanie, które CLI zadaje w terminalu po zgodzie w przeglądarce.
pub fn sign_in_answering(folder: &Path, program: &str, args: &[&str], ci: bool, site: &str, open: impl Fn(String), answer: Option<&str>) -> Result<(), String> {
    use std::io::{BufRead, BufReader};
    use std::sync::mpsc::RecvTimeoutError;
    if let Some(package) = npx_package(program, args) {
        fetched(folder, package)?;
    }
    // kod z poprzedniej próby już nie działa
    if let Ok(mut pages) = PAGES.lock() {
        pages.remove(site);
    }
    let mut command = Command::new(program);
    if ci {
        command.env("CI", "1");
    }
    command.args(args).current_dir(folder).stdin(if answer.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // bez okna konsoli
    let mut child = command.spawn().map_err(|e| format!("{program}: {e}"))?;
    if let (Some(mut pipe), Some(answer)) = (child.stdin.take(), answer) {
        // program, który o nic nie zapytał, mógł już zamknąć wejście
        let _ = std::io::Write::write_all(&mut pipe, answer.as_bytes());
    }
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    let pipes: [Option<Box<dyn Read + Send>>; 2] = [child.stdout.take().map(|p| Box::new(p) as _), child.stderr.take().map(|p| Box::new(p) as _)];
    for pipe in pipes.into_iter().flatten() {
        let tx = tx.clone();
        std::thread::spawn(move || BufReader::new(pipe).lines().map_while(Result::ok).for_each(|line| drop(tx.send(line))));
    }
    drop(tx);
    let until = Instant::now() + Duration::from_secs(300);
    let (mut seen, mut opened) = (String::new(), false);
    loop {
        match rx.recv_timeout(until.saturating_duration_since(Instant::now())) {
            Ok(line) => {
                // Firebase koloruje adres także poza terminalem
                let line = engine::without_colors(&line);
                if !opened {
                    if let Some(url) = url_in(&line, site) {
                        if let Ok(mut pages) = PAGES.lock() {
                            pages.insert(site.to_string(), url.clone());
                        }
                        open(url);
                        opened = true;
                    }
                }
                seen.push_str(&line);
                seen.push('\n');
            }
            Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {
                engine::kill_tree(&mut child);
                return Err(unconfirmed(opened, &seen));
            }
        }
    }
    child.wait().is_ok_and(|status| status.success()).then_some(()).ok_or(seen)
}

/// Gdy strona zgody się otworzyła, wydruk CLI to tylko instrukcja z długim, już nieważnym adresem. Bez niej wydruk mówi, co poszło nie tak.
fn unconfirmed(opened: bool, seen: &str) -> String {
    let why = engine::tr("Sign-in was not confirmed within 5 minutes.", "Logowanie nie zostało zatwierdzone w ciągu 5 minut.", "El inicio de sesión no se confirmó en 5 minutos.");
    if opened { why.into() } else { format!("{why}\n{seen}") }
}

/// Pierwszy adres zaczynający się od `site`, bez interpunkcji na końcu.
pub(crate) fn url_in(line: &str, site: &str) -> Option<String> {
    line.split_whitespace().find(|w| w.starts_with(site)).map(|w| w.trim_end_matches(['.', ',', ')', '"', '\'']).to_string())
}

/// Jak `Command::output`, tylko z limitem: po `secs` sekundach program (z potomkami) jest zatrzymywany, więc nic nie czeka bez końca.
pub fn output(command: &mut Command, secs: u64) -> std::io::Result<std::process::Output> {
    let mut child = command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
    let (tx, rx) = std::sync::mpsc::channel();
    let pipes: [Option<Box<dyn Read + Send>>; 2] = [child.stdout.take().map(|p| Box::new(p) as _), child.stderr.take().map(|p| Box::new(p) as _)];
    for (i, pipe) in pipes.into_iter().enumerate() {
        let tx = tx.clone();
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            if let Some(mut pipe) = pipe {
                let _ = pipe.read_to_end(&mut bytes);
            }
            let _ = tx.send((i, bytes));
        });
    }
    let until = Instant::now() + Duration::from_secs(secs);
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        if Instant::now() >= until {
            engine::kill_tree(&mut child);
            let _ = child.wait();
            let text = format!("{} {secs} s", engine::tr("No answer within", "Brak odpowiedzi w ciągu", "Sin respuesta en"));
            return Err(std::io::Error::new(std::io::ErrorKind::TimedOut, text));
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    // proces potomny, który przeżył program, może trzymać potok otwarty; wtedy bierzemy to, co już przyszło
    let (mut stdout, mut stderr) = (Vec::new(), Vec::new());
    for _ in 0..2 {
        match rx.recv_timeout(Duration::from_secs(5)) {
            Ok((0, bytes)) => stdout = bytes,
            Ok((_, bytes)) => stderr = bytes,
            Err(_) => break,
        }
    }
    Ok(std::process::Output { status, stdout, stderr })
}

/// Pierwszy obiekt JSON w wyniku programu, w jednej linii albo w wielu; `npx` i CLI dopisują przed nim i po nim własne komunikaty.
pub fn json_in(text: &str) -> Option<serde_json::Value> {
    text.char_indices().filter(|&(_, c)| c == '{').find_map(|(i, _)| serde_json::Deserializer::from_str(&text[i..]).into_iter::<serde_json::Value>().next()?.ok())
}

/// `ci` wyłącza pytania w terminalu; logowanie musi działać bez tego.
pub fn run(folder: &Path, program: &str, args: &[&str], ci: bool, limit: Duration) -> Check {
    run_command(folder, program, args, ci, limit, false, &AtomicBool::new(false))
}

/// Pełne stdout dla odpowiedzi JSON. Diagnostyka ze stderr pozostaje osobno.
pub fn run_json(folder: &Path, program: &str, args: &[&str], limit: Duration) -> Option<serde_json::Value> {
    let result = run_command(folder, program, args, false, limit, true, &AtomicBool::new(false));
    if !result.ok {
        return None;
    }
    serde_json::from_str(result.output.trim()).ok()
}

fn run_command(folder: &Path, program: &str, args: &[&str], ci: bool, limit: Duration, stdout_only: bool, cancelled: &AtomicBool) -> Check {
    let name = args.last().map(|a| a.to_string()).unwrap_or_default();
    let name = if program == "cargo" { format!("cargo {name}") } else { name };
    let fail = |output: String| Check { name: name.clone(), ok: false, output };
    let stopped = || fail(engine::tr("Stopped.", "Zatrzymano.", "Detenido.").into());
    if cancelled.load(Ordering::Relaxed) {
        return stopped();
    }
    // przed startem zegara: limit dotyczy polecenia, nie pobierania
    if let Some(Err(error)) = npx_package(program, args).map(|package| fetched(folder, package)) {
        return fail(error);
    }
    let mut command = Command::new(program);
    if ci {
        // Tauri przyjmuje tylko `true`, na `1` kończy się błędem
        command.env("CI", "true");
    }
    if program.starts_with("npm") || program == "cargo" {
        command.env_remove(engine::NO_CWD);
    }
    command.args(args).current_dir(folder).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // bez okna konsoli
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => return fail(error.to_string()),
    };
    // oba potoki czytamy od razu, inaczej proces stanie na pełnym buforze
    // JSON wymaga całego stdout. Z logów zachowujemy tylko końcówkę.
    const LIMIT: usize = 64 * 1024;
    let read = |mut pipe: Box<dyn Read + Send>, full: bool| std::thread::spawn(move || {
        let mut bytes = std::collections::VecDeque::new();
        let mut buf = [0; 8192];
        while let Ok(n) = pipe.read(&mut buf) {
            if n == 0 { break; }
            bytes.extend(&buf[..n]);
            if !full && bytes.len() > LIMIT {
                bytes.drain(..bytes.len() - LIMIT);
            }
        }
        String::from_utf8_lossy(bytes.make_contiguous()).into_owned()
    });
    let out = read(Box::new(child.stdout.take().expect("stdout jest potokiem")), stdout_only);
    let err = read(Box::new(child.stderr.take().expect("stderr jest potokiem")), false);
    let started = Instant::now();
    let status = loop {
        if cancelled.load(Ordering::Relaxed) {
            engine::kill_tree(&mut child);
            let _ = child.wait();
            return stopped();
        }
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if started.elapsed() < limit => std::thread::sleep(Duration::from_millis(100)),
            _ => break None,
        }
    };
    let Some(status) = status else {
        engine::kill_tree(&mut child);
        return fail(engine::tr("Did not finish in time.", "Nie skończyło się na czas.", "No terminó a tiempo.").into());
    };
    // Proces potomny może trzymać potoki otwarte po zakończeniu polecenia.
    while !out.is_finished() || !err.is_finished() {
        if cancelled.load(Ordering::Relaxed) { return stopped(); }
        if started.elapsed() >= limit {
            return fail(engine::tr("Output timed out.", "Przekroczono czas odczytu.", "Tiempo de lectura agotado.").into());
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let stdout = out.join().unwrap_or_default();
    let stderr = err.join().unwrap_or_default();
    if stdout_only {
        return Check { name, ok: status.success(), output: stdout };
    }
    let all = stdout + &stderr;
    let lines: Vec<&str> = all.lines().filter(|l| !l.trim().is_empty()).collect();
    let output = lines[lines.len().saturating_sub(40)..].join("\n");
    let start = output.ceil_char_boundary(output.len().saturating_sub(LIMIT));
    Check { name, ok: status.success(), output: output[start..].to_string() }
}

/// Same ukryte foldery (`.git`, `.netlify`): hosting przyjąłby takie wdrożenie i pokazał „Page not found”.
fn empty(folder: &Path) -> bool {
    std::fs::read_dir(folder).is_ok_and(|entries| entries.flatten().all(|e| e.file_name().to_string_lossy().starts_with('.')))
}

/// Sprawdzenia przed wdrożeniem lub wysyłką, które Ty uruchomiłeś: brakujące paczki instalujemy,
/// bo bez nich `typecheck` czy `build` padną z powodu braku programów, a nie błędu w kodzie.
pub fn before_deploy(folder: &Path) -> Vec<Check> {
    if empty(folder) {
        let why = engine::tr("The project is empty. Ask an agent to create the site first.", "Projekt jest pusty. Najpierw poproś agenta o stworzenie strony.", "El proyecto está vacío. Pide primero a un agente que cree el sitio.");
        return vec![Check { name: engine::tr("no files", "brak plików", "sin archivos").into(), ok: false, output: why.into() }];
    }
    if needs_install(folder) {
        if !engine::npm() {
            return vec![Check { name: "npm install".into(), ok: false, output: no_node().into() }];
        }
        let npm = if cfg!(windows) { "npm.cmd" } else { "npm" };
        let install = run(folder, npm, &["install"], true, Duration::from_secs(600));
        if !install.ok {
            return vec![install];
        }
    }
    all(folder)
}

/// Wszystkie sprawdzenia projektu, do pierwszego błędu.
pub fn all(folder: &Path) -> Vec<Check> {
    run_checks(folder, &AtomicBool::new(false))
}

pub fn run_checks(folder: &Path, cancelled: &AtomicBool) -> Vec<Check> {
    let now = scripts(folder);
    let npm = if cfg!(windows) { "npm.cmd" } else { "npm" };
    let rust = |script: &str| script.contains("cargo ") || script.contains("tauri ");
    // pierwsza kompilacja Tauri to kilkaset paczek i na słabszym laptopie trwa kilkanaście minut
    let limit = |slow: bool| Duration::from_secs(if slow { 1800 } else { 300 });
    let mut commands: Vec<(PathBuf, &str, Vec<String>, Duration)> = Vec::new();
    let mut compiled = false;
    for name in ["typecheck", "lint", "test", "build"] {
        let Some(script) = now[name].as_str().filter(|script| !script.contains("no test specified")) else { continue };
        let slow = rust(script) || now[format!("pre{name}")].as_str().is_some_and(rust);
        compiled |= script.contains("cargo test") || script.contains("cargo check") || script.contains("tauri build");
        commands.push((folder.to_path_buf(), npm, vec!["run".into(), name.into()], limit(slow)));
    }
    if folder.join("Cargo.toml").is_file() {
        commands.push((folder.to_path_buf(), "cargo", vec!["test".into()], limit(true)));
    } else if !compiled && folder.join("src-tauri/Cargo.toml").is_file() && engine::cargo() {
        // sama strona może się budować, choć aplikacja się nie kompiluje; po `build`, bo Tauri wbudowuje jej wynik
        commands.push((folder.join("src-tauri"), "cargo", vec!["test".into()], limit(true)));
    }
    let mut checks = Vec::new();
    for (dir, program, args, limit) in commands {
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        let check = run_command(&dir, program, &args, true, limit, false, cancelled);
        let ok = check.ok;
        checks.push(check);
        // po pierwszym błędzie reszta tylko wydłuża czekanie
        if !ok {
            return checks;
        }
    }
    checks.extend(python_checks(folder, cancelled));
    checks
}

/// Python nie ma kompilacji, więc błąd składni wyszedłby dopiero u Ciebie: czytamy wszystkie pliki, a potem uruchamiamy testy, jeśli są.
fn python_checks(folder: &Path, cancelled: &AtomicBool) -> Vec<Check> {
    let (Some(files), Some(exe)) = (python_files(folder), crate::server::interpreter(folder)) else { return vec![] };
    let exe = exe.to_string_lossy().into_owned();
    let run = |name: &str, args: &[&str]| Check { name: name.into(), ..run_command(folder, &exe, args, true, Duration::from_secs(300), false, cancelled) };
    const PARSE: &str = "import ast,sys\nfor f in sys.argv[1:]:\n    ast.parse(open(f,'rb').read(), f)";
    let mut args = vec!["-c", PARSE];
    args.extend(files.iter().map(String::as_str));
    let mut checks = vec![run("python", &args)];
    let tests = files.iter().any(|f| f.rsplit('/').next().is_some_and(|name| name.starts_with("test_") || name.ends_with("_test.py")));
    if checks[0].ok && tests {
        if run("pytest", &["-c", "import pytest"]).ok {
            checks.push(run("pytest", &["-m", "pytest", "-q"]));
        } else {
            checks.push(run("unittest", &["-m", "unittest", "discover"]));
        }
    }
    checks
}

/// Pliki `.py` projektu, do trzech folderów w głąb. `None`, gdy to nie jest projekt w Pythonie.
pub(crate) fn python_files(folder: &Path) -> Option<Vec<String>> {
    fn walk(root: &Path, dir: &Path, depth: usize, found: &mut Vec<String>) {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = entry.path();
            // wiersz poleceń Windows ma limit długości
            if found.len() >= 200 || name.starts_with('.') || ["venv", "env", "__pycache__"].contains(&name.as_str()) || SKIP.contains(&name.as_str()) {
                continue;
            }
            if path.is_dir() {
                if depth < 3 {
                    walk(root, &path, depth + 1, found);
                }
            } else if name.ends_with(".py") {
                found.extend(path.strip_prefix(root).ok().map(|p| p.to_string_lossy().replace('\\', "/")));
            }
        }
    }
    let mut found = Vec::new();
    walk(folder, folder, 0, &mut found);
    found.sort();
    (!found.is_empty()).then_some(found)
}

fn no_node() -> &'static str {
    engine::tr("The code was not checked: Node.js is not on this computer. Install it with the card in the chat.", "Kod nie został sprawdzony: na tym komputerze nie ma Node.js. Zainstaluj go na karcie w czacie.", "El código no se comprobó: Node.js no está en este equipo. Instálalo con la tarjeta del chat.")
}

/// Dlaczego kodu nie da się tu sprawdzić, choć jest co sprawdzać.
fn unable(folder: &Path) -> Option<&'static str> {
    if folder.join("package.json").is_file() && !engine::npm() {
        return Some(no_node());
    }
    if (folder.join("Cargo.toml").is_file() || folder.join("src-tauri/Cargo.toml").is_file()) && !engine::cargo() {
        return Some(engine::tr("The code was not checked: Rust is not on this computer. Install it with the card in the chat.", "Kod nie został sprawdzony: na tym komputerze nie ma Rusta. Zainstaluj go na karcie w czacie.", "El código no se comprobó: Rust no está en este equipo. Instálalo con la tarjeta del chat."));
    }
    if !folder.join("package.json").is_file() && python_files(folder).is_some() && crate::server::interpreter(folder).is_none() {
        return Some(engine::tr("The code was not checked: Python is not on this computer. Install it with the card in the chat.", "Kod nie został sprawdzony: na tym komputerze nie ma Pythona. Zainstaluj go na karcie w czacie.", "El código no se comprobó: Python no está en este equipo. Instálalo con la tarjeta del chat."));
    }
    None
}

/// Instalacja przed sprawdzeniami. Bez skryptów instalacyjnych paczek (`trusted`: kliknąłeś „Sprawdź teraz”), bo tych paczek nikt jeszcze nie widział.
/// ponytail: paczka, która musi się skompilować (np. better-sqlite3), wymaga potem `npm rebuild`
fn install_changed(folder: &Path, trusted: bool, cancelled: &AtomicBool) -> Check {
    let manager = crate::stack::manager(folder);
    let program = if cfg!(windows) && manager != "bun" { format!("{manager}.cmd") } else { manager.to_string() };
    let result = run_command(folder, &program, if trusted { &["install"] } else { &["install", "--ignore-scripts"] }, true, Duration::from_secs(600), false, cancelled);
    Check { name: "install".into(), ..result }
}

/// Błędy instalacji, które programista naprawi w `package.json`; reszta (sieć, zajęty plik) to nie jego wina.
fn fixable(log: &str) -> bool {
    ["ERESOLVE", "ETARGET", "E404", "EJSONPARSE", "EINVALIDPACKAGENAME", "EUNSUPPORTEDPROTOCOL", "ERR_PNPM_NO_MATCHING_VERSION", "ERR_PNPM_FETCH_404"].iter().any(|code| log.contains(code))
}

/// `before` to skrypty sprzed pracy agenta: gdy zmienił je na coś innego niż zwykłe polecenia, koordo ich sam nie uruchamia.
/// `trusted`: sprawdzenie włączyłeś Ty, więc skrypty projektu wolno uruchomić.
/// `stop_server` woła tuż przed instalacją, bo Windows nie podmieni plików, których używa działający serwer.
pub fn verify(folder: &Path, since: SystemTime, before: Option<serde_json::Value>, trusted: bool, cancelled: &AtomicBool, stop_server: impl Fn()) -> Report {
    let mut files = Vec::new();
    // czas pliku bywa o kilkanaście ms w tyle za zegarem
    changed(folder, folder, since - Duration::from_millis(100), &mut files);
    // usunięcie też jest zmianą, choć żaden plik nie ma po nim nowej daty
    files.extend(crate::remove::since(folder, since));
    // przed instalacją i buildem, żeby nie doliczyć tego, co zmienią same
    let (counts, text) = changes(folder, &files);
    let lines = counts.iter().map(|count| count.map(|(added, removed)| added + removed)).sum();
    let mut report = Report { files, checks: Vec::new(), note: None, lines, counts, changed: text };
    // agent mógł nic nie zmienić, bo `package.json` był już dobry, a brakowało samej instalacji
    let behind = stale(folder);
    if report.files.is_empty() {
        if !behind && !trusted {
            return report;
        }
        report.files.push("package.json".into());
    }
    let now = scripts(folder);
    if !trusted && before.is_none() && now.is_object() {
        report.note = Some(engine::tr(
            "Missing script snapshot. Check package.json and run the project manually.",
            "Brakuje kopii skryptów. Sprawdź package.json i uruchom projekt ręcznie.",
            "Falta la copia de los scripts. Revisa package.json y ejecuta el proyecto manualmente.",
        ).into());
        return report;
    }
    if !trusted && before.is_some_and(|before| before != now && !ordinary(&before, &now)) {
        let note = engine::tr(
            "The agent changed the scripts in package.json, so I will not run them myself. Look them over, then click “Check now”.",
            "Agent zmienił skrypty w package.json, więc nie uruchamiam ich sam. Przejrzyj je i kliknij „Sprawdź teraz”.", "El agente cambió los scripts de package.json, así que no los ejecutaré por mi cuenta. Revísalos y pulsa «Comprobar ahora».",
        );
        report.note = Some(note.into());
        return report;
    }
    if let Some(why) = unable(folder) {
        report.note = Some(why.into());
        return report;
    }
    // bez paczek każde sprawdzenie padłoby, a programista nie ma czego poprawiać, więc instalujemy je sami
    let bare = missing(folder);
    // bez package-lock.json (inny menedżer) nie ma z czym porównać, a instalacja bez zmian trwa chwilę
    let changed = report.files.iter().any(|f| f == "package.json") && !folder.join("package-lock.json").is_file() && folder.join("node_modules").is_dir();
    if (behind || changed || bare) && !cancelled.load(Ordering::Relaxed) {
        stop_server();
        let install = install_changed(folder, trusted, cancelled);
        if !install.ok {
            if fixable(&install.output) {
                report.checks.push(install);
            } else {
                let why = engine::tr("I could not install the packages after the change in package.json, so I skipped the checks", "Nie udało się zainstalować paczek po zmianie w package.json, więc pominąłem sprawdzenia", "No pude instalar los paquetes tras el cambio en package.json, así que omití las comprobaciones");
                report.note = Some(format!("{why}:\n\n```\n{}\n```", install.output));
            }
            return report;
        }
        if behind {
            report.note = Some(engine::tr("I installed the packages after the change in package.json.", "Zainstalowałem paczki po zmianie w package.json.", "Instalé los paquetes tras el cambio en package.json.").into());
        }
    }
    report.checks = run_checks(folder, cancelled);
    if report.checks.is_empty() && ["dev", "start"].iter().any(|name| now[*name].is_string()) {
        report.note = Some(engine::tr(
            "package.json has no typecheck, lint, test or build script, so I had nothing to check the code with.",
            "W package.json nie ma skryptu typecheck, lint, test ani build, więc nie miałem czym sprawdzić kodu.",
            "package.json no tiene script typecheck, lint, test ni build, así que no tuve con qué comprobar el código.",
        ).into());
    }
    report
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_stops_a_program_that_hangs() {
        let quick = output(Command::new("node").args(["-e", "console.log('ok'); console.error('err')"]), 30).unwrap();
        assert!(quick.status.success());
        assert_eq!((String::from_utf8_lossy(&quick.stdout).trim(), String::from_utf8_lossy(&quick.stderr).trim()), ("ok", "err"));
        let start = Instant::now();
        let hung = output(Command::new("node").args(["-e", "setTimeout(() => {}, 60000)"]), 1);
        assert_eq!(hung.unwrap_err().kind(), std::io::ErrorKind::TimedOut);
        assert!(start.elapsed() < Duration::from_secs(10));
        assert_eq!(output(&mut Command::new("koordo-no-such-program"), 5).unwrap_err().kind(), std::io::ErrorKind::NotFound);
    }

    #[test]
    fn empty_project_is_not_deployed() {
        let dir = std::env::temp_dir().join(format!("koordo-empty-{}", std::process::id()));
        std::fs::create_dir_all(dir.join(".netlify")).unwrap();
        assert!(before_deploy(&dir).iter().any(|c| !c.ok));
        std::fs::write(dir.join("index.html"), "x").unwrap();
        assert!(before_deploy(&dir).iter().all(|c| c.ok));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn finds_json_among_other_lines() {
        let one = "npm notice run vercel\n{\"username\":\"ana\"}\nnpm notice done";
        assert_eq!(json_in(one).unwrap()["username"], "ana");
        let many = "Retrieving…\n{\n  \"name\": null,\n  \"email\": \"a@b.c\"\n}\n";
        assert_eq!(json_in(many).unwrap()["email"], "a@b.c");
        assert!(json_in("> {not json} only text").is_none());
    }

    #[test]
    fn finds_the_sign_in_address() {
        let vercel = "https://vercel.com/";
        assert_eq!(url_in("  Visit https://vercel.com/oauth/device?user_code=ABCD-EFGH", vercel).as_deref(), Some("https://vercel.com/oauth/device?user_code=ABCD-EFGH"));
        assert_eq!(url_in("> Open https://vercel.com/login?next=x.", vercel).as_deref(), Some("https://vercel.com/login?next=x"));
        assert_eq!(url_in("    https://railway.com/activate?user_code=WZSN-WDSP", "https://railway.com/").as_deref(), Some("https://railway.com/activate?user_code=WZSN-WDSP"));
        assert_eq!(url_in("npm notice run npx", vercel), None);
    }

    #[test]
    fn npx_downloads_a_package_once_and_retries_after_a_failure() {
        let (done, calls) = (Mutex::new(false), std::sync::atomic::AtomicUsize::new(0));
        let fetch = |result: Result<(), String>| once(&done, || {
            calls.fetch_add(1, Ordering::Relaxed);
            std::thread::sleep(Duration::from_millis(50));
            result
        });
        assert!(fetch(Err("offline".into())).is_err());
        std::thread::scope(|scope| (0..4).for_each(|_| drop(scope.spawn(|| fetch(Ok(())).unwrap()))));
        assert_eq!(calls.load(Ordering::Relaxed), 2, "jedna nieudana próba i jedno pobranie na czterech czekających");
        assert_eq!(npx_package("npx.cmd", &["--yes", "wrangler", "whoami"]), Some("wrangler"));
        assert_eq!(npx_package("node", &["--yes", "wrangler"]), None);
    }

    /// Prawdziwe pobranie do pustego cache: `npm_config_cache=… cargo test -- --ignored live_parallel_npx --nocapture`
    #[test]
    #[ignore]
    fn live_parallel_npx() {
        let npx = if cfg!(windows) { "npx.cmd" } else { "npx" };
        let dir = std::env::temp_dir();
        std::thread::scope(|scope| (0..3).for_each(|_| drop(scope.spawn(|| {
            // limit krótszy niż pobieranie, jak przy sprawdzaniu konta
            let result = run(&dir, npx, &["--yes", "wrangler", "--version"], false, Duration::from_secs(15));
            assert!(result.ok, "{}", result.output);
        }))));
    }

    #[test]
    fn an_unconfirmed_sign_in_shows_the_log_only_without_a_page() {
        assert!(!unconfirmed(true, "open the following URL").contains("URL"));
        assert!(unconfirmed(false, "proxy error").ends_with("\nproxy error"));
    }

    #[test]
    fn sign_in_opens_the_printed_address() {
        let opened = std::sync::Mutex::new(Vec::new());
        let script = "console.log('npm notice x'); console.error('  Visit \\x1b[1m\\x1b[4mhttps://vercel.com/oauth/device?user_code=AB-CD\\x1b[24m')";
        let result = sign_in(Path::new("."), "node", &["-e", script], false, "https://vercel.com/", |url| opened.lock().unwrap().push(url));
        assert!(result.is_ok(), "{result:?}");
        assert_eq!(*opened.lock().unwrap(), ["https://vercel.com/oauth/device?user_code=AB-CD"]);
        assert_eq!(sign_in_page("https://vercel.com/").as_deref(), Some("https://vercel.com/oauth/device?user_code=AB-CD"));
        assert!(sign_in(Path::new("."), "node", &["-e", "process.exit(3)"], false, "https://vercel.com/", |_| {}).is_err());
        let asks = "process.stdin.once('data', (d) => process.exit(String(d).trim() === 'y' ? 0 : 1)).once('end', () => process.exit(2))";
        let answered = |answer| sign_in_answering(Path::new("."), "node", &["-e", asks], false, "https://vercel.com/", |_| {}, answer).is_ok();
        assert!(answered(Some("y\n")) && !answered(None));
        assert_eq!(sign_in_page("https://vercel.com/"), None, "nowa próba zapomina stary kod");
    }

    #[test]
    fn project_checks_stop_at_failure_and_recover_after_fix() {
        let dir = std::env::temp_dir().join(format!("koordo-ci-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        std::fs::write(dir.join("package.json"), r#"{"scripts":{"test":"node test.cjs","build":"node build.cjs"}}"#).unwrap();
        std::fs::write(dir.join("build.cjs"), "require('fs').writeFileSync('built', 'ok')").unwrap();
        let check = || verify(&dir, SystemTime::UNIX_EPOCH + Duration::from_secs(1), Some(scripts(&dir)), false, &AtomicBool::new(false), || {});
        std::fs::write(dir.join("test.cjs"), "process.exit(1)").unwrap();
        let failed = check();
        assert_eq!(failed.checks.len(), 1);
        assert!(!failed.checks[0].ok && !dir.join("built").exists());
        std::fs::write(dir.join("test.cjs"), "process.exit(0)").unwrap();
        let fixed = check();
        assert_eq!(fixed.checks.len(), 2);
        assert!(fixed.checks.iter().all(|c| c.ok) && dir.join("built").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn limits_large_check_logs() {
        let result = run(Path::new("."), "node", &["-e", "console.log('x'.repeat(200000)+'END')"], true, Duration::from_secs(10));
        assert!(result.ok && result.output.ends_with("END"));
        assert!(result.output.len() <= 65536);
    }

    #[test]
    fn cancelled_checks_do_not_start() {
        let cancelled = AtomicBool::new(true);
        let result = run_command(Path::new("."), "node", &["-e", "process.exit(0)"], true, Duration::from_secs(5), false, &cancelled);
        assert!(!result.ok);
    }

    #[test]
    fn stops_running_check() {
        let cancelled = AtomicBool::new(false);
        std::thread::scope(|scope| {
            scope.spawn(|| {
                std::thread::sleep(Duration::from_millis(500));
                cancelled.store(true, Ordering::Relaxed);
            });
            let start = Instant::now();
            let result = run_command(Path::new("."), "node", &["-e", "setTimeout(()=>{},10000)"], true, Duration::from_secs(7), false, &cancelled);
            assert!(!result.ok && start.elapsed() < Duration::from_secs(6));
            assert_eq!(result.output, engine::tr("Stopped.", "Zatrzymano.", "Detenido."));
        });
    }

    #[test]
    fn counts_changed_lines_and_never_too_few() {
        let dir = std::env::temp_dir().join(format!("koordo-size-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let git = |args: &[&str]| crate::update::git(&dir, args).unwrap();
        let write = |name: &str, text: &str| std::fs::write(dir.join(name), text).unwrap();
        let read = |names: &[&str]| changes(&dir, &names.iter().map(|n| n.to_string()).collect::<Vec<_>>());
        let size = |names: &[&str]| read(names).0.iter().map(|c| c.map(|(a, b)| a + b)).sum::<Option<usize>>();
        write("ó.txt", "1\n2\n3\n");
        assert_eq!(size(&["ó.txt"]), Some(3), "bez repozytorium cały plik");
        git(&["init", "-q"]);
        git(&["config", "core.autocrlf", "false"]);
        git(&["add", "."]);
        git(&["-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-q", "--no-gpg-sign", "-m", "a"]);
        assert_eq!(size(&["ó.txt"]), Some(3), "zmiana już w commicie");
        write("ó.txt", "1\nx\n3\n");
        write("nowy.txt", "a\nb\n");
        assert_eq!(size(&["ó.txt", "nowy.txt"]), Some(4));
        assert_eq!(size(&["ó.txt", "brak.txt (usunięty)"]), None);
        assert_eq!(read(&["ó.txt", "nowy.txt"]), (vec![Some((1, 1)), Some((2, 0))], Some("a\nb\n\n2\nx\n".into())), "tylko zmienione wiersze");
        assert_eq!(read(&["ó.txt", "brak.txt (usunięty)"]).1, None);
        write("nowy.txt", &"a".repeat(70_000));
        assert_eq!(read(&["nowy.txt"]), (vec![Some((1, 0))], None), "za duże na ocenę treści");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn finds_changes_and_refuses_new_scripts() {
        let dir = std::env::temp_dir().join(format!("koordo-check-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("node_modules")).unwrap();
        std::fs::write(dir.join("stary.js"), "x").unwrap();
        std::thread::sleep(Duration::from_millis(300));
        let since = SystemTime::now();
        assert!(verify(&dir, since, None, false, &AtomicBool::new(false), || {}).files.is_empty());
        std::fs::write(dir.join("node_modules/paczka.js"), "x").unwrap();
        std::fs::create_dir_all(dir.join(".astro")).unwrap();
        std::fs::write(dir.join(".astro/types.d.ts"), "x").unwrap();
        std::fs::write(dir.join("package.json"), r#"{"scripts":{"build":"node zle.js"}}"#).unwrap();
        let restored = verify(&dir, since, None, false, &AtomicBool::new(false), || {});
        assert!(restored.checks.is_empty() && restored.note.is_some());
        let report = verify(&dir, since, Some(serde_json::Value::Null), false, &AtomicBool::new(false), || {});
        assert_eq!(report.files, ["package.json"]);
        assert!(report.checks.is_empty() && report.note.is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Paczki są lokalne, więc test nie potrzebuje sieci.
    #[test]
    fn installs_packages_the_agent_changed_before_checking() {
        // w programie robi to `main`
        crate::install::real_node();
        let dir = std::env::temp_dir().join(format!("koordo-stale-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        for v in ["1", "2"] {
            std::fs::create_dir_all(dir.join(format!("p{v}"))).unwrap();
            // skrypt instalacyjny paczki nie może się uruchomić
            std::fs::write(dir.join(format!("p{v}/package.json")), format!(r#"{{"name":"p","version":"{v}.0.0","scripts":{{"postinstall":"node -e \"require('fs').writeFileSync('ran','')\""}}}}"#)).unwrap();
        }
        let want = |v: &str| std::fs::write(dir.join("package.json"), format!(r#"{{"scripts":{{"test":"node test.cjs"}},"dependencies":{{"p":"file:p{v}"}}}}"#)).unwrap();
        std::fs::write(dir.join("test.cjs"), "process.exit(require('p/package.json').version === '2.0.0' ? 0 : 1)").unwrap();
        want("1");
        let off = AtomicBool::new(false);
        assert!(missing(&dir) && install_changed(&dir, false, &off).ok && !needs_install(&dir));
        want("2");
        assert!(stale(&dir));
        let stopped = std::cell::Cell::new(0);
        // agent niczego teraz nie zmienił: liczy się sam rozjazd
        let check = || verify(&dir, SystemTime::now() + Duration::from_secs(60), Some(scripts(&dir)), false, &off, || stopped.set(stopped.get() + 1));
        let report = check();
        assert!(report.checks.len() == 1 && report.checks[0].ok && report.note.is_some(), "{:?} {}", report.note, report.checks.iter().map(|c| c.output.as_str()).collect::<String>());
        assert!(!stale(&dir) && !dir.join("p2/ran").exists() && !dir.join("p1/ran").exists());
        assert!(check().files.is_empty());
        assert_eq!(stopped.get(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(fixable("npm error code ERESOLVE") && !fixable("npm error code ENOTFOUND"));
    }

    /// Nowy projekt: agent sam napisał `package.json`, a paczek jeszcze nie ma.
    #[test]
    fn installs_a_new_project_and_waits_for_consent_to_run_unknown_scripts() {
        let dir = std::env::temp_dir().join(format!("koordo-unknown-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("p")).unwrap();
        std::fs::write(dir.join("p/package.json"), r#"{"name":"p","version":"1.0.0"}"#).unwrap();
        std::fs::write(dir.join("package.json"), r#"{"scripts":{"test":"node test.cjs"},"dependencies":{"p":"file:p"}}"#).unwrap();
        std::fs::write(dir.join("test.cjs"), "require('p/package.json')").unwrap();
        let off = AtomicBool::new(false);
        let before = SystemTime::now() - Duration::from_secs(60);
        let refused = verify(&dir, before, Some(serde_json::Value::Null), false, &off, || {});
        assert!(refused.checks.is_empty() && refused.note.is_some() && missing(&dir), "nieznany skrypt czeka na Ciebie");
        let clicked = verify(&dir, before, Some(serde_json::Value::Null), true, &off, || {});
        assert!(clicked.checks.len() == 1 && clicked.checks[0].ok && !missing(&dir), "{:?}", clicked.note);
        std::fs::write(dir.join("package.json"), r#"{"scripts":{"dev":"vite"}}"#).unwrap();
        let empty = verify(&dir, before, Some(scripts(&dir)), false, &off, || {});
        assert!(empty.checks.is_empty() && empty.note.is_some(), "nie ma czym sprawdzić i widać to");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Cały prawdziwy projekt, jak po pracy agenta: `KOORDO_PROJECT=folder cargo test live_project_is_checked -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_project_is_checked() {
        let Some(dir) = std::env::var_os("KOORDO_PROJECT").map(PathBuf::from) else { return };
        let start = Instant::now();
        let report = verify(&dir, SystemTime::UNIX_EPOCH + Duration::from_secs(1), Some(serde_json::Value::Null), false, &AtomicBool::new(false), || {});
        println!("{:?} po {} s", report.note, start.elapsed().as_secs());
        for check in &report.checks {
            println!("{} {}\n{}", check.name, check.ok, check.output);
        }
        assert!(!report.checks.is_empty() && report.checks.iter().all(|c| c.ok));
    }

    #[test]
    fn finds_python_files() {
        let dir = std::env::temp_dir().join(format!("koordo-py-{}", std::process::id()));
        for sub in ["src", ".venv/lib", "node_modules"] {
            std::fs::create_dir_all(dir.join(sub)).unwrap();
        }
        assert!(python_files(&dir).is_none());
        for file in ["a.py", "src/b.py", ".venv/lib/c.py", "node_modules/d.py"] {
            std::fs::write(dir.join(file), "").unwrap();
        }
        assert_eq!(python_files(&dir).unwrap(), ["a.py", "src/b.py"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn only_plain_framework_scripts_run_without_consent() {
        let none = serde_json::Value::Null;
        let ok = |before: &serde_json::Value, now| ordinary(before, &now);
        assert!(ok(&none, serde_json::json!({ "dev": "next dev", "build": "tsc && next build" })));
        // szablon Astro
        assert!(ok(&none, serde_json::json!({ "dev": "astro dev", "build": "astro build", "preview": "astro preview", "astro": "astro" })));
        assert!(ok(&none, serde_json::json!({ "check": "astro check && tsc --noEmit" })));
        assert!(!ok(&none, serde_json::json!({ "check": "astro check --root zle" })));
        assert!(!ok(&none, serde_json::json!({ "astro": "astro --config zle.mjs" })));
        assert!(!ok(&none, serde_json::json!({ "build": "next build", "prebuild": "node zle.js" })));
        for script in ["next build & calc", "next build; calc", "next build || calc", "vite build --config zle.js", "next build && calc", "$(calc)", ""] {
            assert!(!ok(&none, serde_json::json!({ "build": script })), "{script}");
        }
        // projekt Tauri od agenta
        assert!(ok(&none, serde_json::json!({ "icons": "tauri icon app-icon.svg", "predev": "npm run icons", "dev": "tauri dev", "pretest": "npm run icons && vite build", "test": "cargo test --manifest-path src-tauri/Cargo.toml" })));
        assert!(!ok(&none, serde_json::json!({ "test": "npm run zle", "zle": "node zle.js" })));
        assert!(!ok(&none, serde_json::json!({ "test": "npm run a; calc" })));
        // Twój własny skrypt zostaje dozwolony, dopóki agent go nie ruszy
        let mine = serde_json::json!({ "test": "node moje.js" });
        assert!(ok(&mine, serde_json::json!({ "test": "node moje.js", "build": "vite build" })));
        assert!(!ok(&mine, serde_json::json!({ "test": "node zle.js" })));
    }
}
