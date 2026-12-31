//! To, co projekt uruchamia: strona (`npm run dev`), okno aplikacji (Tauri, Electron) albo program w Pythonie. Należy do koordo, więc widać, że działa, i da się go wyłączyć.

use crate::{check, engine, signin};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct Output {
    url: Option<String>,
    /// ostatnie linie, pokazywane w czacie jako terminal
    tail: Vec<String>,
    /// trwa `npm install` przed startem
    installing: bool,
    /// okno aplikacji Tauri już wstało (wcześniej trwa kompilacja)
    ready: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// ma adres do otwarcia w przeglądarce
    Site,
    /// ma własne okno
    App,
    /// działa w oknie terminala
    Console,
    /// otwiera się w Roblox Studio, którego Koordo nie pilnuje
    Game,
}

#[derive(Debug, PartialEq)]
enum Run {
    /// argumenty npm
    Npm(&'static str),
    /// plik w folderze projektu
    Python(String),
    /// skrypt `.bat` gry albo plik gry w folderze projektu
    Roblox(String),
    /// gra zapisana w chmurze Robloxa: numer i nazwa
    Cloud(u64, String),
}

#[derive(Debug, PartialEq)]
struct Launch {
    kind: Kind,
    run: Run,
}

impl Launch {
    fn line(&self) -> String {
        match &self.run {
            Run::Npm(args) => format!("npm {args}"),
            Run::Python(file) => format!("python {file}"),
            Run::Roblox(file) => file.clone(),
            Run::Cloud(id, name) => format!("{name} ({id})"),
        }
    }
}

/// Tę linię wypisuje powłoka między instalacją a startem.
const INSTALLED: &str = "koordo:installed";

struct Server {
    child: Child,
    output: Arc<Mutex<Output>>,
}

impl Drop for Server {
    fn drop(&mut self) {
        engine::kill_tree(&mut self.child);
    }
}

#[derive(Default)]
pub struct Servers(Mutex<HashMap<PathBuf, Server>>);

#[derive(Serialize)]
pub struct Status {
    folder: PathBuf,
    kind: Kind,
    /// całe polecenie, do pokazania
    script: String,
    running: bool,
    installing: bool,
    ready: bool,
    pub url: Option<String>,
    error: Option<String>,
    log: String,
}

/// Tylko to, co jest zapisane w projekcie; agent nie może podać własnego polecenia.
fn launch(folder: &Path) -> Option<Launch> {
    npm(folder).or_else(|| roblox(folder)).or_else(|| cloud(folder)).or_else(|| python(folder))
}

fn places(files: &[String]) -> Vec<&String> {
    files.iter().filter(|name| [".rbxl", ".rbxlx"].iter().any(|ext| name.to_lowercase().ends_with(ext))).collect()
}

/// Jedyny plik gry w folderze głównym; z kilku nie zgadujemy.
pub fn place(folder: &Path) -> Option<PathBuf> {
    let files: Vec<String> = std::fs::read_dir(folder).ok()?.flatten().filter_map(|e| e.file_name().into_string().ok()).collect();
    match places(&files)[..] { [one] => Some(folder.join(one)), _ => None }
}

/// Gra w Robloxie: jedyny skrypt `.bat` w folderze głównym (buduje grę i otwiera ją w Studio), a bez niego jedyny plik gry.
/// ponytail: projekt Rojo bez skryptu i bez pliku gry nie ma przycisku; dodać `rojo build`, gdy ktoś na to trafi
fn roblox(folder: &Path) -> Option<Launch> {
    let files: Vec<String> = std::fs::read_dir(folder).ok()?.flatten().filter_map(|e| e.file_name().into_string().ok()).collect();
    let ends = |name: &str, ext: &str| name.to_lowercase().ends_with(ext);
    let places = places(&files);
    if places.is_empty() && !files.iter().any(|name| name == "default.project.json") {
        return None;
    }
    // nazwa skryptu trafia do wiersza poleceń, więc bez znaków, które coś w nim znaczą
    let scripts: Vec<&String> = files.iter().filter(|name| cfg!(windows) && ends(name, ".bat") && name.chars().all(|c| c.is_ascii_alphanumeric() || "_-.".contains(c))).collect();
    let only = |list: &[&String]| (list.len() == 1).then(|| list[0].clone());
    Some(Launch { kind: Kind::Game, run: Run::Roblox(only(&scripts).or_else(|| only(&places))?) })
}

/// Kopie robocze rozmów i zadań leżą w `<projekt>/.koordo/`, a gra jest jedna na projekt.
fn cloud_file(folder: &Path) -> PathBuf {
    let own = folder.ancestors().find(|dir| dir.file_name().is_some_and(|name| name == ".koordo"));
    own.map_or_else(|| folder.join(".koordo"), Path::to_path_buf).join("roblox.json")
}

/// Gra z chmury nie zostawia pliku w folderze, więc zapamiętujemy ją, gdy agent projektu widzi ją w Studio.
pub fn remember_cloud(folder: &Path, id: u64, name: &str) {
    let file = cloud_file(folder);
    // bez `.koordo` to nie jest folder projektu Koordo
    if file.parent().is_some_and(Path::is_dir) && cloud(folder) != Some(cloud_launch(id, name)) {
        let _ = std::fs::write(file, serde_json::json!({ "placeId": id, "name": name }).to_string());
    }
}

fn cloud_launch(id: u64, name: &str) -> Launch {
    Launch { kind: Kind::Game, run: Run::Cloud(id, name.into()) }
}

fn cloud(folder: &Path) -> Option<Launch> {
    let saved: serde_json::Value = serde_json::from_slice(&std::fs::read(cloud_file(folder)).ok()?).ok()?;
    Some(cloud_launch(saved["placeId"].as_u64()?, saved["name"].as_str()?))
}

/// Nie trafia na listę serwerów: zamknięcie Koordo zabiłoby Studio razem z niezapisaną pracą.
fn open_roblox(folder: &Path, file: &str) -> Result<(), String> {
    #[cfg(windows)]
    if file.to_lowercase().ends_with(".bat") {
        use std::os::windows::process::CommandExt;
        let mut command = engine::hidden("cmd");
        // własne okno, które po błędzie zostaje na ekranie
        command.current_dir(folder).env_remove(engine::NO_CWD).raw_arg(format!("/d /c start \"Koordo\" cmd /d /c \".\\{file} & if errorlevel 1 pause\""));
        return command.spawn().map(drop).map_err(|e| e.to_string());
    }
    crate::mcp::roblox_open(Some(&folder.join(file)))
}

/// Zdanie dla agenta: aplikację włącza użytkownik przyciskiem, więc nie trzeba go odsyłać do terminala.
pub fn hint(folder: &Path) -> String {
    match launch(folder) {
        Some(Launch { kind: Kind::App | Kind::Console, .. }) => format!("\n{}", engine::tr(
            "This project is an app. The user starts it with the ▶ button next to “App” in the Project section on the right; point them there instead of to a terminal.",
            "Ten projekt to aplikacja. Użytkownik uruchamia ją przyciskiem ▶ przy „Aplikacja” w sekcji „Projekt” po prawej; wskaż mu ten przycisk zamiast terminala.",
            "Este proyecto es una aplicación. El usuario la inicia con el botón ▶ junto a «Aplicación» en la sección Proyecto a la derecha; indícale ese botón en lugar de un terminal.",
        )),
        Some(Launch { kind: Kind::Game, .. }) => format!("\n{}", engine::tr(
            "Koordo provides a button to open the game in Roblox Studio. Skip launch instructions unless asked. Report what you tested.",
            "Koordo wyświetla przycisk otwierania gry w Roblox Studio. Pomiń instrukcję uruchamiania, chyba że użytkownik o nią prosi. Napisz, co sprawdzono.",
            "Koordo muestra un botón para abrir el juego en Roblox Studio. Omite las instrucciones de inicio salvo que se soliciten. Indica qué probaste.",
        )),
        _ => String::new(),
    }
}

fn npm(folder: &Path) -> Option<Launch> {
    let package = check::package(folder);
    let script = |name: &str| package["scripts"][name].as_str();
    let named = [("dev", "run dev"), ("start", "run start")].into_iter().filter_map(|(name, args)| Some((script(name)?, args)));
    if ["tauri.conf.json", "tauri.conf.json5", "Tauri.toml"].iter().any(|file| folder.join("src-tauri").join(file).is_file()) {
        // w szablonach Tauri `dev` to sama strona, a okno otwiera `tauri dev`
        let window = named.clone().find(|(text, _)| text.contains("tauri dev")).map(|(_, args)| args);
        if let Some(args) = window.or_else(|| script("tauri").map(|_| "run tauri dev")) {
            return Some(Launch { kind: Kind::App, run: Run::Npm(args) });
        }
    }
    let electron = ["dependencies", "devDependencies"].iter().any(|key| package[*key].get("electron").is_some());
    let (_, args) = named.clone().next()?;
    Some(Launch { kind: if electron { Kind::App } else { Kind::Site }, run: Run::Npm(args) })
}

/// Plik, od którego zaczyna się program: `main.py`, `app.py` albo jedyny, który nim może być.
fn python(folder: &Path) -> Option<Launch> {
    let mut files: Vec<String> = std::fs::read_dir(folder).ok()?.flatten().filter_map(|e| e.file_name().into_string().ok())
        // nazwa trafia do wiersza poleceń, więc bez znaków, które coś w nim znaczą
        .filter(|name| name.ends_with(".py") && !name.starts_with(['-', '.']) && name.chars().all(|c| c.is_ascii_alphanumeric() || "_-.".contains(c)))
        .filter(|name| !["setup.py", "conftest.py", "__init__.py"].contains(&name.as_str()) && !name.starts_with("test_") && !name.ends_with("_test.py"))
        .collect();
    files.sort();
    let text = |name: &String| std::fs::read_to_string(folder.join(name)).unwrap_or_default();
    let only = |list: Vec<String>| (list.len() == 1).then(|| list[0].clone());
    let file = ["main.py", "app.py"].iter().find(|name| files.iter().any(|f| f == *name)).map(|name| name.to_string())
        .or_else(|| only(files.clone()))
        .or_else(|| only(files.iter().filter(|name| text(name).contains("__main__")).cloned().collect()))?;
    let code = text(&file);
    let imports = |names: &[&str]| code.lines().any(|line| {
        let mut words = line.split(|c: char| c.is_whitespace() || c == '.' || c == ',');
        matches!(words.next(), Some("import" | "from")) && words.next().is_some_and(|name| names.contains(&name))
    });
    let kind = if imports(&["tkinter", "customtkinter", "PyQt5", "PyQt6", "PySide2", "PySide6", "pygame", "kivy", "wx"]) {
        Kind::App
    } else if imports(&["flask", "uvicorn", "bottle"]) {
        Kind::Site
    } else {
        Kind::Console
    };
    Some(Launch { kind, run: Run::Python(file) })
}

/// Python projektu (`.venv`), a bez niego ten z komputera.
pub(crate) fn interpreter(folder: &Path) -> Option<PathBuf> {
    let own = folder.join(if cfg!(windows) { ".venv/Scripts/python.exe" } else { ".venv/bin/python" });
    if own.is_file() { Some(own) } else { engine::python_exe() }
}

fn python_command(folder: &Path, kind: Kind, file: &str) -> Result<Command, String> {
    let exe = interpreter(folder).ok_or(engine::tr(
        "This program needs Python, and it is not on this computer. Install it with the button below, then start the program again.",
        "Ten program potrzebuje Pythona, a nie ma go na tym komputerze. Zainstaluj go przyciskiem poniżej i uruchom program ponownie.",
        "Este programa necesita Python y no está en este equipo. Instálalo con el botón de abajo y vuelve a iniciar el programa.",
    ))?;
    #[cfg(windows)]
    if kind == Kind::Console {
        use std::os::windows::process::CommandExt;
        // sama nazwa w wierszu poleceń, a jej folder na początku PATH: ścieżka ze spacją nie przeszłaby przez dwa `cmd`
        let name = exe.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let path = std::env::join_paths(exe.parent().map(Path::to_path_buf).into_iter().chain(std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()))).map_err(|e| e.to_string())?;
        let mut command = engine::hidden("cmd");
        command.env("PATH", path).env(engine::NO_CWD, "1");
        // `start` daje programowi własne okno; `pause` zostawia wynik na ekranie po jego końcu
        command.raw_arg(format!("/d /c start \"Koordo\" /wait cmd /d /c \"{name} {file} & echo. & pause\""));
        return Ok(command);
    }
    let _ = kind;
    let mut command = engine::hidden(&exe.to_string_lossy());
    command.arg(file).env("PYTHONUNBUFFERED", "1").env("PYTHONIOENCODING", "utf-8");
    Ok(command)
}

/// Adres serwera z linii wyjścia (bez kolorów terminala).
fn address(line: &str) -> (String, Option<String>) {
    let mut plain = String::new();
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            let _ = chars.by_ref().find(char::is_ascii_alphabetic);
        } else {
            plain.push(c);
        }
    }
    let url = ["http://localhost:", "http://127.0.0.1:"].iter().find_map(|start| {
        let rest = &plain[plain.find(start)?..];
        Some(rest.split_whitespace().next()?.to_string())
    });
    (plain, url)
}

fn follow(pipe: impl Read + Send + 'static, output: Arc<Mutex<Output>>) {
    std::thread::spawn(move || {
        // czytamy do końca, inaczej serwer stanie na pełnym buforze
        for line in BufReader::new(pipe).split(b'\n').map_while(Result::ok) {
            let (plain, url) = address(&String::from_utf8_lossy(&line));
            let Ok(mut output) = output.lock() else { break };
            output.url = output.url.take().or(url);
            // wiersz cargo: „Running `target\debug\app.exe`”; Tauri pisze wcześniej „Running BeforeDevCommand (…)”
            output.ready |= plain.trim_start().starts_with("Running `");
            if plain.trim() == INSTALLED {
                output.installing = false;
            } else if !plain.trim().is_empty() {
                output.tail.push(plain.trim().to_string());
                if output.tail.len() > 60 {
                    output.tail.remove(0);
                }
            }
        }
    });
}

fn run(list: &mut HashMap<PathBuf, Server>, folder: &Path, mut command: Command, installing: bool) -> Result<(), String> {
    command.current_dir(folder).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command.spawn().map_err(|e| format!("{} {}: {e}", engine::tr("Could not start", "Nie udało się uruchomić", "No se pudo iniciar"), command.get_program().to_string_lossy()))?;
    let output = Arc::new(Mutex::new(Output { installing, ..Output::default() }));
    follow(child.stdout.take().expect("stdout jest potokiem"), output.clone());
    follow(child.stderr.take().expect("stderr jest potokiem"), output.clone());
    list.insert(folder.to_path_buf(), Server { child, output });
    Ok(())
}

impl Servers {
    pub fn open_game(&self, folder: &Path, expected: &str) -> Result<(), String> {
        match launch(folder) {
            Some(Launch { run: Run::Roblox(file), .. }) if file == expected => open_roblox(folder, &file),
            Some(game @ Launch { run: Run::Cloud(id, _), .. }) if game.line() == expected => crate::mcp::roblox_open_cloud(id),
            _ => Err(engine::tr("Game changed. Try again.", "Plik gry się zmienił. Spróbuj ponownie.", "El juego cambió. Vuelve a intentarlo.").into()),
        }
    }

    pub fn start(&self, folder: &Path) -> Result<(), String> {
        let launch = launch(folder).ok_or(engine::tr("I found nothing to run: no dev or start script in package.json and no main Python file.", "Nie ma czego uruchomić: w package.json brak skryptu dev i start, a w folderze głównego pliku Pythona.", "No hay nada que ejecutar: package.json no tiene script dev ni start y no hay un archivo principal de Python."))?;
        let mut list = self.0.lock().map_err(|e| e.to_string())?;
        if list.get_mut(folder).is_some_and(|s| matches!(s.child.try_wait(), Ok(None))) {
            return Ok(());
        }
        let args = match &launch.run {
            Run::Npm(args) => *args,
            Run::Python(file) => {
                // na Macu i Linuksie okno należy do terminala, więc tylko je otwieramy
                if launch.kind == Kind::Console && !cfg!(windows) {
                    let exe = interpreter(folder).unwrap_or_else(|| "python3".into());
                    return signin::window(&format!("cd {} && {} {file}", signin::quoted(&folder.to_string_lossy()), signin::quoted(&exe.to_string_lossy())));
                }
                return run(&mut list, folder, python_command(folder, launch.kind, file)?, false);
            }
            Run::Roblox(file) => return open_roblox(folder, file),
            Run::Cloud(id, _) => return crate::mcp::roblox_open_cloud(*id),
        };
        if launch.kind == Kind::App && folder.join("src-tauri").is_dir() && !engine::cargo() {
            return Err(engine::tr(
                "This app needs Rust, and it is not on this computer. Install it with the button below, then start the app again.",
                "Ta aplikacja potrzebuje Rusta, a nie ma go na tym komputerze. Zainstaluj go przyciskiem poniżej i uruchom aplikację ponownie.",
                "Esta aplicación necesita Rust y no está en este equipo. Instálalo con el botón de abajo y vuelve a iniciar la aplicación.",
            )
            .into());
        }
        // sprawdzamy przed startem, bo powłoka wypisałaby tylko „npm: command not found”
        if !engine::npm() {
            return Err(engine::tr(
                "This project needs Node.js, and it is not on this computer. Install it with the button below, then start the project again.",
                "Ten projekt potrzebuje Node.js, a nie ma go na tym komputerze. Zainstaluj go przyciskiem poniżej i uruchom projekt ponownie.",
                "Este proyecto necesita Node.js y no está en este equipo. Instálalo con el botón de abajo y vuelve a iniciar el proyecto.",
            )
            .into());
        }
        // `args` to jeden ze stałych napisów z `npm()`, więc w linii poleceń nie ma nic od agenta
        let installing = check::needs_install(folder);
        let mut command = if installing {
            let mut command = Command::new(if cfg!(windows) { "cmd" } else { "sh" });
            command.env_remove(crate::engine::NO_CWD);
            command.args([if cfg!(windows) { "/c" } else { "-c" }, &format!("npm install --loglevel=http && echo {INSTALLED} && npm {args}")]);
            command
        } else {
            let mut command = Command::new(if cfg!(windows) { "npm.cmd" } else { "npm" });
            command.env_remove(crate::engine::NO_CWD);
            command.args(args.split(' '));
            command
        };
        #[cfg(windows)]
        std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // bez okna konsoli
        run(&mut list, folder, command, installing)
    }

    /// O start poprosił agent. Plik Pythona albo skrypt gry napisał sam i nikt go jeszcze nie widział, więc uruchamiasz go tylko Ty.
    pub fn start_for_agent(&self, folder: &Path) -> Result<(), String> {
        if matches!(launch(folder), Some(Launch { run: Run::Python(_) | Run::Roblox(_) | Run::Cloud(..), .. })) {
            return Ok(());
        }
        self.start(folder)
    }

    pub fn stop(&self, folder: &Path) {
        if let Ok(mut list) = self.0.lock() {
            list.remove(folder);
        }
    }

    pub fn running(&self, folder: &Path) -> bool {
        self.0.lock().is_ok_and(|mut list| list.get_mut(folder).is_some_and(|s| matches!(s.child.try_wait(), Ok(None))))
    }

    pub fn clear(&self) {
        if let Ok(mut list) = self.0.lock() {
            list.clear();
        }
    }

    /// Projekty, które mają co uruchomić.
    pub fn status(&self, folders: Vec<PathBuf>) -> Vec<Status> {
        let Ok(mut list) = self.0.lock() else { return vec![] };
        folders
            .into_iter()
            .filter_map(|folder| {
                let launch = launch(&folder)?;
                let mut ready = false;
                let (mut running, mut installing, mut url, mut error, mut log) = (false, false, None, None, String::new());
                if let Some(server) = list.get_mut(&folder) {
                    let exit = server.child.try_wait();
                    running = matches!(exit, Ok(None));
                    if let Ok(output) = server.output.lock() {
                        // strona z wnętrza aplikacji nie działa w przeglądarce, bo nie ma tam jej drugiej połowy
                        url = output.url.clone().filter(|_| running && launch.kind == Kind::Site);
                        installing = running && output.installing;
                        let tauri = launch.kind == Kind::App && folder.join("src-tauri").is_dir();
                        ready = running && !installing && if launch.kind == Kind::Site { url.is_some() } else { !tauri || output.ready };
                        log = output.tail.join("\n");
                        error = matches!(exit, Ok(Some(code)) if !code.success()).then(|| log.clone());
                    }
                }
                Some(Status { folder, kind: launch.kind, script: launch.line(), running, installing, ready, url, error, log })
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_script_and_address() {
        assert_eq!(address("  - Local:        http://localhost:3000").1.as_deref(), Some("http://localhost:3000"));
        assert_eq!(address("\u{1b}[32m➜\u{1b}[39m http://localhost:\u{1b}[1m5173\u{1b}[22m/").1.as_deref(), Some("http://localhost:5173/"));
        assert_eq!(address("kompiluję").1, None);
        let dir = std::env::temp_dir().join(format!("koordo-server-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("package.json"), r#"{"scripts":{"build":"x","start":"y"}}"#).unwrap();
        assert_eq!(launch(&dir), Some(Launch { kind: Kind::Site, run: Run::Npm("run start") }));
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(launch(&dir), None);
    }

    #[test]
    fn tells_apps_from_sites() {
        let dir = std::env::temp_dir().join(format!("koordo-kinds-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("src-tauri")).unwrap();
        let write = |name: &str, text: &str| std::fs::write(dir.join(name), text).unwrap();
        let app = |args| Some(Launch { kind: Kind::App, run: Run::Npm(args) });
        write("src-tauri/tauri.conf.json", "{}");
        write("package.json", r#"{"scripts":{"dev":"vite","tauri":"tauri"}}"#);
        assert_eq!(launch(&dir), app("run tauri dev"));
        write("package.json", r#"{"scripts":{"dev":"tauri dev","tauri":"tauri"}}"#);
        assert_eq!(launch(&dir), app("run dev"));
        std::fs::remove_dir_all(dir.join("src-tauri")).unwrap();
        write("package.json", r#"{"scripts":{"start":"electron ."},"devDependencies":{"electron":"^40"}}"#);
        assert_eq!(launch(&dir), app("run start"));
        std::fs::remove_file(dir.join("package.json")).unwrap();

        let python = |kind, file: &str| Some(Launch { kind, run: Run::Python(file.into()) });
        write("kalkulator.py", "import math\nprint(input())");
        write("test_kalkulator.py", "");
        write("zly & plik.py", "");
        assert_eq!(launch(&dir), python(Kind::Console, "kalkulator.py"));
        assert!(hint(&dir).contains('▶'));
        write("okno.py", "import tkinter as tk\nif __name__ == '__main__': pass");
        assert_eq!(launch(&dir), python(Kind::App, "okno.py"), "dwa pliki: ten, który się uruchamia");
        write("app.py", "from flask import Flask");
        assert_eq!(launch(&dir), python(Kind::Site, "app.py"));
        assert_eq!(hint(&dir), "");
        let servers = Servers::default();
        servers.start_for_agent(&dir).unwrap();
        assert!(!servers.running(&dir), "agent nie uruchamia własnego pliku");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn finds_the_roblox_game() {
        let dir = std::env::temp_dir().join(format!("koordo-roblox-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let write = |name: &str| std::fs::write(dir.join(name), "").unwrap();
        let game = |file: &str| Some(Launch { kind: Kind::Game, run: Run::Roblox(file.into()) });
        write("ZAGRAJ.bat");
        assert_eq!(launch(&dir), None, "sam skrypt to jeszcze nie gra");
        assert_eq!(place(&dir), None);
        write("warsztat.rbxlx");
        assert_eq!(place(&dir), Some(dir.join("warsztat.rbxlx")));
        assert!(Servers::default().open_game(&dir, "other.rbxl").is_err());
        assert_eq!(launch(&dir), game(if cfg!(windows) { "ZAGRAJ.bat" } else { "warsztat.rbxlx" }));
        assert!(!hint(&dir).contains("F5") && hint(&dir).contains("Studio"));
        write("inny.bat");
        assert_eq!(launch(&dir), game("warsztat.rbxlx"), "z dwóch skryptów nie zgadujemy");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn remembers_the_cloud_game_of_the_project() {
        let dir = std::env::temp_dir().join(format!("koordo-cloud-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let chat = dir.join(".koordo/chats/2");
        std::fs::create_dir_all(dir.join("plain")).unwrap();
        remember_cloud(&dir.join("plain"), 7, "Farm");
        assert_eq!(launch(&dir.join("plain")), None, "to nie jest folder projektu Koordo");
        std::fs::create_dir_all(&chat).unwrap();
        remember_cloud(&chat, 7, "Farm");
        assert_eq!(launch(&dir), Some(cloud_launch(7, "Farm")));
        assert_eq!(launch(&chat), launch(&dir));
        assert_eq!(launch(&dir).unwrap().line(), "Farm (7)");
        assert!(Servers::default().open_game(&dir, "Park (8)").is_err());
        std::fs::write(dir.join("a.rbxl"), "").unwrap();
        assert_eq!(launch(&dir).unwrap().line(), "a.rbxl", "jedyny plik gry ma pierwszeństwo");
        std::fs::write(dir.join("b.rbxl"), "").unwrap();
        assert_eq!(launch(&dir).unwrap().line(), "Farm (7)", "z dwóch plików nie zgadujemy");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Skrypt gry w swoim oknie: `cargo test -- --ignored live_roblox`
    #[test]
    #[ignore]
    #[cfg(windows)]
    fn live_roblox_script_runs() {
        let dir = std::env::temp_dir().join("koordo live roblox");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("default.project.json"), "{}").unwrap();
        std::fs::write(dir.join("obok.cmd"), "@echo ok> ran").unwrap();
        std::fs::write(dir.join("ZAGRAJ.bat"), "@call obok.cmd").unwrap();
        let servers = Servers::default();
        servers.start_for_agent(&dir).unwrap();
        std::thread::sleep(std::time::Duration::from_secs(1));
        assert!(!dir.join("ran").exists(), "agent nie uruchamia własnego skryptu");
        servers.start(&dir).unwrap();
        for _ in 0..50 {
            std::thread::sleep(std::time::Duration::from_millis(100));
            if dir.join("ran").is_file() {
                break;
            }
        }
        assert!(dir.join("ran").is_file());
        std::thread::sleep(std::time::Duration::from_millis(500));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn missing_packages() {
        let dir = std::env::temp_dir().join(format!("koordo-deps-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("package.json"), r#"{"scripts":{"dev":"x"}}"#).unwrap();
        assert!(!check::needs_install(&dir), "bez zależności nie ma czego instalować");
        std::fs::write(dir.join("package.json"), r#"{"dependencies":{"next":"^16"}}"#).unwrap();
        assert!(check::needs_install(&dir));
        std::fs::create_dir_all(dir.join("node_modules")).unwrap();
        assert!(check::needs_install(&dir), "pusty folder zostaje po nieudanej instalacji");
        std::fs::write(dir.join("node_modules/next.js"), "x").unwrap();
        assert!(!check::needs_install(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Okno terminala z programem: `cargo test -- --ignored console`. Zamiast Pythona wystarczy dowolny program w `.venv`.
    #[test]
    #[ignore]
    #[cfg(windows)]
    fn live_console_opens_and_closes() {
        let dir = std::env::temp_dir().join("koordo live console");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join(".venv/Scripts")).unwrap();
        let node = std::env::split_paths(&std::env::var_os("PATH").unwrap()).map(|p| p.join("node.exe")).find(|p| p.is_file()).unwrap();
        std::fs::copy(node, dir.join(".venv/Scripts/python.exe")).unwrap();
        // prawdziwe okno: wejście i wyjście to terminal, a nie potok
        std::fs::write(dir.join("kalkulator.py"), "require('fs').writeFileSync('ran', String(!!process.stdin.isTTY && !!process.stdout.isTTY)); setInterval(() => {}, 1000)").unwrap();
        let servers = Servers::default();
        servers.start(&dir).unwrap();
        for _ in 0..50 {
            std::thread::sleep(std::time::Duration::from_millis(100));
            if dir.join("ran").is_file() {
                break;
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(200));
        assert_eq!(std::fs::read_to_string(dir.join("ran")).unwrap(), "true");
        let status = &servers.status(vec![dir.clone()])[0];
        assert!(status.ready && status.kind == Kind::Console && status.url.is_none());
        servers.stop(&dir);
        std::thread::sleep(std::time::Duration::from_millis(800));
        // działającego programu Windows nie pozwoliłby usunąć
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Prawdziwy serwer przez npm: `cargo test -- --ignored serves`
    #[test]
    #[ignore]
    fn live_serves_and_stops() {
        let dir = std::env::temp_dir().join("koordo-live-server");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("s.js"), "require('http').createServer((q,r)=>r.end('ok')).listen(0,function(){console.log('http://localhost:'+this.address().port)})").unwrap();
        std::fs::write(dir.join("package.json"), r#"{"scripts":{"dev":"node s.js"},"devDependencies":{"is-number":"^7"}}"#).unwrap();
        let servers = Servers::default();
        servers.start(&dir).unwrap();
        assert!(servers.status(vec![dir.clone()])[0].installing, "ma być widać instalację");
        let mut url = None;
        for _ in 0..100 {
            std::thread::sleep(std::time::Duration::from_millis(100));
            url = servers.status(vec![dir.clone()])[0].url.clone();
            if url.is_some() {
                break;
            }
        }
        let status = &servers.status(vec![dir.clone()])[0];
        assert!(!status.installing && status.log.contains("npm http") && !status.log.contains(INSTALLED), "{}", status.log);
        let port: u16 = url.expect("brak adresu").rsplit(':').next().unwrap().parse().unwrap();
        assert!(std::net::TcpStream::connect(("localhost", port)).is_ok());
        servers.stop(&dir);
        std::thread::sleep(std::time::Duration::from_millis(800));
        assert!(std::net::TcpStream::connect(("localhost", port)).is_err(), "serwer przeżył zatrzymanie");
    }
}
