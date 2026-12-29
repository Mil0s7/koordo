//! Logowanie przez GitHub i Google w Supabase: Client Secret z karty trafia prosto do ustawień projektu. Nie widzi go agent, log ani dysk.

use crate::engine::tr;
use crate::oauth::{account_query, random, receive, reply};
use crate::smtp::{Call, Failure, config_path, curl, filled, is_id, supabase};
use serde::Serialize;
use serde_json::{Value, json};
use std::io::Write;
use std::net::TcpListener;
use std::path::Path;
use std::time::{Duration, Instant, SystemTime};
use std::sync::atomic::{AtomicU32, Ordering};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Login {
    enabled: bool,
    client_id: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    project: String,
    callback: String,
    site: Option<String>,
    /// projekt Google Cloud wybrany na karcie, żeby strona Google otworzyła się od razu w nim
    google_project: Option<String>,
    github: Login,
    google: Login,
    gitlab: Login,
    discord: Login,
}

fn login(config: &Value, provider: &str) -> Login {
    Login { enabled: config[format!("external_{provider}_enabled")] == true, client_id: filled(&config[format!("external_{provider}_client_id")]) }
}

// ponytail: adres domyślny; własna domena Supabase (płatny dodatek) ma inny, odczyt z /custom-hostname, gdy ktoś jej użyje
fn callback(id: &str) -> String {
    format!("https://{id}.supabase.co/auth/v1/callback")
}

/// Tylko wybrane pola: odpowiedź Supabase zawiera też sekrety.
fn summary(id: &str, name: &str, google_project: Option<String>, config: &Value) -> Status {
    Status {
        project: name.into(),
        callback: callback(id),
        site: filled(&config["site_url"]),
        google_project,
        github: login(config, "github"),
        google: login(config, "google"),
        gitlab: login(config, "gitlab"),
        discord: login(config, "discord"),
    }
}

/// `None`: projekt niepołączony albo system, na którym nie umiemy odczytać logowania Supabase.
pub fn status(folder: &Path) -> Result<Option<Status>, String> {
    let Some(project) = crate::supabase::linked(folder).filter(|p| is_id(&p.id)) else { return Ok(None) };
    let Some(token) = crate::supabase::token() else { return Ok(None) };
    let config = supabase(&token)("GET", &config_path(&project.id), None).map_err(Failure::text)?;
    Ok(Some(summary(&project.id, &project.name, crate::gcloud::linked(folder), &config)))
}

fn good_client(provider: &str, client: &str) -> bool {
    match provider {
        "github" => !client.is_empty() && client.chars().all(|c| c.is_ascii_alphanumeric() || c == '.') && !client.ends_with(".com"),
        "gitlab" => !client.is_empty() && client.chars().all(|c| c.is_ascii_alphanumeric()),
        "discord" => !client.is_empty() && client.chars().all(|c| c.is_ascii_digit()),
        // Google pozwala na kilka po przecinku (strona, Android, iOS)
        _ => client.split(',').all(|id| {
            id.trim().strip_suffix(".apps.googleusercontent.com").is_some_and(|start| !start.is_empty() && start.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
        }),
    }
}

/// `seen`: Client ID, na którego zastąpienie zgodził się użytkownik.
fn enable_with(supabase: Call, project: &str, provider: &str, client: &str, secret: &str, seen: Option<&str>) -> Result<(), String> {
    if !["github", "google", "gitlab", "discord"].contains(&provider) {
        return Err("provider".into());
    }
    let (client, secret) = (client.trim(), secret.trim());
    if !good_client(provider, client) {
        return Err(tr("This is not a Client ID. Copy it again.", "To nie jest Client ID. Skopiuj go jeszcze raz.", "Esto no es un Client ID. Cópialo de nuevo.").into());
    }
    if secret.is_empty() || !secret.chars().all(|c| c.is_ascii_graphic()) || secret == client {
        return Err(tr("This is not a Client Secret. Copy it again.", "To nie jest Client Secret. Skopiuj go jeszcze raz.", "Esto no es un Client Secret. Cópialo de nuevo.").into());
    }
    let path = config_path(project);
    let config = supabase("GET", &path, None).map_err(Failure::text)?;
    if login(&config, provider).client_id.as_deref() != seen {
        return Err(tr("These settings in Supabase have changed. Check them again.", "Te ustawienia w Supabase się zmieniły. Sprawdź je jeszcze raz.", "Esta configuración de Supabase ha cambiado. Revísala de nuevo.").into());
    }
    let change = json!({
        format!("external_{provider}_enabled"): true,
        format!("external_{provider}_client_id"): client,
        format!("external_{provider}_secret"): secret,
    });
    supabase("PATCH", &path, Some(&change)).map(drop).map_err(|failure| failure.text().replace(secret, "…"))
}

pub fn enable(folder: &Path, provider: &str, client: &str, secret: &str, seen: Option<&str>) -> Result<(), String> {
    let project = crate::supabase::linked(folder).filter(|p| is_id(&p.id)).ok_or("Supabase")?;
    let token = crate::supabase::token().ok_or_else(|| tr("Sign in to Supabase first.", "Najpierw zaloguj się do Supabase.", "Primero inicia sesión en Supabase."))?;
    enable_with(&supabase(&token), &project.id, provider, client, secret, seen)
}

// kolejna próba albo zamknięta karta kończą czekanie na poprzednią
static ATTEMPT: AtomicU32 = AtomicU32::new(0);

pub fn cancel() {
    ATTEMPT.fetch_add(1, Ordering::SeqCst);
}

/// Opis aplikacji dla GitHuba: tylko logowanie i odczyt adresu e-mail, bez dostępu do kodu.
fn manifest(status: &Status, back: &str) -> Value {
    let home = status.site.clone().unwrap_or_else(|| status.callback.trim_end_matches("/auth/v1/callback").into());
    json!({
        "name": status.project.chars().take(34).collect::<String>(),
        "url": home,
        "hook_attributes": { "url": home, "active": false },
        "redirect_url": back,
        "callback_urls": [status.callback],
        // prywatna wpuściłaby tylko właściciela
        "public": true,
        "default_permissions": { "emails": "read" },
    })
}

/// GitHub przyjmuje opis tylko formularzem, więc przeglądarka dostaje stronę, która sama go wysyła.
fn form(manifest: &Value) -> String {
    let value = manifest.to_string().replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;").replace('>', "&gt;");
    format!(r#"<!doctype html><meta charset="utf-8"><title>Koordo</title><form method="post" action="https://github.com/settings/apps/new"><input type="hidden" name="manifest" value="{value}"><button>GitHub</button></form><script>document.forms[0].submit()</script>"#)
}

fn code(query: &str) -> Option<&str> {
    query.split('&').find_map(|pair| pair.strip_prefix("code=")).filter(|code| is_id(code))
}

/// Zakłada aplikację na GitHubie i włącza ją w Supabase. Użytkownik zatwierdza ją jednym przyciskiem w przeglądarce.
pub fn github(folder: &Path, seen: Option<&str>) -> Result<(), String> {
    let attempt = ATTEMPT.fetch_add(1, Ordering::SeqCst) + 1;
    let cancelled = || ATTEMPT.load(Ordering::SeqCst) != attempt;
    // projekt z chwili kliknięcia, nawet gdyby w trakcie zmienił się na karcie
    let project = crate::supabase::linked(folder).filter(|p| is_id(&p.id)).ok_or("Supabase")?;
    let now = status(folder)?.ok_or("Supabase")?;
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    // losowa ścieżka, żeby inna strona nie podrzuciła własnej odpowiedzi
    let path = format!("/github/{}", random()?);
    let address = format!("http://127.0.0.1:{}{path}", listener.local_addr().map_err(|e| e.to_string())?.port());
    let page = form(&manifest(&now, &address));
    crate::commands::files::browse(address)?;
    let (stream, query) = loop {
        let start = format!("GET {path} ");
        // `None` to prośba o stronę z formularzem, także po odświeżeniu
        let Some((mut stream, query)) = receive(&listener, cancelled, |line| if line.starts_with(&start) { Some(None) } else { account_query(line, &path).map(Some) }) else {
            return Err(tr("GitHub did not reply. Try again.", "GitHub nie odpowiedział. Spróbuj ponownie.", "GitHub no respondió. Inténtalo de nuevo.").into());
        };
        match query {
            Some(query) => break (stream, query),
            None => { let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{page}"); }
        }
    };
    let result = finish(&query, &|url| curl("", "POST", url, None), &|client, secret| {
        let token = crate::supabase::token().ok_or("Supabase")?;
        enable_with(&supabase(&token), &project.id, "github", client, secret, seen)
    });
    reply(stream, if result.is_ok() {
        tr("Sign-in with GitHub is on. You can return to Koordo.", "Logowanie przez GitHub jest włączone. Możesz wrócić do Koordo.", "El acceso con GitHub está activado. Puedes volver a Koordo.")
    } else {
        tr("Something went wrong. Return to Koordo to see the details.", "Coś poszło nie tak. Szczegóły są w Koordo.", "Algo salió mal. Vuelve a Koordo para ver los detalles.")
    });
    result
}

/// Klucze z pliku, który daje Google („Download JSON”). `None`: plik jeszcze się pobiera albo jest czymś innym.
fn google_keys(text: &str, callback: &str) -> Option<Result<(String, String), String>> {
    let file: Value = serde_json::from_str(text).ok()?;
    if file["installed"].is_object() {
        return Some(Err(tr("This key is not for a website. In Google create one with the type “Web application”.", "Ten klucz nie jest dla strony. Utwórz w Google klucz typu „Web application”.", "Esta clave no es para una web. Crea en Google una de tipo «Web application».").into()));
    }
    let web = &file["web"];
    let (client, secret) = (web["client_id"].as_str()?, web["client_secret"].as_str()?);
    if !web["redirect_uris"].as_array().is_some_and(|all| all.iter().any(|uri| uri == callback)) {
        return Some(Err(format!("{} {callback}", tr("The downloaded key does not have this address in “Authorized redirect URIs”. Add it in Google, save and paste the keys by hand:", "Pobrany klucz nie ma w „Authorized redirect URIs” tego adresu. Dodaj go w Google, zapisz i wklej klucze ręcznie:", "La clave descargada no tiene esta dirección en «Authorized redirect URIs». Añádela en Google, guarda y pega las claves a mano:"))));
    }
    Some(Ok((client.into(), secret.into())))
}

/// Najnowszy klucz Google zapisany po `since`. Innych plików w Pobranych nie czytamy.
fn downloaded(dir: &Path, since: SystemTime, callback: &str) -> Option<(String, Result<(String, String), String>)> {
    let files = std::fs::read_dir(dir).ok()?.flatten().filter_map(|entry| {
        let name = entry.file_name().into_string().ok()?;
        let info = entry.metadata().ok()?;
        let fits = name.starts_with("client_secret") && name.ends_with(".json") && info.is_file() && info.len() < 65536;
        fits.then_some(())?;
        Some((info.modified().ok().filter(|time| *time >= since)?, name))
    });
    let (_, name) = files.max()?;
    let keys = google_keys(&std::fs::read_to_string(dir.join(&name)).ok()?, callback)?;
    Some((name, keys))
}

/// Google nie pozwala założyć klucza za użytkownika, więc czekamy na plik, który tam pobierze, i włączamy go w Supabase.
/// Zwraca nazwę pliku: zostaje w Pobranych z tajnym kluczem, więc karta przypomina o jego usunięciu.
pub fn google(folder: &Path, downloads: &Path, seen: Option<&str>) -> Result<String, String> {
    let attempt = ATTEMPT.fetch_add(1, Ordering::SeqCst) + 1;
    let since = SystemTime::now();
    let project = crate::supabase::linked(folder).filter(|p| is_id(&p.id)).ok_or("Supabase")?;
    let callback = callback(&project.id);
    let until = Instant::now() + Duration::from_secs(900);
    while Instant::now() < until && ATTEMPT.load(Ordering::SeqCst) == attempt {
        if let Some((name, keys)) = downloaded(downloads, since, &callback) {
            let (client, secret) = keys?;
            let token = crate::supabase::token().ok_or("Supabase")?;
            return enable_with(&supabase(&token), &project.id, "google", &client, &secret, seen).map(|()| name);
        }
        std::thread::sleep(Duration::from_millis(700));
    }
    Err(tr("There is no new key from Google in Downloads. Try again or paste the keys.", "W Pobranych nie ma nowego klucza z Google. Spróbuj ponownie albo wklej klucze.", "No hay ninguna clave nueva de Google en Descargas. Inténtalo de nuevo o pega las claves.").into())
}

/// Zamienia jednorazowy kod na klucze i od razu ich używa. Klucza prywatnego aplikacji (`pem`) nie bierzemy, logowanie go nie potrzebuje.
fn finish(query: &str, convert: &dyn Fn(&str) -> Result<Value, Failure>, enable: &dyn Fn(&str, &str) -> Result<(), String>) -> Result<(), String> {
    let code = code(query).ok_or("GitHub")?;
    let app = convert(&format!("https://api.github.com/app-manifests/{code}/conversions")).map_err(Failure::text)?;
    let (Some(client), Some(secret)) = (app["client_id"].as_str(), app["client_secret"].as_str()) else { return Err("GitHub".into()) };
    enable(client, secret).map_err(|why| {
        let left = tr("The app is already on GitHub. Generate a new client secret there and paste the keys here:", "Aplikacja jest już na GitHubie. Wygeneruj tam nowy client secret i wklej klucze tutaj:", "La aplicación ya está en GitHub. Genera allí un nuevo client secret y pega las claves aquí:");
        format!("{why} {left} {}", app["html_url"].as_str().unwrap_or("https://github.com/settings/apps"))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    const GOOGLE: &str = "12-ab.apps.googleusercontent.com";

    fn go(provider: &str, client: &str, secret: &str, seen: Option<&str>, refuse: bool) -> (Result<(), String>, Option<Value>) {
        let sent = RefCell::new(None);
        let call = |method: &str, path: &str, body: Option<&Value>| {
            assert_eq!(path, "/v1/projects/abc/config/auth");
            if method == "GET" {
                return Ok(json!({ "external_google_client_id": "old.apps.googleusercontent.com", "external_github_client_id": "" }));
            }
            *sent.borrow_mut() = body.cloned();
            if refuse { Err(Failure::Refused(format!("bad {secret}"))) } else { Ok(Value::Null) }
        };
        let result = enable_with(&call, "abc", provider, client, secret, seen);
        (result, sent.into_inner())
    }

    #[test]
    fn changes_only_the_chosen_provider() {
        let (result, sent) = go("github", " Ov23abc ", " hush ", None, false);
        result.unwrap();
        assert_eq!(sent.unwrap(), json!({ "external_github_enabled": true, "external_github_client_id": "Ov23abc", "external_github_secret": "hush" }));
        assert!(go("google", GOOGLE, "hush", Some("old.apps.googleusercontent.com"), false).0.is_ok());
        assert_eq!(go("discord", "123456", "hush", None, false).1.unwrap(), json!({ "external_discord_enabled": true, "external_discord_client_id": "123456", "external_discord_secret": "hush" }));
        assert!(go("gitlab", "a1b2c3", "gloas-hush", None, false).0.is_ok());
    }

    #[test]
    fn writes_nothing_when_something_is_wrong() {
        for (provider, client, secret, seen) in [
            ("github", "", "hush", None), ("github", GOOGLE, "hush", None), ("github", "Ov23", "", None), ("github", "Ov23", "Ov23", None),
            ("google", "Ov23", "hush", Some("old.apps.googleusercontent.com")), ("google", GOOGLE, "hush", None), ("smtp", "Ov23", "hush", None),
            ("discord", "Koordo", "hush", None), ("gitlab", "a b", "hush", None),
        ] {
            let (result, sent) = go(provider, client, secret, seen, false);
            assert!(result.is_err() && sent.is_none(), "{provider} {client}");
        }
    }

    #[test]
    fn github_app_can_only_sign_in_and_its_page_is_escaped() {
        let status = summary("abc", "Shop \"<1>\"", None, &json!({ "site_url": "https://shop.example" }));
        let made = manifest(&status, "http://127.0.0.1:1/github/x");
        assert_eq!(made["default_permissions"], json!({ "emails": "read" }));
        assert_eq!(made["callback_urls"], json!(["https://abc.supabase.co/auth/v1/callback"]));
        let page = form(&made);
        assert!(!page.contains("<1>") && !page.contains(r#"value="{""#) && page.contains("&quot;public&quot;:true"));
    }

    #[test]
    fn the_code_becomes_keys_only_for_supabase() {
        let convert = |url: &str| {
            assert_eq!(url, "https://api.github.com/app-manifests/a1b2/conversions");
            Ok(json!({ "client_id": "Iv23x", "client_secret": "hush", "pem": "key", "html_url": "https://github.com/apps/shop" }))
        };
        finish("code=a1b2&state=", &convert, &|client, secret| { assert_eq!((client, secret), ("Iv23x", "hush")); Ok(()) }).unwrap();
        let why = finish("code=a1b2", &convert, &|_, _| Err("no".into())).unwrap_err();
        assert!(why.contains("https://github.com/apps/shop") && !why.contains("hush"));
        for bad in ["", "error=x", "code=", "code=../x"] {
            assert!(finish(bad, &|_| panic!("{bad}"), &|_, _| Ok(())).is_err());
        }
    }

    #[test]
    fn reads_only_a_new_google_key_for_this_project() {
        let dir = std::env::temp_dir().join(format!("koordo-google-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let here = callback("abc");
        let key = |kind: &str, uri: &str| json!({ kind: { "client_id": GOOGLE, "client_secret": "hush", "redirect_uris": [uri] } }).to_string();
        let start = SystemTime::now() - Duration::from_secs(5);
        let find = |since| downloaded(&dir, since, &here);
        // obcy plik, niepełne pobieranie i urwany JSON nie kończą czekania
        for (name, text) in [("other.json", key("web", &here)), ("client_secret_1.json.crdownload", key("web", &here)), ("client_secret_1.json", "{\"web\"".into())] {
            std::fs::write(dir.join(name), text).unwrap();
            assert!(find(start).is_none(), "{name}");
        }
        let path = dir.join("client_secret_1.json");
        std::fs::write(&path, key("web", &here)).unwrap();
        assert_eq!(find(start), Some(("client_secret_1.json".into(), Ok((GOOGLE.into(), "hush".into())))));
        assert!(find(SystemTime::now() + Duration::from_secs(60)).is_none(), "stary plik");
        for text in [key("web", "https://other.supabase.co/auth/v1/callback"), key("installed", &here)] {
            std::fs::write(&path, text).unwrap();
            let why = find(start).unwrap().1.unwrap_err();
            assert!(!why.contains("hush"));
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_secret_never_comes_back() {
        assert!(!go("github", "Ov23", "hush", None, true).0.unwrap_err().contains("hush"));
        let config = json!({ "external_github_enabled": true, "external_github_client_id": "Ov23", "external_github_secret": "hush" });
        let shown = serde_json::to_string(&summary("abc", "Shop", None, &config)).unwrap();
        assert!(!shown.contains("hush") && shown.contains(r#""github":{"enabled":true,"clientId":"Ov23"}"#) && shown.contains("https://abc.supabase.co/auth/v1/callback"));
    }
}
