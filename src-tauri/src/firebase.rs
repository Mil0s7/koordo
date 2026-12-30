//! Firebase przez `firebase-tools` (pobierane przez npx). Konto i wybrany projekt pamięta samo CLI, a Koordo je tylko odczytuje, więc karta, terminal i serwer MCP widzą to samo.
use crate::{check, engine::{home, tr}, gcloud::valid, worktree::{owner, slug}};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::time::Duration;

const CONFIG: &str = "firebase.json";
const RC: &str = ".firebaserc";

/// Folder z plikami Firebase: rozmowa w osobnej kopii może ich nie mieć, gdy projekt nie trzyma ich w gicie.
pub fn root(folder: &Path) -> Option<&Path> {
    [folder, owner(folder)].into_iter().find(|dir| [CONFIG, RC].iter().any(|file| dir.join(file).is_file()))
}

fn json_file(path: &Path) -> Value {
    std::fs::read_to_string(path).ok().and_then(|text| serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()).unwrap_or_default()
}

/// Ustawienia CLI. Są w nich też tokeny, więc dalej idą tylko e-mail i wybrane projekty.
fn store() -> Value {
    let config = std::env::var_os("XDG_CONFIG_HOME").filter(|dir| !dir.is_empty()).map_or_else(|| home(".config"), PathBuf::from);
    json_file(&config.join("configstore/firebase-tools.json"))
}

/// Ta sama kolejność co w CLI: wybór z `firebase use` dla folderu lub nadrzędnego, potem jedyny wpis z `.firebaserc` albo `default`.
fn project_in(rc: &Value, active: &Value, folder: &Path) -> Option<String> {
    let aliases = rc["projects"].as_object();
    let alias = |name: &str| aliases.and_then(|all| all.get(name)).and_then(Value::as_str);
    let chosen = folder.ancestors().find_map(|dir| active.as_object()?.iter().find(|(path, _)| Path::new(path) == dir)?.1.as_str());
    let id = match (chosen, aliases) {
        (Some(name), _) => Some(alias(name).unwrap_or(name)),
        (None, Some(all)) if all.len() == 1 => all.values().next().and_then(Value::as_str),
        _ => alias("default"),
    };
    id.filter(|id| valid(id)).map(String::from)
}

pub fn linked(folder: &Path) -> Option<String> {
    let dir = root(folder)?;
    project_in(&json_file(&dir.join(RC)), &store()["activeProjects"], dir)
}

const NPX: &str = if cfg!(windows) { "npx.cmd" } else { "npx" };
const CLI: &str = "firebase-tools@latest";

fn cli(dir: &Path, args: &[&str], limit: u64) -> Result<(), String> {
    let result = check::run(dir, NPX, &[&["--yes", CLI], args].concat(), false, Duration::from_secs(limit));
    result.ok.then_some(()).ok_or(result.output)
}

/// Same pliki, bez uruchamiania CLI, więc odpowiada od razu.
#[tauri::command(async)]
pub fn firebase_status(folder: PathBuf) -> Value {
    let account = store()["user"]["email"].as_str().map(String::from);
    let project = linked(&folder);
    json!({ "loggedIn": account.is_some(), "connected": account.is_some() && project.is_some(), "account": account, "project": project })
}

pub const SITE: &str = "https://accounts.google.com/";

/// Po odmowie na stronie Google CLI przechodzi na kod wpisywany w terminalu, którego karta nie ma, więc to po prostu przerwane logowanie.
fn login_error(log: String) -> String {
    if !log.contains("session ID") {
        return log;
    }
    tr("Sign-in was interrupted. You can try again.", "Logowanie zostało przerwane. Możesz spróbować ponownie.", "El inicio de sesión se interrumpió. Puedes intentarlo de nuevo.").into()
}

/// CLI samo otwiera przeglądarkę, a my pamiętamy adres dla „Otwórz ponownie”. `--reauth` pomija pytania o statystyki i Gemini, na które nie ma tu jak odpowiedzieć, i pozwala zmienić konto.
#[tauri::command(async)]
pub fn firebase_login() -> Result<(), String> {
    check::sign_in(&home(""), NPX, &["--yes", CLI, "login", "--reauth", "--interactive"], false, SITE, |_| {}).map_err(login_error)
}

fn projects_of(reply: &Value) -> Option<Vec<Value>> {
    Some(reply["result"].as_array()?.iter().filter_map(|p| {
        let id = p["projectId"].as_str().filter(|id| valid(id))?;
        Some(json!({ "id": id, "name": p["displayName"].as_str().unwrap_or(id) }))
    }).collect())
}

#[tauri::command(async)]
pub fn firebase_projects() -> Result<Vec<Value>, String> {
    check::run_json(&home(""), NPX, &["--yes", CLI, "projects:list", "--json"], Duration::from_secs(90)).as_ref().and_then(projects_of).ok_or_else(|| tr(
        "Could not load Firebase projects. Check the connection or sign in again.",
        "Nie udało się wczytać projektów Firebase. Sprawdź połączenie albo zaloguj się ponownie.",
        "No se pudieron cargar los proyectos de Firebase. Comprueba la conexión o inicia sesión de nuevo.",
    ).into())
}

/// Bez `firebase.json` polecenie `firebase use` odmawia, więc projekt trafia do `.firebaserc`, skąd czyta go też CLI.
fn write_rc(dir: &Path, id: &str) -> Result<(), String> {
    let path = dir.join(RC);
    let mut rc = json!({});
    if path.is_file() {
        rc = json_file(&path);
        // pliku, którego nie rozumiemy, nie nadpisujemy
        if !rc.is_object() || !(rc["projects"].is_null() || rc["projects"].is_object()) {
            return Err(tr("The .firebaserc file is not valid. Fix it and try again.", "Plik .firebaserc jest nieprawidłowy. Popraw go i spróbuj ponownie.", "El archivo .firebaserc no es válido. Corrígelo e inténtalo de nuevo.").into());
        }
    }
    rc["projects"]["default"] = json!(id);
    std::fs::write(path, format!("{rc:#}\n")).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn firebase_select(folder: PathBuf, project: String) -> Result<(), String> {
    if !valid(&project) {
        return Err("Invalid Firebase project ID".into());
    }
    // wybór w głównym folderze obejmuje też kopie rozmów, bo leżą w środku
    match [owner(&folder), folder.as_path()].into_iter().find(|dir| dir.join(CONFIG).is_file()) {
        Some(dir) => cli(dir, &["use", &project], 90)?,
        None => write_rc(root(&folder).unwrap_or(owner(&folder)), &project)?,
    }
    if linked(&folder).as_deref() != Some(project.as_str()) {
        return Err(tr(
            "Firebase still uses another project here, chosen earlier with “firebase use” in this or a parent folder.",
            "Firebase nadal używa tu innego projektu, wybranego wcześniej przez „firebase use” w tym lub nadrzędnym folderze.",
            "Firebase sigue usando aquí otro proyecto, elegido antes con «firebase use» en esta carpeta o en una superior.",
        ).into());
    }
    Ok(())
}

/// Nazwa w Google: litery bez ogonków, cyfry, spacje i myślniki, od 4 do 30 znaków; krótszą zastępuje ID.
fn display_name(name: &str, id: &str) -> String {
    let plain: String = name.chars().map(|c| match c {
        c if c.is_ascii_alphanumeric() || c == '-' => c,
        c => match slug(&c.to_string()).chars().collect::<Vec<_>>()[..] {
            [letter] if c.is_uppercase() => letter.to_ascii_uppercase(),
            [letter] => letter,
            _ => ' ',
        },
    }).collect();
    let short: String = plain.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(30).collect();
    if short.trim().len() < 4 { id.into() } else { short.trim().into() }
}

/// ID musi być jedyne na całym świecie, stąd losowa końcówka.
fn project_id(name: &str, random: u64) -> String {
    let base = slug(name);
    let base = if base.starts_with(|c: char| c.is_ascii_lowercase()) { base } else { format!("p-{base}") };
    let base: String = base.chars().take(24).collect();
    format!("{}-{:05x}", base.trim_end_matches('-'), random & 0xf_ffff)
}

/// CLI odsyła po powód do swojego dziennika, więc szukamy go tam.
fn create_error(output: &str, log: &str) -> String {
    let all = format!("{output}\n{log}");
    if all.to_lowercase().contains("terms of service") {
        return tr(
            "Google first needs you to accept the terms of service. Open the Firebase console, accept them and click “Create” again.",
            "Google wymaga najpierw akceptacji regulaminu. Otwórz konsolę Firebase, zaakceptuj go i kliknij „Utwórz” jeszcze raz.",
            "Google pide aceptar antes las condiciones del servicio. Abre la consola de Firebase, acéptalas y pulsa «Crear» otra vez.",
        ).into();
    }
    if all.contains("RESOURCE_EXHAUSTED") || all.contains("project quota") {
        return tr(
            "This Google account has reached its project limit. Delete an unused project in the console or use an existing one.",
            "To konto Google osiągnęło limit projektów. Usuń nieużywany projekt w konsoli albo użyj istniejącego.",
            "Esta cuenta de Google alcanzó su límite de proyectos. Elimina uno que no uses en la consola o elige uno existente.",
        ).into();
    }
    output.trim().into()
}

/// Projekt założony w Google, do którego nie udało się dodać Firebase (nazwa, ID): ponowna próba go kończy, zamiast zakładać następny.
static HALF: std::sync::Mutex<Option<(String, String)>> = std::sync::Mutex::new(None);

#[tauri::command(async)]
pub fn firebase_create(folder: PathBuf, name: String) -> Result<Value, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Empty project name".into());
    }
    let mut half = HALF.lock().map_err(|e| e.to_string())?;
    let random = getrandom::u64().map_err(|e| e.to_string())?;
    let started = half.as_ref().filter(|(old, _)| old == name).map(|(_, id)| id.clone());
    let id = started.clone().unwrap_or_else(|| project_id(name, random));
    let title = display_name(name, &id);
    // własny folder, bo CLI zapisuje dziennik tam, gdzie działa
    let dir = std::env::temp_dir().join(format!("koordo-firebase-{random:x}"));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let done = match started {
        Some(_) => cli(&dir, &["projects:addfirebase", &id], 240),
        None => cli(&dir, &["projects:create", &id, "--display-name", &title], 240),
    };
    let log = std::fs::read_to_string(dir.join("firebase-debug.log")).unwrap_or_default();
    let _ = std::fs::remove_dir_all(&dir);
    if let Err(output) = done {
        if output.contains("Failed to add Firebase") {
            *half = Some((name.into(), id));
        }
        return Err(create_error(&output, &log));
    }
    *half = None;
    drop(half);
    firebase_select(folder, id.clone())?;
    Ok(json!({ "id": id, "name": title }))
}

const RULES: &str = "firestore.rules";

/// Reguły wskazane w `firebase.json`. Plik pisze agent, więc ścieżka nie może wyjść poza projekt.
fn rules_file(folder: &Path) -> Option<PathBuf> {
    let dir = root(folder)?;
    let config = json_file(&dir.join(CONFIG));
    let rules = Path::new(config["firestore"]["rules"].as_str()?);
    let inside = rules.components().all(|part| matches!(part, std::path::Component::Normal(_) | std::path::Component::CurDir));
    Some(dir.join(rules)).filter(|path| inside && path.is_file())
}

fn listed(project: &str, command: &[&str]) -> Result<Vec<Value>, String> {
    check::run_json(&home(""), NPX, &[&["--yes", CLI], command, &["--json", "--project", project]].concat(), Duration::from_secs(90))
        .and_then(|reply| reply["result"].as_array().cloned())
        .ok_or_else(|| tr("Could not check the Firebase project.", "Nie udało się sprawdzić projektu Firebase.", "No se pudo comprobar el proyecto de Firebase.").into())
}

/// Region bazy `(default)`, bo z niej korzystają aplikacje.
fn database(all: &[Value]) -> Option<&str> {
    all.iter().find(|db| db["name"].as_str().is_some_and(|name| name.ends_with("/(default)")))?["locationId"].as_str()
}

/// Co w projekcie już jest. Włączenia logowania Google CLI nie potrafi odczytać.
#[tauri::command(async)]
pub fn firebase_setup(folder: PathBuf) -> Result<Value, String> {
    let project = linked(&folder).ok_or("No Firebase project")?;
    let (apps, databases) = std::thread::scope(|s| {
        let databases = s.spawn(|| listed(&project, &["firestore:databases:list"]));
        (listed(&project, &["apps:list", "WEB"]), databases.join())
    });
    let (apps, databases) = (apps?, databases.map_err(|_| "Check failed")??);
    let app = apps.first().map(|app| app["displayName"].as_str().or(app["appId"].as_str()).unwrap_or_default());
    Ok(json!({ "app": app, "database": database(&databases), "rules": rules_file(&folder).is_some() }))
}

/// Wdraża z własnego, tymczasowego folderu tylko to, co podano, więc nie uruchomi poleceń dopisanych w `firebase.json` projektu.
fn deploy(project: &str, only: &str, files: &[(&str, String)]) -> Result<(), String> {
    let random = getrandom::u64().map_err(|e| e.to_string())?;
    let dir = std::env::temp_dir().join(format!("koordo-firebase-{random:x}"));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let done = files.iter().try_for_each(|(name, text)| std::fs::write(dir.join(name), text).map_err(|e| e.to_string()))
        .and_then(|()| cli(&dir, &["deploy", "--only", only, "--project", project, "--non-interactive"], 600));
    let _ = std::fs::remove_dir_all(&dir);
    done
}

/// Jeden krok z karty, zawsze po kliknięciu użytkownika.
#[tauri::command(async)]
pub fn firebase_prepare(folder: PathBuf, step: String, location: Option<String>) -> Result<(), String> {
    let project = linked(&folder).ok_or("No Firebase project")?;
    let title = display_name(&owner(&folder).file_name().unwrap_or_default().to_string_lossy(), &project);
    match step.as_str() {
        "app" => cli(&home(""), &["apps:create", "WEB", &title, "--project", &project, "--non-interactive"], 240),
        // przez indeksy, bo to włącza też API Firestore i nie rusza reguł
        "database" => {
            let location = location.filter(|l| !l.is_empty() && l.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')).ok_or("Invalid region")?;
            deploy(&project, "firestore:indexes", &[
                (CONFIG, json!({ "firestore": { "database": "(default)", "location": location, "indexes": "indexes.json" } }).to_string()),
                ("indexes.json", json!({ "indexes": [], "fieldOverrides": [] }).to_string()),
            ])
        }
        "google" => {
            let email = store()["user"]["email"].as_str().map(String::from).ok_or("Not signed in")?;
            deploy(&project, "auth", &[(CONFIG, json!({ "auth": { "providers": { "googleSignIn": { "oAuthBrandDisplayName": title, "supportEmail": email } } } }).to_string())])
        }
        "rules" => {
            let rules = std::fs::read_to_string(rules_file(&folder).ok_or("No rules file")?).map_err(|e| e.to_string())?;
            // bez bazy CLI założyłoby ją samo w USA, a regionu nie da się zmienić
            if database(&listed(&project, &["firestore:databases:list"])?).is_none() {
                return Err(tr("Create the database first.", "Najpierw utwórz bazę danych.", "Primero crea la base de datos.").into());
            }
            deploy(&project, "firestore:rules", &[(CONFIG, json!({ "firestore": { "rules": RULES } }).to_string()), (RULES, rules)])
        }
        _ => Err("Unknown step".into()),
    }
}

#[test]
fn rules_come_only_from_inside_the_project() {
    let dir = std::env::temp_dir().join(format!("koordo-firebase-rules-{}", std::process::id()));
    std::fs::create_dir_all(dir.join("app")).unwrap();
    std::fs::write(dir.join("secret"), "x").unwrap();
    std::fs::write(dir.join("app/my.rules"), "x").unwrap();
    let with = |rules: &str| {
        std::fs::write(dir.join("app").join(CONFIG), json!({ "firestore": { "rules": rules } }).to_string()).unwrap();
        rules_file(&dir.join("app")).is_some()
    };
    assert!(with("my.rules") && with("./my.rules"));
    assert!(!with("../secret") && !with(&dir.join("secret").to_string_lossy()) && !with("missing.rules"));
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn finds_the_default_database() {
    let all = [json!({ "name": "projects/x/databases/logs", "locationId": "nam5" }), json!({ "name": "projects/x/databases/(default)", "locationId": "eur3" })];
    assert_eq!(database(&all), Some("eur3"));
    assert_eq!(database(&all[..1]), None);
}

#[test]
fn a_new_project_gets_a_valid_id_and_name() {
    for name in ["Sklep z Łódki", "3D", "a", "Ściśle tajny projekt o bardzo długiej nazwie", "日本", "x\" & calc %PATH%"] {
        let id = project_id(name, u64::MAX);
        let title = display_name(name, &id);
        assert!(valid(&id), "{id}");
        assert!((4..=30).contains(&title.len()) && title.chars().all(|c| c.is_ascii_alphanumeric() || " -".contains(c)), "{title}");
    }
    assert_eq!(project_id("Sklep z Łódki", 0xabcde), "sklep-z-lodki-abcde");
    assert_eq!(display_name("Sklep z Łódki", "x"), "Sklep z Lodki");
}

#[test]
fn a_failed_project_says_what_to_do() {
    let failed = "Error: Failed to create project. See firebase-debug.log for more info.";
    let plain = create_error(failed, "");
    assert_eq!(plain, failed);
    let terms = create_error(failed, r#"{"error":{"code":403,"message":"Callers must accept Terms of Service"}}"#);
    let quota = create_error(failed, r#"{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}"#);
    assert!(terms != plain && quota != plain && terms != quota);
}

#[test]
fn picks_the_same_project_as_the_cli() {
    let base = std::env::temp_dir().join("koordo-firebase-pick");
    let chat = base.join(".koordo/chats/2");
    let key = base.to_string_lossy().into_owned();
    let two = json!({ "projects": { "default": "shop-prod", "staging": "shop-staging" } });
    let pick = |rc: &Value, active: Value| project_in(rc, &active, &chat);
    assert_eq!(pick(&two, Value::Null).as_deref(), Some("shop-prod"));
    assert_eq!(pick(&two, json!({ &key: "staging" })).as_deref(), Some("shop-staging"));
    assert_eq!(pick(&two, json!({ &key: "other-project" })).as_deref(), Some("other-project"));
    assert_eq!(pick(&json!({ "projects": { "staging": "shop-staging" } }), Value::Null).as_deref(), Some("shop-staging"));
    assert_eq!(pick(&Value::Null, Value::Null), None);
    // ID trafia do wiersza poleceń i do instrukcji agenta
    assert_eq!(pick(&json!({ "projects": { "default": "x & calc" } }), Value::Null), None);
}

#[test]
fn saving_a_project_keeps_the_rest_of_firebaserc() {
    let dir = std::env::temp_dir().join(format!("koordo-firebase-rc-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    assert!(root(&dir).is_none());
    write_rc(&dir, "shop-prod").unwrap();
    assert_eq!(root(&dir), Some(dir.as_path()));
    std::fs::write(dir.join(RC), r#"{"projects":{"staging":"shop-staging"},"targets":{"a":1}}"#).unwrap();
    write_rc(&dir, "shop-prod").unwrap();
    assert_eq!(json_file(&dir.join(RC)), json!({ "projects": { "default": "shop-prod", "staging": "shop-staging" }, "targets": { "a": 1 } }));
    std::fs::write(dir.join(RC), "{ broken").unwrap();
    assert!(write_rc(&dir, "shop-prod").is_err());
    assert_eq!(std::fs::read_to_string(dir.join(RC)).unwrap(), "{ broken");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_refused_sign_in_does_not_show_terminal_instructions() {
    let refused = login_error("Waiting for authentication...\n1. Take note of your session ID:\n   A88BB\nEnter authorization code:".into());
    assert!(!refused.contains("A88BB") && !refused.is_empty());
    assert_eq!(login_error("npm error network".into()), "npm error network");
}

#[test]
fn reads_projects_from_the_cli_reply() {
    let reply = json!({ "status": "success", "result": [{ "projectId": "shop-prod", "displayName": "Shop" }, { "projectId": "shop-test" }, { "projectId": "--bad" }] });
    assert_eq!(projects_of(&reply).unwrap(), [json!({ "id": "shop-prod", "name": "Shop" }), json!({ "id": "shop-test", "name": "shop-test" })]);
    assert!(projects_of(&json!({ "status": "error", "error": "x" })).is_none());
}
