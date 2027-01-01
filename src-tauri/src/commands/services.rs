//! Usługi: Supabase, poczta, Sentry i logowania OAuth.

use crate::commands::files::browse;
use crate::commands::run::Runs;
use crate::engine::tr;
use crate::{cloud, mcp, oauth, publish, resend, sentry, smtp, social, supabase};
use serde::Serialize;
use std::path::PathBuf;
use tauri::State;

#[derive(Serialize)]
pub(crate) struct SupabaseStatus {
    account: Option<String>,
    /// `None`: nie zalogowano
    projects: Option<Vec<supabase::Project>>,
    linked: Option<supabase::Project>,
}

#[tauri::command(async)]
pub(crate) fn supabase_status(folder: PathBuf) -> SupabaseStatus {
    let projects = supabase::projects();
    let account = projects.as_ref().and_then(|_| supabase::account());
    SupabaseStatus { projects, account, linked: supabase::linked(&folder) }
}

#[derive(Serialize)]
pub(crate) struct SupabaseSide {
    prepared: bool,
    linked: Option<supabase::Project>,
}

/// Bez sieci: tylko pliki projektu i to, co program zapamiętał, więc wystarczy do paska bocznego.
#[tauri::command(async)]
pub(crate) fn supabase_linked(folder: PathBuf) -> SupabaseSide {
    SupabaseSide { prepared: supabase::prepared(&folder), linked: supabase::linked(&folder) }
}

#[tauri::command(async)]
pub(crate) fn supabase_login_cancel() {
    supabase::login_cancel()
}

#[tauri::command(async)]
pub(crate) fn supabase_login_start() -> Result<String, String> {
    supabase::login_start()
}

#[tauri::command(async)]
pub(crate) fn supabase_login_code(code: String) -> Result<(), String> {
    supabase::login_code(&code)
}

#[tauri::command(async)]
pub(crate) fn supabase_connect(folder: PathBuf, id: String) -> Result<supabase::Project, String> {
    supabase::connect(&folder, &id)
}

#[tauri::command(async)]
pub(crate) fn supabase_create(folder: PathBuf, name: String) -> Result<supabase::Project, String> {
    supabase::create(&folder, &name)
}

#[tauri::command(async)]
pub(crate) fn smtp_status(folder: PathBuf) -> Result<Option<smtp::Status>, String> {
    smtp::status(&folder)
}

#[tauri::command(async)]
pub(crate) fn smtp_domains(folder: PathBuf) -> Result<Vec<smtp::Listed>, String> {
    smtp::domains(&folder)
}

#[tauri::command(async)]
pub(crate) fn smtp_domain(folder: PathBuf, id: String) -> Result<smtp::Details, String> {
    smtp::domain(&folder, &id)
}

#[tauri::command(async)]
pub(crate) fn smtp_domain_add(folder: PathBuf, name: String) -> Result<smtp::Details, String> {
    smtp::add(&folder, &name)
}

#[tauri::command(async)]
pub(crate) fn smtp_domain_verify(folder: PathBuf, id: String) -> Result<(), String> {
    smtp::verify(&folder, &id)
}

#[tauri::command(async)]
pub(crate) fn smtp_enable(folder: PathBuf, domain: String, sender: String, name: String, seen: Option<String>) -> Result<(), String> {
    smtp::enable(&folder, &domain, &sender, &name, seen.as_deref())
}

#[tauri::command(async)]
pub(crate) fn social_status(folder: PathBuf) -> Result<Option<social::Status>, String> {
    social::status(&folder)
}

#[tauri::command(async)]
pub(crate) fn social_enable(folder: PathBuf, provider: String, client: String, secret: String, seen: Option<String>) -> Result<(), String> {
    social::enable(&folder, &provider, &client, &secret, seen.as_deref())
}

#[tauri::command(async)]
pub(crate) fn social_github(folder: PathBuf, seen: Option<String>) -> Result<(), String> {
    social::github(&folder, seen.as_deref())
}

#[tauri::command(async)]
pub(crate) fn social_google(app: tauri::AppHandle, folder: PathBuf, seen: Option<String>) -> Result<String, String> {
    let downloads = tauri::Manager::path(&app).download_dir().map_err(|e| e.to_string())?;
    social::google(&folder, &downloads, seen.as_deref())
}

#[tauri::command]
pub(crate) fn social_cancel() {
    social::cancel();
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ResendStatus {
    account_key: Option<String>,
    prepared: bool,
    connected: bool,
    logged_in: bool,
    sender: Option<String>,
}

#[derive(serde::Serialize)]
pub(crate) struct StripeStatus {
    prepared: bool,
    connected: bool,
    #[serde(rename = "loggedIn")]
    logged_in: bool,
}

#[tauri::command]
pub(crate) fn stripe_status(folder: PathBuf) -> StripeStatus {
    let stripe = &oauth::STRIPE;
    StripeStatus { prepared: stripe.prepared(&folder), connected: stripe.connected(&folder), logged_in: stripe.logged_in() }
}

#[tauri::command]
pub(crate) fn meshy_status(folder: PathBuf) -> StripeStatus {
    StripeStatus { prepared: false, connected: oauth::MESHY.connected(&folder), logged_in: oauth::MESHY.logged_in() }
}

/// Osobno od statusu, bo pyta serwer Meshy, a karta ma się otworzyć od razu.
#[tauri::command(async)]
pub(crate) fn meshy_balance(folder: PathBuf) -> Option<oauth::Balance> {
    oauth::MESHY.balance(&folder)
}

/// Neon: projekt z paczką Neon albo zmienną NEON_* w .env.
#[tauri::command]
pub(crate) fn neon_status(folder: PathBuf) -> StripeStatus {
    let neon = &oauth::NEON;
    StripeStatus { prepared: neon.prepared(&folder), connected: neon.connected(&folder), logged_in: neon.logged_in() }
}

#[tauri::command]
pub(crate) fn magic_status(folder: PathBuf) -> StripeStatus {
    let magic = &oauth::MAGIC;
    StripeStatus { prepared: mcp::uses_21st(&folder), connected: magic.connected(&folder), logged_in: magic.logged_in() }
}

#[tauri::command]
pub(crate) fn higgsfield_status(folder: PathBuf) -> StripeStatus {
    let higgsfield = &oauth::HIGGSFIELD;
    StripeStatus { prepared: false, connected: higgsfield.connected(&folder), logged_in: higgsfield.logged_in() }
}

/// ForgeGUI podpowiadamy w projektach gier Roblox.
#[tauri::command]
pub(crate) fn forgegui_status(folder: PathBuf) -> StripeStatus {
    let forge = &oauth::FORGEGUI;
    StripeStatus { prepared: crate::engine::runs_on(&folder).contains(&"roblox"), connected: forge.connected(&folder), logged_in: forge.logged_in() }
}

#[tauri::command(async)]
pub(crate) fn forgegui_key(folder: PathBuf, key: String) -> Result<(), String> {
    oauth::FORGEGUI.use_key(&folder, &key)
}

/// Osobno od statusu, bo pyta serwer 21st.dev, a karta ma się otworzyć od razu.
#[tauri::command(async)]
pub(crate) fn magic_email() -> Option<String> {
    oauth::MAGIC.email("https://clerk.21st.dev/oauth/userinfo")
}

#[tauri::command]
pub(crate) fn resend_status(folder: PathBuf) -> ResendStatus {
    let service = &oauth::RESEND;
    let connected = service.connected(&folder);
    ResendStatus {
        account_key: service.account_key(),
        prepared: service.prepared(&folder),
        connected,
        logged_in: service.logged_in(),
        sender: if connected { resend::sender(&folder) } else { None },
    }
}

/// Logowanie usługi i to, czy ten projekt z niego korzysta.
#[tauri::command]
pub(crate) fn oauth_status(service: String, folder: PathBuf) -> Result<serde_json::Value, String> {
    let service = oauth::find(&service)?;
    Ok(serde_json::json!({ "connected": service.connected(&folder), "loggedIn": service.logged_in() }))
}

#[tauri::command]
pub(crate) fn oauth_migrate() -> Result<(), String> {
    oauth::migrate()
}

#[tauri::command]
pub(crate) fn oauth_connect(service: String, folder: PathBuf) -> Result<(), String> {
    oauth::find(&service)?.connect(&folder)
}

#[tauri::command]
pub(crate) fn oauth_disconnect(service: String, folder: PathBuf) -> Result<(), String> {
    oauth::find(&service)?.disconnect(&folder)
}

#[tauri::command(async)]
pub(crate) fn oauth_login_start(service: String) -> Result<String, String> {
    oauth::find(&service)?.login_start()
}

#[tauri::command(async)]
pub(crate) fn oauth_login_wait(service: String, folder: PathBuf) -> Result<(), String> {
    oauth::find(&service)?.login_wait(&folder)
}

#[tauri::command]
pub(crate) fn oauth_login_cancel(service: String) -> Result<(), String> {
    oauth::find(&service).map(|s| s.cancel())
}

/// Unieważnia klucz usługi. Supabase na to nie pozwala, więc otwiera stronę do usunięcia go.
/// `Some`: za ile minut wygaśnie ostatni token, który usługa jeszcze przyjmuje (0: nie wiadomo).
#[tauri::command(async)]
pub(crate) fn key_revoke(runs: State<Runs>, service: String, folder: PathBuf) -> Result<Option<u64>, String> {
    // pracujący agent dostał klucz przy starcie i straciłby usługę w połowie zadania
    if !runs.0.lock().map_err(|e| e.to_string())?.is_empty() {
        return Err(tr("An agent is working. Replace the key when it finishes.", "Agent pracuje. Wymień klucz, gdy skończy.", "Un agente está trabajando. Cambia la clave cuando termine.").into());
    }
    match service.as_str() {
        "supabase" => browse("https://supabase.com/dashboard/account/tokens".into()).map(|()| None),
        "github" => publish::token(&folder).map_or(Ok(()), |token| oauth::revoke_github(&token)).map(|()| None),
        "cloudflare" => cloud::revoke(&folder).map(|alive| alive.then_some(0)),
        other => oauth::find(other)?.revoke(),
    }
}

/// Czy klucz usunięty na stronie Supabase naprawdę przestał działać.
#[tauri::command(async)]
pub(crate) fn key_gone() -> Result<(), String> {
    // ponytail: poza Windowsem nie znamy klucza programu Supabase, więc wierzymy na słowo
    let Some(token) = supabase::token() else { return Ok(()) };
    match oauth::greets("https://api.supabase.com/v1/profile", &token)?.as_str() {
        "401" => Ok(()),
        code if code.starts_with('2') => Err(tr("The old key still works. Delete it on the opened page first.", "Stary klucz nadal działa. Najpierw usuń go na otwartej stronie.", "La clave anterior sigue funcionando. Elimínala primero en la página abierta.").into()),
        code => Err(format!("{} ({code})", tr("Could not check the old key. Try again.", "Nie udało się sprawdzić starego klucza. Spróbuj ponownie.", "No se pudo comprobar la clave anterior. Inténtalo de nuevo."))),
    }
}

/// Czy projekt używa Sentry i jaka to organizacja i projekt. Tylko odczyt plików.
#[tauri::command]
pub(crate) fn sentry(folder: PathBuf) -> Option<sentry::Setup> {
    sentry::detect(&folder)
}

#[tauri::command(async)]
pub(crate) fn sentry_status(folder: PathBuf) -> sentry::Status {
    sentry::status(&folder)
}

#[tauri::command(async)]
pub(crate) fn sentry_domains(folder: PathBuf) -> Result<sentry::Domains, String> {
    sentry::domains(&folder)
}

#[tauri::command(async)]
pub(crate) fn sentry_allow(folder: PathBuf) -> Result<Vec<String>, String> {
    sentry::allow_sites(&folder)
}

#[tauri::command(async)]
pub(crate) fn sentry_projects(folder: PathBuf) -> Result<Vec<sentry::Choice>, String> {
    sentry::projects(&folder)
}

#[tauri::command]
pub(crate) fn sentry_choose(folder: PathBuf, projects: Vec<String>) -> Result<(), String> {
    sentry::choose(&folder, &projects)
}

/// Logowanie przez przeglądarkę (OAuth) na Twoje kliknięcie.
#[tauri::command(async)]
pub(crate) fn sentry_login(create: Option<bool>) -> Result<(), String> {
    sentry::login(create.unwrap_or(false))
}

/// Nierozwiązane błędy projektu z Sentry; sieć, więc poza wątkiem okna.
#[tauri::command(async)]
pub(crate) fn sentry_trace(folder: PathBuf, id: String) -> Result<String, String> {
    sentry::trace(&folder, &id)
}

#[tauri::command(async)]
pub(crate) fn sentry_wired(folder: PathBuf) -> Result<serde_json::Value, String> {
    sentry::wired(&folder)
}

#[tauri::command(async)]
pub(crate) fn sentry_create(folder: PathBuf, org: String, name: String) -> Result<serde_json::Value, String> {
    sentry::create(&folder, &org, &name)
}

#[tauri::command(async)]
pub(crate) fn sentry_issues(folder: PathBuf, background: Option<bool>) -> Result<Option<Vec<sentry::Issue>>, String> {
    sentry::issues(&folder, background.unwrap_or(false))
}
