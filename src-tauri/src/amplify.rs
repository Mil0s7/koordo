//! AWS Amplify przez AWS CLI. Dane logowania trzyma CLI, a Koordo pamięta tylko wybraną aplikację. Logowanie trafia do osobnego
//! profilu, więc kluczy, które ktoś już ma w AWS CLI, nie ruszamy; dopóki tego profilu nie ma, używamy domyślnego.
use crate::{check, engine::{hidden, home, tr, without_colors}, install};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

const PROFILE: &str = "koordo";
/// Region samej strony logowania; region aplikacji wybiera się na karcie.
const SIGN_IN_REGION: &str = "us-east-1";
pub const SITE: &str = "https://us-east-1.signin.aws.amazon.com/";

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Link {
    pub profile: Option<String>,
    pub account: String,
    pub region: String,
    pub app: String,
    pub name: String,
    pub branch: String,
    pub url: String,
    /// bez repozytorium Amplify nie ma z czego budować: takie aplikacje dostają gotowe pliki
    pub repo: bool,
}

fn selection(folder: &Path) -> PathBuf {
    let key = Sha256::digest(crate::worktree::key(folder).as_bytes());
    home(".local/share/koordo/amplify").join(URL_SAFE_NO_PAD.encode(key))
}

/// Tylko plik, bez CLI: listę serwerów czytamy często.
pub fn linked(folder: &Path) -> Option<Link> {
    let link: Link = serde_json::from_str(&std::fs::read_to_string(selection(folder)).ok()?).ok()?;
    (valid_region(&link.region) && valid_app(&link.app) && valid_branch(&link.branch)).then_some(link)
}

fn forget(folder: &Path) -> Result<(), String> {
    match std::fs::remove_file(selection(folder)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

fn valid_region(region: &str) -> bool {
    let parts: Vec<&str> = region.split('-').collect();
    (3..=4).contains(&parts.len())
        && parts.last().is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
        && parts[..parts.len() - 1].iter().all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_lowercase()))
}

fn valid_app(id: &str) -> bool {
    (2..=20).contains(&id.len()) && id.starts_with('d') && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

/// Nazwa trafia do argumentów CLI, więc nie może udawać opcji.
fn valid_branch(name: &str) -> bool {
    (1..=255).contains(&name.len()) && !name.starts_with('-') && !name.chars().any(|c| c.is_whitespace() || c.is_control())
}

fn aws(args: &[&str], timeout: u64) -> Result<String, String> {
    let mut cmd = hidden("aws");
    // bez pytania o rolę komputera w chmurze, które poza AWS tylko czeka
    cmd.current_dir(home("")).args(args).env("AWS_PAGER", "").env("AWS_CLI_OUTPUT_ENCODING", "UTF-8").env("AWS_EC2_METADATA_DISABLED", "true");
    let out = check::output(&mut cmd, timeout).map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(without_colors(&String::from_utf8_lossy(&out.stderr)).trim().to_owned());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_owned())
}

fn ask(profile: Option<&str>, region: &str, args: &[&str]) -> Result<Value, String> {
    let mut all = args.to_vec();
    all.extend(["--region", region, "--output", "json"]);
    if let Some(profile) = profile {
        all.extend(["--profile", profile]);
    }
    let text = aws(&all, 60)?;
    serde_json::from_str(&text).map_err(|e| format!("AWS CLI: {e}"))
}

/// „aws-cli/2.44.10 Python/…”; `aws login` jest od 2.32.
fn recent(version: &str) -> bool {
    let mut parts = version.trim().strip_prefix("aws-cli/").unwrap_or_default().split('.').map(|n| n.parse::<u32>().unwrap_or(0));
    (parts.next().unwrap_or(0), parts.next().unwrap_or(0)) >= (2, 32)
}

fn installed() -> bool {
    aws(&["--version"], 20).is_ok_and(|text| recent(&text))
}

/// Profil wybrany razem z aplikacją, a przed wyborem nasz, jeśli ktoś się już przez Koordo logował.
fn profile(folder: &Path) -> Option<String> {
    match linked(folder) {
        Some(link) => link.profile,
        None => aws(&["configure", "list-profiles"], 20).is_ok_and(|all| all.lines().any(|p| p.trim() == PROFILE)).then(|| PROFILE.into()),
    }
}

/// Brak sieci to nie wylogowanie; każdy inny błąd oznacza, że trzeba się zalogować.
fn offline(error: &str) -> bool {
    ["Could not connect", "Connect timeout", "Read timeout", "Failed to connect", "EndpointConnectionError"].iter().any(|text| error.contains(text))
}

/// Numer konta i nazwa do pokazania: „123456789012 · ola”.
fn account(profile: Option<&str>) -> Result<Option<(String, String)>, String> {
    match ask(profile, SIGN_IN_REGION, &["sts", "get-caller-identity"]) {
        Ok(v) => Ok(identity(&v)),
        Err(e) if offline(&e) => Err(e),
        Err(_) => Ok(None),
    }
}

fn identity(v: &Value) -> Option<(String, String)> {
    let id = v["Account"].as_str()?;
    let who = v["Arn"].as_str().and_then(|arn| arn.rsplit([':', '/']).next()).unwrap_or_default();
    Some((id.into(), if who.is_empty() { id.into() } else { format!("{id} · {who}") }))
}

#[tauri::command(async)]
pub fn amplify_status(folder: PathBuf) -> Result<Value, String> {
    let found = || (installed(), install::on_path("uvx").is_some());
    let mut programs = found();
    // zainstalowane po starcie Koordo: folder jest dopiero w PATH systemu
    if programs != (true, true) {
        install::refresh_path();
        programs = found();
    }
    let mut status = json!({ "installed": programs.0, "uv": programs.1, "loggedIn": false, "connected": false, "account": null, "link": null });
    if !programs.0 {
        return Ok(status);
    }
    if let Some((id, name)) = account(profile(&folder).as_deref())? {
        let link = linked(&folder).filter(|link| link.account == id);
        status["loggedIn"] = json!(true);
        status["account"] = json!(name);
        status["connected"] = json!(link.is_some());
        status["link"] = json!(link);
    }
    Ok(status)
}

/// Przed błędem CLI wypisuje instrukcję z długim adresem strony logowania.
fn login_error(log: String) -> String {
    log.rsplit_once("[ERROR]: ").map_or(log.clone(), |(_, why)| why.trim().into())
}

/// CLI samo otwiera przeglądarkę. Przy zmianie konta pyta jeszcze, czy zastąpić poprzednie; „y” odpowiada na to pytanie, bo właśnie o to poprosił użytkownik.
#[tauri::command(async)]
pub fn amplify_login(folder: PathBuf) -> Result<(), String> {
    check::sign_in_answering(&home(""), "aws", &["login", "--profile", PROFILE, "--region", SIGN_IN_REGION], false, SITE, |_| {}, Some("y\n")).map_err(login_error)?;
    // aplikacja z poprzedniego konta nie zostaje połączona z nowym
    if let Some(link) = linked(&folder) {
        let same = link.profile.as_deref() == Some(PROFILE) && account(Some(PROFILE))?.is_some_and(|(id, _)| id == link.account);
        if !same {
            forget(&folder)?;
        }
    }
    Ok(())
}

fn apps_of(reply: &Value) -> Vec<Value> {
    reply["apps"].as_array().into_iter().flatten().filter_map(|a| {
        let id = a["appId"].as_str().filter(|id| valid_app(id))?;
        Some(json!({ "id": id, "name": a["name"].as_str().unwrap_or(id) }))
    }).collect()
}

#[tauri::command(async)]
pub fn amplify_apps(folder: PathBuf, region: String) -> Result<Vec<Value>, String> {
    if !valid_region(&region) {
        return Err("Invalid AWS region".into());
    }
    ask(profile(&folder).as_deref(), &region, &["amplify", "list-apps"]).map(|v| apps_of(&v))
}

/// Gałąź produkcyjna jest pierwsza, więc karta wybiera ją sama.
fn branches_of(reply: &Value) -> Vec<String> {
    let mut all: Vec<&Value> = reply["branches"].as_array().into_iter().flatten().collect();
    all.sort_by_key(|b| b["stage"] != "PRODUCTION");
    all.into_iter().filter_map(|b| b["branchName"].as_str().filter(|n| valid_branch(n)).map(String::from)).collect()
}

#[tauri::command(async)]
pub fn amplify_branches(folder: PathBuf, region: String, app: String) -> Result<Vec<String>, String> {
    if !valid_region(&region) || !valid_app(&app) {
        return Err("Invalid Amplify app".into());
    }
    ask(profile(&folder).as_deref(), &region, &["amplify", "list-branches", "--app-id", &app]).map(|v| branches_of(&v))
}

/// Bez wybranej aplikacji (`app`) odłącza projekt.
#[tauri::command(async)]
pub fn amplify_select(folder: PathBuf, region: String, app: Option<String>, branch: String) -> Result<Option<Link>, String> {
    let Some(app) = app else { return forget(&folder).map(|()| None) };
    if !valid_region(&region) || !valid_app(&app) || !valid_branch(&branch) {
        return Err("Invalid Amplify app".into());
    }
    let profile = profile(&folder);
    let (account, _) = account(profile.as_deref())?.ok_or_else(|| tr("Sign in to AWS again.", "Zaloguj się ponownie do AWS.", "Vuelve a iniciar sesión en AWS."))?;
    let found = ask(profile.as_deref(), &region, &["amplify", "get-app", "--app-id", &app])?;
    let on = ask(profile.as_deref(), &region, &["amplify", "get-branch", "--app-id", &app, "--branch-name", &branch])?;
    let link = Link {
        url: format!("https://{}.{}", on["branch"]["displayName"].as_str().unwrap_or(&branch), found["app"]["defaultDomain"].as_str().unwrap_or(&format!("{app}.amplifyapp.com"))),
        name: found["app"]["name"].as_str().unwrap_or(&app).into(),
        repo: found["app"]["repository"].as_str().is_some_and(|r| !r.is_empty()),
        profile, account, region, app, branch,
    };
    let path = selection(&folder);
    std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    std::fs::write(path, json!(link).to_string()).map_err(|e| e.to_string())?;
    Ok(Some(link))
}

fn chosen(folder: &Path) -> Result<Link, String> {
    linked(folder).ok_or_else(|| tr("Choose an Amplify app first.", "Najpierw wybierz aplikację Amplify.", "Primero elige una aplicación de Amplify.").into())
}

fn job_of(v: &Value) -> Option<Value> {
    let state = match v["status"].as_str()? {
        "SUCCEED" => "ok",
        "FAILED" => "failed",
        "CANCELLED" => "cancelled",
        _ => "running",
    };
    Some(json!({ "id": v["jobId"], "state": state }))
}

/// Ostatnie budowanie gałęzi, także to uruchomione pushem.
#[tauri::command(async)]
pub fn amplify_job(folder: PathBuf) -> Result<Option<Value>, String> {
    let link = chosen(&folder)?;
    let list = ask(link.profile.as_deref(), &link.region, &["amplify", "list-jobs", "--app-id", &link.app, "--branch-name", &link.branch, "--max-results", "1", "--no-paginate"])?;
    Ok(job_of(&list["jobSummaries"][0]))
}

/// Amplify buduje to, co jest w repozytorium, a nie pliki z tego komputera.
#[tauri::command(async)]
pub fn amplify_deploy(folder: PathBuf) -> Result<Option<Value>, String> {
    let link = chosen(&folder)?;
    let started = ask(link.profile.as_deref(), &link.region, &["amplify", "start-job", "--app-id", &link.app, "--branch-name", &link.branch, "--job-type", "RELEASE"])?;
    Ok(job_of(&started["jobSummary"]))
}

/// Serwer AWS nie wie, o którą aplikację chodzi, a sięga całego konta.
pub fn note(link: &Link) -> String {
    let what = format!("{} ({}), {} {}, {} {}", link.name, link.app, tr("branch", "gałąź", "rama"), link.branch, tr("region", "region", "región"), link.region);
    format!(" AWS Amplify: {what}. {}", tr(
        "The AWS server reaches the whole account: work only on this app and the resources it uses.",
        "Serwer AWS sięga całego konta: pracuj tylko na tej aplikacji i zasobach, których ona używa.",
        "El servidor de AWS alcanza toda la cuenta: trabaja solo en esta aplicación y los recursos que usa.",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_values_that_could_change_the_command() {
        assert!(valid_region("eu-central-1") && valid_region("us-gov-west-1"));
        for bad in ["", "eu", "eu-central", "--region", "eu-central-1 x", "EU-central-1", "../x-1", "eu--1"] {
            assert!(!valid_region(bad), "{bad}");
        }
        assert!(valid_app("d1a2b3c4d5e6f7"));
        for bad in ["", "d", "--app", "x123", "d12/3", "D123"] {
            assert!(!valid_app(bad), "{bad}");
        }
        assert!(valid_branch("main") && valid_branch("feature/login"));
        for bad in ["", "--profile", "a b", "a\nb"] {
            assert!(!valid_branch(bad), "{bad}");
        }
    }

    #[test]
    fn reads_cli_answers() {
        assert!(recent("aws-cli/2.44.10 Python/3.14.11 Windows/11 exe/AMD64") && recent("aws-cli/2.32.0 x") && recent("aws-cli/3.0.0"));
        assert!(!recent("aws-cli/2.31.9 x") && !recent("aws-cli/1.44.2 x") && !recent(""));
        let who = |arn: &str| identity(&json!({ "Account": "123456789012", "Arn": arn })).unwrap().1;
        assert_eq!(who("arn:aws:iam::123456789012:user/ola"), "123456789012 · ola");
        assert_eq!(who("arn:aws:iam::123456789012:root"), "123456789012 · root");
        assert!(identity(&Value::Null).is_none());
        assert_eq!(login_error("Attempting to open your default browser.\nhttps://x\n\naws: [ERROR]: Access denied\n".into()), "Access denied");
        assert_eq!(login_error("aws: nie ma programu".into()), "aws: nie ma programu");
        assert!(offline("Could not connect to the endpoint URL: \"https://sts…\"") && !offline("Unable to locate credentials"));
        let apps = json!({ "apps": [{ "appId": "d1a2", "name": "Sklep" }, { "appId": "--x", "name": "zła" }] });
        assert_eq!(apps_of(&apps), [json!({ "id": "d1a2", "name": "Sklep" })]);
        let branches = json!({ "branches": [{ "branchName": "dev", "stage": "DEVELOPMENT" }, { "branchName": "main", "stage": "PRODUCTION" }] });
        assert_eq!(branches_of(&branches), ["main", "dev"]);
        for (status, state) in [("SUCCEED", "ok"), ("FAILED", "failed"), ("CANCELLED", "cancelled"), ("PENDING", "running"), ("RUNNING", "running")] {
            assert_eq!(job_of(&json!({ "jobId": "7", "status": status })), Some(json!({ "id": "7", "state": state })));
        }
        assert!(job_of(&Value::Null).is_none());
    }

    /// Prawdziwe AWS CLI z PATH, z pustą konfiguracją z `AWS_CONFIG_FILE`: bez konta to „niezalogowany”, a nie błąd.
    #[test]
    #[ignore = "requires AWS CLI on PATH and an empty AWS configuration"]
    fn live_cli_without_an_account() {
        assert!(installed());
        assert_eq!(account(None), Ok(None));
        assert_eq!(account(Some(PROFILE)), Ok(None));
    }
}
