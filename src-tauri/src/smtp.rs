//! Wysyłanie maili logowania: klucz z Resend trafia prosto do ustawień SMTP w Supabase. Nie widzi go okno, agent, log ani dysk.

use crate::engine::{hidden, tr};
use serde::Serialize;
use serde_json::{json, Value};
use std::io::Write;
use std::path::Path;
use std::process::Stdio;

const HOST: &str = "smtp.resend.com";
/// Tyle maili na godzinę daje panel Supabase po włączeniu SMTP; przez API zostaje 2.
const HOURLY: u64 = 30;

#[derive(Debug)]
enum Failure {
    /// usługa jasno odmówiła, więc nic się nie zmieniło
    Refused(String),
    /// brak odpowiedzi albo błąd serwera: zmiana mogła wejść
    Unknown(String),
}

impl Failure {
    fn text(self) -> String {
        match self { Self::Refused(m) | Self::Unknown(m) => m }
    }
}

type Call<'a> = &'a dyn Fn(&str, &str, Option<&Value>) -> Result<Value, Failure>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    project: String,
    host: Option<String>,
    sender: Option<String>,
    /// linki z maili prowadziłyby na localhost
    local_site: bool,
}

#[derive(Serialize)]
pub struct Domain {
    id: String,
    name: String,
    verified: bool,
    /// dostawca DNS, którego logo znamy
    dns: Option<&'static str>,
}

#[derive(Serialize)]
pub struct Details {
    #[serde(flatten)]
    domain: Domain,
    /// strona dostawcy DNS, na której zatwierdza się rekordy
    link: Option<String>,
    records: Vec<Record>,
}

#[derive(Serialize)]
struct Record {
    kind: String,
    name: String,
    value: String,
    priority: Option<u64>,
    /// widać go już w DNS albo potwierdził go Resend
    found: bool,
}

struct Order<'a> {
    project: &'a str,
    domain: &'a str,
    sender: &'a str,
    name: &'a str,
    /// serwer SMTP, na którego zastąpienie zgodził się użytkownik
    seen: Option<&'a str>,
}

fn is_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn is_domain(name: &str) -> bool {
    name.len() < 254 && name.contains('.') && name.split('.').all(|part| !part.is_empty() && !part.starts_with('-') && !part.ends_with('-') && part.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
}

/// Tekst w cudzysłowie pliku ustawień curl.
fn quoted(text: &str) -> String {
    text.replace('\\', "\\\\").replace('"', "\\\"")
}

fn reply(output: &str) -> Result<Value, Failure> {
    let (body, status) = output.rsplit_once('\n').unwrap_or(("", output));
    let body: Value = serde_json::from_str(body).unwrap_or(Value::Null);
    let message = || body["message"].as_str().map_or_else(|| format!("HTTP {status}"), String::from);
    match status.trim().parse::<u16>().unwrap_or(0) {
        200..=299 => Ok(body),
        400..=499 => Err(Failure::Refused(message())),
        _ => Err(Failure::Unknown(message())),
    }
}

/// Token i treść idą przez stdin, żeby nie było ich widać na liście procesów.
fn curl(token: &str, method: &str, url: &str, body: Option<&Value>) -> Result<Value, Failure> {
    if !token.chars().all(|c| c.is_ascii_graphic() && c != '"' && c != '\\') {
        return Err(Failure::Refused("token".into()));
    }
    let mut config = format!("header = \"Authorization: Bearer {token}\"\n");
    if let Some(body) = body {
        config += &format!("header = \"Content-Type: application/json\"\ndata-binary = \"{}\"\n", quoted(&body.to_string()));
    }
    let run = || -> std::io::Result<String> {
        let mut child = hidden("curl")
            .args(["-q", "-s", "--proto", "=https", "--max-time", "30", "-A", "Koordo", "-X", method, "-w", "\n%{http_code}", "-K", "-", url])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        // `take` zamyka stdin, inaczej curl czekałby na resztę ustawień
        child.stdin.take().ok_or(std::io::ErrorKind::BrokenPipe)?.write_all(config.as_bytes())?;
        Ok(String::from_utf8_lossy(&child.wait_with_output()?.stdout).into_owned())
    };
    reply(&run().map_err(|e| Failure::Unknown(e.to_string()))?)
}

fn resend<T>(folder: &Path, work: impl FnOnce(Call) -> Result<T, String>) -> Result<T, String> {
    let token = crate::oauth::RESEND.token(folder).ok_or_else(|| tr("Sign in to Resend first.", "Najpierw zaloguj się do Resend.", "Primero inicia sesión en Resend."))?;
    work(&|method, path, body| curl(&token, method, &format!("https://api.resend.com{path}"), body))
}

fn supabase(token: &str) -> impl Fn(&str, &str, Option<&Value>) -> Result<Value, Failure> + '_ {
    move |method, path, body| curl(token, method, &format!("https://api.supabase.com{path}"), body)
}

fn config_path(project: &str) -> String {
    format!("/v1/projects/{project}/config/auth")
}

fn filled(value: &Value) -> Option<String> {
    value.as_str().filter(|s| !s.is_empty()).map(String::from)
}

/// Tylko wybrane pola: odpowiedź Supabase zawiera też hasło SMTP.
fn summary(project: &str, config: &Value) -> Status {
    let site = config["site_url"].as_str().unwrap_or_default();
    Status { project: project.into(), host: filled(&config["smtp_host"]), sender: filled(&config["smtp_admin_email"]), local_site: site.contains("localhost") || site.contains("127.0.0.1") }
}

/// `None`: projekt niepołączony albo system, na którym nie umiemy odczytać logowania Supabase.
pub fn status(folder: &Path) -> Result<Option<Status>, String> {
    let Some(project) = crate::supabase::linked(folder).filter(|p| is_id(&p.id)) else { return Ok(None) };
    let Some(token) = crate::supabase::token() else { return Ok(None) };
    let config = supabase(&token)("GET", &config_path(&project.id), None).map_err(Failure::text)?;
    Ok(Some(summary(&project.name, &config)))
}

fn read(value: &Value) -> Option<Domain> {
    Some(Domain { id: value["id"].as_str().filter(|id| is_id(id))?.into(), name: value["name"].as_str()?.into(), verified: value["status"] == "verified", dns: None })
}

pub fn domains(folder: &Path) -> Result<Vec<Domain>, String> {
    let mut list: Vec<Domain> = // ponytail: pierwsze 100 domen; stronicowanie, gdy ktoś będzie miał więcej
    resend(folder, |call| Ok(call("GET", "/domains?limit=100", None).map_err(Failure::text)?["data"].as_array().into_iter().flatten().filter_map(read).collect()))?;
    std::thread::scope(|s| {
        // ponytail: logo tylko przy pierwszych 20, żeby nie uruchamiać setki curl naraz
        for domain in list.iter_mut().take(20) {
            s.spawn(|| domain.dns = provider(&domain.name));
        }
    });
    Ok(list)
}

/// Resend podaje nazwę pełną albo względem strefy, a strefą może być domena nadrzędna.
fn full_names(name: &str, domain: &str) -> Vec<String> {
    if name == domain || name.ends_with(&format!(".{domain}")) {
        return vec![name.into()];
    }
    let parts: Vec<&str> = domain.split('.').collect();
    (0..parts.len().saturating_sub(1)).map(|i| format!("{name}.{}", parts[i..].join("."))).collect()
}

fn same_record(kind: &str, answer: &str, value: &str) -> bool {
    // długi TXT przychodzi w kawałkach: "abc" "def"
    let text = |s: &str| s.replace("\" \"", "").trim_matches('"').to_string();
    match kind {
        "TXT" => text(answer) == text(value),
        // MX ma na początku priorytet
        _ => answer.rsplit(' ').next().unwrap_or_default().trim_end_matches('.').eq_ignore_ascii_case(value.trim_end_matches('.')),
    }
}

/// Pyta publiczny DNS, a nie system, bo Windows pamięta „nie ma” nawet pół godziny.
fn lookup(name: &str, kind: &str) -> Vec<String> {
    let url = format!("https://cloudflare-dns.com/dns-query?name={name}&type={kind}");
    let Ok(output) = hidden("curl").args(["-q", "-s", "--proto", "=https", "--max-time", "5", "-H", "accept: application/dns-json", &url]).output() else { return vec![] };
    let reply: Value = serde_json::from_slice(&output.stdout).unwrap_or(Value::Null);
    reply["Answer"].as_array().into_iter().flatten().filter_map(|a| a["data"].as_str().map(String::from)).collect()
}

fn provider_of(server: &str) -> Option<&'static str> {
    let server = server.trim_end_matches('.').to_ascii_lowercase();
    [(".ns.cloudflare.com", "cloudflare"), (".vercel-dns.com", "vercel")].into_iter().find(|(end, _)| server.ends_with(end)).map(|(_, name)| name)
}

/// Serwery nazw ma strefa, więc dla mail.example.com pytamy też o example.com.
fn provider(domain: &str) -> Option<&'static str> {
    if !is_domain(domain) {
        return None;
    }
    let parts: Vec<&str> = domain.split('.').collect();
    let servers = (0..parts.len() - 1).map(|i| lookup(&parts[i..].join("."), "NS")).find(|found| !found.is_empty())?;
    servers.iter().find_map(|s| provider_of(s))
}

fn in_dns(record: &Record, domain: &str) -> bool {
    if !["TXT", "MX", "CNAME"].contains(&record.kind.as_str()) || !record.name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) {
        return false;
    }
    full_names(&record.name, domain).iter().any(|name| lookup(name, &record.kind).iter().any(|answer| same_record(&record.kind, answer, &record.value)))
}

fn details(call: Call, id: &str) -> Result<Details, String> {
    let value = call("GET", &format!("/domains/{id}"), None).map_err(Failure::text)?;
    let mut domain = read(&value).ok_or("Resend")?;
    domain.dns = provider(&domain.name);
    // bez linku zostają rekordy do skopiowania, więc błąd tutaj niczego nie zatrzymuje
    let link = if domain.verified { None } else {
        call("GET", &format!("/domains/{id}/connect-link"), None).ok().and_then(|reply| {
            reply["links"].as_array()?.iter().find(|l| l["purpose"] == "mail")?["url"].as_str().filter(|url| url.starts_with("https://")).map(String::from)
        })
    };
    let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
    let mut records: Vec<Record> = value["records"].as_array().into_iter().flatten()
        .map(|r| Record { kind: text(&r["type"]), name: text(&r["name"]), value: text(&r["value"]), priority: r["priority"].as_u64(), found: domain.verified || r["status"] == "verified" }).collect();
    // Resend do końca weryfikacji trzyma „pending” przy każdym rekordzie, więc sami patrzymy, czy już są
    std::thread::scope(|s| {
        for record in records.iter_mut().filter(|r| !r.found) {
            let name = &domain.name;
            s.spawn(move || record.found = in_dns(record, name));
        }
    });
    Ok(Details { domain, link, records })
}

fn checked(id: &str) -> Result<&str, String> {
    is_id(id).then_some(id).ok_or_else(|| "id".to_string())
}

pub fn domain(folder: &Path, id: &str) -> Result<Details, String> {
    let id = checked(id)?;
    resend(folder, |call| details(call, id))
}

pub fn add(folder: &Path, name: &str) -> Result<Details, String> {
    let name = name.trim().to_ascii_lowercase();
    if !is_domain(&name) {
        return Err(tr("Enter a domain, for example example.com.", "Wpisz domenę, na przykład example.com.", "Escribe un dominio, por ejemplo example.com.").into());
    }
    resend(folder, |call| {
        let made = call("POST", "/domains", Some(&json!({ "name": name }))).map_err(Failure::text)?;
        details(call, checked(made["id"].as_str().unwrap_or_default())?)
    })
}

/// Prosi Resend o sprawdzenie rekordów; wynik przychodzi później w `domain`.
pub fn verify(folder: &Path, id: &str) -> Result<(), String> {
    let id = checked(id)?;
    resend(folder, |call| call("POST", &format!("/domains/{id}/verify"), None).map(drop).map_err(Failure::text))
}

fn enable_with(resend: Call, supabase: Call, order: &Order) -> Result<(), String> {
    let domain = resend("GET", &format!("/domains/{}", order.domain), None).map_err(Failure::text)?;
    if domain["status"] != "verified" {
        return Err(tr("The domain is not verified yet.", "Domena nie jest jeszcze zweryfikowana.", "El dominio aún no está verificado.").into());
    }
    let good = order.sender.split_once('@').is_some_and(|(local, host)| Some(host) == domain["name"].as_str() && !local.is_empty() && local.chars().all(|c| c.is_ascii_alphanumeric() || "._+-".contains(c)));
    if !good || order.name.trim().is_empty() || order.name.chars().any(char::is_control) {
        return Err(tr("Check the sender address and name.", "Sprawdź adres i nazwę nadawcy.", "Revisa la dirección y el nombre del remitente.").into());
    }
    let path = config_path(order.project);
    let config = supabase("GET", &path, None).map_err(Failure::text)?;
    if filled(&config["smtp_host"]).as_deref() != order.seen {
        return Err(tr("The SMTP settings in Supabase have changed. Check them again.", "Ustawienia SMTP w Supabase się zmieniły. Sprawdź je jeszcze raz.", "La configuración SMTP de Supabase ha cambiado. Revísala de nuevo.").into());
    }
    let label = format!("Koordo {}", order.project);
    let made = resend("POST", "/api-keys", Some(&json!({ "name": label, "permission": "sending_access", "domain_id": order.domain }))).map_err(Failure::text)?;
    let (Some(id), Some(key)) = (made["id"].as_str().filter(|id| is_id(id)), made["token"].as_str()) else { return Err("Resend".into()) };
    let mut change = json!({ "smtp_host": HOST, "smtp_port": "465", "smtp_user": "resend", "smtp_pass": key, "smtp_admin_email": order.sender, "smtp_sender_name": order.name.trim() });
    if config["rate_limit_email_sent"].as_u64().unwrap_or(0) < HOURLY {
        change["rate_limit_email_sent"] = json!(HOURLY);
    }
    let left = tr("Check the SMTP settings in Supabase. This key stayed in Resend:", "Sprawdź ustawienia SMTP w Supabase. W Resend został klucz:", "Revisa la configuración SMTP en Supabase. Esta clave quedó en Resend:");
    supabase("PATCH", &path, Some(&change)).map(drop).map_err(|failure| match failure {
        Failure::Refused(why) => match resend("DELETE", &format!("/api-keys/{id}"), None) {
            Ok(_) => why,
            Err(_) => format!("{why} {left} {label}"),
        },
        // Supabase może już używać tego klucza
        Failure::Unknown(why) => format!("{why} {left} {label}"),
    }.replace(key, "…"))
}

pub fn enable(folder: &Path, domain: &str, sender: &str, name: &str, seen: Option<&str>) -> Result<(), String> {
    let domain = checked(domain)?;
    let project = crate::supabase::linked(folder).filter(|p| is_id(&p.id)).ok_or("Supabase")?;
    let token = crate::supabase::token().ok_or_else(|| tr("Sign in to Supabase first.", "Najpierw zaloguj się do Supabase.", "Primero inicia sesión en Supabase."))?;
    resend(folder, |call| enable_with(call, &supabase(&token), &Order { project: &project.id, domain, sender, name, seen }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    const KEY: &str = "re_secret";

    fn order(seen: Option<&str>) -> Order<'_> {
        Order { project: "abc", domain: "d1", sender: "no-reply@example.com", name: "Shop", seen }
    }

    /// Zwraca wynik, listę wywołań i to, co poszło do Supabase.
    fn go(domain: &str, host: Value, limit: u64, patch: fn() -> Result<Value, Failure>, seen: Option<&str>) -> (Result<(), String>, Vec<String>, Value) {
        let (calls, sent) = (RefCell::new(vec![]), RefCell::new(Value::Null));
        let resend = |method: &str, path: &str, _: Option<&Value>| {
            calls.borrow_mut().push(format!("{method} {path}"));
            Ok(if method == "GET" { json!({ "name": "example.com", "status": domain }) } else { json!({ "id": "k1", "token": KEY }) })
        };
        let supabase = |method: &str, path: &str, body: Option<&Value>| {
            calls.borrow_mut().push(format!("{method} {path}"));
            if method == "GET" {
                return Ok(json!({ "smtp_host": host, "smtp_pass": "old", "rate_limit_email_sent": limit }));
            }
            *sent.borrow_mut() = body.cloned().unwrap();
            patch()
        };
        let result = enable_with(&resend, &supabase, &order(seen));
        (result, calls.into_inner(), sent.into_inner())
    }

    #[test]
    fn turns_on_sending_with_a_key_for_one_domain() {
        let (result, calls, sent) = go("verified", Value::Null, 2, || Ok(Value::Null), None);
        result.unwrap();
        assert_eq!(calls, ["GET /domains/d1", "GET /v1/projects/abc/config/auth", "POST /api-keys", "PATCH /v1/projects/abc/config/auth"]);
        assert_eq!(sent["smtp_pass"], KEY);
        assert_eq!(sent["smtp_port"], "465");
        assert_eq!(sent["rate_limit_email_sent"], 30);
        assert!(sent.get("mailer_autoconfirm").is_none());
    }

    #[test]
    fn keeps_a_higher_limit() {
        assert!(go("verified", Value::Null, 100, || Ok(Value::Null), None).2.get("rate_limit_email_sent").is_none());
    }

    #[test]
    fn creates_no_key_before_everything_is_confirmed() {
        for (domain, host, seen) in [("pending", Value::Null, None), ("verified", json!("smtp.other.com"), None), ("verified", json!("smtp.other.com"), Some("smtp.old.com"))] {
            let (result, calls, _) = go(domain, host, 2, || Ok(Value::Null), seen);
            assert!(result.is_err() && !calls.iter().any(|c| c.starts_with("POST")), "{calls:?}");
        }
        assert!(go("verified", json!("smtp.other.com"), 2, || Ok(Value::Null), Some("smtp.other.com")).0.is_ok());
    }

    #[test]
    fn deletes_the_key_only_after_a_clear_refusal() {
        let (result, calls, _) = go("verified", Value::Null, 2, || Err(Failure::Refused(format!("bad {KEY}"))), None);
        assert!(!result.unwrap_err().contains(KEY));
        assert_eq!(calls.last().unwrap(), "DELETE /api-keys/k1");
        let (result, calls, _) = go("verified", Value::Null, 2, || Err(Failure::Unknown("timeout".into())), None);
        assert!(result.unwrap_err().contains("Koordo abc"));
        assert!(!calls.iter().any(|c| c.starts_with("DELETE")));
    }

    #[test]
    fn reads_replies() {
        assert_eq!(reply("{\"a\":1}\n200").ok().unwrap()["a"], 1);
        assert!(matches!(reply("{\"message\":\"no\"}\n403"), Err(Failure::Refused(m)) if m == "no"));
        assert!(matches!(reply("\n000"), Err(Failure::Unknown(_))));
        assert!(matches!(reply("oops\n502"), Err(Failure::Unknown(_))));
    }

    #[test]
    fn the_window_never_gets_the_password() {
        let shown = serde_json::to_string(&summary("abc", &json!({ "smtp_host": "h", "smtp_pass": "old", "site_url": "http://localhost:3000" }))).unwrap();
        assert!(!shown.contains("old") && shown.contains("\"localSite\":true"));
    }

    #[test]
    fn recognises_records_in_dns() {
        assert!(same_record("TXT", "\"p=abc\" \"def\"", "p=abcdef") && same_record("TXT", "\"v=spf1 ~all\"", "\"v=spf1 ~all\""));
        assert!(same_record("MX", "10 Feedback.example.com.", "feedback.example.com") && same_record("CNAME", "a.example.com.", "a.example.com"));
        assert!(!same_record("TXT", "\"p=old\"", "p=new") && !same_record("MX", "10 mx.other.com.", "feedback.example.com") && !same_record("TXT", "", "p=new"));
        assert_eq!(provider_of("Jaziel.ns.cloudflare.com."), Some("cloudflare"));
        assert_eq!(provider_of("ns1.vercel-dns.com"), Some("vercel"));
        assert_eq!(provider_of("ns.cloudflare.com.evil.net."), None);
        assert_eq!(full_names("send", "example.com"), ["send.example.com"]);
        assert_eq!(full_names("send.mail", "mail.example.com"), ["send.mail.mail.example.com", "send.mail.example.com"]);
        assert_eq!(full_names("links.example.com", "example.com"), ["links.example.com"]);
    }

    #[test]
    fn checks_names() {
        assert!(is_domain("mail.example.com") && !is_domain("example") && !is_domain("a b.com") && !is_domain("-a.com") && !is_domain("a..com"));
        assert!(is_id("4dd369bc-aa82") && !is_id("../x") && !is_id(""));
        assert_eq!(quoted(r#"{"a":"b\"c"}"#), r#"{\"a\":\"b\\\"c\"}"#);
    }
}
