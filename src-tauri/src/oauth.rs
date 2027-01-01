//! Logowanie do usług przez przeglądarkę (OAuth z PKCE, bez sekretu): Resend, Stripe, 21st.dev, Vercel, GitLab i Neon. Agenci dostają krótki token dopiero przy starcie,
//! tylko dla serwera MCP tej usługi.

use crate::engine::{hidden, tr};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const PATH: &str = "/oauth/callback";

pub struct Service {
    /// nazwa serwera MCP i karty
    pub id: &'static str,
    title: &'static str,
    /// adres serwera MCP; poza nim token dostaje tylko strona logowania tej usługi (`email`)
    pub url: &'static str,
    pub(crate) authorize: &'static str,
    token_url: &'static str,
    /// unieważnianie tokenów (RFC 7009); puste, gdy klucz usuwa się na stronie usługi
    revoke_url: &'static str,
    /// rejestracja programu (RFC 7591); pusta, gdy usługa zna Koordo z opisu na koordo.dev (`client`)
    register: &'static str,
    /// stały identyfikator: adres opisu programu (Client ID Metadata Document)
    client: Option<&'static str>,
    scope: &'static str,
    /// Adres zasobu (RFC 8707), jeśli usługa go oczekuje.
    resource: Option<&'static str>,
    /// Usługa pozwala na dowolny port w adresie 127.0.0.1, więc program rejestruje się raz. Bez tego rejestruje się przy każdym logowaniu, z dokładnym portem.
    any_port: bool,
    /// Nowe logowanie odłącza pozostałe projekty: inaczej projekt połączony z piaskownicą przeszedłby po cichu na prawdziwe konto.
    one_login: bool,
    /// Paczki npm, po których poznajemy, że projekt używa usługi.
    packages: &'static [&'static str],
    /// Logowanie i projekty, które z niego korzystają; obok koordo.json (poza projektem, więc nie trafi na GitHuba).
    file: &'static str,
    /// wpis w Menedżerze poświadczeń Windows
    target: &'static str,
    // token odświeżania działa raz, więc dwóch agentów nie może go użyć naraz
    held: Mutex<()>,
    pending: Mutex<Option<Pending>>,
    // kolejne logowanie albo zamknięta karta kończą czekanie na poprzednie
    attempt: AtomicU32,
}

pub static RESEND: Service = Service {
    id: "resend",
    title: "Resend",
    url: "https://mcp.resend.com/mcp",
    authorize: "https://api.resend.com/oauth/authorize",
    token_url: "https://api.resend.com/oauth/token",
    revoke_url: "https://api.resend.com/oauth/revoke",
    register: "https://api.resend.com/oauth/register",
    client: None,
    scope: "full_access",
    resource: None,
    any_port: true,
    one_login: false,
    packages: &["resend"],
    file: "resend.json",
    target: "Koordo/Resend",
    held: Mutex::new(()),
    pending: Mutex::new(None),
    attempt: AtomicU32::new(0),
};

/// Na stronie zgody Stripe wybierasz konto albo piaskownicę i uprawnienia, więc to tam kończy się zasięg agentów.
pub static STRIPE: Service = Service {
    id: "stripe",
    title: "Stripe",
    url: "https://mcp.stripe.com",
    authorize: "https://access.stripe.com/mcp/oauth2/authorize",
    token_url: "https://access.stripe.com/mcp/oauth2/token",
    revoke_url: "https://access.stripe.com/mcp/oauth2/revoke",
    register: "https://access.stripe.com/mcp/oauth2/register",
    client: None,
    scope: "mcp",
    resource: Some("https://mcp.stripe.com"),
    any_port: false,
    one_login: true,
    packages: &["stripe", "@stripe/stripe-js", "@stripe/react-stripe-js", "@stripe/stripe-react-native"],
    // nie `stripe.json`: tak może nazywać się zwykły plik projektu
    file: "stripe-login.json",
    target: "Koordo/Stripe",
    held: Mutex::new(()),
    pending: Mutex::new(None),
    attempt: AtomicU32::new(0),
};

/// Gotowe komponenty UI z biblioteki 21st.dev (dawniej Magic). Logowanie przez ich Clerka; pobieranie kodu i generowanie liczą się do limitu konta.
pub static MAGIC: Service = Service {
    id: "magic",
    title: "21st.dev",
    url: "https://21st.dev/api/mcp",
    authorize: "https://clerk.21st.dev/oauth/authorize",
    token_url: "https://clerk.21st.dev/oauth/token",
    revoke_url: "https://clerk.21st.dev/oauth/token/revoke",
    register: "https://clerk.21st.dev/oauth/register",
    client: None,
    // bez offline_access nie ma tokenu odświeżania
    scope: "openid profile email offline_access",
    resource: Some("https://21st.dev/api/mcp"),
    any_port: false,
    one_login: false,
    // projekt niczym tego nie zdradza, więc karta otwiera się tylko na prośbę
    packages: &[],
    file: "magic-login.json",
    target: "Koordo/21st",
    held: Mutex::new(()),
    pending: Mutex::new(None),
    attempt: AtomicU32::new(0),
};

/// Wdrożenia, logi z budowania i błędy stron na Vercelu. Vercel wpuszcza tylko znane programy, więc Koordo przedstawia się opisem z koordo.dev.
pub static VERCEL: Service = Service {
    id: "vercel",
    title: "Vercel",
    url: "https://mcp.vercel.com",
    authorize: "https://vercel.com/oauth/authorize",
    token_url: "https://vercel.com/api/login/oauth/token",
    revoke_url: "https://vercel.com/api/login/oauth/token/revoke",
    register: "",
    client: Some("https://koordo.dev/oauth/client.json"),
    // bez offline_access nie ma tokenu odświeżania
    scope: "openid offline_access",
    resource: Some("https://mcp.vercel.com/"),
    any_port: true,
    one_login: false,
    packages: &[],
    file: "vercel-mcp.json",
    target: "Koordo/Vercel",
    held: Mutex::new(()),
    pending: Mutex::new(None),
    attempt: AtomicU32::new(0),
};

/// Zgłoszenia, merge requesty i pipeline'y na GitLab.com. Serwer przyjmuje tylko tokeny OAuth z zakresem `mcp`, więc token glab się nie nada.
pub static GITLAB: Service = Service {
    id: "gitlab",
    title: "GitLab",
    url: "https://gitlab.com/api/v4/mcp",
    authorize: "https://gitlab.com/oauth/authorize",
    token_url: "https://gitlab.com/oauth/token",
    revoke_url: "https://gitlab.com/oauth/revoke",
    register: "https://gitlab.com/oauth/register",
    client: None,
    scope: "mcp",
    resource: Some("https://gitlab.com/api/v4/mcp"),
    any_port: false,
    one_login: false,
    packages: &[],
    file: "gitlab-mcp.json",
    target: "Koordo/GitLab",
    held: Mutex::new(()),
    pending: Mutex::new(None),
    attempt: AtomicU32::new(0),
};

/// Baza Postgres: projekty, gałęzie bazy, zapytania i migracje. Neon, jak Vercel, przyjmuje Koordo po opisie z koordo.dev.
pub static NEON: Service = Service {
    id: "neon",
    title: "Neon",
    url: "https://mcp.neon.tech/mcp",
    authorize: "https://mcp.neon.tech/api/authorize",
    token_url: "https://mcp.neon.tech/api/token",
    revoke_url: "https://mcp.neon.tech/api/revoke",
    register: "",
    client: Some("https://koordo.dev/oauth/client.json"),
    scope: "read write",
    resource: Some("https://mcp.neon.tech/mcp"),
    any_port: true,
    one_login: false,
    packages: &["@neondatabase/serverless", "@neondatabase/neon-js"],
    file: "neon-login.json",
    target: "Koordo/Neon",
    held: Mutex::new(()),
    pending: Mutex::new(None),
    attempt: AtomicU32::new(0),
};

pub static MESHY: Service = Service {
    id: "meshy",
    title: "Meshy AI",
    url: "https://mcp.meshy.ai/mcp",
    authorize: "https://www.meshy.ai/oauth/authorize",
    token_url: "https://api.meshy.ai/openapi/oauth/token",
    revoke_url: "https://api.meshy.ai/openapi/oauth/revoke",
    register: "https://api.meshy.ai/openapi/oauth/register",
    client: None,
    scope: "openid",
    resource: Some("https://mcp.meshy.ai/mcp"),
    any_port: false,
    one_login: true,
    packages: &[],
    file: "meshy-login.json",
    target: "Koordo/Meshy",
    held: Mutex::new(()),
    pending: Mutex::new(None),
    attempt: AtomicU32::new(0),
};

/// Interfejsy, ikony i modele do gier Roblox. ForgeGUI wpuszcza przez OAuth tylko programy ze swojej listy, a Koordo na niej nie ma,
/// więc użytkownik wkleja klucz MCP z profilu. Klucz bez `generation:write` nie wyda kredytów i pilnuje tego ich serwer.
pub static FORGEGUI: Service = Service {
    id: "forgegui",
    title: "ForgeGUI",
    url: "https://forgegui.com/mcp",
    authorize: "",
    token_url: "",
    revoke_url: "",
    register: "",
    client: None,
    scope: "",
    resource: None,
    any_port: false,
    one_login: false,
    packages: &[],
    file: "forgegui-login.json",
    target: "Koordo/ForgeGUI",
    held: Mutex::new(()),
    pending: Mutex::new(None),
    attempt: AtomicU32::new(0),
};

/// Zdjęcia i wideo. Nie ma uprawnienia bez wydawania kredytów, więc samo połączenie nie daje agentom dostępu: włącza go osobny przycisk (`mcp::servers`).
pub static HIGGSFIELD: Service = Service {
    id: "higgsfield",
    title: "Higgsfield",
    url: "https://mcp.higgsfield.ai/mcp",
    authorize: "https://higgsfield.ai/_clerk/oauth/authorize",
    token_url: "https://higgsfield.ai/_clerk/oauth/token",
    revoke_url: "https://higgsfield.ai/_clerk/oauth/token/revoke",
    register: "",
    client: Some("https://koordo.dev/oauth/client.json"),
    // bez offline_access nie ma tokenu odświeżania
    scope: "openid email offline_access",
    resource: Some("https://mcp.higgsfield.ai/mcp"),
    any_port: true,
    one_login: false,
    packages: &[],
    file: "higgsfield-login.json",
    target: "Koordo/Higgsfield",
    held: Mutex::new(()),
    pending: Mutex::new(None),
    attempt: AtomicU32::new(0),
};

pub static ALL: [&Service; 9] = [&RESEND, &STRIPE, &MAGIC, &VERCEL, &GITLAB, &NEON, &MESHY, &FORGEGUI, &HIGGSFIELD];

pub fn find(id: &str) -> Result<&'static Service, String> {
    ALL.into_iter().find(|s| s.id == id).ok_or_else(|| format!("? {id}"))
}

#[derive(Serialize, Deserialize, Default)]
struct Store {
    client_id: Option<String>,
    refresh: Option<String>,
    access: Option<String>,
    /// sekundy od 1970
    expires: u64,
    folders: BTreeSet<String>,
}

fn read_store(path: &Path, target: &str) -> Result<Store, String> {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Store::default()),
        Err(e) => return Err(e.to_string()),
    };
    if text.starts_with(crate::vault::PREFIX) {
        let plain = crate::vault::open(target, &text)?;
        return serde_json::from_str(&plain).map_err(|e| e.to_string());
    }
    let data: Store = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    if crate::vault::available(target) {
        write_store(path, target, &data)?;
    }
    Ok(data)
}

fn write_store(path: &Path, target: &str, data: &Store) -> Result<(), String> {
    let text = serde_json::to_string(data).map_err(|e| e.to_string())?;
    // Linux bez pęku kluczy: zwykły plik, który czyta tylko właściciel (0600 poniżej)
    let text = if crate::vault::available(target) { crate::vault::seal(target, &text)? } else { text };
    let tmp = path.with_extension(format!("json.{}.tmp", getrandom::u64().map_err(|e| e.to_string())?));
    let mut options = std::fs::OpenOptions::new();
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.write(true).create_new(true).open(&tmp).map_err(|e| e.to_string())?;
    let result = file.write_all(text.as_bytes()).and_then(|_| file.sync_all());
    drop(file);
    result.and_then(|_| std::fs::rename(&tmp, path)).map_err(|e| {
        let _ = std::fs::remove_file(tmp);
        e.to_string()
    })
}

pub fn migrate() -> Result<(), String> {
    ALL.into_iter().try_for_each(|service| {
        let _held = service.held.lock().map_err(|e| e.to_string())?;
        service.load().map(drop)
    })
}

/// Unieważnia jeden token. Usługa odpowiada 200 także wtedy, gdy już go nie zna. Token idzie przez stdin, żeby nie było go widać na liście procesów.
fn revoke_token(url: &str, client: &str, kind: &str, token: &str) -> Result<(), String> {
    let (body, code) = send(url, "application/x-www-form-urlencoded", &form(&[("token", token), ("token_type_hint", kind), ("client_id", client)]))?;
    if code == "200" {
        return Ok(());
    }
    let why: Value = serde_json::from_str(&body).unwrap_or_default();
    Err(format!("{} ({code})", why["error_description"].as_str().unwrap_or_default()).trim().to_string())
}

/// Unieważnia klucz programu `gh`, tylko ten jeden. GitHub przyjmuje zgłoszenie (202) bez potwierdzenia wyniku, więc o nim mówi dopiero sprawdzenie klucza.
pub(crate) fn revoke_github(token: &str) -> Result<(), String> {
    const USER: &str = "https://api.github.com/user";
    if greets(USER, token)? == "401" {
        return Ok(());
    }
    let refused = |code: &str| format!("{} ({code})", tr("GitHub did not revoke the key, so it still works. Try again.", "GitHub nie unieważnił klucza, więc on nadal działa. Spróbuj ponownie.", "GitHub no revocó la clave, así que sigue funcionando. Inténtalo de nuevo."));
    // bez nagłówka z kluczem: zalogowane prośby GitHub tu odrzuca
    let (_, code) = send("https://api.github.com/credentials/revoke", "application/json", &serde_json::json!({ "credentials": [token] }).to_string())?;
    if code != "202" {
        return Err(refused(&code));
    }
    let mut last = String::new();
    for _ in 0..15 {
        std::thread::sleep(Duration::from_secs(2));
        last = greets(USER, token)?;
        if last == "401" {
            return Ok(());
        }
    }
    Err(refused(&last))
}

/// Wysyła treść przez stdin; zwraca odpowiedź i kod HTTP.
fn send(url: &str, kind: &str, data: &str) -> Result<(String, String), String> {
    let mut child = hidden("curl")
        .args(["-s", "--max-time", "20", "-A", "Koordo", "-w", "\n%{http_code}", "-H", &format!("Content-Type: {kind}"), "--data-binary", "@-", url])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    child.stdin.take().ok_or("curl")?.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
    let out = child.wait_with_output().map_err(|e| e.to_string())?.stdout;
    let text = String::from_utf8_lossy(&out);
    let (body, code) = text.rsplit_once('\n').unwrap_or_default();
    Ok((body.into(), code.into()))
}

/// Kod HTTP, którym adres wita ten token.
pub(crate) fn greets(url: &str, token: &str) -> Result<String, String> {
    if !token.chars().all(|c| c.is_ascii_graphic() && c != '"' && c != '\\') {
        return Err("token".into());
    }
    let mut child = hidden("curl")
        .args(["-s", "--max-time", "15", "-A", "Koordo", "-o", if cfg!(windows) { "NUL" } else { "/dev/null" }, "-w", "%{http_code}", "-K", "-", url])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    child.stdin.take().ok_or("curl")?.write_all(format!("header = \"Authorization: Bearer {token}\"\n").as_bytes()).map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&child.wait_with_output().map_err(|e| e.to_string())?.stdout).into_owned())
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or_default()
}

fn encode(value: &str) -> String {
    value.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

fn form(fields: &[(&str, &str)]) -> String {
    fields.iter().map(|(name, value)| format!("{name}={}", encode(value))).collect::<Vec<_>>().join("&")
}

/// Zapisuje tokeny z odpowiedzi; `false`, gdy ich tam nie ma.
fn keep(all: &mut Store, reply: &Value) -> bool {
    // przy odświeżaniu usługa może nie przysłać nowego tokenu odświeżania; wtedy zostaje stary
    let (Some(access), Some(refresh)) = (reply["access_token"].as_str(), reply["refresh_token"].as_str().map(String::from).or_else(|| all.refresh.clone())) else { return false };
    if !access.chars().chain(refresh.chars()).all(|c| c.is_ascii_graphic() && c != '"' && c != '\\') {
        return false;
    }
    all.access = Some(access.to_string());
    all.refresh = Some(refresh);
    all.expires = now() + reply["expires_in"].as_u64().unwrap_or(900);
    true
}

fn email(reply: &[u8]) -> Option<String> {
    let reply: Value = serde_json::from_slice(reply).ok()?;
    reply["email"].as_str().filter(|email| !email.is_empty()).map(String::from)
}

/// Saldo Meshy. `downloads`: ile modeli da się jeszcze pobrać; `None` to brak limitu.
#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Balance {
    credits: i64,
    downloads: Option<i64>,
}

fn balance(result: &Value) -> Option<Balance> {
    let v: Value = serde_json::from_str(result["content"][0]["text"].as_str()?).ok()?;
    let left = &v["downloads"];
    let downloads = if left["unlimited"] == true { None } else { Some(left["period_left"].as_i64()? + left["extra_left"].as_i64()?) };
    Some(Balance { credits: v["balance"].as_i64()?, downloads })
}

/// Odpowiedź serwera MCP z nagłówkami (`curl -D -`): sesja i wynik; treść przychodzi jako JSON albo jako zdarzenia `data:`.
fn mcp_answer(raw: &str, id: u64) -> (Option<String>, Option<Value>) {
    let session = raw.lines().find_map(|l| l.split_once(':').filter(|(name, _)| name.eq_ignore_ascii_case("mcp-session-id")).map(|(_, v)| v.trim().to_string()))
        // trafia do ustawień curl w cudzysłowie
        .filter(|s| s.chars().all(|c| c.is_ascii_graphic() && c != '"' && c != '\\'));
    let result = raw.lines()
        .filter_map(|l| serde_json::from_str::<Value>(l.strip_prefix("data:").unwrap_or(l).trim()).ok())
        .find(|v| v["id"] == id)
        .map(|mut v| v["result"].take());
    (session, result)
}

struct Pending {
    listener: TcpListener,
    state: String,
    verifier: String,
    redirect: String,
    client: String,
}

pub(crate) fn random() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

/// Kod z linii `GET /oauth/callback?code=…&state=… HTTP/1.1`; `None`, gdy to nie nasza odpowiedź.
fn answer(line: &str, state: &str) -> Option<Result<String, String>> {
    let query = line.split_whitespace().nth(1)?.strip_prefix(PATH)?.strip_prefix('?')?;
    let get = |name: &str| query.split('&').find_map(|pair| pair.strip_prefix(name)?.strip_prefix('='));
    if get("state") != Some(state) {
        return None;
    }
    Some(get("code").map(String::from).ok_or_else(|| get("error").unwrap_or_default().to_string()))
}

/// Czeka do 5 minut na odpowiedź z przeglądarki, którą rozpozna `find`; obce zapytania odrzuca. `None` po czasie albo anulowaniu.
pub(crate) fn receive<T>(listener: &TcpListener, cancelled: impl Fn() -> bool, find: impl Fn(&str) -> Option<T>) -> Option<(TcpStream, T)> {
    let until = Instant::now() + Duration::from_secs(300);
    while Instant::now() < until && !cancelled() {
        let Ok((mut stream, _)) = listener.accept() else {
            std::thread::sleep(Duration::from_millis(200));
            continue;
        };
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let mut line = String::new();
        let _ = std::io::Read::take(BufReader::new(&stream), 8192).read_line(&mut line);
        if let Some(found) = find(&line) {
            return Some((stream, found));
        }
        let _ = write!(stream, "HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    }
    None
}

pub(crate) fn reply(mut stream: TcpStream, text: &str) {
    let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{text}");
}

/// Sesję i PKCE trzyma okno (accountLogin.ts), tu jest tylko odbiór odpowiedzi.
#[derive(Default)]
pub struct Account {
    pending: Mutex<Option<(TcpListener, String)>>,
    attempt: AtomicU32,
}

impl Account {
    /// Adres powrotu z losową ścieżką, żeby inna strona nie podrzuciła własnej odpowiedzi.
    pub fn start(&self) -> Result<String, String> {
        self.cancel();
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let path = format!("/account/{}", random()?);
        let redirect = format!("http://127.0.0.1:{}{path}", listener.local_addr().map_err(|e| e.to_string())?.port());
        *self.pending.lock().map_err(|e| e.to_string())? = Some((listener, path));
        Ok(redirect)
    }

    /// Parametry z adresu powrotu; pusty tekst po czasie albo anulowaniu.
    pub fn wait(&self) -> Result<String, String> {
        let attempt = self.attempt.load(Ordering::SeqCst);
        let Some((listener, path)) = self.pending.lock().map_err(|e| e.to_string())?.take() else { return Ok(String::new()) };
        let Some((stream, query)) = receive(&listener, || self.attempt.load(Ordering::SeqCst) != attempt, |line| account_query(line, &path)) else { return Ok(String::new()) };
        reply(stream, tr("You can return to Koordo.", "Możesz wrócić do Koordo.", "Puedes volver a Koordo."));
        Ok(query)
    }

    pub fn cancel(&self) {
        self.attempt.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut pending) = self.pending.lock() {
            *pending = None;
        }
    }
}

pub(crate) fn account_query(line: &str, path: &str) -> Option<String> {
    line.strip_prefix("GET ")?.split_whitespace().next()?.strip_prefix(path)?.strip_prefix('?').filter(|q| !q.is_empty()).map(String::from)
}

impl Service {
    // Caller holds `held` across a read/modify/write, including the first migration.
    fn load(&self) -> Result<Store, String> {
        read_store(Path::new(self.file), self.target)
    }

    fn store(&self, all: &Store) -> Result<(), String> {
        write_store(Path::new(self.file), self.target, all)
    }

    pub fn logged_in(&self) -> bool {
        let Ok(_held) = self.held.lock() else { return false };
        self.load().is_ok_and(|s| s.refresh.is_some())
    }

    /// Klucz lokalnej etykiety, niezależny od odświeżania tokenu. Nie służy do autoryzacji.
    pub fn account_key(&self) -> Option<String> {
        let _held = self.held.lock().ok()?;
        let access = self.load().ok()?.access?;
        let payload = URL_SAFE_NO_PAD.decode(access.split('.').nth(1)?).ok()?;
        let claims: Value = serde_json::from_slice(&payload).ok()?;
        let user = claims["sub"].as_str().filter(|s| !s.is_empty())?;
        let team = claims["team_id"].as_str().filter(|s| !s.is_empty())?;
        Some(URL_SAFE_NO_PAD.encode(Sha256::digest(format!("{user}\0{team}"))))
    }

    pub fn connected(&self, folder: &Path) -> bool {
        let Ok(_held) = self.held.lock() else { return false };
        let Ok(all) = self.load() else { return false };
        all.refresh.is_some() && all.folders.contains(&crate::worktree::key(folder))
    }

    /// Ten projekt korzysta z zalogowanego konta.
    pub fn connect(&self, folder: &Path) -> Result<(), String> {
        let _held = self.held.lock().map_err(|e| e.to_string())?;
        let mut all = self.load()?;
        if all.refresh.is_none() {
            return Err(self.failed(""));
        }
        all.folders.insert(crate::worktree::key(folder));
        self.store(&all)
    }

    /// Klucz wklejony na karcie zamiast logowania. Zapisujemy go dopiero, gdy serwer MCP go przyjmie; do tego czasu działa poprzedni.
    pub fn use_key(&self, folder: &Path, key: &str) -> Result<(), String> {
        let key = key.trim();
        let rejected = || tr("{} rejected this key. Check that you copied all of it and that it has not expired.", "{} odrzuciło ten klucz. Sprawdź, czy jest skopiowany w całości i czy nie wygasł.", "{} rechazó esta clave. Comprueba que la copiaste entera y que no ha caducado.").replace("{}", self.title);
        // odświeżania nie ma, więc termin jest odległy (100 lat); o prawdziwym decyduje usługa
        let reply = serde_json::json!({ "access_token": key, "refresh_token": key, "expires_in": 3_153_600_000u64 });
        if key.is_empty() || !keep(&mut Store::default(), &reply) {
            return Err(rejected());
        }
        match self.probe(key)?.as_str() {
            code if code.starts_with('2') => {}
            "401" | "403" => return Err(rejected()),
            code => return Err(format!("{} ({code})", tr("{} did not answer. Try again.", "{} nie odpowiada. Spróbuj ponownie.", "{} no responde. Inténtalo de nuevo.").replace("{}", self.title))),
        }
        let _held = self.held.lock().map_err(|e| e.to_string())?;
        let mut all = self.load()?;
        keep(&mut all, &reply);
        all.folders.insert(crate::worktree::key(folder));
        self.store(&all)
    }

    /// Kod HTTP, którym serwer MCP wita ten klucz. Klucz idzie przez stdin, żeby nie było go widać na liście procesów.
    fn probe(&self, key: &str) -> Result<String, String> {
        let hello = serde_json::json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "koordo", "version": env!("CARGO_PKG_VERSION") } } });
        let mut child = hidden("curl")
            .args(["-s", "--max-time", "20", "-A", "Koordo", "-w", "\n%{http_code}", "-H", "Content-Type: application/json", "-H", "Accept: application/json, text/event-stream", "--data", &hello.to_string(), "-K", "-", self.url])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| e.to_string())?;
        child.stdin.take().ok_or("curl")?.write_all(format!("header = \"Authorization: Bearer {key}\"\n").as_bytes()).map_err(|e| e.to_string())?;
        let out = child.wait_with_output().map_err(|e| e.to_string())?.stdout;
        Ok(String::from_utf8_lossy(&out).lines().last().unwrap_or_default().to_string())
    }

    /// Jedno pytanie do serwera MCP. Klucz idzie przez stdin, żeby nie było go widać na liście procesów.
    fn ask(&self, key: &str, session: Option<&str>, body: &Value) -> Option<String> {
        let mut child = hidden("curl")
            .args(["-sf", "--max-time", "15", "-A", "Koordo", "-D", "-", "-H", "Content-Type: application/json", "-H", "Accept: application/json, text/event-stream", "-H", "MCP-Protocol-Version: 2025-06-18", "--data", &body.to_string(), "-K", "-", self.url])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        let mut config = format!("header = \"Authorization: Bearer {key}\"\n");
        if let Some(session) = session {
            config += &format!("header = \"Mcp-Session-Id: {session}\"\n");
        }
        child.stdin.take()?.write_all(config.as_bytes()).ok()?;
        let out = child.wait_with_output().ok()?;
        out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
    }

    /// Kredyty i pobrania konta Meshy połączonego z tym projektem; samo pytanie nic nie kosztuje.
    pub fn balance(&self, folder: &Path) -> Option<Balance> {
        let key = self.token(folder)?;
        let hello = serde_json::json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "koordo", "version": env!("CARGO_PKG_VERSION") } } });
        let (session, _) = mcp_answer(&self.ask(&key, None, &hello)?, 1);
        self.ask(&key, session.as_deref(), &serde_json::json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }));
        let call = serde_json::json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": { "name": "get_balance", "arguments": {} } });
        balance(&mcp_answer(&self.ask(&key, session.as_deref(), &call)?, 2).1?)
    }

    /// Logowanie zostaje dla innych projektów.
    pub fn disconnect(&self, folder: &Path) -> Result<(), String> {
        let _held = self.held.lock().map_err(|e| e.to_string())?;
        let mut all = self.load()?;
        all.folders.remove(&crate::worktree::key(folder));
        self.store(&all)
    }

    /// Unieważnia logowanie w usłudze i zapomina je tutaj. Projekty zostają na liście, więc po nowym logowaniu dostają nowy klucz.
    /// `Some`: za ile minut wygaśnie ostatni krótki token, bo usługa jeszcze go przyjmuje.
    pub fn revoke(&self) -> Result<Option<u64>, String> {
        let _held = self.held.lock().map_err(|e| e.to_string())?;
        let mut all = self.load()?;
        let Some(refresh) = all.refresh.take() else { return Ok(None) };
        let access = all.access.take();
        let refused = |why: String| format!("{} {why}", tr("{} did not revoke the key, so it still works.", "{} nie unieważniło klucza, więc on nadal działa.", "{} no revocó la clave, así que sigue funcionando.").replace("{}", self.title));
        if self.revoke_url.is_empty() {
            return Err(refused(String::new()));
        }
        let client = all.client_id.clone().unwrap_or_default();
        revoke_token(self.revoke_url, &client, "refresh_token", &refresh).map_err(refused)?;
        self.store(&all)?;
        let Some(access) = access else { return Ok(None) };
        // zwykle znika razem z pierwszym; czy naprawdę, mówi dopiero sprawdzenie
        let _ = revoke_token(self.revoke_url, &client, "access_token", &access);
        let left = all.expires.saturating_sub(now()).div_ceil(60);
        let dead = left == 0 || self.probe(&access).is_ok_and(|code| code == "401" || code == "403");
        Ok((!dead).then_some(left))
    }

    fn failed(&self, why: &str) -> String {
        let text = tr("The {} sign-in did not finish.", "Logowanie do {} nie doszło do końca.", "El inicio de sesión en {} no terminó.").replace("{}", self.title);
        format!("{text} {why}").trim().to_string()
    }

    /// Treść idzie przez stdin, żeby kodów i tokenów nie było widać na liście procesów.
    fn post(&self, url: &str, kind: &str, body: &str) -> Result<Value, String> {
        let mut child = hidden("curl")
            .args(["-s", "--max-time", "20", "-A", "Koordo", "-H", &format!("Content-Type: {kind}"), "--data-binary", "@-", url])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| e.to_string())?;
        child.stdin.take().ok_or("curl")?.write_all(body.as_bytes()).map_err(|e| e.to_string())?;
        serde_json::from_slice(&child.wait_with_output().map_err(|e| e.to_string())?.stdout).map_err(|_| self.failed(""))
    }

    /// Token dla agenta tego projektu; odświeżany, gdy zostało mu mniej niż 10 minut.
    pub fn token(&self, folder: &Path) -> Option<String> {
        let _held = self.held.lock().ok()?;
        let all = self.load().ok()?;
        if !all.folders.contains(&crate::worktree::key(folder)) {
            return None;
        }
        self.fresh(all)
    }

    /// E-mail zalogowanego konta z adresu `userinfo` (OpenID Connect). Nagłówek idzie przez stdin, żeby nie było go widać na liście procesów.
    pub fn email(&self, userinfo: &str) -> Option<String> {
        let token = {
            let _held = self.held.lock().ok()?;
            self.fresh(self.load().ok()?)?
        };
        let mut child = hidden("curl")
            .args(["-sf", "--max-time", "10", "-A", "Koordo", "-K", "-", userinfo])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        child.stdin.take()?.write_all(format!("header = \"Authorization: Bearer {token}\"\n").as_bytes()).ok()?;
        email(&child.wait_with_output().ok()?.stdout)
    }

    /// Ważny token z zapisanego logowania; wołaj, trzymając `held`.
    fn fresh(&self, mut all: Store) -> Option<String> {
        if all.expires < now() + 600 {
            let body = self.form(&[("grant_type", "refresh_token"), ("client_id", all.client_id.as_deref()?), ("refresh_token", all.refresh.as_deref()?)]);
            let reply = self.post(self.token_url, "application/x-www-form-urlencoded", &body).ok()?;
            if !keep(&mut all, &reply) {
                // cofnięta zgoda: trzeba zalogować się od nowa
                if reply["error"] == "invalid_grant" {
                    (all.refresh, all.access) = (None, None);
                    let _ = self.store(&all);
                }
                return None;
            }
            self.store(&all).ok()?;
        }
        all.access
    }

    /// Pola formularza razem z adresem zasobu.
    fn form(&self, fields: &[(&str, &str)]) -> String {
        form(&fields.iter().copied().chain(self.resource.map(|r| ("resource", r))).collect::<Vec<_>>())
    }

    /// Identyfikator programu w usłudze; zakładany raz, a gdy liczy się dokładny port, przy każdym logowaniu.
    fn client_id(&self, redirect: &str) -> Result<String, String> {
        if let Some(id) = self.client {
            return Ok(id.to_string());
        }
        let _held = self.held.lock().map_err(|e| e.to_string())?;
        let mut all = self.load()?;
        if let (true, Some(id)) = (self.any_port, &all.client_id) {
            return Ok(id.clone());
        }
        let registered = if self.any_port { format!("http://127.0.0.1{PATH}") } else { redirect.to_string() };
        let body = serde_json::json!({ "client_name": "Koordo", "redirect_uris": [registered], "token_endpoint_auth_method": "none", "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"], "scope": self.scope });
        let reply = self.post(self.register, "application/json", &body.to_string())?;
        let id = reply["client_id"].as_str().ok_or_else(|| self.failed(reply["error_description"].as_str().unwrap_or_default()))?.to_string();
        // identyfikator jednego logowania zapisujemy dopiero razem z jego tokenami, bo stare odświeżają się poprzednim
        if self.any_port {
            all.client_id = Some(id.clone());
            self.store(&all)?;
        }
        Ok(id)
    }

    /// Adres strony, na której klikasz zgodę. Odpowiedź przyjdzie na port otwarty tylko na tym komputerze.
    pub fn login_start(&self) -> Result<String, String> {
        self.cancel();
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let redirect = format!("http://127.0.0.1:{}{PATH}", listener.local_addr().map_err(|e| e.to_string())?.port());
        let client = self.client_id(&redirect)?;
        let (state, verifier) = (random()?, random()?);
        let query = self.form(&[("client_id", &client), ("response_type", "code"), ("redirect_uri", &redirect), ("scope", self.scope), ("state", &state), ("code_challenge", &challenge(&verifier)), ("code_challenge_method", "S256")]);
        *self.pending.lock().map_err(|e| e.to_string())? = Some(Pending { listener, state, verifier, redirect, client });
        Ok(format!("{}?{query}", self.authorize))
    }

    pub fn cancel(&self) {
        self.attempt.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut pending) = self.pending.lock() {
            *pending = None;
        }
    }

    /// Czeka na zgodę z przeglądarki (do 5 minut) i łączy ten projekt.
    pub fn login_wait(&self, folder: &Path) -> Result<(), String> {
        let attempt = self.attempt.load(Ordering::SeqCst);
        let pending = self.pending.lock().map_err(|e| e.to_string())?.take().ok_or_else(|| self.failed(""))?;
        let (stream, answer) = receive(&pending.listener, || self.attempt.load(Ordering::SeqCst) != attempt, |line| answer(line, &pending.state)).ok_or_else(|| self.failed(""))?;
        let result = answer.map_err(|why| self.failed(&why)).and_then(|code| self.finish_login(folder, &pending, &code));
        let text = if result.is_ok() {
            tr("{} connected. You can return to Koordo.", "Połączono z {}. Możesz wrócić do Koordo.", "{} conectado. Puedes volver a Koordo.")
        } else {
            tr("Sign-in failed. Return to Koordo.", "Logowanie nie powiodło się. Wróć do Koordo.", "El inicio de sesión falló. Vuelve a Koordo.")
        };
        reply(stream, &text.replace("{}", self.title));
        result
    }

    fn finish_login(&self, folder: &Path, pending: &Pending, code: &str) -> Result<(), String> {
        let body = self.form(&[("grant_type", "authorization_code"), ("client_id", &pending.client), ("code", code), ("redirect_uri", &pending.redirect), ("code_verifier", &pending.verifier)]);
        let reply = self.post(self.token_url, "application/x-www-form-urlencoded", &body)?;
        let _held = self.held.lock().map_err(|e| e.to_string())?;
        let mut all = self.load()?;
        // token poprzedniego logowania nie może przejść do nowego
        all.refresh = None;
        all.client_id = Some(pending.client.clone());
        if !keep(&mut all, &reply) {
            return Err(self.failed(reply["error_description"].as_str().unwrap_or_default()));
        }
        if self.one_login {
            all.folders.clear();
        }
        all.folders.insert(crate::worktree::key(folder));
        self.store(&all)
    }

    /// Czy projekt używa usługi: jej paczka albo zmienna w `.env*`. Z plików `.env` czytamy tylko nazwy.
    pub fn prepared(&self, folder: &Path) -> bool {
        let package = crate::check::package(folder);
        let name = self.id.to_ascii_uppercase();
        self.packages.iter().any(|dep| ["dependencies", "devDependencies"].iter().any(|key| package[*key].get(*dep).is_some()))
            || std::fs::read_dir(folder).into_iter().flatten().flatten().any(|entry| {
                entry.file_name().to_string_lossy().starts_with(".env")
                    && std::fs::read_to_string(entry.path()).is_ok_and(|text| text.lines().any(|l| l.split_once('=').is_some_and(|(key, _)| !key.trim_start().starts_with('#') && key.to_ascii_uppercase().contains(&name))))
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires the credential store of an interactive session"]
    fn migrates_local_tokens() {
        let target = format!("Koordo/test-{}-{}", std::process::id(), now());
        let path = std::env::temp_dir().join(format!("koordo-test-{}-{}.json", std::process::id(), now()));
        std::fs::write(&path, br#"{"refresh":"private-test-token","access":"private-test-access","folders":["demo"],"expires":10}"#).unwrap();
        let data = read_store(&path, &target).unwrap();
        assert_eq!(data.refresh.as_deref(), Some("private-test-token"));
        let saved = std::fs::read_to_string(&path).unwrap();
        assert!(!saved.contains("private-test"));
        let again = read_store(&path, &target).unwrap();
        assert!(again.folders.contains("demo"));
        assert_eq!(again.access.as_deref(), Some("private-test-access"));
        let large = Store { access: Some("example".repeat(2000)), ..Store::default() };
        write_store(&path, &target, &large).unwrap();
        assert_eq!(read_store(&path, &target).unwrap().access.unwrap().len(), 14000);
        let broken = format!("{}invalid", crate::vault::PREFIX);
        std::fs::write(&path, &broken).unwrap();
        assert!(read_store(&path, &target).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), broken);
        crate::vault::remove_test_key(&target);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn account_answer_needs_the_secret_path_and_can_be_cancelled() {
        use std::io::Read;
        let account = Account::default();
        let ask = |url: &str, path: &str| {
            let mut stream = TcpStream::connect(url.trim_start_matches("http://").split('/').next().unwrap()).unwrap();
            write!(stream, "GET {path} HTTP/1.1\r\n\r\n").unwrap();
            let mut text = String::new();
            let _ = stream.read_to_string(&mut text);
            text
        };
        let url = account.start().unwrap();
        let path = url[url.find("/account/").unwrap()..].to_string();
        std::thread::scope(|scope| {
            let wait = scope.spawn(|| account.wait());
            assert!(ask(&url, "/account/obcy?code=zly").contains("400"));
            assert!(ask(&url, &format!("{path}?code=abc")).contains("200 OK"));
            assert_eq!(wait.join().unwrap().unwrap(), "code=abc");
        });
        account.start().unwrap();
        std::thread::scope(|scope| {
            let wait = scope.spawn(|| account.wait());
            std::thread::sleep(Duration::from_millis(100));
            account.cancel();
            assert_eq!(wait.join().unwrap().unwrap(), "");
        });
    }

    #[test]
    fn builds_the_challenge_and_reads_the_answer() {
        // przykład z RFC 7636
        assert_eq!(challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        // Vercel nie rejestruje programu: identyfikatorem jest adres opisu na koordo.dev
        assert_eq!(VERCEL.client_id("http://127.0.0.1:1/oauth/callback").unwrap(), "https://koordo.dev/oauth/client.json");
        assert_eq!(form(&[("a", "http://127.0.0.1:1/x y")]), "a=http%3A%2F%2F127.0.0.1%3A1%2Fx%20y");
        assert_eq!(answer("GET /oauth/callback?code=abc&state=s1 HTTP/1.1", "s1"), Some(Ok("abc".into())));
        assert_eq!(answer("GET /oauth/callback?code=abc&state=obcy HTTP/1.1", "s1"), None);
        assert_eq!(answer("GET /favicon.ico HTTP/1.1", "s1"), None);
        assert!(answer("GET /oauth/callback?error=access_denied&state=s1 HTTP/1.1", "s1").is_some_and(|r| r.is_err()));
    }

    #[test]
    fn a_key_counts_as_revoked_only_when_the_service_confirms() {
        for (answer, result) in [
            ("HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", Ok(())),
            ("HTTP/1.1 401 Unauthorized\r\nContent-Length: 31\r\nConnection: close\r\n\r\n{\"error_description\":\"no such\"}", Err("no such (401)".to_string())),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}/revoke", listener.local_addr().unwrap());
            let server = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                let mut seen = String::new();
                let mut part = [0; 4096];
                while !seen.contains("client_id=me") {
                    let read = std::io::Read::read(&mut stream, &mut part).unwrap();
                    assert!(read > 0, "{seen}");
                    seen.push_str(&String::from_utf8_lossy(&part[..read]));
                }
                stream.write_all(answer.as_bytes()).unwrap();
                seen
            });
            assert_eq!(revoke_token(&url, "me", "refresh_token", "a+b"), result);
            assert!(server.join().unwrap().contains("token=a%2Bb&token_type_hint=refresh_token"));
        }
        assert!(revoke_token("http://127.0.0.1:1/", "me", "refresh_token", "x").is_err());
        assert!(ALL.iter().all(|s| s.revoke_url.starts_with("https://") || s.token_url.is_empty()));
    }

    /// Pyta prawdziwego GitHuba, zmyślonym kluczem.
    #[test]
    #[ignore]
    fn github_accepts_a_key_to_revoke() {
        let key = format!("gho_{}", "koordotest".repeat(4)[..36].to_string());
        assert_eq!(revoke_github(&key), Ok(()));
        let (_, code) = send("https://api.github.com/credentials/revoke", "application/json", &serde_json::json!({ "credentials": [key] }).to_string()).unwrap();
        assert_eq!(code, "202");
    }

    #[test]
    fn keeps_the_old_refresh_token_only_while_refreshing() {
        let mut all = Store { refresh: Some("old".into()), ..Store::default() };
        assert!(keep(&mut all, &serde_json::json!({ "access_token": "a", "expires_in": 60 })));
        assert_eq!((all.access.as_deref(), all.refresh.as_deref()), (Some("a"), Some("old")));
        assert!(!keep(&mut Store::default(), &serde_json::json!({ "access_token": "a" })));
        assert!(!keep(&mut all, &serde_json::json!({ "access_token": "a\nb", "refresh_token": "r" })));
    }

    #[test]
    fn a_pasted_key_never_needs_refreshing_and_a_broken_one_is_refused() {
        let mut all = Store::default();
        assert!(keep(&mut all, &serde_json::json!({ "access_token": "fg_key", "refresh_token": "fg_key", "expires_in": 3_153_600_000u64 })));
        assert!(all.expires > now() + 600);
        assert_eq!(FORGEGUI.fresh(all).as_deref(), Some("fg_key"));
        // odrzucone bez pytania serwera: cudzysłów albo nowa linia zmieniłyby ustawienia curl
        for key in ["", "  ", "a b", "a\"b", "a\nurl = x"] {
            assert!(FORGEGUI.use_key(Path::new("."), key).is_err(), "{key:?}");
        }
    }

    #[test]
    fn reads_the_meshy_balance() {
        let text = |downloads: &str| serde_json::json!({ "jsonrpc": "2.0", "id": 2, "result": { "content": [{ "type": "text", "text": format!(r#"{{"balance":100,"downloads":{downloads}}}"#) }] } });
        let free = text(r#"{"extra_left":2,"period_left":1,"period_limit":3,"plan":"free","unlimited":false}"#);
        // both ways a server may answer, with and without a session
        let (session, result) = mcp_answer(&format!("HTTP/2 200\r\nMcp-Session-Id: abc-1\r\n\r\nevent: message\r\ndata: {free}\r\n\r\n"), 2);
        assert_eq!((session.as_deref(), balance(&result.unwrap())), (Some("abc-1"), Some(Balance { credits: 100, downloads: Some(3) })));
        let (session, result) = mcp_answer(&format!("HTTP/2 200\r\n\r\n{}", text(r#"{"unlimited":true}"#)), 2);
        assert_eq!((session, balance(&result.unwrap())), (None, Some(Balance { credits: 100, downloads: None })));
        assert_eq!(mcp_answer("mcp-session-id: a\"b\r\n", 2), (None, None));
        assert_eq!(balance(&serde_json::json!({ "isError": true, "content": [{ "text": "no" }] })), None);
    }

    #[test]
    fn reads_the_account_email() {
        assert_eq!(email(br#"{"sub":"user_1","email":"jan@example.com"}"#).as_deref(), Some("jan@example.com"));
        assert_eq!(email(br#"{"sub":"user_1","email":""}"#), None);
        assert_eq!(email(br#"{"error":"invalid_token"}"#), None);
        assert_eq!(email(b""), None);
    }

    #[test]
    fn detects_a_project() {
        let dir = std::env::temp_dir().join(format!("koordo-oauth-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!RESEND.prepared(&dir) && !STRIPE.prepared(&dir));
        std::fs::write(dir.join(".env.local"), "RESEND_API_KEY=\n# STRIPE_KEY=\n").unwrap();
        assert!(RESEND.prepared(&dir) && !STRIPE.prepared(&dir));
        std::fs::write(dir.join(".env.local"), "NEXT_PUBLIC_STRIPE_KEY=\n").unwrap();
        assert!(!RESEND.prepared(&dir) && STRIPE.prepared(&dir));
        std::fs::remove_file(dir.join(".env.local")).unwrap();
        std::fs::write(dir.join("package.json"), r#"{"name":"stripe","dependencies":{"resend":"^6"}}"#).unwrap();
        assert!(RESEND.prepared(&dir) && !STRIPE.prepared(&dir));
        std::fs::write(dir.join("package.json"), r#"{"dependencies":{"@stripe/stripe-js":"^8"}}"#).unwrap();
        assert!(STRIPE.prepared(&dir));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn services_do_not_share_state() {
        assert_ne!((RESEND.file, RESEND.target, RESEND.url), (STRIPE.file, STRIPE.target, STRIPE.url));
        assert_eq!(find("stripe").unwrap().url, STRIPE.url);
        assert!(find("inny").is_err());
        assert_eq!(find("meshy").unwrap().form(&[("a", "b")]), "a=b&resource=https%3A%2F%2Fmcp.meshy.ai%2Fmcp");
        assert_eq!(find("magic").unwrap().file, "magic-login.json");
        assert_eq!(STRIPE.form(&[("a", "b")]), "a=b&resource=https%3A%2F%2Fmcp.stripe.com");
        assert_eq!(RESEND.form(&[("a", "b")]), "a=b");
    }
}
