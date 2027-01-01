//! Raporty o błędach Koordo do Sentry, tylko za zgodą. Wychodzą wyłącznie ustalone słowa (rodzaj, agent, powód, miejsce w kodzie Koordo),
//! nigdy treść komunikatu, bo może w niej być ścieżka, nazwa projektu albo klucz.

use crate::engine::{hidden, Tool};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::io::Write;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

/// Adres projektu w Sentry wpisany przy budowaniu instalatora. Bez niego pytania o zgodę nie ma i nic nie wychodzi.
const DSN: Option<&str> = option_env!("KOORDO_SENTRY_DSN");

static ALLOWED: AtomicBool = AtomicBool::new(false);
static VERSION: Mutex<String> = Mutex::new(String::new());
/// Ten sam błąd raz na uruchomienie, żeby pętla nie zalała Sentry.
static SENT: Mutex<Option<HashSet<String>>> = Mutex::new(None);
const MOST: usize = 20;

pub fn ready() -> bool {
    DSN.and_then(target).is_some()
}

/// Zgoda z okna. Cofnięta działa od razu.
pub fn allow(on: bool, version: String) {
    if let Ok(mut saved) = VERSION.lock() {
        *saved = version;
    }
    ALLOWED.store(on && ready(), Ordering::SeqCst);
}

/// Adres i klucz publiczny z DSN: `https://klucz@o1.ingest.de.sentry.io/123`.
fn target(dsn: &str) -> Option<(String, String)> {
    let url = tauri::Url::parse(dsn).ok()?;
    let (host, key, project) = (url.host_str()?, url.username(), url.path().trim_matches('/'));
    let good = url.scheme() == "https" && host.ends_with(".sentry.io") && !key.is_empty() && key.chars().all(|c| c.is_ascii_alphanumeric()) && !project.is_empty() && project.chars().all(|c| c.is_ascii_digit());
    good.then(|| (format!("https://{host}/api/{project}/envelope/"), key.to_string()))
}

/// Powód błędu agenta z krótkiej listy; `None`, gdy to zwykły limit konta, a nie usterka.
fn reason(error: &str) -> Option<&'static str> {
    let text = error.to_lowercase();
    let has = |words: &[&str]| words.iter().any(|w| text.contains(w));
    if has(&[
        "usage limit", "hit your", "rate limit", "rate_limit", "quota", "credit", "429",
        "limit reached", "too many requests", "out of credits", "try again at", "resets at",
        "ollama pull", "-c 32768",
    ]) {
        None
    } else if has(&["not logged in", "log in", "login", "unauthorized", "authentication", "401"]) {
        Some("signin")
    } else if has(&["no conversation found", "no saved session"]) {
        Some("session")
    } else if has(&["network", "timed out", "timeout", "econn", "enotfound", "connection"]) {
        Some("network")
    } else if has(&["enoent", "no such file", "not recognized", "command not found"]) {
        Some("missing")
    } else if has(&["could not start", "nie udało się uruchomić", "no se pudo iniciar"]) {
        Some("spawn")
    } else if has(&["overloaded", "internal server error"]) {
        Some("service")
    } else if has(&["ended with an error", "zakończył się błędem", "terminó con un error"]) {
        Some("exit")
    } else if has(&["finished without an answer", "skończył bez odpowiedzi", "terminó sin respuesta"]) {
        Some("silent")
    } else {
        Some("other")
    }
}

/// Tylko krótkie słowa i `plik.js:1:2`; cokolwiek innego wypada.
fn plain(word: &str) -> bool {
    !word.is_empty() && word.len() <= 80 && word.chars().all(|c| c.is_ascii_alphanumeric() || "_-.:".contains(c))
}

fn event(id: &str, now: u64, version: &str, kind: &str, words: &[&str]) -> Value {
    let words: Vec<&str> = words.iter().copied().filter(|w| plain(w)).collect();
    let print: Vec<&str> = std::iter::once(kind).chain(words.iter().copied()).collect();
    json!({
        "event_id": id, "timestamp": now, "platform": "other", "level": "error", "logger": "koordo",
        "release": format!("koordo@{version}"),
        "message": { "formatted": print.join(" · ") },
        "fingerprint": print,
        "tags": { "kind": kind, "os": std::env::consts::OS, "arch": std::env::consts::ARCH },
        // Sentry ma nie dopisywać adresu IP
        "sdk": { "name": "koordo", "version": version, "settings": { "infer_ip": "never" } },
    })
}

/// Przygotowany raport; `None` bez zgody, bez DSN, po raz drugi albo ponad limit.
fn prepare(kind: &str, words: &[&str]) -> Option<(String, String, String)> {
    if !ALLOWED.load(Ordering::SeqCst) {
        return None;
    }
    let (url, key) = target(DSN?)?;
    {
        let mut sent = SENT.lock().ok()?;
        let sent = sent.get_or_insert_with(HashSet::new);
        if sent.len() >= MOST || !sent.insert(format!("{kind} {}", words.join(" "))) {
            return None;
        }
    }
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).ok()?;
    let id: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    let now = std::time::UNIX_EPOCH.elapsed().ok()?.as_secs();
    let version = VERSION.lock().ok()?.clone();
    Some((url, key, format!("{}\n{}\n{}\n", json!({ "event_id": id }), json!({ "type": "event" }), event(&id, now, &version, kind, words))))
}

fn post((url, key, body): (String, String, String)) -> Option<std::process::Child> {
    if !ALLOWED.load(Ordering::SeqCst) { return None; }
    let auth = format!("X-Sentry-Auth: Sentry sentry_version=7, sentry_client=koordo/1, sentry_key={key}");
    let mut child = hidden("curl")
        .args(["-sf", "--max-time", "10", "-A", "Koordo", "-H", &auth, "-H", "Content-Type: application/x-sentry-envelope", "--data-binary", "@-", &url])
        .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().ok()?;
    child.stdin.take()?.write_all(body.as_bytes()).ok()?;
    Some(child)
}

/// Raport w tle: nigdy nie przeszkadza w pracy, a własne błędy pomija.
pub fn send(kind: &'static str, words: &[&str]) {
    if let Some(report) = prepare(kind, words) {
        std::thread::spawn(move || post(report).map(|mut child| child.wait()));
    }
}

pub fn agent(tool: Tool, error: &str) {
    if let (Some(why), Ok(Value::String(tool))) = (reason(error), serde_json::to_value(tool)) {
        send("agent", &[&tool, why]);
    }
}

/// Błąd w samym programie: tylko plik i wiersz.
pub fn watch_panics() {
    let before = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        before(info);
        if let Some(at) = info.location() {
            let file = at.file().rsplit(['/', '\\']).next().unwrap_or_default();
            // bez wątku: program może się zaraz zamknąć
            let _ = prepare("panic", &[&format!("{file}:{}", at.line())]).and_then(post);
        }
    }));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_sentry_address_is_accepted() {
        assert_eq!(target("https://abc1@o1.ingest.de.sentry.io/42"), Some(("https://o1.ingest.de.sentry.io/api/42/envelope/".into(), "abc1".into())));
        for bad in ["", "http://a@o1.sentry.io/1", "https://a@evil.com/1", "https://o1.sentry.io/1", "https://a@o1.sentry.io/x"] {
            assert_eq!(target(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_report_never_carries_the_message() {
        let private = r"C:\Users\Jan\gra sekret jan@example.com";
        let text = event("1", 2, "0.0.1", "window", &["TypeError", private, "index-a1.js:1:20"]).to_string();
        assert!(text.contains("TypeError") && text.contains("index-a1.js:1:20") && text.contains("koordo@0.0.1"));
        assert!(!text.contains("Jan") && !text.contains("sekret"));
    }

    #[test]
    fn agent_errors_become_one_word() {
        assert_eq!(reason("Claude usage limit reached"), None);
        assert_eq!(reason("Not logged in. Please run /login"), Some("signin"));
        assert_eq!(reason("connect ECONNREFUSED 1.2.3.4"), Some("network"));
        assert_eq!(reason(r"boom in C:\Users\Jan"), Some("other"));
    }

    #[test]
    fn non_failures_are_skipped_in_every_language() {
        for text in [
            "Ollama is not running or has no model. Start it and download one, e.g. ollama pull qwen3-coder",
            "Ollama nie działa albo nie ma modelu. Uruchom ją i pobierz jakiś, np. ollama pull qwen3-coder",
            "Ollama no está en marcha o no tiene ningún modelo. Arráncala y descarga uno, p. ej. ollama pull qwen3-coder",
            "No running llama.cpp model was found on this computer. Start one, e.g. llama-server -m model.gguf -c 32768, or load a model in the Strata app",
            "Nie znaleziono na tym komputerze działającego modelu llama.cpp. Uruchom go, np. llama-server -m model.gguf -c 32768, albo wczytaj model w aplikacji Strata",
            "No se encontró en este ordenador ningún modelo de llama.cpp en marcha. Arranca uno, p. ej. llama-server -m model.gguf -c 32768, o carga un modelo en la aplicación Strata",
            "The llama-server context window is too small (4096). Restart it with -c 32768",
            "Okno kontekstu llama-server jest za małe (4096). Uruchom go z -c 32768",
            "La ventana de contexto de llama-server es demasiado pequeña (4096). Reinícialo con -c 32768",
            "limit reached",
            "too many requests",
            "out of credits",
            "try again at 10:00",
            "resets at 10:00",
        ] {
            assert_eq!(reason(text), None, "{text}");
        }
    }

    #[test]
    fn agent_failures_are_named_in_every_language() {
        for (text, want) in [
            ("upstream overloaded", Some("service")),
            ("Internal Server Error", Some("service")),
            ("Could not start Claude: access denied", Some("spawn")),
            ("Nie udało się uruchomić Claude: brak dostępu", Some("spawn")),
            ("No se pudo iniciar Claude: acceso denegado", Some("spawn")),
            ("claude ended with an error. boom", Some("exit")),
            ("claude zakończył się błędem. wybuch", Some("exit")),
            ("claude terminó con un error. fallo", Some("exit")),
            ("claude finished without an answer. tail", Some("silent")),
            ("claude skończył bez odpowiedzi. koniec", Some("silent")),
            ("claude terminó sin respuesta. cola", Some("silent")),
        ] {
            assert_eq!(reason(text), want, "{text}");
        }
        for (text, want) in [
            ("claude ended with an error. overloaded", Some("service")),
            ("claude zakończył się błędem. internal server error", Some("service")),
            ("claude terminó con un error. overloaded", Some("service")),
            ("claude finished without an answer. Internal Server Error", Some("service")),
            ("claude skończył bez odpowiedzi. overloaded", Some("service")),
            ("claude terminó sin respuesta. internal server error", Some("service")),
        ] {
            assert_eq!(reason(text), want, "{text}");
        }
        assert_eq!(reason("something else"), Some("other"));
    }

    /// Wysyła jeden prawdziwy raport: `KOORDO_SENTRY_DSN=… cargo test -- --ignored live_report`
    #[test]
    #[ignore]
    fn live_report_reaches_sentry() {
        assert!(ready(), "zbuduj z KOORDO_SENTRY_DSN");
        allow(true, "0.0.0-test".into());
        let report = prepare("test", &["hello"]).unwrap();
        assert!(prepare("test", &["hello"]).is_none(), "ten sam błąd tylko raz");
        assert!(post(report).unwrap().wait().unwrap().success());
        allow(false, String::new());
        assert!(prepare("test", &["again"]).is_none(), "cofnięta zgoda");
    }

    #[test]
    fn nothing_goes_out_without_consent() {
        assert!(prepare("start", &[]).is_none());
    }
}
