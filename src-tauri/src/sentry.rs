//! Sentry: wykrywanie w projekcie i odczyt nierozwiązanych błędów przez API.
//! Token czytamy tylko z plików użytkownika i wysyłamy tylko do sentry.io, nigdy do agenta ani na czat.

use crate::engine::{hidden, home, tr};
use serde::Serialize;
use serde_json::Value;
use std::io::Write;
use std::path::Path;
use std::process::Stdio;

const ENV_FILES: [&str; 4] = [".env.sentry-build-plugin", ".env.local", ".env.production.local", ".env"];

/// Pliki, po których poznajemy, że projekt używa Sentry (obok paczki `@sentry/*`).
const MARKERS: [&str; 8] = [
    "sentry.client.config.ts", "sentry.client.config.js", "sentry.server.config.ts", "sentry.server.config.js",
    "sentry.edge.config.ts", "sentry.edge.config.js", "sentry.properties", ".sentryclirc",
];

#[derive(Serialize, Debug, PartialEq)]
pub struct Setup {
    org: Option<String>,
    project: Option<String>,
}

/// `KLUCZ=wartość` z pliku `.env`: bez `export`, cudzysłowów i pustych wartości.
fn env_value(text: &str, key: &str) -> Option<String> {
    text.lines().find_map(|line| {
        let line = line.trim().trim_start_matches("export ").trim();
        let value = line.strip_prefix(key)?.trim_start().strip_prefix('=')?;
        let value = value.trim().trim_matches(['"', '\'']);
        (!value.is_empty()).then(|| value.to_string())
    })
}

fn from_files(folder: &Path, key: &str) -> Option<String> {
    let dir = place(folder);
    ENV_FILES.iter().find_map(|file| env_value(&std::fs::read_to_string(dir.join(file)).ok()?, key))
}

fn marked(dir: &Path) -> bool {
    std::fs::read_to_string(dir.join("package.json")).is_ok_and(|text| text.contains("\"@sentry/")) || MARKERS.iter().any(|f| dir.join(f).is_file())
}

/// Folder z Sentry: sam projekt albo jeden niżej (aplikacja bywa w podfolderze); bez tego sam projekt.
fn place(folder: &Path) -> std::path::PathBuf {
    if marked(folder) {
        return folder.to_path_buf();
    }
    let mut below: Vec<std::path::PathBuf> = std::fs::read_dir(folder).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    below.sort();
    // paczki w node_modules mają własne pliki, a te o projekcie nic nie mówią
    below.into_iter().find(|dir| !dir.ends_with("node_modules") && marked(dir)).unwrap_or_else(|| folder.to_path_buf())
}

/// Wartość po `klucz:` w pliku konfiguracji, w cudzysłowie (np. `org: "moja-firma"` w next.config).
fn quoted_after(text: &str, key: &str) -> Option<String> {
    let rest = text[text.find(key)? + key.len()..].trim_start();
    let quote = rest.chars().next().filter(|c| *c == '"' || *c == '\'')?;
    Some(rest[1..].split(quote).next()?.to_string()).filter(|v| !v.is_empty())
}

/// `*` zamiast projektu znaczy „wszystkie projekty organizacji”.
const ALL: &str = "*";

fn slug(value: Option<String>) -> Option<String> {
    if value.as_deref() == Some(ALL) {
        return value;
    }
    value.filter(|v| !v.is_empty() && v.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
}

/// Folder projektu → „organizacja/projekt” (kilka po przecinku) wybrane na karcie, obok koordo.json. Bez sekretów.
const CHOICES: &str = "sentry-projects.json";

/// „org/a,org/b” na pary; niepoprawne wpisy wypadają.
fn targets(value: &str) -> Vec<(String, String)> {
    value.split(',').filter_map(|one| {
        let (org, project) = one.split_once('/')?;
        Some((slug(Some(org.into()))?, slug(Some(project.into()))?))
    }).collect()
}

fn chosen(folder: &Path) -> Vec<(String, String)> {
    let all: Option<std::collections::HashMap<String, String>> = std::fs::read_to_string(CHOICES).ok().and_then(|text| serde_json::from_str(&text).ok());
    all.and_then(|all| all.get(&crate::worktree::key(folder)).map(|value| targets(value))).unwrap_or_default()
}

pub fn detect(folder: &Path) -> Option<Setup> {
    setup(folder, chosen(folder))
}

/// Projekt wybrany na karcie (`picked`) wystarcza, także zanim w kodzie pojawi się paczka Sentry.
fn setup(folder: &Path, picked: Vec<(String, String)>) -> Option<Setup> {
    let dir = place(folder);
    if !marked(&dir) && picked.is_empty() {
        return None;
    }
    let read = |file: &str| std::fs::read_to_string(dir.join(file)).unwrap_or_default();
    let next = ["next.config.ts", "next.config.js", "next.config.mjs"].iter().map(|f| read(f)).find(|t| t.contains("withSentryConfig")).unwrap_or_default();
    let (properties, rc) = (read("sentry.properties"), read(".sentryclirc"));
    let find = |env: &str, props: &str, next_key: &str| {
        slug(from_files(folder, env).or_else(|| env_value(&properties, props)).or_else(|| env_value(&rc, &env.to_lowercase().replace("sentry_", ""))).or_else(|| quoted_after(&next, next_key)))
    };
    let (mut org, mut project) = (find("SENTRY_ORG", "defaults.org", "org:"), find("SENTRY_PROJECT", "defaults.project", "project:"));
    // wybór z karty jest świadomy, więc wygrywa z plikami projektu (które często nie mówią nic, bo projekt bierze hosting)
    if let Some((first, _)) = picked.first() {
        org = Some(first.clone());
        project = Some(picked.iter().map(|(_, p)| p.as_str()).collect::<Vec<_>>().join(", "));
    }
    Some(Setup { org, project })
}

/// Token tylko do odczytu `SENTRY_READ_TOKEN` (osobny, żeby nie ruszać tokenu budowania `SENTRY_AUTH_TOKEN`,
/// który zwykle ma inne uprawnienia), potem token z logowania przez przeglądarkę, stary `~/.sentryclirc`, na końcu token budowania. Znaki, które rozbiłyby nagłówek, odrzucamy.
fn token(folder: &Path) -> Option<String> {
    let rc = std::fs::read_to_string(home(".sentryclirc")).ok().and_then(|text| env_value(&text, "token"));
    from_files(folder, "SENTRY_READ_TOKEN").or_else(cli_token).or(rc).or_else(|| from_files(folder, "SENTRY_AUTH_TOKEN")).filter(|t| t.chars().all(|c| c.is_ascii_alphanumeric() || "_-.".contains(c)))
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    /// numer błędu w Sentry, po nim bierzemy ślad stosu
    id: String,
    first_seen: String,
    title: String,
    culprit: String,
    count: String,
    user_count: u64,
    last_seen: String,
    permalink: String,
    level: String,
    /// z którego projektu pochodzi błąd (przydatne, gdy czytamy całą organizację)
    project: String,
}

fn parse(body: &str) -> Option<Vec<Issue>> {
    let list: Value = serde_json::from_str(body).ok()?;
    let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
    Some(list.as_array()?.iter().map(|i| Issue {
        id: text(&i["id"]), first_seen: text(&i["firstSeen"]),
        title: text(&i["title"]), culprit: text(&i["culprit"]), count: text(&i["count"]), user_count: i["userCount"].as_u64().unwrap_or(0),
        last_seen: text(&i["lastSeen"]), permalink: text(&i["permalink"]), level: text(&i["level"]), project: text(&i["project"]["slug"]),
    }).collect())
}

/// Zapytanie do API. Konta w USA i w UE mają osobne adresy, więc przy 404 albo pustej liście próbujemy drugiego
/// (organizacja z serwera UE na adresie USA daje pustą listę projektów zamiast błędu).
/// Nagłówek z tokenem idzie przez stdin, żeby nie było go widać na liście procesów.
fn get(token: &str, path: &str) -> Result<String, String> {
    let mut empty = None;
    for base in ["https://sentry.io", "https://de.sentry.io"] {
        let url = format!("{base}/api/0/{path}");
        let mut child = hidden("curl").args(["-s", "--max-time", "20", "-A", "Koordo", "-w", "\n%{http_code}", "-K", "-", &url])
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
        child.stdin.take().ok_or("curl")?.write_all(format!("header = \"Authorization: Bearer {token}\"\n").as_bytes()).map_err(|e| e.to_string())?;
        let out = String::from_utf8_lossy(&child.wait_with_output().map_err(|e| e.to_string())?.stdout).into_owned();
        let (body, status) = out.rsplit_once('\n').unwrap_or((&out, ""));
        match status.trim() {
            "200" if body.trim() == "[]" => empty = Some(body.to_string()),
            "200" => return Ok(body.to_string()),
            "401" | "403" => return Err(tr("The token was refused: it needs the event:read and project:read scopes, which a build token usually lacks. Sign in in the Sentry card (the pulse icon).", "Token został odrzucony: potrzebuje uprawnień event:read i project:read, których token do budowania zwykle nie ma. Zaloguj się w karcie Sentry (ikona pulsu).", "El token fue rechazado: necesita los permisos event:read y project:read, que un token de compilación no suele tener. Inicia sesión en la tarjeta de Sentry (el icono del pulso).").into()),
            "404" => continue,
            other => return Err(format!("Sentry: HTTP {other}")),
        }
    }
    if let Some(body) = empty {
        return Ok(body);
    }
    Err(tr("Sentry does not know this organization and project.", "Sentry nie zna tej organizacji i projektu.", "Sentry no conoce esta organización y este proyecto.").into())
}

/// Numer projektu z DSN (`https://klucz@o123.ingest.sentry.io/456` daje 456).
fn dsn_project(folder: &Path) -> Option<String> {
    let dsn = from_files(folder, "NEXT_PUBLIC_SENTRY_DSN").or_else(|| from_files(folder, "SENTRY_DSN"))?;
    Some(dsn.rsplit('/').next()?.to_string()).filter(|id| !id.is_empty() && id.chars().all(|c| c.is_ascii_digit()))
}

/// Gdy plik projektu nie podaje organizacji i projektu (bo biorą je ze zmiennych środowiska hostingu),
/// ustalamy je z listy projektów tokenu: ten z DSN, a bez DSN jedyny.
fn pick_project(list: &str, dsn_id: Option<&str>) -> Option<(String, String)> {
    let v: Value = serde_json::from_str(list).ok()?;
    let projects = v.as_array()?;
    let found = match dsn_id {
        Some(id) => projects.iter().find(|p| p["id"].as_str() == Some(id)),
        None => (projects.len() == 1).then(|| &projects[0]),
    }?;
    Some((slug(found["organization"]["slug"].as_str().map(String::from))?, slug(found["slug"].as_str().map(String::from))?))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    logged_in: bool,
    login_methods: Vec<String>,
    /// nazwa projektu w Sentry, gdy da się ją ustalić
    project: Option<String>,
    /// czemu token nie działa, gdy jakiś jest
    error: Option<String>,
    /// logowanie CLI (z niego korzystają agenci) nie pozwala zmienić statusu błędu
    read_only: bool,
}

// Metody dostępne na koncie. Lista nie mówi, którą wybrano przy ostatnim logowaniu.
fn login_methods(user: &Value) -> Vec<String> {
    let mut methods = Vec::new();
    if user["hasPasswordAuth"] == true {
        methods.push("password".to_owned());
    }
    if let Some(identities) = user["identities"].as_array() {
        for identity in identities {
            let provider = identity["provider"]["type"].as_str()
                .or_else(|| identity["provider"].as_str());
            let name = match provider {
                Some("github") => "GitHub",
                Some("google") => "Google",
                Some("gitlab") => "GitLab",
                Some("saml" | "saml2") => "SAML SSO",
                Some("openid" | "oidc") => "OpenID Connect",
                Some("microsoft" | "azure") => "Microsoft",
                _ => continue,
            };
            if !methods.iter().any(|m| m == name) {
                methods.push(name.to_owned());
            }
        }
    }
    methods
}

/// Uprawnienia z `GET /api/0/`; `None`, gdy odpowiedź ich nie podaje.
fn read_only(root: &str) -> Option<bool> {
    let v: Value = serde_json::from_str(root).ok()?;
    Some(!v["auth"]["scopes"].as_array()?.iter().any(|s| matches!(s.as_str(), Some("event:write" | "event:admin"))))
}

/// Czy mamy działający token i który to projekt. Bez tokenu nie pytamy sieci.
pub fn status(folder: &Path) -> Status {
    let Some(token) = token(folder) else { return Status { logged_in: false, login_methods: vec![], project: None, error: None, read_only: false } };
    match get(&token, "projects/") {
        Err(error) => Status { logged_in: false, login_methods: vec![], project: None, error: Some(error), read_only: false },
        Ok(list) => {
            let setup = detect(folder);
            let project = setup.as_ref().and_then(|s| s.project.clone()).or_else(|| pick_project(&list, dsn_project(folder).as_deref()).map(|(_, project)| project));
            let credentials = cli_token().and_then(|t| get(&t, "").ok().map(|body| (t, body)));
            let read_only = credentials.as_ref().and_then(|(_, body)| read_only(body)).unwrap_or(false);
            let login_methods = credentials.filter(|(t, _)| t == &token)
                .and_then(|(_, body)| serde_json::from_str::<Value>(&body).ok())
                .map(|root| login_methods(&root["user"])).unwrap_or_default();
            Status { logged_in: true, project, error: None, read_only, login_methods }
        }
    }
}

fn cli(args: &[&str], limit: u64) -> crate::check::Check {
    let npx = if cfg!(windows) { "npx.cmd" } else { "npx" };
    let mut all = vec!["--yes", "sentry"];
    all.extend(args);
    crate::check::run(Path::new("."), npx, &all, false, std::time::Duration::from_secs(limit))
}

/// E-mail z `whoami` CLI; `npx` dopisuje przed i po swoje komunikaty.
fn email(output: &str) -> Option<String> {
    let json = output.get(output.find('{')?..=output.rfind('}')?)?;
    serde_json::from_str::<Value>(json).ok()?["email"].as_str().map(String::from)
}

/// E-mail konta, na którym jesteśmy, a gdy się nie da, nazwy organizacji.
pub fn account(folder: &Path) -> Option<String> {
    // token wpisany w projekcie wygrywa z logowaniem CLI, więc e-mail z CLI mógłby być nie ten
    if from_files(folder, "SENTRY_READ_TOKEN").is_none() {
        // tylko jedno pole, bo `check::run` zostawia ostatnie 40 linii i pełna odpowiedź gubi początek
        if let Some(email) = email(&cli(&["auth", "whoami", "--json", "--fields", "email"], 90).output) {
            return Some(email);
        }
    }
    let list: Value = serde_json::from_str(&get(&token(folder)?, "organizations/").ok()?).ok()?;
    Some(list.as_array()?.iter().filter_map(|o| o["name"].as_str()).collect::<Vec<_>>().join(", ")).filter(|names| !names.is_empty())
}

// `npx` startuje kilka sekund, a token jest potrzebny przy każdym kliknięciu, więc trzymamy go w pamięci 10 minut
static CACHE: std::sync::Mutex<Option<(std::time::Instant, String)>> = std::sync::Mutex::new(None);

/// Inne konto: wylogowanie, zapomniany token i logowanie od nowa.
pub fn switch() -> Result<(), String> {
    cli(&["auth", "logout"], 60);
    if let Ok(mut cache) = CACHE.lock() {
        *cache = None;
    }
    login(false)
}

/// Token z logowania przez przeglądarkę (OAuth), który trzyma CLI Sentry.
fn cli_token() -> Option<String> {
    if let Some((at, token)) = CACHE.lock().ok()?.as_ref() {
        if at.elapsed() < std::time::Duration::from_secs(600) {
            return Some(token.clone());
        }
    }
    let out = cli(&["auth", "token"], 90);
    let token = out.ok.then(|| token_line(&out.output)).flatten()?;
    *CACHE.lock().ok()? = Some((std::time::Instant::now(), token.clone()));
    Some(token)
}

/// Token to jedyna linia bez spacji i dość długa; `npx` dopisuje do wyniku własne komunikaty („npm notice …”).
fn token_line(output: &str) -> Option<String> {
    output.lines().map(str::trim).find(|l| l.len() >= 20 && l.chars().all(|c| c.is_ascii_alphanumeric() || "_-.".contains(c))).map(String::from)
}

/// Logowanie przez przeglądarkę: CLI samo otwiera stronę z kodem i czeka na zgodę; hasła program nie widzi.
/// Odczyt i `event:write`, żeby koordynator mógł oznaczyć błąd jako rozwiązany; projektów i zespołów nie ruszamy.
/// `create`: dodatkowo `project:write`, tylko wtedy, gdy ktoś chce założyć projekt z karty (zwykłe logowanie go nie prosi).
pub fn login(create: bool) -> Result<(), String> {
    let scope = if create { "org:read,org:write,project:read,project:write,project:admin,team:read,member:read,event:read,event:write" } else { "org:read,project:read,team:read,member:read,event:read,event:write" };
    // `--force`: zastępuje dotychczasowe logowanie, więc stare uprawnienia nie zostają
    let result = cli(&["auth", "login", "--force", "--scope", scope], 300);
    if let Ok(mut cache) = CACHE.lock() {
        *cache = None;
    }
    result.ok.then_some(()).ok_or(result.output)
}

#[derive(Serialize)]
pub struct Choice {
    org: String,
    project: String,
    name: String,
    all: bool,
}

/// Projekty, które widzi zalogowane konto, do wyboru na karcie.
pub fn projects(folder: &Path) -> Result<Vec<Choice>, String> {
    let token = token(folder).ok_or_else(|| tr("Not signed in to Sentry. Sign in in the Sentry card (the pulse icon).", "Nie jesteś zalogowany do Sentry. Zaloguj się w karcie Sentry (ikona pulsu).", "No has iniciado sesión en Sentry. Hazlo en la tarjeta de Sentry (el icono del pulso).").to_string())?;
    let v: Value = serde_json::from_str(&get(&token, "projects/")?).map_err(|e| e.to_string())?;
    Ok(v.as_array().map(|list| list.iter().filter_map(|p| {
        let (org, project) = (slug(p["organization"]["slug"].as_str().map(String::from))?, slug(p["slug"].as_str().map(String::from))?);
        Some(Choice { name: p["name"].as_str().unwrap_or(&project).to_string(), org, project, all: false })
    }).collect::<Vec<_>>()).unwrap_or_default().into_iter().fold(Vec::new(), |mut all, c| {
        // przed pierwszym projektem organizacji dokładamy „wszystkie projekty tej organizacji”
        if !all.iter().any(|a: &Choice| a.org == c.org) {
            all.push(Choice { name: tr("All projects", "Wszystkie projekty", "Todos los proyectos").to_string(), org: c.org.clone(), project: ALL.into(), all: true });
        }
        all.push(c);
        all
    }))
}

/// Zapytanie POST do API (tworzenie); token idzie przez stdin jak w `get`, a treść to JSON z samych bezpiecznych znaków.
fn post(token: &str, path: &str, json: &str) -> Result<String, String> {
    send(token, "POST", path, json)
}

fn send(token: &str, method: &str, path: &str, json: &str) -> Result<String, String> {
    for base in ["https://sentry.io", "https://de.sentry.io"] {
        let url = format!("{base}/api/0/{path}");
        let mut child = hidden("curl").args(["-s", "--max-time", "30", "-A", "Koordo", "-X", method, "-w", "\n%{http_code}", "-K", "-", &url])
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
        let config = format!("header = \"Authorization: Bearer {token}\"\nheader = \"Content-Type: application/json\"\ndata = \"{}\"\n", json.replace('\\', "\\\\").replace('"', "\\\""));
        child.stdin.take().ok_or("curl")?.write_all(config.as_bytes()).map_err(|e| e.to_string())?;
        let out = String::from_utf8_lossy(&child.wait_with_output().map_err(|e| e.to_string())?.stdout).into_owned();
        let (body, status) = out.rsplit_once('\n').unwrap_or((&out, ""));
        match status.trim() {
            "200" | "201" => return Ok(body.to_string()),
            "403" if body.contains("for members") => return Err(tr("Your organization lets only admins create projects. Sign in again with project:write and project:admin permissions, or create the project in Sentry.", "Organizacja pozwala zakładać projekty tylko administratorom. Zaloguj się ponownie z uprawnieniami project:write i project:admin albo załóż projekt w Sentry.", "Tu organización solo deja crear proyectos a los administradores. Inicia sesión de nuevo con permisos project:write y project:admin, o crea el proyecto en Sentry.").into()),
            "403" => return Err(format!("Sentry (403): {}", body.trim().chars().take(300).collect::<String>())),
            "401" => return Err(tr("This sign-in cannot create projects (it needs the project:write scope). Sign in again with permission to create.", "To logowanie nie może zakładać projektów (brakuje uprawnienia project:write). Zaloguj się ponownie z prawem tworzenia.", "Esta sesión no puede crear proyectos (falta el permiso project:write). Inicia sesión de nuevo con permiso para crear.").into()),
            "409" => return Err(tr("A project with that name already exists.", "Projekt o takiej nazwie już istnieje.", "Ya existe un proyecto con ese nombre.").into()),
            "404" => continue,
            other => return Err(format!("Sentry: HTTP {other}")),
        }
    }
    Err(tr("Sentry does not know this organization.", "Sentry nie zna tej organizacji.", "Sentry no conoce esta organización.").into())
}

/// Nowy projekt „Browser JavaScript” w organizacji; od razu zostaje wybrany dla tego folderu.
/// Zwraca projekt razem z publicznym kluczem DSN (nie jest tajny), żeby koordynator mógł go od razu wpiąć w kod.
pub fn create(folder: &Path, org: &str, name: &str) -> Result<Value, String> {
    let org = slug(Some(org.into())).filter(|o| o != ALL).ok_or("org")?;
    // nazwa trafia do JSON-a, więc zostają tylko bezpieczne znaki
    let name: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || " -_.".contains(*c)).take(50).collect();
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err(tr("That is not a valid project name.", "To nie jest poprawna nazwa projektu.", "Ese no es un nombre de proyecto válido.").into());
    }
    let token = token(folder).ok_or_else(|| tr("Not signed in to Sentry.", "Nie jesteś zalogowany do Sentry.", "No has iniciado sesión en Sentry.").to_string())?;
    // endpoint organizacji: Sentry sam dokłada projekt do osobistego zespołu twórcy, więc nie wybieramy zespołu (ten z `teams/…` wymaga uprawnień zespołu)
    let made: Value = serde_json::from_str(&post(&token, &format!("organizations/{org}/projects/"), &format!("{{\"name\":\"{name}\",\"platform\":\"javascript\"}}"))?).map_err(|e| e.to_string())?;
    let project = slug(made["slug"].as_str().map(String::from)).ok_or("slug")?;
    choose(folder, &[format!("{org}/{project}")])?;
    let dsn = get(&token, &format!("projects/{org}/{project}/keys/")).ok().and_then(|k| serde_json::from_str::<Value>(&k).ok()).and_then(|k| k[0]["dsn"]["public"].as_str().map(String::from));
    Ok(serde_json::json!({ "name": name, "org": org, "project": project, "dsn": dsn }))
}

/// Klucz DSN wybranego projektu i to, czy któryś plik w projekcie go już zawiera (kod, `.env`, konfiguracja).
/// Klucz hostingu ustawiony tylko w panelu hostingu tu nie jest widoczny.
pub fn wired(folder: &Path) -> Result<Value, String> {
    let (org, project) = chosen(folder).into_iter().find(|(_, p)| p != ALL).ok_or("project")?;
    let token = token(folder).ok_or("token")?;
    let keys: Value = serde_json::from_str(&get(&token, &format!("projects/{org}/{project}/keys/"))?).map_err(|e| e.to_string())?;
    let dsn = keys[0]["dsn"]["public"].as_str().map(String::from);
    let Some(id) = dsn.as_deref().and_then(|d| d.strip_prefix("https://")).and_then(|d| d.split('@').next()).filter(|k| k.len() >= 16) else {
        return Ok(serde_json::json!({ "dsn": dsn, "wired": false }));
    };
    let mut left = 3000;
    let mut stack = vec![(place(folder), 0)];
    while let Some((dir, depth)) = stack.pop() {
        for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let (path, name) = (entry.path(), entry.file_name().to_string_lossy().into_owned());
            if path.is_dir() {
                if depth < 4 && !matches!(name.as_str(), "node_modules" | ".git" | ".next" | "dist" | "build" | "target" | ".vercel" | ".open-next" | ".wrangler") {
                    stack.push((path, depth + 1));
                }
            } else if entry.metadata().is_ok_and(|m| m.len() < 300_000) {
                left -= 1;
                if left == 0 {
                    return Ok(serde_json::json!({ "dsn": dsn, "wired": false }));
                }
                if std::fs::read_to_string(&path).is_ok_and(|text| text.contains(id)) {
                    return Ok(serde_json::json!({ "dsn": dsn, "wired": true }));
                }
            }
        }
    }
    Ok(serde_json::json!({ "dsn": dsn, "wired": false }))
}

/// Domeny wdrożonych stron projektu (Cloudflare, Vercel, Netlify, Railway), z których Sentry ma przyjmować błędy.
fn site_hosts(folder: &Path) -> Vec<String> {
    let urls = [crate::cloud::site(folder), crate::vercel::site(folder), crate::netlify::site(folder), crate::railway::site(folder)];
    let mut hosts: Vec<String> = urls.into_iter().flatten().filter_map(|url| host(&url)).collect();
    hosts.dedup();
    hosts
}

/// Sama domena z adresu; tylko bezpieczne znaki, bo trafia do JSON-a.
fn host(url: &str) -> Option<String> {
    let host = url.trim().trim_start_matches("https://").trim_start_matches("http://").split(['/', ':', '?']).next()?.to_lowercase();
    (host.contains('.') && host.chars().all(|c| c.is_ascii_alphanumeric() || ".-".contains(c))).then_some(host)
}

/// Lista dozwolonych domen po dopisaniu stron; `None`, gdy nic się nie zmienia.
/// Domyślne „wszystkie” (`*`) zastępujemy domenami stron; listy ustawionej przez kogoś tylko uzupełniamy.
fn merged(now: &[String], hosts: &[String]) -> Option<Vec<String>> {
    let open = now.is_empty() || now.iter().any(|d| d == "*");
    let mut next: Vec<String> = if open { vec![] } else { now.to_vec() };
    for host in hosts {
        // domena główna obejmuje też www i inne subdomeny; adresy typu projekt.vercel.app zostają dokładne
        let wild = format!("*.{host}");
        for d in std::iter::once(host.clone()).chain((host.matches('.').count() == 1).then_some(wild)) {
            if !next.contains(&d) {
                next.push(d);
            }
        }
    }
    (next.as_slice() != now && !next.is_empty()).then_some(next)
}

/// Projekt Sentry tego folderu (jeden, nie „wszystkie”).
fn one_project(folder: &Path) -> Option<(String, String)> {
    chosen(folder).into_iter().find(|(_, p)| p != ALL).or_else(|| {
        let setup = detect(folder)?;
        Some((setup.org?, setup.project.filter(|p| !p.contains([',', '*']))?))
    })
}

#[derive(Serialize)]
pub struct Domains {
    /// skąd Sentry przyjmuje teraz błędy z przeglądarki (`*` to wszędzie)
    allowed: Vec<String>,
    /// domeny wdrożonych stron projektu
    sites: Vec<String>,
}

/// Dozwolone domeny projektu w Sentry i domeny stron. Tylko odczyt.
pub fn domains(folder: &Path) -> Result<Domains, String> {
    let (org, project) = one_project(folder).ok_or("project")?;
    let token = token(folder).ok_or("token")?;
    let info: Value = serde_json::from_str(&get(&token, &format!("projects/{org}/{project}/"))?).map_err(|e| e.to_string())?;
    let allowed = info["allowedDomains"].as_array().map(|a| a.iter().filter_map(|d| d.as_str().map(String::from)).collect()).unwrap_or_default();
    Ok(Domains { allowed, sites: site_hosts(folder) })
}

/// Sentry przyjmuje błędy z przeglądarki tylko ze stron projektu, więc obcy z jawnym kluczem DSN nie zasypie go fałszywymi.
/// Wołane samo po wdrożeniu i z karty Sentry. Zmiana ustawień projektu wymaga logowania z `project:write`.
pub fn allow_sites(folder: &Path) -> Result<Vec<String>, String> {
    if detect(folder).is_none() {
        return Err("sentry".into());
    }
    let now = domains(folder)?;
    let Some(next) = merged(&now.allowed, &now.sites) else { return Ok(now.allowed) };
    let (org, project) = one_project(folder).ok_or("project")?;
    let token = token(folder).ok_or("token")?;
    let json = serde_json::json!({ "allowedDomains": next }).to_string();
    send(&token, "PUT", &format!("projects/{org}/{project}/"), &json).map_err(|e| {
        if e.contains("403") || e.contains("401") || e.contains("project:write") {
            tr("Changing the allowed domains needs the project:write permission. Sign in again with it.", "Zmiana dozwolonych domen wymaga uprawnienia project:write. Zaloguj się ponownie z tym uprawnieniem.", "Cambiar los dominios permitidos necesita el permiso project:write. Inicia sesión de nuevo con él.").to_string()
        } else {
            e
        }
    })?;
    Ok(next)
}

pub fn choose(folder: &Path, projects: &[String]) -> Result<(), String> {
    let value = projects.join(",");
    if projects.is_empty() || targets(&value).len() != projects.len() {
        return Err(tr("That is not a valid Sentry project.", "To nie jest poprawny projekt Sentry.", "Ese no es un proyecto de Sentry válido.").into());
    }
    let mut all: std::collections::HashMap<String, String> = std::fs::read_to_string(CHOICES).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    all.insert(crate::worktree::key(folder), value);
    std::fs::write(CHOICES, serde_json::to_string_pretty(&all).unwrap_or_default()).map_err(|e| e.to_string())
}

/// Nierozwiązane błędy z ostatnich 14 dni, od ostatnio widzianych.
/// None oznacza pominięcie projektu bez Sentry podczas sprawdzania w tle.
pub fn issues(folder: &Path, background: bool) -> Result<Option<Vec<Issue>>, String> {
    let Some(setup) = detect(folder) else {
        if background {
            return Ok(None);
        }
        return Err(tr("This project does not use Sentry.", "Ten projekt nie używa Sentry.", "Este proyecto no usa Sentry.").to_string());
    };
    let token = token(folder).ok_or_else(|| tr(
        "Not signed in to Sentry. Sign in in the Sentry card (the pulse icon).",
        "Nie jesteś zalogowany do Sentry. Zaloguj się w karcie Sentry (ikona pulsu).", "No has iniciado sesión en Sentry. Hazlo en la tarjeta de Sentry (el icono del pulso).",
    ).to_string())?;
    let mut wanted = chosen(folder);
    if wanted.is_empty() {
        wanted.push(match (setup.org, setup.project) {
            (Some(org), Some(project)) => (org, project),
            _ => pick_project(&get(&token, "projects/")?, dsn_project(folder).as_deref()).ok_or_else(|| tr(
            "I could not tell which Sentry project this is. Set SENTRY_ORG and SENTRY_PROJECT in .env.local.",
            "Nie wiem, który to projekt w Sentry. Ustaw SENTRY_ORG i SENTRY_PROJECT w .env.local.", "No pude saber qué proyecto de Sentry es. Define SENTRY_ORG y SENTRY_PROJECT en .env.local.",
        ).to_string())?,
        });
    }
    let query = "query=is%3Aunresolved&statsPeriod=14d&sort=date";
    let mut found = Vec::new();
    // ponytail: projekty pytane po kolei; przy kilkunastu naraz warto by to zrównoleglić
    for (org, project) in wanted {
        let body = if project == ALL {
            // wszystkie projekty organizacji naraz (`project=-1`)
            get(&token, &format!("organizations/{org}/issues/?{query}&project=-1&limit=25"))?
        } else {
            get(&token, &format!("projects/{org}/{project}/issues/?{query}&limit=10"))?
        };
        found.extend(parse(&body).ok_or_else(|| tr("Unexpected answer from Sentry.", "Nieoczekiwana odpowiedź Sentry.", "Respuesta inesperada de Sentry.").to_string())?);
    }
    // daty ISO porównują się jak napisy
    found.sort_by(|a, b| b.last_seen.cmp(&a.last_seen));
    found.truncate(25);
    Ok(Some(found))
}

/// Ostatnie zdarzenie błędu jako tekst: komunikat i ślad stosu, od miejsca, w którym poleciało.
fn stack(body: &str) -> String {
    let event: Value = serde_json::from_str(body).unwrap_or_default();
    let mut lines = Vec::new();
    for entry in event["entries"].as_array().into_iter().flatten().filter(|e| e["type"] == "exception") {
        for error in entry["data"]["values"].as_array().into_iter().flatten() {
            lines.push(format!("{}: {}", error["type"].as_str().unwrap_or("Error"), error["value"].as_str().unwrap_or_default()));
            // Sentry podaje ramki od najstarszej; z bibliotek nic nie naprawimy, więc bierzemy tylko kod aplikacji (gdy jakiś jest)
            let frames = error["stacktrace"]["frames"].as_array().cloned().unwrap_or_default();
            let own = frames.iter().any(|f| f["inApp"] == true);
            for f in frames.iter().rev().filter(|f| !own || f["inApp"] == true).take(15) {
                lines.push(format!("  at {} ({}:{})", f["function"].as_str().unwrap_or("?"), f["filename"].as_str().unwrap_or("?"), f["lineNo"].as_u64().unwrap_or(0)));
            }
        }
    }
    lines.join("\n").chars().take(4000).collect()
}

/// Ślad stosu jednego błędu, do zadania dla programisty.
pub fn trace(folder: &Path, id: &str) -> Result<String, String> {
    let org = chosen(folder).first().map(|(org, _)| org.clone()).or_else(|| detect(folder).and_then(|s| s.org));
    let (Some(org), Some(token)) = (org, token(folder)) else { return Ok(String::new()) };
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
        return Ok(String::new());
    }
    Ok(stack(&get(&token, &format!("organizations/{org}/issues/{id}/events/latest/"))?))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Prawdziwe konto: `KOORDO_FOLDER=… cargo test -- --ignored live_sentry_account --nocapture`
    #[test]
    #[ignore]
    fn live_sentry_account() {
        let name = account(Path::new(&std::env::var("KOORDO_FOLDER").unwrap()));
        assert!(name.as_deref().is_some_and(|n| n.contains('@')), "{name:?}");
    }

    #[test]
    fn knows_a_read_only_login() {
        assert_eq!(read_only(r#"{"auth":{"scopes":["event:read","org:read"]}}"#), Some(true));
        assert_eq!(read_only(r#"{"auth":{"scopes":["event:write"]}}"#), Some(false));
        assert_eq!(read_only(r#"{"version":"0"}"#), None);
    }

    /// Prawdziwe logowanie: wypisuje tylko, czy jest samo do odczytu.
    #[test]
    #[ignore]
    fn live_sentry_scopes() {
        let root = get(&cli_token().unwrap(), "").unwrap();
        let found = read_only(&root);
        println!("read_only: {found:?}");
        assert!(found.is_some());
    }

    /// Prawdziwe konto, tylko odczyt: `KOORDO_FOLDER=… cargo test -- --ignored live_sentry_domains --nocapture`
    #[test]
    #[ignore]
    fn live_sentry_domains() {
        let d = domains(Path::new(&std::env::var("KOORDO_FOLDER").unwrap())).unwrap();
        println!("dozwolone: {:?}, strony: {:?}", d.allowed, d.sites);
        assert!(!d.allowed.is_empty(), "Sentry nie zwróciło allowedDomains");
    }

    #[test]
    fn allows_only_the_sites() {
        let v = |list: &[&str]| list.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(host("https://koordo.dev/integrations"), Some("koordo.dev".into()));
        assert_eq!(host("http://localhost:3000"), None);
        // domyślne „wszędzie” zamienia się na strony; domena główna dostaje też subdomeny
        assert_eq!(merged(&v(&["*"]), &v(&["koordo.dev", "app.vercel.app"])), Some(v(&["koordo.dev", "*.koordo.dev", "app.vercel.app"])));
        // czyjąś listę tylko uzupełniamy, a gdy nic nie brakuje, nic nie wysyłamy
        assert_eq!(merged(&v(&["my.site"]), &v(&["koordo.dev"])), Some(v(&["my.site", "koordo.dev", "*.koordo.dev"])));
        assert_eq!(merged(&v(&["koordo.dev", "*.koordo.dev"]), &v(&["koordo.dev"])), None);
        // bez wdrożonej strony zostaje „wszędzie”
        assert_eq!(merged(&v(&["*"]), &[]), None);
    }

    #[test]
    fn reads_the_account_email() {
        assert_eq!(email("npm notice run x\n{\n  \"email\": \"a@b.pl\"\n}\nnpm notice").as_deref(), Some("a@b.pl"));
        assert_eq!(email("Not authenticated"), None);
    }

    #[test]
    fn reads_setup_from_the_project() {
        let dir = std::env::temp_dir().join(format!("koordo-sentry-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(detect(&dir), None);
        assert!(matches!(issues(&dir, true), Ok(None)));
        assert!(issues(&dir, false).is_err());
        assert_eq!(setup(&dir, targets("moja-firma/koordo")), Some(Setup { org: Some("moja-firma".into()), project: Some("koordo".into()) }), "wybrany na karcie, a w kodzie jeszcze nic");
        std::fs::write(dir.join("package.json"), r#"{"dependencies":{"@sentry/nextjs":"^9"}}"#).unwrap();
        assert_eq!(detect(&dir), Some(Setup { org: None, project: None }));
        // aplikacja w podfolderze też jest wykrywana
        let outer = dir.join("outer");
        std::fs::create_dir_all(outer.join("app")).unwrap();
        std::fs::write(outer.join("app/sentry.server.config.ts"), "").unwrap();
        assert_eq!(detect(&outer), Some(Setup { org: None, project: None }));
        std::fs::write(dir.join("next.config.ts"), "export default withSentryConfig(c, { org: \"moja-firma\", project: 'strona' });").unwrap();
        std::fs::write(dir.join(".env.local"), "export SENTRY_PROJECT=\"koncert\"\nSENTRY_AUTH_TOKEN=sntrys_abc\n").unwrap();
        assert_eq!(detect(&dir), Some(Setup { org: Some("moja-firma".into()), project: Some("koncert".into()) }));
        assert_eq!(from_files(&dir, "SENTRY_AUTH_TOKEN").as_deref(), Some("sntrys_abc"));
        assert_eq!(env_value("SENTRY_ORG=\n", "SENTRY_ORG"), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_several_chosen_projects() {
        assert_eq!(targets("o/web,o/api"), vec![("o".into(), "web".into()), ("o".into(), "api".into())]);
        assert_eq!(targets("o/*"), vec![("o".into(), "*".into())]);
        assert_eq!(targets("o/a b,zle"), vec![]);
    }

    /// Prawdziwe konto: `KOORDO_FOLDER=… cargo test -- --ignored live_sentry_trace --nocapture`
    #[test]
    #[ignore]
    fn live_sentry_trace() {
        let folder = std::env::var("KOORDO_FOLDER").unwrap();
        let found = issues(Path::new(&folder), false).unwrap().unwrap();
        let first = found.first().expect("brak błędów");
        assert!(!first.id.is_empty() && !first.first_seen.is_empty());
        println!("TRACE:{}", trace(Path::new(&folder), &first.id).unwrap());
    }

    #[test]
    fn reads_the_stack_of_app_frames() {
        let body = r#"{"entries":[{"type":"exception","data":{"values":[{"type":"TypeError","value":"x is undefined","stacktrace":{"frames":[{"function":"lib","filename":"node_modules/a.js","lineNo":1,"inApp":false},{"function":"outer","filename":"app/a.ts","lineNo":3,"inApp":true},{"function":"inner","filename":"app/b.ts","lineNo":9,"inApp":true}]}}]}}]}"#;
        assert_eq!(stack(body), "TypeError: x is undefined\n  at inner (app/b.ts:9)\n  at outer (app/a.ts:3)");
        assert_eq!(stack("{}"), "");
    }

    #[test]
    fn picks_the_token_line() {
        let out = "sntryu_0123456789abcdef0123456789abcdef\nnpm notice run npx\nnpm notice run sentry auth token\n";
        assert_eq!(token_line(out).as_deref(), Some("sntryu_0123456789abcdef0123456789abcdef"));
        assert_eq!(token_line("npm notice run npx\nError: Not authenticated.\n"), None);
    }

    #[test]
    fn parses_issues() {
        let body = r#"[{"title":"TypeError: x","culprit":"app/page.tsx","count":"12","userCount":3,"lastSeen":"2026-12-12T10:00:00Z","permalink":"https://o.sentry.io/issues/1/","level":"error","project":{"slug":"web"}}]"#;
        let issues = parse(body).unwrap();
        assert_eq!(issues[0].project, "web");
        assert_eq!((issues[0].title.as_str(), issues[0].user_count), ("TypeError: x", 3));
        assert_eq!(parse("{\"detail\":\"x\"}"), None);
    }

    #[test]
    fn picks_the_project() {
        let list = r#"[{"id":"1","slug":"inny","organization":{"slug":"firma"}},{"id":"456","slug":"koncert","organization":{"slug":"firma"}}]"#;
        assert_eq!(pick_project(list, Some("456")), Some(("firma".into(), "koncert".into())));
        assert_eq!(pick_project(list, None), None);
        assert_eq!(pick_project(r#"[{"id":"7","slug":"jedyny","organization":{"slug":"o"}}]"#, None), Some(("o".into(), "jedyny".into())));
        let dir = std::env::temp_dir().join(format!("koordo-dsn-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(".env.local"), "NEXT_PUBLIC_SENTRY_DSN=https://abc@o1.ingest.sentry.io/456\n").unwrap();
        assert_eq!(dsn_project(&dir).as_deref(), Some("456"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
