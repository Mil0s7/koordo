//! Logowanie do agenta przyciskiem. Claude Code, Codex, Antigravity i Cursor same otwierają przeglądarkę i czekają na zgodę.
//! OpenCode i Qwen Code pytają najpierw o dostawcę, więc dostają okno terminala.

use crate::engine::{self, command, hidden, tr, Tool};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Logowanie w toku. Kolejne kliknięcie (np. po zamknięciu karty w przeglądarce) kończy poprzednie i zaczyna od nowa.
static PENDING: Mutex<Option<Child>> = Mutex::new(None);

/// Argumenty logowania przez samą przeglądarkę; `None`, gdy agent potrzebuje terminala.
fn browser_args(tool: Tool) -> Option<&'static [&'static str]> {
    match tool {
        Tool::Claude => Some(&["auth", "login"]),
        Tool::Codex | Tool::Agy | Tool::Cursor => Some(&["login"]),
        _ => None,
    }
}

/// Czeka na koniec logowania; w terminalu na Macu i Linuksie tylko je otwiera (`false`: jeszcze nie wiadomo, czy się udało).
/// `slot`: konto, na które się logujesz; bez niego to, które jest w użyciu.
pub fn run(tool: Tool, slot: Option<usize>) -> Result<bool, String> {
    let Some(args) = browser_args(tool) else { return terminal(tool) };
    let mut login = command(tool);
    if let Some(slot) = slot {
        crate::accounts::apply(&mut login, tool, slot);
    }
    let child = start(login.args(args))?;
    let id = child.id();
    if let Some(mut old) = PENDING.lock().map_err(|e| e.to_string())?.replace(child) {
        engine::kill_tree(&mut old);
    }
    let until = Instant::now() + Duration::from_secs(300);
    loop {
        std::thread::sleep(Duration::from_millis(300));
        let mut held = PENDING.lock().map_err(|e| e.to_string())?;
        // zastąpione nowszym kliknięciem: o wyniku powie tamto
        let Some(child) = held.as_mut().filter(|child| child.id() == id) else { return Ok(false) };
        let ended = child.try_wait().map_err(|e| e.to_string())?;
        if ended.is_none() && Instant::now() < until {
            continue;
        }
        let mut child = held.take().expect("sprawdzone wyżej");
        drop(held);
        engine::kill_tree(&mut child);
        return match ended {
            Some(status) if status.success() => Ok(true),
            Some(_) => Err(format!("{}: {}", tool.title(), tr("sign-in did not finish. Try again.", "logowanie nie doszło do końca. Spróbuj jeszcze raz.", "el inicio de sesión no terminó. Inténtalo de nuevo."))),
            None => Err(format!("{}: {}", tool.title(), tr("sign-in was not confirmed within 5 minutes.", "logowanie nie zostało zatwierdzone w ciągu 5 minut.", "el inicio de sesión no se confirmó en 5 minutos."))),
        };
    }
}

fn start(command: &mut Command) -> Result<Child, String> {
    command.current_dir(std::env::temp_dir()).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())
}

fn terminal(tool: Tool) -> Result<bool, String> {
    let mut words: Vec<String> = Vec::new();
    let agent = command(tool);
    words.push(agent.get_program().to_string_lossy().into_owned());
    words.extend(agent.get_args().map(|arg| arg.to_string_lossy().into_owned()));
    match tool {
        Tool::OpenCode => words.extend(["auth", "login"].map(String::from)),
        // nieskonfigurowany Qwen sam zaczyna od wyboru logowania
        Tool::Qwen => {}
        _ => return Err(format!("{}: {}", tool.title(), tr("there is nothing to sign in to.", "tu nie ma do czego się logować.", "no hay nada en lo que iniciar sesión."))),
    }
    if cfg!(windows) {
        // `start` daje programowi własne okno; puste "" to jego tytuł
        let done = hidden("cmd").args(["/c", "start", "", "/wait"]).args(&words).current_dir(std::env::temp_dir()).status().map_err(|e| e.to_string())?;
        return Ok(done.success());
    }
    window(&words.iter().map(|word| quoted(word)).collect::<Vec<_>>().join(" ")).map(|()| false)
}

pub fn quoted(word: &str) -> String {
    format!("'{}'", word.replace('\'', r"'\''"))
}

/// Polecenie w nowym oknie terminala na Macu i Linuksie.
pub fn window(line: &str) -> Result<(), String> {
    if cfg!(target_os = "macos") {
        let script = format!("tell application \"Terminal\"\nactivate\ndo script \"{}\"\nend tell", line.replace('\\', r"\\").replace('"', "\\\""));
        return start(Command::new("osascript").args(["-e", &script])).map(drop);
    }
    for (name, flag) in [("x-terminal-emulator", "-e"), ("gnome-terminal", "--"), ("konsole", "-e"), ("xterm", "-e")] {
        if start(Command::new(name).args([flag, "sh", "-c", line])).is_ok() {
            return Ok(());
        }
    }
    Err(format!("{} {line}", tr("I found no terminal to open. Run this in yours:", "Nie znalazłem terminala do otwarcia. Uruchom w swoim:", "No encontré un terminal que abrir. Ejecuta esto en el tuyo:")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_models_have_no_sign_in() {
        assert!(run(Tool::Ollama, None).is_err() && run(Tool::LlamaCpp, None).is_err());
    }

    /// Bez terminala i bez wejścia logowanie nadal czeka na przeglądarkę, a nie kończy się od razu.
    /// Otwiera strony logowania, więc działa tylko z KOORDO_INSTALL (cli-watch.yml).
    #[test]
    #[ignore]
    fn live_agent_sign_in() {
        if std::env::var_os("KOORDO_INSTALL").is_none() {
            return;
        }
        let mut failed = Vec::new();
        for tool in [Tool::Claude, Tool::Codex, Tool::Agy, Tool::Cursor] {
            let mut child = start(command(tool).args(browser_args(tool).unwrap())).unwrap();
            std::thread::sleep(Duration::from_secs(10));
            match child.try_wait().unwrap() {
                None => println!("{tool:?}: waits for the browser"),
                Some(status) => failed.push(format!("{tool:?}: ended at once with {status}")),
            }
            engine::kill_tree(&mut child);
        }
        assert!(failed.is_empty(), "{failed:#?}");
    }
}
