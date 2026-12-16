//! Resend: logowanie przez przeglądarkę (OAuth z PKCE, bez sekretu). Agenci dostają krótki token dopiero przy starcie,
//! tylko dla serwera MCP Resend.

use crate::engine::{hidden, tr};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const URL: &str = "https://mcp.resend.com/mcp";
const API: &str = "https://api.resend.com/oauth";
/// Resend pozwala na dowolny port w adresie 127.0.0.1.
const PATH: &str = "/oauth/callback";

/// Logowanie i projekty, które z niego korzystają; obok koordo.json (poza projektem, więc nie trafi na GitHuba).
// ponytail: zwykły tekst, jak w plikach logowania innych CLI; magazyn kluczy systemu, gdyby to nie wystarczało
const FILE: &str = "resend.json";

#[derive(Serialize, Deserialize, Default)]
struct Store {
    client_id: Option<String>,
    refresh: Option<String>,
    access: Option<String>,
    /// sekundy od 1970
    expires: u64,
    folders: BTreeSet<String>,
}

// token odświeżania działa raz, więc dwóch agentów nie może go użyć naraz
static STORE: Mutex<()> = Mutex::new(());

fn load() -> Store {
    std::fs::read_to_string(FILE).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

fn store(all: &Store) -> Result<(), String> {
    std::fs::write(FILE, serde_json::to_string_pretty(all).unwrap_or_default()).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    let _ = std::fs::set_permissions(FILE, std::os::unix::fs::PermissionsExt::from_mode(0o600));
    Ok(())
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or_default()
}

pub fn logged_in() -> bool {
    load().refresh.is_some()
}

/// Klucz lokalnej etykiety, niezależny od odświeżania tokenu. Nie służy do autoryzacji.
pub fn account_key() -> Option<String> {
    let access = load().access?;
    let payload = URL_SAFE_NO_PAD.decode(access.split('.').nth(1)?).ok()?;
    let claims: Value = serde_json::from_slice(&payload).ok()?;
    let user = claims["sub"].as_str().filter(|s| !s.is_empty())?;
    let team = claims["team_id"].as_str().filter(|s| !s.is_empty())?;
    Some(URL_SAFE_NO_PAD.encode(Sha256::digest(format!("{user}\0{team}"))))
}

pub fn connected(folder: &Path) -> bool {
    let all = load();
    all.refresh.is_some() && all.folders.contains(folder.to_string_lossy().as_ref())
}

/// Ten projekt korzysta z zalogowanego konta.
pub fn connect(folder: &Path) -> Result<(), String> {
    let _held = STORE.lock().map_err(|e| e.to_string())?;
    let mut all = load();
    if all.refresh.is_none() {
        return Err(failed(""));
    }
    all.folders.insert(folder.to_string_lossy().into_owned());
    store(&all)
}

/// Logowanie zostaje dla innych projektów.
pub fn disconnect(folder: &Path) -> Result<(), String> {
    let _held = STORE.lock().map_err(|e| e.to_string())?;
    let mut all = load();
    all.folders.remove(folder.to_string_lossy().as_ref());
    store(&all)
}

fn failed(why: &str) -> String {
    let text = tr("The Resend sign-in did not finish.", "Logowanie do Resend nie doszło do końca.", "El inicio de sesión en Resend no terminó.");
    format!("{text} {why}").trim().to_string()
}

fn encode(value: &str) -> String {
    value.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

fn form(fields: &[(&str, &str)]) -> String {
    fields.iter().map(|(name, value)| format!("{name}={}", encode(value))).collect::<Vec<_>>().join("&")
}

/// Treść idzie przez stdin, żeby kodów i tokenów nie było widać na liście procesów.
fn post(path: &str, kind: &str, body: &str) -> Result<Value, String> {
    let mut child = hidden("curl")
        .args(["-s", "--max-time", "20", "-A", "Koordo", "-H", &format!("Content-Type: {kind}"), "--data-binary", "@-", &format!("{API}/{path}")])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    child.stdin.take().ok_or("curl")?.write_all(body.as_bytes()).map_err(|e| e.to_string())?;
    serde_json::from_slice(&child.wait_with_output().map_err(|e| e.to_string())?.stdout).map_err(|_| failed(""))
}

/// Zapisuje tokeny z odpowiedzi; `false`, gdy ich tam nie ma.
fn keep(all: &mut Store, reply: &Value) -> bool {
    let (Some(access), Some(refresh)) = (reply["access_token"].as_str(), reply["refresh_token"].as_str()) else { return false };
    if !access.chars().chain(refresh.chars()).all(|c| c.is_ascii_graphic() && c != '"' && c != '\\') {
        return false;
    }
    all.access = Some(access.to_string());
    all.refresh = Some(refresh.to_string());
    all.expires = now() + reply["expires_in"].as_u64().unwrap_or(900);
    true
}

/// Token dla agenta tego projektu; odświeżany, gdy zostało mu mniej niż 10 minut.
pub fn token(folder: &Path) -> Option<String> {
    let _held = STORE.lock().ok()?;
    let mut all = load();
    if !all.folders.contains(folder.to_string_lossy().as_ref()) {
        return None;
    }
    if all.expires < now() + 600 {
        let body = form(&[("grant_type", "refresh_token"), ("client_id", all.client_id.as_deref()?), ("refresh_token", all.refresh.as_deref()?)]);
        let reply = post("token", "application/x-www-form-urlencoded", &body).ok()?;
        if !keep(&mut all, &reply) {
            // cofnięta zgoda: trzeba zalogować się od nowa
            if reply["error"] == "invalid_grant" {
                (all.refresh, all.access) = (None, None);
                let _ = store(&all);
            }
            return None;
        }
        store(&all).ok()?;
    }
    all.access
}

/// Identyfikator programu w Resend; zakładany raz, przy pierwszym logowaniu.
fn client_id() -> Result<String, String> {
    let _held = STORE.lock().map_err(|e| e.to_string())?;
    let mut all = load();
    if let Some(id) = &all.client_id {
        return Ok(id.clone());
    }
    let body = serde_json::json!({ "client_name": "Koordo", "redirect_uris": [format!("http://127.0.0.1{PATH}")], "token_endpoint_auth_method": "none", "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"], "scope": "full_access" });
    let reply = post("register", "application/json", &body.to_string())?;
    let id = reply["client_id"].as_str().ok_or_else(|| failed(reply["error_description"].as_str().unwrap_or_default()))?.to_string();
    all.client_id = Some(id.clone());
    store(&all)?;
    Ok(id)
}

struct Pending {
    listener: TcpListener,
    state: String,
    verifier: String,
    redirect: String,
    client: String,
}

static PENDING: Mutex<Option<Pending>> = Mutex::new(None);
// kolejne logowanie albo zamknięta karta kończą czekanie na poprzednie
static ATTEMPT: AtomicU32 = AtomicU32::new(0);

fn random() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

/// Adres strony, na której klikasz zgodę. Odpowiedź przyjdzie na port otwarty tylko na tym komputerze.
pub fn login_start() -> Result<String, String> {
    cancel();
    let client = client_id()?;
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let redirect = format!("http://127.0.0.1:{}{PATH}", listener.local_addr().map_err(|e| e.to_string())?.port());
    let (state, verifier) = (random()?, random()?);
    let query = form(&[("client_id", &client), ("response_type", "code"), ("redirect_uri", &redirect), ("scope", "full_access"), ("state", &state), ("code_challenge", &challenge(&verifier)), ("code_challenge_method", "S256")]);
    *PENDING.lock().map_err(|e| e.to_string())? = Some(Pending { listener, state, verifier, redirect, client });
    Ok(format!("{API}/authorize?{query}"))
}

pub fn cancel() {
    ATTEMPT.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut pending) = PENDING.lock() {
        *pending = None;
    }
}

/// Kod z linii `GET /oauth/callback?code=…&state=… HTTP/1.1`; `None`, gdy to nie nasza odpowiedź.
fn answer(line: &str, state: &str) -> Option<Result<String, String>> {
    let query = line.split_whitespace().nth(1)?.strip_prefix(PATH)?.strip_prefix('?')?;
    let get = |name: &str| query.split('&').find_map(|pair| pair.strip_prefix(name)?.strip_prefix('='));
    if get("state") != Some(state) {
        return None;
    }
    Some(get("code").map(String::from).ok_or_else(|| failed(get("error").unwrap_or_default())))
}

/// Czeka na zgodę z przeglądarki (do 5 minut) i łączy ten projekt.
pub fn login_wait(folder: &Path) -> Result<(), String> {
    let attempt = ATTEMPT.load(Ordering::SeqCst);
    let pending = PENDING.lock().map_err(|e| e.to_string())?.take().ok_or_else(|| failed(""))?;
    let until = Instant::now() + Duration::from_secs(300);
    let (mut stream, answer) = loop {
        if Instant::now() > until || ATTEMPT.load(Ordering::SeqCst) != attempt {
            return Err(failed(""));
        }
        let Ok((mut stream, _)) = pending.listener.accept() else {
            std::thread::sleep(Duration::from_millis(200));
            continue;
        };
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let mut line = String::new();
        let _ = BufReader::new(&stream).read_line(&mut line);
        if let Some(found) = answer(&line, &pending.state) {
            break (stream, found);
        }
        let _ = write!(stream, "HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    };
    let result = answer.and_then(|code| finish_login(folder, &pending, &code));
    let text = if result.is_ok() {
        tr("Resend connected. You can return to Koordo.", "Połączono z Resend. Możesz wrócić do Koordo.", "Resend conectado. Puedes volver a Koordo.")
    } else {
        tr("Sign-in failed. Return to Koordo.", "Logowanie nie powiodło się. Wróć do Koordo.", "El inicio de sesión falló. Vuelve a Koordo.")
    };
    let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{text}");
    result
}

fn finish_login(folder: &Path, pending: &Pending, code: &str) -> Result<(), String> {
    let body = form(&[("grant_type", "authorization_code"), ("client_id", &pending.client), ("code", code), ("redirect_uri", &pending.redirect), ("code_verifier", &pending.verifier)]);
    let reply = post("token", "application/x-www-form-urlencoded", &body)?;
    let _held = STORE.lock().map_err(|e| e.to_string())?;
    let mut all = load();
    if !keep(&mut all, &reply) {
        return Err(failed(reply["error_description"].as_str().unwrap_or_default()));
    }
    all.folders.insert(folder.to_string_lossy().into_owned());
    store(&all)
}

/// Pokazujemy tylko adres nadawcy, bez nazwy, komentarzy i pozostałych zmiennych.
pub fn sender(folder: &Path) -> Option<String> {
    for file in [".env.local", ".env"] {
        let path = folder.join(file);
        if path.is_symlink() || !path.is_file() {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(path) else { continue };
        let Some(value) = text.lines().rev().find_map(|line| {
            let (key, value) = line.split_once('=')?;
            (key.trim() == "RESEND_FROM_EMAIL").then_some(value.trim())
        }) else { continue };
        let value = value.trim_matches(['"', '\'']);
        let address = match value.rsplit_once('<') {
            Some((_, rest)) => rest.split_once('>')?.0.trim(),
            None => value,
        };
        let (local, domain) = address.split_once('@')?;
        if !local.is_empty() && local.chars().all(|c| c.is_ascii_alphanumeric() || ".-_+".contains(c))
            && domain.contains('.') && domain.chars().all(|c| c.is_ascii_alphanumeric() || ".-".contains(c))
        {
            return Some(address.to_owned());
        }
        return None;
    }
    None
}

/// Czy projekt wysyła przez Resend: paczka `resend` albo zmienna w `.env*`. Z plików `.env` czytamy tylko nazwy.
pub fn prepared(folder: &Path) -> bool {
    let package = std::fs::read_to_string(folder.join("package.json")).is_ok_and(|text| text.contains("\"resend\""));
    let env = std::fs::read_dir(folder).into_iter().flatten().flatten().any(|entry| {
        entry.file_name().to_string_lossy().starts_with(".env")
            && std::fs::read_to_string(entry.path()).is_ok_and(|text| text.lines().any(|l| l.split('=').next().is_some_and(|name| name.to_ascii_uppercase().contains("RESEND"))))
    });
    package || env
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_the_challenge_and_reads_the_answer() {
        // przykład z RFC 7636
        assert_eq!(challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        assert_eq!(form(&[("a", "http://127.0.0.1:1/x y")]), "a=http%3A%2F%2F127.0.0.1%3A1%2Fx%20y");
        assert_eq!(answer("GET /oauth/callback?code=abc&state=s1 HTTP/1.1", "s1"), Some(Ok("abc".into())));
        assert_eq!(answer("GET /oauth/callback?code=abc&state=obcy HTTP/1.1", "s1"), None);
        assert_eq!(answer("GET /favicon.ico HTTP/1.1", "s1"), None);
        assert!(answer("GET /oauth/callback?error=access_denied&state=s1 HTTP/1.1", "s1").is_some_and(|r| r.is_err()));
    }

    #[test]
    fn detects_a_project() {
        let dir = std::env::temp_dir().join(format!("koordo-resend-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!prepared(&dir));
        std::fs::write(dir.join(".env.local"), "RESEND_API_KEY=\n").unwrap();
        assert!(prepared(&dir));
        std::fs::remove_file(dir.join(".env.local")).unwrap();
        std::fs::write(dir.join("package.json"), r#"{"dependencies":{"resend":"^6"}}"#).unwrap();
        assert!(prepared(&dir));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
