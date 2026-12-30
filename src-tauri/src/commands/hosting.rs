//! Hosting: Vercel, Cloudflare, Netlify i Railway.

use super::run::Held;
use super::repo::github;
use super::files::browse;
use crate::{check, cloud, hostenv, netlify, railway, sentry, vercel, worktree};
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::State;

/// Projekt przygotowany pod Vercel, ale jeszcze niewdrożony: typowa strona nie ma `vercel.json`, a tylko `.vercel` w `.gitignore`
/// albo paczkę Vercela. Szablony (np. Next.js) dopisują `.vercel` same, więc konfiguracja innego hostingu ma pierwszeństwo.
pub(crate) fn for_vercel(folder: &Path) -> bool {
    if ["netlify.toml", "railway.json", "railway.toml", "wrangler.toml", "wrangler.json", "wrangler.jsonc"].iter().any(|name| folder.join(name).is_file()) {
        return false;
    }
    let ignored = std::fs::read_to_string(folder.join(".gitignore")).is_ok_and(|text| text.lines().any(|line| line.trim().trim_matches('/') == ".vercel"));
    let package = check::package(folder);
    ignored || ["dependencies", "devDependencies"].iter().any(|key| package[*key].as_object().is_some_and(|all| all.keys().any(|name| name.starts_with("@vercel/"))))
}

/// Czy projekt jest podpięty pod Vercel: nazwa z `.vercel/project.json`, a bez niej pusta. Tylko odczyt plików.
#[tauri::command]
pub(crate) fn vercel(folder: PathBuf) -> Option<String> {
    let link = std::fs::read_to_string(worktree::owner(&folder).join(".vercel/project.json")).ok();
    if link.is_none() && !folder.join("vercel.json").is_file() && !for_vercel(&folder) {
        return None;
    }
    let v: serde_json::Value = link.and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default();
    Some(v["projectName"].as_str().unwrap_or_default().to_string())
}

/// Czy projekt ma konfigurację Cloudflare (wrangler) w swoim folderze albo o jeden niżej. Tylko nazwy plików.
#[tauri::command(async)]
pub(crate) fn cloudflare(folder: PathBuf) -> Site {
    Site { config: cloud::config_dir(&folder).is_some(), url: cloud::site(&folder), turnstile: turnstile(&folder) }
}

/// Turnstile (ochrona formularzy Cloudflare) działa na każdym hostingu; zdradzają go nazwy zmiennych albo paczka.
pub(crate) fn turnstile(folder: &Path) -> bool {
    [".env.example", ".env.local", ".env", "package.json"].iter().any(|name| std::fs::read_to_string(folder.join(name)).is_ok_and(|text| text.to_lowercase().contains("turnstile")))
}

#[derive(Serialize)]
pub(crate) struct Site {
    config: bool,
    /// `None`: jeszcze nie wdrożone
    url: Option<String>,
    turnstile: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CloudStatus {
    auth_type: Option<&'static str>,
    config: bool,
    turnstile: bool,
    logged_in: bool,
    email: Option<String>,
    url: Option<String>,
    /// gdzie włączyć wdrażanie po pushu; tylko gdy projekt jest już na GitHubie
    connect: Option<String>,
}

/// Foldery w trakcie wdrażania. Dwa wdrożenia naraz budują w tym samym `dist` i kasują sobie pliki, a karta otwarta od nowa nie wie o pierwszym.
static DEPLOYING: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

struct Deploying(String);

impl Deploying {
    fn start(folder: &Path) -> Result<Self, String> {
        let key = worktree::key(folder);
        let mut all = DEPLOYING.lock().unwrap_or_else(|e| e.into_inner());
        if all.contains(&key) {
            return Err(crate::engine::tr("This project is already being deployed. Wait for it to finish.", "Ten projekt już się wdraża. Poczekaj, aż skończy.", "Este proyecto ya se está desplegando. Espera a que termine.").into());
        }
        all.push(key.clone());
        Ok(Self(key))
    }
}

impl Drop for Deploying {
    fn drop(&mut self) {
        DEPLOYING.lock().unwrap_or_else(|e| e.into_inner()).retain(|key| *key != self.0);
    }
}

#[tauri::command(async)]
pub(crate) fn cloud_status(folder: PathBuf) -> CloudStatus {
    let (logged_in, email, auth_type) = cloud::identity(&folder);
    let connect = github(folder.clone()).and_then(|_| cloud::settings_page(&folder));
    CloudStatus {
        auth_type,
        config: cloud::config_dir(&folder).is_some(),
        turnstile: turnstile(&folder),
        logged_in,
        email,
        url: cloud::site(&folder),
        connect,
    }
}

/// Czy narzędzie Cloudflare właśnie się pobiera (tylko za pierwszym razem).
#[tauri::command]
pub(crate) fn cloud_fetching() -> bool {
    crate::check::fetching("wrangler")
}

/// Osobno od `cloud_status`, bo pyta przez sieć i karta nie powinna na to czekać.
#[tauri::command(async)]
pub(crate) fn cloud_mcp(folder: PathBuf) -> bool {
    cloud::mcp_answers(&folder)
}

/// Czy projekt ma konfigurację Railwaya albo był już z programu wdrażany; adres, gdy jest.
#[tauri::command]
pub(crate) fn railway(folder: PathBuf) -> Option<String> {
    railway::site(&folder).or_else(|| railway::configured(&folder).then(String::new))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RailwayStatus {
    installed: bool,
    logged_in: bool,
}

#[tauri::command(async)]
pub(crate) fn railway_status(folder: PathBuf) -> RailwayStatus {
    let installed = railway::installed(&folder);
    RailwayStatus { installed, logged_in: installed && railway::logged_in(&folder) }
}

#[tauri::command(async)]
pub(crate) fn railway_install() -> Result<(), String> {
    railway::install()
}

#[tauri::command(async)]
pub(crate) fn railway_login(folder: PathBuf) -> Result<(), String> {
    railway::login(&folder, |url| drop(browse(url)))
}

#[tauri::command(async)]
pub(crate) fn railway_deploy(held: State<Held>, folder: PathBuf) -> Result<railway::Deploy, String> {
    let _one = Deploying::start(&folder)?;
    held.accept(&folder);
    let done = railway::deploy(&folder);
    // nowa strona: Sentry przyjmuje błędy tylko z niej (bez Sentry albo bez uprawnienia nic się nie dzieje)
    let _ = sentry::allow_sites(&folder);
    done
}

/// Czy projekt jest podpięty pod Netlify albo był już z programu wdrażany; adres, gdy jest.
#[tauri::command]
pub(crate) fn netlify(folder: PathBuf) -> Option<String> {
    netlify::site(&folder).or_else(|| netlify::configured(&folder).then(String::new))
}

#[tauri::command(async)]
pub(crate) fn netlify_status(folder: PathBuf) -> netlify::Status {
    netlify::status(&folder)
}

#[tauri::command(async)]
pub(crate) fn netlify_login(folder: PathBuf) -> Result<(), String> {
    netlify::login(&folder)
}

/// Czy push na GitHuba sam wdraża stronę na Netlify.
#[tauri::command(async)]
pub(crate) fn netlify_auto(folder: PathBuf) -> Result<bool, String> {
    netlify::auto(&folder)
}

#[tauri::command(async)]
pub(crate) fn netlify_connect(folder: PathBuf, build: bool) -> Result<(), String> {
    netlify::connect(&folder, build)
}

#[tauri::command(async)]
pub(crate) fn netlify_deploy(held: State<Held>, folder: PathBuf) -> Result<netlify::Deploy, String> {
    let _one = Deploying::start(&folder)?;
    held.accept(&folder);
    let done = netlify::deploy(&folder);
    // nowa strona: Sentry przyjmuje błędy tylko z niej (bez Sentry albo bez uprawnienia nic się nie dzieje)
    let _ = sentry::allow_sites(&folder);
    done
}

/// Adres wdrożenia na Vercelu, jeśli program już tam wdrażał ten projekt.
#[tauri::command]
pub(crate) fn vercel_site(folder: PathBuf) -> Option<String> {
    vercel::site(&folder)
}

#[tauri::command(async)]
pub(crate) fn cloud_env_names(folder: PathBuf) -> Vec<String> {
    cloud::env_names(&folder)
}

#[tauri::command(async)]
pub(crate) fn cloud_wait_build(folder: PathBuf) -> bool {
    cloud::wait_for_build(&folder)
}

#[tauri::command(async)]
pub(crate) fn cloud_secret_names(folder: PathBuf) -> Vec<String> {
    cloud::secret_names(&folder)
}

/// Prywatne zmienne z .env, których strona na Vercelu albo Netlify jeszcze nie ma. Same nazwy.
#[tauri::command(async)]
pub(crate) fn host_secret_names(host: hostenv::Host, folder: PathBuf) -> Vec<String> {
    hostenv::missing(host, &folder, false)
}

#[tauri::command(async)]
pub(crate) fn host_send_secrets(host: hostenv::Host, folder: PathBuf, names: Vec<String>) -> Result<usize, String> {
    hostenv::send(host, &folder, &names)
}

#[tauri::command(async)]
pub(crate) fn cloud_send_secrets(folder: PathBuf, names: Vec<String>) -> Result<usize, String> {
    cloud::send_secrets(&folder, &names)
}

#[tauri::command(async)]
pub(crate) fn vercel_refresh(folder: PathBuf) -> Option<String> {
    vercel::refresh(&folder)
}

#[tauri::command(async)]
pub(crate) fn vercel_login(folder: PathBuf) -> Result<(), String> {
    vercel::login(&folder, |url| drop(browse(url)))
}

#[tauri::command(async)]
pub(crate) fn vercel_deploy(held: State<Held>, folder: PathBuf) -> Result<vercel::Deploy, String> {
    let _one = Deploying::start(&folder)?;
    held.accept(&folder);
    let done = vercel::deploy(&folder);
    // nowa strona: Sentry przyjmuje błędy tylko z niej (bez Sentry albo bez uprawnienia nic się nie dzieje)
    let _ = sentry::allow_sites(&folder);
    done
}

#[tauri::command(async)]
pub(crate) fn vercel_connect(folder: PathBuf) -> Result<(), String> {
    vercel::connect_git(&folder)
}

/// Na jakim koncie jest CLI usługi.
#[tauri::command(async)]
pub(crate) fn account_name(folder: PathBuf, service: String) -> Option<String> {
    match service.as_str() {
        "vercel" => vercel::account(&folder),
        "cloudflare" => cloud::identity(&folder).1,
        "railway" => railway::account(&folder),
        "netlify" => netlify::status(&folder).account,
        "sentry" => sentry::account(&folder),
        _ => None,
    }
}

/// Logowanie na inne konto, po Twoim kliknięciu.
#[tauri::command(async)]
pub(crate) fn account_switch(folder: PathBuf, service: String) -> Result<(), String> {
    match service.as_str() {
        "vercel" => vercel::login(&folder, |url| drop(browse(url))),
        "cloudflare" => cloud::login(&folder, |url| drop(browse(url))),
        "railway" => railway::switch(&folder, |url| drop(browse(url))),
        "netlify" => netlify::switch(&folder),
        "sentry" => sentry::switch(),
        other => Err(other.to_string()),
    }
}

/// Jeszcze raz otwiera stronę zgody trwającego logowania; zanim CLI poda adres, nie robi nic.
#[tauri::command(async)]
pub(crate) fn sign_in_reopen(service: String) -> Result<(), String> {
    let site = match service.as_str() {
        "vercel" => "https://vercel.com/",
        "cloudflare" => "https://dash.cloudflare.com/",
        "railway" => "https://railway.com/",
        "firebase" => crate::firebase::SITE,
        "amplify" => crate::amplify::SITE,
        other => return Err(other.to_string()),
    };
    check::sign_in_page(site).map_or(Ok(()), browse)
}

#[tauri::command(async)]
pub(crate) fn vercel_logged_in(folder: PathBuf) -> bool {
    vercel::logged_in(&folder)
}

#[tauri::command(async)]
pub(crate) fn cloud_login(folder: PathBuf) -> Result<(), String> {
    cloud::login(&folder, |url| drop(browse(url)))
}

#[tauri::command(async)]
pub(crate) fn cloud_deploy(held: State<Held>, folder: PathBuf) -> Result<cloud::Deploy, String> {
    let _one = Deploying::start(&folder)?;
    held.accept(&folder);
    let done = cloud::deploy(&folder);
    // nowa strona: Sentry przyjmuje błędy tylko z niej (bez Sentry albo bez uprawnienia nic się nie dzieje)
    let _ = sentry::allow_sites(&folder);
    done
}

#[cfg(test)]
mod tests {
    #[test]
    fn one_deploy_per_project_at_a_time() {
        let (a, b) = (std::path::Path::new("deploy-a"), std::path::Path::new("deploy-b"));
        let first = super::Deploying::start(a).unwrap();
        assert!(super::Deploying::start(a).is_err() && super::Deploying::start(b).is_ok());
        drop(first);
        assert!(super::Deploying::start(a).is_ok());
    }

    #[test]
    fn project_prepared_for_vercel() {
        let dir = std::env::temp_dir().join(format!("koordo-vercel-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let write = |name: &str, text: &str| std::fs::write(dir.join(name), text).unwrap();
        write(".gitignore", "node_modules\n# .vercel\n");
        assert!(!super::for_vercel(&dir));
        write(".gitignore", "node_modules\r\n/.vercel/\r\n");
        assert!(super::for_vercel(&dir));
        write("netlify.toml", "");
        assert!(!super::for_vercel(&dir), "wybrany inny hosting");
        std::fs::remove_file(dir.join("netlify.toml")).unwrap();
        write(".gitignore", "");
        write("package.json", r#"{"dependencies":{"@vercel/analytics":"^1"}}"#);
        assert!(super::for_vercel(&dir));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
