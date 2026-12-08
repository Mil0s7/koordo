//! Serwer projektu (`npm run dev`). Należy do koordo, więc widać, że działa, i da się go wyłączyć.

use crate::engine;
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
}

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
    url: Option<String>,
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
            if !plain.trim().is_empty() {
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
        let script = script(folder).ok_or(engine::tr("package.json has no dev or start script.", "W package.json nie ma skryptu dev ani start."))?;
        let mut list = self.0.lock().map_err(|e| e.to_string())?;
        if list.get_mut(folder).is_some_and(|s| matches!(s.child.try_wait(), Ok(None))) {
            return Ok(());
        }
        let mut command = Command::new(if cfg!(windows) { "npm.cmd" } else { "npm" });
        command.args(["run", script]).current_dir(folder).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        #[cfg(windows)]
        std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // bez okna konsoli
        let mut child = command.spawn().map_err(|e| format!("{} npm: {e}", engine::tr("Could not start", "Nie udało się uruchomić")))?;
        let output = Arc::new(Mutex::new(Output::default()));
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
                let (mut running, mut url, mut error, mut log) = (false, None, None, String::new());
                if let Some(server) = list.get_mut(&folder) {
                    let exit = server.child.try_wait();
                    running = matches!(exit, Ok(None));
                    if let Ok(output) = server.output.lock() {
                        url = output.url.clone().filter(|_| running);
                        log = output.tail.join("\n");
                        error = matches!(exit, Ok(Some(code)) if !code.success()).then(|| log.clone());
                    }
                }
                Some(Status { folder, script, running, url, error, log })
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

    /// Prawdziwy serwer przez npm: `cargo test -- --ignored serves`
    #[test]
    #[ignore]
    fn live_serves_and_stops() {
        let dir = std::env::temp_dir().join("koordo-live-server");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("s.js"), "require('http').createServer((q,r)=>r.end('ok')).listen(0,function(){console.log('http://localhost:'+this.address().port)})").unwrap();
        std::fs::write(dir.join("package.json"), r#"{"scripts":{"dev":"node s.js"}}"#).unwrap();
        let servers = Servers::default();
        servers.start(&dir).unwrap();
        let mut url = None;
        for _ in 0..100 {
            std::thread::sleep(std::time::Duration::from_millis(100));
            url = servers.status(vec![dir.clone()])[0].url.clone();
            if url.is_some() {
                break;
            }
        }
        let port: u16 = url.expect("brak adresu").rsplit(':').next().unwrap().parse().unwrap();
        assert!(std::net::TcpStream::connect(("localhost", port)).is_ok());
        servers.stop(&dir);
        std::thread::sleep(std::time::Duration::from_millis(800));
        assert!(std::net::TcpStream::connect(("localhost", port)).is_err(), "serwer przeżył zatrzymanie");
    }
}
