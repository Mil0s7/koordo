//! Logowanie OpenCode do dostawców w oknie Koordo zamiast w terminalu. Całość robi serwer samego OpenCode:
//! on wymienia kod na token, on zapisuje poświadczenia w swojej bazie i on je potem odświeża.
//! Koordo niczego nie przechowuje i nigdy nie prosi serwera o zapisane klucze ani tokeny.

use crate::engine::{command, hidden, kill_tree, tr, Tool};
use serde_json::{json, Value};
use std::io::Write;
use std::process::{Child, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

struct Server {
    child: Child,
    port: u16,
    password: String,
}

/// Działa tylko, gdy panel logowania jest otwarty.
static SERVER: Mutex<Option<Server>> = Mutex::new(None);

fn failed() -> String {
    tr("OpenCode did not answer. Try again.", "OpenCode nie odpowiada. Spróbuj jeszcze raz.", "OpenCode no respondió. Inténtalo de nuevo.").into()
}

fn start() -> Result<Server, String> {
    let password = format!("{:016x}{:016x}", getrandom::u64().map_err(|e| e.to_string())?, getrandom::u64().map_err(|e| e.to_string())?);
    let port = std::net::TcpListener::bind("127.0.0.1:0").and_then(|l| l.local_addr()).map_err(|e| e.to_string())?.port();
    let mut child = command(Tool::OpenCode)
        .args(["serve", "--hostname", "127.0.0.1", "--port", &port.to_string()])
        .current_dir(std::env::temp_dir())
        .env("OPENCODE_SERVER_PASSWORD", &password)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("OpenCode: {e}"))?;
    let until = Instant::now() + Duration::from_secs(15);
    while std::net::TcpStream::connect(("127.0.0.1", port)).is_err() {
        if Instant::now() > until || !matches!(child.try_wait(), Ok(None)) {
            kill_tree(&mut child);
            return Err(failed());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Ok(Server { child, port, password })
}

/// Tekst w cudzysłowie dla pliku ustawień curl.
fn quoted(text: &str) -> String {
    format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', "\\n").replace('\r', "\\r").replace('\t', "\\t"))
}

/// Adres, hasło i treść (a w niej klucz API) idą przez stdin, żeby nie było ich widać na liście procesów.
pub(crate) fn ask(port: u16, password: &str, method: &str, path: &str, body: Option<&Value>) -> Result<Value, String> {
    let mut config = format!("url = \"http://127.0.0.1:{port}/api/{path}\"\nuser = \"opencode:{password}\"\nrequest = \"{method}\"\nnoproxy = \"*\"\n");
    if let Some(body) = body {
        config += &format!("header = \"content-type: application/json\"\ndata-raw = {}\n", quoted(&body.to_string()));
    }
    let mut curl = hidden("curl")
        .args(["-s", "--max-time", "60", "-w", "\n%{http_code}", "-K", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("curl: {e}"))?;
    curl.stdin.take().ok_or_else(failed)?.write_all(config.as_bytes()).map_err(|e| e.to_string())?;
    let output = curl.wait_with_output().map_err(|e| e.to_string())?;
    answer(&String::from_utf8_lossy(&output.stdout))
}

/// Pytanie do serwera otwartego panelu logowania.
fn request(method: &str, path: &str, body: Option<&Value>) -> Result<Value, String> {
    // blokada tylko na chwilę: czekanie na przeglądarkę nie może wstrzymać zamknięcia panelu
    let (port, password) = SERVER.lock().map_err(|e| e.to_string())?.as_ref().map(|s| (s.port, s.password.clone())).ok_or_else(failed)?;
    ask(port, &password, method, &format!("integration{path}"), body)
}

/// Modele dostępne na tym koncie z ich poziomami wysiłku. `None`, gdy serwer ich nie podał.
pub fn models() -> Option<Value> {
    let mut server = start().ok()?;
    let until = Instant::now() + Duration::from_secs(20);
    // tuż po starcie lista jest pusta, potem tymczasowa (bez modeli z konta), a dopiero po 1–2 s właściwa;
    // bierzemy ją, gdy przez chwilę się nie zmienia
    let mut last = Value::Null;
    let mut since = Instant::now();
    let found = loop {
        let Ok(list) = ask(server.port, &server.password, "GET", "model", None) else { break None };
        if list != last {
            (last, since) = (list, Instant::now());
        }
        let any = last.as_array().is_some_and(|l| !l.is_empty());
        if any && since.elapsed() > Duration::from_secs(3) || Instant::now() > until {
            break any.then_some(last);
        }
        std::thread::sleep(Duration::from_millis(300));
    };
    kill_tree(&mut server.child);
    found
}

/// Odpowiedź z kodem HTTP w ostatnim wierszu; udana daje pole `data`.
fn answer(text: &str) -> Result<Value, String> {
    let (body, code) = text.rsplit_once('\n').ok_or_else(failed)?;
    let body: Value = serde_json::from_str(body).unwrap_or_default();
    match code.trim() {
        code if code.starts_with('2') => Ok(body["data"].clone()),
        "000" => Err(failed()),
        _ => Err(format!("OpenCode: {}", body["message"].as_str().unwrap_or(&failed()))),
    }
}

/// Identyfikatory trafiają do adresu, więc bez znaków, które by go zmieniły.
fn part(id: &str) -> Result<&str, String> {
    let fine = !id.is_empty() && !id.contains("..") && id.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
    fine.then_some(id).ok_or_else(|| format!("OpenCode: {id}"))
}

/// Dostawcy, do których można się zalogować przez przeglądarkę albo kluczem.
pub fn providers() -> Result<Vec<Value>, String> {
    {
        let mut held = SERVER.lock().map_err(|e| e.to_string())?;
        if !held.as_mut().is_some_and(|s| matches!(s.child.try_wait(), Ok(None))) {
            *held = Some(start()?);
        }
    }
    // tuż po starcie serwer oddaje pustą listę
    let until = Instant::now() + Duration::from_secs(20);
    loop {
        let list = usable(&request("GET", "", None)?);
        if !list.is_empty() {
            return Ok(list);
        }
        if Instant::now() > until {
            return Err(failed());
        }
        std::thread::sleep(Duration::from_millis(400));
    }
}

fn usable(all: &Value) -> Vec<Value> {
    let list = |v: &Value| v.as_array().cloned().unwrap_or_default();
    list(all)
        .into_iter()
        .filter_map(|item| {
            let methods: Vec<Value> = list(&item["methods"]).into_iter().filter(|m| m["type"] == "oauth" || m["type"] == "key").collect();
            let connected = list(&item["connections"]).iter().any(|c| c["type"] == "credential");
            (!methods.is_empty()).then(|| json!({ "id": item["id"], "name": item["name"], "methods": methods, "connected": connected }))
        })
        .collect()
}

pub fn key(provider: &str, key: &str, form: Value) -> Result<(), String> {
    request("POST", &format!("/{}/connect/key", part(provider)?), Some(&json!({ "key": key, "answer": form }))).map(drop)
}

/// Zaczyna logowanie w przeglądarce; zwraca adres do otwarcia i numer próby, bez tokenów.
pub fn oauth(provider: &str, method: &str, form: Value) -> Result<Value, String> {
    request("POST", &format!("/{}/connect/oauth", part(provider)?), Some(&json!({ "methodID": method, "answer": form })))
}

/// Kod przepisany ze strony, gdy dostawca nie odsyła go sam.
pub fn code(provider: &str, attempt: &str, code: &str) -> Result<(), String> {
    request("POST", &format!("/{}/connect/oauth/{}/complete", part(provider)?, part(attempt)?), Some(&json!({ "code": code }))).map(drop)
}

/// Czeka, aż OpenCode zapisze poświadczenia.
pub fn wait(provider: &str, attempt: &str) -> Result<(), String> {
    let path = format!("/{}/connect/oauth/{}", part(provider)?, part(attempt)?);
    let until = Instant::now() + Duration::from_secs(900);
    while Instant::now() < until {
        let state = request("GET", &path, None)?;
        match state["status"].as_str() {
            Some("complete") => return Ok(()),
            Some("pending") => std::thread::sleep(Duration::from_secs(1)),
            Some("failed") => return Err(format!("OpenCode: {}", state["message"].as_str().unwrap_or_default())),
            _ => break,
        }
    }
    Err(tr("The sign-in expired. Try again.", "Logowanie wygasło. Spróbuj jeszcze raz.", "El inicio de sesión caducó. Inténtalo de nuevo.").into())
}

/// Zwalnia też port, na którym OpenCode czeka na powrót z przeglądarki.
pub fn cancel(provider: &str, attempt: &str) -> Result<(), String> {
    request("DELETE", &format!("/{}/connect/oauth/{}", part(provider)?, part(attempt)?), None).map(drop)
}

pub fn close() {
    if let Some(mut server) = SERVER.lock().ok().and_then(|mut held| held.take()) {
        kill_tree(&mut server.child);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_only_what_the_window_can_sign_in_to() {
        let all = json!([
            { "id": "openai", "name": "OpenAI", "methods": [{ "type": "key" }, { "type": "env", "names": ["X"] }, { "type": "oauth", "id": "browser" }], "connections": [{ "type": "credential", "id": "cred_1" }] },
            { "id": "poe", "name": "Poe", "methods": [{ "type": "key" }], "connections": [{ "type": "env", "name": "POE_API_KEY" }] },
            { "id": "claude-agent", "name": "Claude Agent", "methods": [{ "type": "external", "id": "claude-login" }], "connections": [] },
        ]);
        let found = usable(&all);
        assert_eq!(found.len(), 2);
        assert_eq!((found[0]["methods"].as_array().unwrap().len(), &found[0]["connected"], &found[1]["connected"]), (2, &json!(true), &json!(false)));
    }

    #[test]
    fn reads_answers_and_guards_addresses() {
        assert_eq!(answer("{\"data\":{\"status\":\"pending\"}}\n200").unwrap()["status"], "pending");
        assert!(answer("\n204").is_ok() && answer("\n000").is_err());
        assert_eq!(answer("{\"message\":\"Bad key\"}\n400").unwrap_err(), "OpenCode: Bad key");
        assert!(part("cloudflare-ai-gateway").is_ok() && part("../credential").is_err() && part("a/b").is_err() && part("").is_err());
        assert_eq!(quoted("{\"key\":\"a\\\\b\"}"), r#""{\"key\":\"a\\\\b\"}""#);
    }

    /// Prawdziwy OpenCode zapisuje klucz u siebie. Tylko z KOORDO_OPENCODE i osobnym XDG_DATA_HOME, żeby nie ruszyć własnych kont.
    #[test]
    #[ignore]
    fn live_opencode_keeps_the_key() {
        if std::env::var_os("KOORDO_OPENCODE").is_none() || std::env::var_os("XDG_DATA_HOME").is_none() {
            return;
        }
        let connected = |id: &str| providers().unwrap().into_iter().find(|p| p["id"] == id).unwrap()["connected"] == true;
        assert!(!connected("poe"));
        key("poe", "test \"quoted\" \\ key", Value::Null).unwrap();
        assert!(connected("poe"));
        let begun = oauth("opencode", "device", json!({ "server": "https://opencode.ai/console" })).unwrap();
        assert!(begun["url"].as_str().unwrap().starts_with("https://"));
        cancel("opencode", begun["attemptID"].as_str().unwrap()).unwrap();
        close();
        assert!(request("GET", "", None).is_err());
        // po ponownym uruchomieniu nadal jest, bo trzyma go OpenCode
        assert!(connected("poe"));
        close();
    }
}
