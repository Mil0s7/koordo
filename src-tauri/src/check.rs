//! Sprawdzenia po pracy programisty. Uruchamia je koordo, bo model potrafi napisać „działa” bez sprawdzenia.

use crate::engine;
use serde::Serialize;
use std::io::Read;
use std::sync::atomic::{AtomicBool, Ordering};
use std::path::Path;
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
const ORDINARY: [&str; 24] = [
    "next dev", "next dev --turbopack", "next build", "next build --turbopack", "next start", "next lint",
    "vite", "vite dev", "vite build", "vite preview", "astro", "astro dev", "astro build", "astro preview",
    "tsc", "tsc -b", "tsc --noEmit", "tsc --noEmit --incremental false", "eslint", "eslint .", "vitest", "vitest run", "biome check", "biome check .",
];

/// Czy wszystko, co agent zmienił w skryptach, to zwykłe polecenia. Obejmuje też `prebuild` i podobne, bo npm uruchamia je sam.
fn ordinary(before: &serde_json::Value, now: &serde_json::Value) -> bool {
    now.as_object().is_some_and(|all| {
        all.iter().filter(|(name, script)| before[name.as_str()] != **script).all(|(_, script)| {
            script.as_str().is_some_and(|text| text.split("&&").all(|part| ORDINARY.contains(&part.trim())))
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
        } else if !name.ends_with(".tsbuildinfo") && !["next-env.d.ts", "historia.json", "scripts.json", "koordo.json", "cloudflare.json", "vercel-sites.json", "railway-sites.json", "netlify-sites.json", "sentry-projects.json", "supabase.json", "resend.json", "stripe-login.json", "magic-login.json", "remote.json"].contains(&name.as_str()) && meta.modified().is_ok_and(|at| at >= since) {
            found.push(path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/"));
        }
    }
}

/// Logowanie przez CLI, które wypisuje adres strony z kodem i czeka na zgodę. Vercel od 69 i Railway od 5.9 przeglądarki same nie otwierają (a Wranglerowi wyłączamy to sami),
/// więc pierwszy adres zaczynający się od `site` otwiera `open`. Po 5 minutach bez zgody kończymy i pokazujemy, co wypisało CLI.
pub fn sign_in(folder: &Path, program: &str, args: &[&str], ci: bool, site: &str, open: impl Fn(String)) -> Result<(), String> {
    use std::io::{BufRead, BufReader};
    use std::sync::mpsc::RecvTimeoutError;
    let mut command = Command::new(program);
    if ci {
        command.env("CI", "1");
    }
    command.args(args).current_dir(folder).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // bez okna konsoli
    let mut child = command.spawn().map_err(|e| format!("{program}: {e}"))?;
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
                if !opened {
                    if let Some(url) = url_in(&line, site) {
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
                return Err(format!("{}\n{seen}", engine::tr("Sign-in was not confirmed within 5 minutes.", "Logowanie nie zostało zatwierdzone w ciągu 5 minut.", "El inicio de sesión no se confirmó en 5 minutos.")));
            }
        }
    }
    child.wait().is_ok_and(|status| status.success()).then_some(()).ok_or(seen)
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
    let mut command = Command::new(program);
    if ci {
        command.env("CI", "1");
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

/// Sprawdzenia przed wdrożeniem lub wysyłką, które Ty uruchomiłeś: brakujące paczki instalujemy,
/// bo bez nich `typecheck` czy `build` padną z powodu braku programów, a nie błędu w kodzie.
pub fn before_deploy(folder: &Path) -> Vec<Check> {
    if needs_install(folder) {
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
    let mut commands: Vec<(&str, Vec<&str>)> = ["typecheck", "lint", "test", "build"]
        .into_iter()
        .filter(|name| now[*name].as_str().is_some_and(|script| !script.contains("no test specified")))
        .map(|name| (npm, vec!["run", name]))
        .collect();
    if folder.join("Cargo.toml").is_file() {
        commands.push(("cargo", vec!["test"]));
    }
    let mut checks = Vec::new();
    for (program, args) in commands {
        let check = run_command(folder, program, &args, true, Duration::from_secs(300), false, cancelled);
        let ok = check.ok;
        checks.push(check);
        // po pierwszym błędzie reszta tylko wydłuża czekanie
        if !ok {
            break;
        }
    }
    checks
}

/// Instalacja po zmianie `package.json` przez agenta. Bez skryptów instalacyjnych paczek, bo tych paczek nikt jeszcze nie widział.
/// ponytail: paczka, która musi się skompilować (np. better-sqlite3), wymaga potem `npm rebuild`
fn install_changed(folder: &Path, cancelled: &AtomicBool) -> Check {
    let manager = crate::stack::manager(folder);
    let program = if cfg!(windows) && manager != "bun" { format!("{manager}.cmd") } else { manager.to_string() };
    let result = run_command(folder, &program, &["install", "--ignore-scripts"], true, Duration::from_secs(600), false, cancelled);
    Check { name: "install".into(), ..result }
}

/// Błędy instalacji, które programista naprawi w `package.json`; reszta (sieć, zajęty plik) to nie jego wina.
fn fixable(log: &str) -> bool {
    ["ERESOLVE", "ETARGET", "E404", "EJSONPARSE", "EINVALIDPACKAGENAME", "EUNSUPPORTEDPROTOCOL", "ERR_PNPM_NO_MATCHING_VERSION", "ERR_PNPM_FETCH_404"].iter().any(|code| log.contains(code))
}

/// `before` to skrypty sprzed pracy agenta: gdy zmienił je na coś innego niż zwykłe polecenia, koordo ich sam nie uruchamia.
/// `stop_server` woła tuż przed instalacją, bo Windows nie podmieni plików, których używa działający serwer.
pub fn verify(folder: &Path, since: SystemTime, before: Option<serde_json::Value>, cancelled: &AtomicBool, stop_server: impl Fn()) -> Report {
    let mut files = Vec::new();
    // czas pliku bywa o kilkanaście ms w tyle za zegarem
    changed(folder, folder, since - Duration::from_millis(100), &mut files);
    // usunięcie też jest zmianą, choć żaden plik nie ma po nim nowej daty
    files.extend(crate::remove::since(folder, since));
    let mut report = Report { files, checks: Vec::new(), note: None };
    // agent mógł nic nie zmienić, bo `package.json` był już dobry, a brakowało samej instalacji
    let behind = stale(folder);
    if report.files.is_empty() {
        if !behind {
            return report;
        }
        report.files.push("package.json".into());
    }
    let now = scripts(folder);
    if before.is_none() && now.is_object() {
        report.note = Some(engine::tr(
            "Missing script snapshot. Check package.json and run the project manually.",
            "Brakuje kopii skryptów. Sprawdź package.json i uruchom projekt ręcznie.",
            "Falta la copia de los scripts. Revisa package.json y ejecuta el proyecto manualmente.",
        ).into());
        return report;
    }
    if before.is_some_and(|before| before != now && !ordinary(&before, &now)) {
        let note = engine::tr(
            "The agent changed the scripts in package.json, so I will not run them myself. Look them over; checks come back once you run the project.",
            "Agent zmienił skrypty w package.json, więc nie uruchamiam ich sam. Przejrzyj je; sprawdzenia wrócą, gdy sam uruchomisz projekt.", "El agente cambió los scripts de package.json, así que no los ejecutaré por mi cuenta. Revísalos; las comprobaciones vuelven cuando arranques el proyecto.",
        );
        report.note = Some(note.into());
        return report;
    }
    // bez paczek każde sprawdzenie padłoby, a programista nie ma czego poprawiać
    // kolejna rozmowa to świeża kopia projektu, którego paczki już zainstalowałeś, więc instaluje je sama
    let copy = missing(folder) && crate::worktree::home(folder).is_some_and(|main| !missing(main));
    if missing(folder) && !copy {
        let note = engine::tr(
            "Dependencies are not installed, so I skipped the checks. Run the project once and I will install them.",
            "Paczki nie są zainstalowane, więc pominąłem sprawdzenia. Uruchom raz projekt, a je zainstaluję.", "Las dependencias no están instaladas, así que omití las comprobaciones. Arranca el proyecto una vez y las instalaré.",
        );
        report.note = Some(note.into());
        return report;
    }
    // bez package-lock.json (inny menedżer) nie ma z czym porównać, a instalacja bez zmian trwa chwilę
    let changed = report.files.iter().any(|f| f == "package.json") && !folder.join("package-lock.json").is_file() && folder.join("node_modules").is_dir();
    if (behind || changed || copy) && !cancelled.load(Ordering::Relaxed) {
        stop_server();
        let install = install_changed(folder, cancelled);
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
    fn sign_in_opens_the_printed_address() {
        let opened = std::sync::Mutex::new(Vec::new());
        let script = "console.log('npm notice x'); console.error('  Visit https://vercel.com/oauth/device?user_code=AB-CD')";
        let result = sign_in(Path::new("."), "node", &["-e", script], false, "https://vercel.com/", |url| opened.lock().unwrap().push(url));
        assert!(result.is_ok(), "{result:?}");
        assert_eq!(*opened.lock().unwrap(), ["https://vercel.com/oauth/device?user_code=AB-CD"]);
        assert!(sign_in(Path::new("."), "node", &["-e", "process.exit(3)"], false, "https://vercel.com/", |_| {}).is_err());
    }

    #[test]
    fn project_checks_stop_at_failure_and_recover_after_fix() {
        let dir = std::env::temp_dir().join(format!("koordo-ci-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        std::fs::write(dir.join("package.json"), r#"{"scripts":{"test":"node test.cjs","build":"node build.cjs"}}"#).unwrap();
        std::fs::write(dir.join("build.cjs"), "require('fs').writeFileSync('built', 'ok')").unwrap();
        let check = || verify(&dir, SystemTime::UNIX_EPOCH + Duration::from_secs(1), Some(scripts(&dir)), &AtomicBool::new(false), || {});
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
    fn finds_changes_and_refuses_new_scripts() {
        let dir = std::env::temp_dir().join(format!("koordo-check-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("node_modules")).unwrap();
        std::fs::write(dir.join("stary.js"), "x").unwrap();
        std::thread::sleep(Duration::from_millis(300));
        let since = SystemTime::now();
        assert!(verify(&dir, since, None, &AtomicBool::new(false), || {}).files.is_empty());
        std::fs::write(dir.join("node_modules/paczka.js"), "x").unwrap();
        std::fs::create_dir_all(dir.join(".astro")).unwrap();
        std::fs::write(dir.join(".astro/types.d.ts"), "x").unwrap();
        std::fs::write(dir.join("package.json"), r#"{"scripts":{"build":"node zle.js"}}"#).unwrap();
        let restored = verify(&dir, since, None, &AtomicBool::new(false), || {});
        assert!(restored.checks.is_empty() && restored.note.is_some());
        let report = verify(&dir, since, Some(serde_json::Value::Null), &AtomicBool::new(false), || {});
        assert_eq!(report.files, ["package.json"]);
        assert!(report.checks.is_empty() && report.note.is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Paczki są lokalne, więc test nie potrzebuje sieci.
    #[test]
    fn installs_packages_the_agent_changed_before_checking() {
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
        assert!(missing(&dir) && install_changed(&dir, &off).ok && !needs_install(&dir));
        want("2");
        assert!(stale(&dir));
        let stopped = std::cell::Cell::new(0);
        // agent niczego teraz nie zmienił: liczy się sam rozjazd
        let check = || verify(&dir, SystemTime::now() + Duration::from_secs(60), Some(scripts(&dir)), &off, || stopped.set(stopped.get() + 1));
        let report = check();
        assert!(report.checks.len() == 1 && report.checks[0].ok && report.note.is_some(), "{:?} {}", report.note, report.checks.iter().map(|c| c.output.as_str()).collect::<String>());
        assert!(!stale(&dir) && !dir.join("p2/ran").exists() && !dir.join("p1/ran").exists());
        assert!(check().files.is_empty());
        assert_eq!(stopped.get(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(fixable("npm error code ERESOLVE") && !fixable("npm error code ENOTFOUND"));
    }

    #[test]
    fn only_plain_framework_scripts_run_without_consent() {
        let none = serde_json::Value::Null;
        let ok = |before: &serde_json::Value, now| ordinary(before, &now);
        assert!(ok(&none, serde_json::json!({ "dev": "next dev", "build": "tsc && next build" })));
        // szablon Astro
        assert!(ok(&none, serde_json::json!({ "dev": "astro dev", "build": "astro build", "preview": "astro preview", "astro": "astro" })));
        assert!(!ok(&none, serde_json::json!({ "astro": "astro --config zle.mjs" })));
        assert!(!ok(&none, serde_json::json!({ "build": "next build", "prebuild": "node zle.js" })));
        for script in ["next build & calc", "next build; calc", "next build || calc", "vite build --config zle.js", "next build && calc", "$(calc)", ""] {
            assert!(!ok(&none, serde_json::json!({ "build": script })), "{script}");
        }
        // Twój własny skrypt zostaje dozwolony, dopóki agent go nie ruszy
        let mine = serde_json::json!({ "test": "node moje.js" });
        assert!(ok(&mine, serde_json::json!({ "test": "node moje.js", "build": "vite build" })));
        assert!(!ok(&mine, serde_json::json!({ "test": "node zle.js" })));
    }
}
