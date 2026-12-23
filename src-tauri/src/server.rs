//! Serwer projektu (`npm run dev`). Należy do koordo, więc widać, że działa, i da się go wyłączyć.

use crate::{check, engine};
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
    script: &'static str,
    running: bool,
    installing: bool,
    pub url: Option<String>,
    error: Option<String>,
    log: String,
}

/// Tylko skrypt zapisany w projekcie; agent nie może podać własnego polecenia.
fn script(folder: &Path) -> Option<&'static str> {
    let text = std::fs::read_to_string(folder.join("package.json")).ok()?;
    let v: serde_json::Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
    ["dev", "start"].into_iter().find(|name| v["scripts"][*name].is_string())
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

impl Servers {
    pub fn start(&self, folder: &Path) -> Result<(), String> {
        let script = script(folder).ok_or(engine::tr("package.json has no dev or start script.", "W package.json nie ma skryptu dev ani start.", "package.json no tiene script dev ni start."))?;
        let mut list = self.0.lock().map_err(|e| e.to_string())?;
        if list.get_mut(folder).is_some_and(|s| matches!(s.child.try_wait(), Ok(None))) {
            return Ok(());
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
        // `script` to zawsze "dev" albo "start", więc w linii poleceń nie ma nic od agenta
        let installing = check::needs_install(folder);
        let mut command = if installing {
            let mut command = Command::new(if cfg!(windows) { "cmd" } else { "sh" });
            command.env_remove(crate::engine::NO_CWD);
            command.args([if cfg!(windows) { "/c" } else { "-c" }, &format!("npm install --loglevel=http && echo {INSTALLED} && npm run {script}")]);
            command
        } else {
            let mut command = Command::new(if cfg!(windows) { "npm.cmd" } else { "npm" });
            command.env_remove(crate::engine::NO_CWD);
            command.args(["run", script]);
            command
        };
        command.current_dir(folder).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        #[cfg(windows)]
        std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // bez okna konsoli
        let mut child = command.spawn().map_err(|e| format!("{} npm: {e}", engine::tr("Could not start", "Nie udało się uruchomić", "No se pudo iniciar")))?;
        let output = Arc::new(Mutex::new(Output { installing, ..Output::default() }));
        follow(child.stdout.take().expect("stdout jest potokiem"), output.clone());
        follow(child.stderr.take().expect("stderr jest potokiem"), output.clone());
        list.insert(folder.to_path_buf(), Server { child, output });
        Ok(())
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
                let script = script(&folder)?;
                let (mut running, mut installing, mut url, mut error, mut log) = (false, false, None, None, String::new());
                if let Some(server) = list.get_mut(&folder) {
                    let exit = server.child.try_wait();
                    running = matches!(exit, Ok(None));
                    if let Ok(output) = server.output.lock() {
                        url = output.url.clone().filter(|_| running);
                        installing = running && output.installing;
                        log = output.tail.join("\n");
                        error = matches!(exit, Ok(Some(code)) if !code.success()).then(|| log.clone());
                    }
                }
                Some(Status { folder, script, running, installing, url, error, log })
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
        assert_eq!(script(&dir), Some("start"));
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(script(&dir), None);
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
