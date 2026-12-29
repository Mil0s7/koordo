# Supabase E-mail Sending Implementation Plan

> **For agentic workers:** implement task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A section on the Supabase card that connects Resend, a domain and Supabase Auth SMTP without the user handling a key.

**Architecture:** `src-tauri/src/smtp.rs` holds the logic and both HTTP APIs behind one function type, so tests replace the network. `src/SupabaseMail.tsx` draws the section and calls six Tauri commands. Sign-ins are reused from `oauth.rs` (Resend) and `supabase.rs` (CLI token).

**Tech Stack:** Rust, Tauri 2, `curl` through `engine::hidden`, React 19, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-28-supabase-email-design.md`

## Global Constraints

- No new dependencies.
- The key never leaves Rust: not in a return value, error, log, file or process argument.
- Interface texts use `t(en, pl, es)` and `tr(en, pl, es)`. Code comments are in Polish, commit messages in English without attribution lines.
- Work in a separate worktree: saving in the main folder reloads a running Koordo and can interrupt agents.
- Commit only when the owner agrees. Do not include `src-tauri/src/mcp.rs` or `TODO.md` from the main folder.

Setup:

```bash
git worktree add ../mysl-supabase-email -b supabase-email
cd ../mysl-supabase-email && npm ci && npm run build
```

---

### Task 1: Logic and HTTP in Rust

**Files:**
- Create: `src-tauri/src/smtp.rs`
- Modify: `src-tauri/src/main.rs` (add `mod smtp;` beside `mod supabase;`)

**Interfaces:**
- Consumes: `supabase::linked(&Path) -> Option<Project>`, `supabase::token() -> Option<String>`, `oauth::RESEND.token(&Path) -> Option<String>`
- Produces: `status`, `domains`, `domain`, `add`, `verify`, `enable` as defined below

- [ ] **Step 1: Write the tests** at the end of `smtp.rs`

```rust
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
    fn checks_names() {
        assert!(is_domain("mail.example.com") && !is_domain("example") && !is_domain("a b.com") && !is_domain("-a.com") && !is_domain("a..com"));
        assert!(is_id("4dd369bc-aa82") && !is_id("../x") && !is_id(""));
        assert_eq!(quoted(r#"{"a":"b\"c"}"#), r#"{\"a\":\"b\\\"c\"}"#);
    }
}
```

- [ ] **Step 2: Run them and see them fail**

Run: `cargo test --manifest-path src-tauri/Cargo.toml smtp::`
Expected: does not compile, `enable_with` not found.

- [ ] **Step 3: Write the module** above the tests

```rust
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
    Some(Domain { id: value["id"].as_str().filter(|id| is_id(id))?.into(), name: value["name"].as_str()?.into(), verified: value["status"] == "verified" })
}

pub fn domains(folder: &Path) -> Result<Vec<Domain>, String> {
    // ponytail: pierwsze 100 domen; stronicowanie, gdy ktoś będzie miał więcej
    resend(folder, |call| Ok(call("GET", "/domains?limit=100", None).map_err(Failure::text)?["data"].as_array().into_iter().flatten().filter_map(read).collect()))
}

fn details(call: Call, id: &str) -> Result<Details, String> {
    let value = call("GET", &format!("/domains/{id}"), None).map_err(Failure::text)?;
    let domain = read(&value).ok_or("Resend")?;
    // bez linku zostają rekordy do skopiowania, więc błąd tutaj niczego nie zatrzymuje
    let link = if domain.verified { None } else {
        call("GET", &format!("/domains/{id}/connect-link"), None).ok().and_then(|reply| {
            reply["links"].as_array()?.iter().find(|l| l["purpose"] == "mail")?["url"].as_str().filter(|url| url.starts_with("https://")).map(String::from)
        })
    };
    let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
    let records = value["records"].as_array().into_iter().flatten().filter(|r| r["status"] != "verified")
        .map(|r| Record { kind: text(&r["type"]), name: text(&r["name"]), value: text(&r["value"]), priority: r["priority"].as_u64() }).collect();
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
```

- [ ] **Step 4: Run the tests**

Run: `cargo test --manifest-path src-tauri/Cargo.toml smtp::`
Expected: 7 passed.

### Task 2: Commands, desktop only

**Files:**
- Modify: `src-tauri/src/main.rs` (after `supabase_create`, and the `generate_handler!` list)
- Test: `src/remotePolicy.test.ts`

**Interfaces:**
- Consumes: the public functions from Task 1
- Produces: commands `smtp_status`, `smtp_domains`, `smtp_domain`, `smtp_domain_add`, `smtp_domain_verify`, `smtp_enable`

- [ ] **Step 1: Add a test that the browser cannot call them**

```ts
test('e-mail setup works only on the computer', () => {
  for (const cmd of ['smtp_status', 'smtp_domains', 'smtp_domain', 'smtp_domain_add', 'smtp_domain_verify', 'smtp_enable'])
    assert.equal(allowed({ cmd, args: { folder: 'C:/open' } }, () => true), false, cmd);
});
```

Use the `test`, `assert` and `allowed` imports already in the file. This guards the existing allowlist, so it passes at once.

- [ ] **Step 2: Add the commands**

```rust
#[tauri::command(async)]
fn smtp_status(folder: PathBuf) -> Result<Option<smtp::Status>, String> {
    smtp::status(&folder)
}

#[tauri::command(async)]
fn smtp_domains(folder: PathBuf) -> Result<Vec<smtp::Domain>, String> {
    smtp::domains(&folder)
}

#[tauri::command(async)]
fn smtp_domain(folder: PathBuf, id: String) -> Result<smtp::Details, String> {
    smtp::domain(&folder, &id)
}

#[tauri::command(async)]
fn smtp_domain_add(folder: PathBuf, name: String) -> Result<smtp::Details, String> {
    smtp::add(&folder, &name)
}

#[tauri::command(async)]
fn smtp_domain_verify(folder: PathBuf, id: String) -> Result<(), String> {
    smtp::verify(&folder, &id)
}

#[tauri::command(async)]
fn smtp_enable(folder: PathBuf, domain: String, sender: String, name: String, seen: Option<String>) -> Result<(), String> {
    smtp::enable(&folder, &domain, &sender, &name, seen.as_deref())
}
```

In `generate_handler!`, after `supabase_create,` insert:

```rust
smtp_status, smtp_domains, smtp_domain, smtp_domain_add, smtp_domain_verify, smtp_enable,
```

- [ ] **Step 3: Run**

Run in parallel: `node --test src/remotePolicy.test.ts` and `cargo test --manifest-path src-tauri/Cargo.toml smtp::`
Expected: both pass, no unused-code warnings from `smtp.rs`.

### Task 3: The section on the card

**Files:**
- Create: `src/SupabaseMail.tsx`
- Modify: `src/Supabase.tsx`, `README.md`

**Interfaces:**
- Consumes: the commands from Task 2; `oauth_connect`, `oauth_login_start`, `oauth_login_wait`, `oauth_login_cancel`, `resend_status`, `open_url`
- Produces: `SupabaseMail({ folder }: { folder: string })`

- [ ] **Step 1: Create `src/SupabaseMail.tsx`**

```tsx
// Wysyłanie maili logowania na karcie Supabase: Resend, domena, DNS i zapis w Supabase po Twoim kliknięciu.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState, type ReactNode } from 'react';
import { Row } from './Cloud.tsx';
import { t } from './i18n.ts';
import { mainOf } from './state.ts';

/** Projekty, w których karta ma od razu pokazać kroki, bo poprosił o nie użytkownik albo zaczął je agent. */
export const mailAsked = new Set<string>();

type Status = { project: string; host: string | null; sender: string | null; localSite: boolean };
type Domain = { id: string; name: string; verified: boolean };
type Details = Domain & { link: string | null; records: { kind: string; name: string; value: string; priority: number | null }[] };
type Resend = { connected: boolean; logged_in?: boolean; loggedIn?: boolean };

/** Numerowany krok: zrobiony ma ptaszek, bieżący swoje przyciski (`children`), późniejszy jest przygaszony. */
function Step({ n, at, text, busy, action, children }: { n: number; at: number; text: string; busy?: boolean; action?: ReactNode; children?: ReactNode }) {
  return (
    <div style={{ display: 'grid', gap: 8, opacity: n > at ? 0.5 : 1 }} aria-current={n === at ? 'step' : undefined}>
      <Row state={n < at ? 'done' : n === at && busy ? 'now' : 'wait'} text={`${n}. ${text}`}>{n <= at && action}</Row>
      {n === at && children}
    </div>
  );
}

export function SupabaseMail({ folder }: { folder: string }) {
  const [status, setStatus] = useState<Status | null>();
  const [open, setOpen] = useState(false);
  const [resend, setResend] = useState<Resend>();
  const [domains, setDomains] = useState<Domain[]>();
  const [domain, setDomain] = useState<Details>();
  const [added, setAdded] = useState('');
  const [local, setLocal] = useState('no-reply');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  // przeglądarka otwarta, czekamy na zgodę w Resend
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState('');

  const run = (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    action().catch((e) => setError(String(e))).finally(() => setBusy(false));
  };
  const read = async () => {
    const found = await invoke<Status | null>('smtp_status', { folder });
    setStatus(found);
    if (found) setName((old) => old || found.project);
    if (found && !found.host && mailAsked.has(mainOf(folder))) {
      setOpen(true);
      await load();
    }
  };
  const load = async () => {
    const account = await invoke<Resend>('resend_status', { folder });
    setResend(account);
    if (account.connected) setDomains(await invoke<Domain[]>('smtp_domains', { folder }));
  };
  useEffect(() => run(read), [folder]);
  // zamknięta karta przestaje czekać na przeglądarkę
  useEffect(() => () => void invoke('oauth_login_cancel', { service: 'resend' }), []);

  // rekordy DNS rozchodzą się same, więc tylko pytamy, aż Resend je zobaczy
  const waiting = domain && !domain.verified ? domain.id : '';
  useEffect(() => {
    if (!waiting) return;
    let stale = false;
    const timer = setInterval(() => {
      invoke<Details>('smtp_domain', { folder, id: waiting }).then((found) => !stale && setDomain(found), (e) => !stale && setError(String(e)));
    }, 10_000);
    return () => {
      stale = true;
      clearInterval(timer);
    };
  }, [folder, waiting]);

  /** `other`: nowe logowanie, nawet gdy jakieś konto jest już połączone. */
  const connect = (other: boolean) =>
    run(async () => {
      if (!other && (resend?.loggedIn ?? resend?.logged_in)) await invoke('oauth_connect', { service: 'resend', folder });
      else {
        setSigning(true);
        try {
          await invoke('open_url', { url: await invoke<string>('oauth_login_start', { service: 'resend' }) });
          await invoke('oauth_login_wait', { service: 'resend', folder });
        } finally {
          setSigning(false);
        }
      }
      // domeny należą do konta, więc po zmianie wybiera się od nowa
      setDomain(undefined);
      setDomains(undefined);
      window.dispatchEvent(new Event('project-changed'));
      // tak samo jak karta Resend: agenci dostają narzędzia, a czekająca praca rusza
      window.dispatchEvent(new CustomEvent('oauth-linked', { detail: { folder, service: 'resend', title: 'Resend' } }));
      await load();
    });
  const toggle = () => {
    if (signing) void invoke('oauth_login_cancel', { service: 'resend' });
    setDomain(undefined);
    mailAsked.delete(mainOf(folder));
    setOpen(!open);
    if (!open) run(load);
  };
  const approve = (url?: string) =>
    run(async () => {
      if (url) await invoke('open_url', { url });
      await invoke('smtp_domain_verify', { folder, id: domain!.id });
    });
  const enable = () =>
    run(async () => {
      try {
        await invoke('smtp_enable', { folder, domain: domain!.id, sender: `${local.trim()}@${domain!.name}`, name, seen: status!.host });
        setOpen(false);
        setDomain(undefined);
      } finally {
        // po błędzie też: podsumowanie ma pokazywać to, co jest naprawdę
        await read();
      }
    });

  if (status === null) return null;
  if (!status) return error ? <pre>{error}</pre> : <Row state="now" text={t('Checking e-mail settings…', 'Sprawdzam ustawienia maili…', 'Comprobando el correo…')} />;
  // Resend nie podaje e-maila konta, więc poznaje się je po domenach
  const account = domains?.map((d) => d.name).join(', ');
  const at = !resend?.connected || signing ? 1 : !domain ? 2 : !domain.verified ? 3 : 4;
  return (
    <>
      <Row
        state={status.host ? 'done' : 'wait'}
        text={status.host
          ? `${t('E-mails are sent from', 'Maile wychodzą z', 'Los correos se envían desde')} ${status.sender ?? status.host}`
          : t('Sign-in e-mails reach only your Supabase team', 'Maile logowania docierają tylko do Twojego zespołu w Supabase', 'Los correos de acceso solo llegan a tu equipo de Supabase')}
      >
        <button className="action" disabled={busy && !signing} onClick={toggle}>
          {open ? t('Cancel', 'Anuluj', 'Cancelar') : status.host ? t('Change', 'Zmień', 'Cambiar') : t('Turn on sending', 'Włącz wysyłanie', 'Activar envío')}
        </button>
      </Row>
      {status.localSite && (
        <Row state="failed" text={t('Links in e-mails lead to localhost. Change Site URL in Supabase.', 'Linki w mailach prowadzą na localhost. Zmień Site URL w Supabase.', 'Los enlaces de los correos llevan a localhost. Cambia Site URL en Supabase.')} />
      )}

      {open && resend && (
        <>
          <Step
            n={1}
            at={at}
            busy={busy}
            text={signing
              ? t('Finish signing in to Resend in your browser…', 'Dokończ logowanie do Resend w przeglądarce…', 'Termina de iniciar sesión en Resend en el navegador…')
              : resend.connected
                ? `${t('Resend account', 'Konto Resend', 'Cuenta de Resend')}: ${account || t('connected', 'połączone', 'conectada')}`
                : t('Connect Resend. Agents in this project will also get its tools.', 'Połącz Resend. Agenci tego projektu też dostaną jego narzędzia.', 'Conecta Resend. Los agentes de este proyecto también tendrán sus herramientas.')}
            action={!signing && (
              <button className="action" disabled={busy} onClick={() => connect(resend.connected)}>
                {resend.connected ? t('Another account', 'Inne konto', 'Otra cuenta') : t('Connect', 'Połącz', 'Conectar')}
              </button>
            )}
          />
          <Step
            n={2}
            at={at}
            busy={busy}
            text={domain ? `${t('Domain', 'Domena', 'Dominio')}: ${domain.name}` : t('Choose the domain e-mails will come from', 'Wybierz domenę, z której wyjdą maile', 'Elige el dominio desde el que saldrán los correos')}
            action={domain && <button className="action" disabled={busy} onClick={() => setDomain(undefined)}>{t('Change', 'Zmień', 'Cambiar')}</button>}
          >
            {domains?.map((d) => (
              <div className="fields" key={d.id}>
                <span style={{ flex: 1, fontSize: 14 }}>{d.name}{d.verified && ` (${t('verified', 'zweryfikowana', 'verificado')})`}</span>
                <button className="action" disabled={busy} onClick={() => run(async () => setDomain(await invoke<Details>('smtp_domain', { folder, id: d.id })))}>{t('Use', 'Użyj', 'Usar')}</button>
              </div>
            ))}
            {domains && (
              <div className="fields">
                <input aria-label={t('Domain', 'Domena', 'Dominio')} placeholder="example.com" value={added} onChange={(e) => setAdded(e.target.value)} />
                <button className="action" disabled={busy || !added.trim()} onClick={() => run(async () => setDomain(await invoke<Details>('smtp_domain_add', { folder, name: added })))}>
                  {t('Add domain', 'Dodaj domenę', 'Añadir dominio')}
                </button>
              </div>
            )}
          </Step>
          <Step
            n={3}
            at={at}
            busy
            text={at > 3
              ? t('DNS records verified', 'Rekordy DNS zweryfikowane', 'Registros DNS verificados')
              : at < 3
                ? t('Approve the DNS records', 'Zatwierdź rekordy DNS', 'Aprueba los registros DNS')
                : t('Waiting for DNS records. You can close this card and come back.', 'Czekam na rekordy DNS. Możesz zamknąć kartę i wrócić.', 'Esperando los registros DNS. Puedes cerrar la tarjeta y volver.')}
            action={at === 3 && (
              <button className="action" disabled={busy} onClick={() => approve(domain!.link ?? undefined)}>
                {domain!.link ? t('Approve in browser', 'Zatwierdź w przeglądarce', 'Aprobar en el navegador') : t('I added them', 'Rekordy dodane', 'Ya los añadí')}
              </button>
            )}
          >
            {domain && !domain.link && <pre>{domain.records.map((r) => `${r.kind}  ${r.name}  ${r.value}${r.priority === null ? '' : `  (${r.priority})`}`).join('\n')}</pre>}
          </Step>
          <Step
            n={4}
            at={at}
            busy={busy}
            text={`${t('Turn on in Supabase project', 'Włącz w projekcie Supabase', 'Activa en el proyecto de Supabase')} ${status.project}${status.host ? ` (${t(`replaces ${status.host}`, `zastąpi ${status.host}`, `reemplaza ${status.host}`)})` : ''}, ${t('at least 30 e-mails an hour', 'co najmniej 30 maili na godzinę', 'al menos 30 correos por hora')}`}
            action={at === 4 && (
              <button className="action" disabled={busy || !local.trim() || !name.trim()} onClick={enable}>
                {status.host ? t('Replace', 'Zastąp', 'Reemplazar') : t('Turn on', 'Włącz', 'Activar')}
              </button>
            )}
          >
            <div className="fields">
              <input aria-label={t('Sender address', 'Adres nadawcy', 'Dirección del remitente')} value={local} onChange={(e) => setLocal(e.target.value)} />
              <span style={{ fontSize: 14 }}>@{domain?.name}</span>
              <input aria-label={t('Sender name', 'Nazwa nadawcy', 'Nombre del remitente')} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
          </Step>
        </>
      )}
      {error && <pre>{error}</pre>}
    </>
  );
}
```

- [ ] **Step 2: Show it in `src/Supabase.tsx`**

Add `import { SupabaseMail } from './SupabaseMail.tsx';`. Directly before the final `{error && <pre>{error}</pre>}` add:

```tsx
          {status?.projects && !form && chosen && linked && <SupabaseMail key={linked.id} folder={folder} />}
```

- [ ] **Step 3: Add to the feature list in `README.md`**

```markdown
- **Sign-in e-mails for Supabase** (Windows): without its own SMTP a Supabase project sends e-mail only to its team. The Supabase card connects Resend and your domain and turns sending on. The key goes straight from Resend to Supabase; agents never see it.
```

- [ ] **Step 4: Check everything**

Run in parallel: `npm run build`, `node --test "src/*.test.ts"`, `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: all pass.

### Task 4: Open the steps in the chat

**Files:** `src/state.ts` (`wantsMail`, `mailStep`, `withMail`), `src/App.tsx` (`openMail`), `src/Supabase.tsx`, test in `src/state.test.ts`

- [ ] A request for sign-in e-mails, or an agent step `resend: create-domain`, `get-domain-connect-link` or `verify-domain`, opens the Supabase card with the steps unfolded.
- [ ] Run `node --test src/state.test.ts` and `npm run build`. Expected: both pass.

### Task 5: Real run

Needs the owner: sign-ins, DNS approval and a change to the live `koordo` project.

- [ ] Look at the card in the dark, plum and light themes, and at a narrow window.
- [ ] Sign the Supabase CLI in to the account that has `koordo`, connect the project and turn on sending for `koordo.dev`.
- [ ] In Resend: the key `Koordo <project id>` has sending access to `koordo.dev` only.
- [ ] Sign up in Koordo with an address outside the Supabase team: the e-mail arrives and its link opens koordo.dev.
- [ ] Search `koordo.json`, `historia.json` and `resend.json` for `re_`: no key.
- [ ] Show the owner the diff and ask before committing.
