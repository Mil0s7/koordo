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
pub(crate) enum Failure {
    /// usługa jasno odmówiła, więc nic się nie zmieniło
    Refused(String),
    /// brak odpowiedzi albo błąd serwera: zmiana mogła wejść
    Unknown(String),
}

impl Failure {
    pub(crate) fn text(self) -> String {
        match self { Self::Refused(m) | Self::Unknown(m) => m }
    }
}

pub(crate) type Call<'a> = &'a dyn Fn(&str, &str, Option<&Value>) -> Result<Value, Failure>;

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
}

#[derive(Serialize)]
pub struct Listed {
    #[serde(flatten)]
    domain: Domain,
    /// kto prowadzi DNS, o ile go rozpoznajemy
    provider: Option<&'static str>,
}

#[derive(Serialize)]
pub struct Details {
    #[serde(flatten)]
    domain: Domain,
    cloudflare: bool,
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
}

struct Order<'a> {
    project: &'a str,
    domain: &'a str,
    sender: &'a str,
    name: &'a str,
    /// serwer SMTP, na którego zastąpienie zgodził się użytkownik
    seen: Option<&'a str>,
}

pub(crate) fn is_id(id: &str) -> bool {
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

/// Pusty token: zapytanie bez logowania. Token i treść idą przez stdin, żeby nie było ich widać na liście procesów.
pub(crate) fn curl(token: &str, method: &str, url: &str, body: Option<&Value>) -> Result<Value, Failure> {
    if !token.chars().all(|c| c.is_ascii_graphic() && c != '"' && c != '\\') {
        return Err(Failure::Refused("token".into()));
    }
    let mut config = if token.is_empty() { String::new() } else { format!("header = \"Authorization: Bearer {token}\"\n") };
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

pub(crate) fn supabase(token: &str) -> impl Fn(&str, &str, Option<&Value>) -> Result<Value, Failure> + '_ {
    move |method, path, body| curl(token, method, &format!("https://api.supabase.com{path}"), body)
}

pub(crate) fn config_path(project: &str) -> String {
    format!("/v1/projects/{project}/config/auth")
}

pub(crate) fn filled(value: &Value) -> Option<String> {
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
    Some(Domain { id: value["id"].as_str().filter(|id| is_id(id))?.into(), name: value["name"].as_str()?.into(), verified: value["status"] == "verified" })
}

/// Dostawcy DNS, których logo mamy, i końcówka nazw ich serwerów.
const PROVIDERS: [(&str, &str); 2] = [("cloudflare", ".ns.cloudflare.com"), ("hostido", ".hostido.net.pl")];

/// Domeny i rozpoznani dostawcy ich DNS. Każda linia to odpowiedź na pytanie o rekord SOA jednej domeny.
fn providers(output: &str) -> Vec<(String, &'static str)> {
    let provider = |reply: &Value| ["Answer", "Authority"].iter().flat_map(|part| reply[part].as_array().into_iter().flatten())
        .filter(|record| record["type"] == 6).find_map(|record| {
            let server = record["data"].as_str()?.split_whitespace().next()?.trim_end_matches('.').to_ascii_lowercase();
            PROVIDERS.iter().find(|(_, end)| server.ends_with(end)).map(|(name, _)| *name)
        });
    output.lines().filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .filter_map(|reply| Some((reply["Question"][0]["name"].as_str()?.trim_end_matches('.').to_ascii_lowercase(), provider(&reply)?))).collect()
}

/// Pyta publiczny DNS, bo lista z Resend nie podaje dostawcy. Bez odpowiedzi zostaje ogólne „DNS”.
fn soa(names: &[&str]) -> String {
    let urls = names.iter().filter(|name| is_domain(name)).map(|name| format!("https://cloudflare-dns.com/dns-query?type=SOA&name={name}"));
    hidden("curl").args(["-q", "-s", "--proto", "=https", "--fail-early", "--max-time", "4", "-H", "accept: application/dns-json", "-w", "\n"]).args(urls)
        .output().map(|out| String::from_utf8_lossy(&out.stdout).into_owned()).unwrap_or_default()
}

pub fn domains(folder: &Path) -> Result<Vec<Listed>, String> {
    // ponytail: pierwsze 100 domen; stronicowanie, gdy ktoś będzie miał więcej
    let found: Vec<Domain> = resend(folder, |call| Ok(call("GET", "/domains?limit=100", None).map_err(Failure::text)?["data"].as_array().into_iter().flatten().filter_map(read).collect()))?;
    let known = providers(&soa(&found.iter().map(|d| d.name.as_str()).collect::<Vec<_>>()));
    Ok(found.into_iter().map(|domain| Listed { provider: known.iter().find(|(name, _)| name.eq_ignore_ascii_case(&domain.name)).map(|(_, provider)| *provider), domain }).collect())
}

fn details(call: Call, id: &str) -> Result<Details, String> {
    let value = call("GET", &format!("/domains/{id}"), None).map_err(Failure::text)?;
    let domain = read(&value).ok_or("Resend")?;
    // bez linku zostają rekordy do skopiowania, więc błąd tutaj niczego nie zatrzymuje
    let connect = call("GET", &format!("/domains/{id}/connect-link"), None).ok();
    let cloudflare = connect.as_ref().is_some_and(|reply| reply["dns_provider"] == "cloudflare");
    let link = connect.filter(|_| !domain.verified).and_then(|reply| {
        reply["links"].as_array()?.iter().find(|l| l["purpose"] == "mail")?["url"].as_str().filter(|url| url.starts_with("https://")).map(String::from)
    });
    let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
    let records = value["records"].as_array().into_iter().flatten().filter(|r| r["status"] != "verified")
        .map(|r| Record { kind: text(&r["type"]), name: text(&r["name"]), value: text(&r["value"]), priority: r["priority"].as_u64() }).collect();
    Ok(Details { domain, cloudflare, link, records })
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

    #[test]
    fn only_cloudflare_gets_a_dns_logo() {
        for (provider, expected) in [("cloudflare", true), ("other", false), ("", false)] {
            let result = details(&|_, path, _| {
                if path == "/domains/d1" {
                    return Ok(json!({"id":"d1", "name":"example.com", "status":"pending"}));
                }
                if provider.is_empty() { return Err(Failure::Unknown("offline".into())); }
                Ok(json!({"dns_provider":provider, "links":[{"purpose":"mail","url":"https://example.com"}]}))
            }, "d1").unwrap();
            assert_eq!(result.cloudflare, expected);
            assert_eq!(result.link.is_some(), !provider.is_empty());
        }
    }

    #[test]
    fn dns_tells_who_runs_each_domain() {
        let output = [
            r#"{"Question":[{"name":"one.com","type":6}],"Answer":[{"type":6,"data":"amy.ns.cloudflare.com. dns.cloudflare.com. 1 2 3 4 5"}]}"#,
            r#"{"Question":[{"name":"mail.two.com","type":6}],"Authority":[{"type":6,"data":"bob.ns.cloudflare.com. dns.cloudflare.com. 1 2 3 4 5"}]}"#,
            r#"{"Question":[{"name":"three.com","type":6}],"Answer":[{"type":6,"data":"ns1.other.net. dns.cloudflare.com. 1 2 3 4 5"}]}"#,
            r#"{"Question":[{"name":"four.pl","type":6}],"Answer":[{"type":6,"data":"ns1.hostido.net.pl. hostmaster.four.pl. 1 2 3 4 5"}]}"#,
            r#"{"Question":[{"name":"five.pl","type":6}],"Answer":[{"type":6,"data":"ns1.nothostido.net.pl. hostmaster.five.pl. 1 2 3 4 5"}]}"#,
            "oops", "",
        ].join("\n");
        let found = providers(&output);
        let found: Vec<_> = found.iter().map(|(name, provider)| (name.as_str(), *provider)).collect();
        assert_eq!(found, [("one.com", "cloudflare"), ("mail.two.com", "cloudflare"), ("four.pl", "hostido")]);
        assert!(providers("").is_empty());
    }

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
    fn checks_names() {
        assert!(is_domain("mail.example.com") && !is_domain("example") && !is_domain("a b.com") && !is_domain("-a.com") && !is_domain("a..com"));
        assert!(is_id("4dd369bc-aa82") && !is_id("../x") && !is_id(""));
        assert_eq!(quoted(r#"{"a":"b\"c"}"#), r#"{\"a\":\"b\\\"c\"}"#);
    }
}
