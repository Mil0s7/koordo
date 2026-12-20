//! Wysłanie projektu na GitHuba przez `git` i `gh`. Tylko po Twoim kliknięciu, nigdy agent.

use crate::{engine::tr, update::git};
use serde::Serialize;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// czy jest program `gh`
    gh: bool,
    account: Option<String>,
    /// „właściciel/nazwa”, gdy projekt ma już repozytorium na GitHubie
    repo: Option<String>,
    files: Vec<String>,
    /// pliki, które nie idą nigdy (sekrety po nazwie, paczki)
    skipped: usize,
    /// pliki z czymś, co wygląda na klucz; blokują wysyłkę
    blocked: Vec<String>,
    unpushed: usize,
    /// niewysłane wcześniejsze commity mają prywatny e-mail
    own_email: bool,
    name: String,
    /// hosting, który wdrożył ostatni wysłany commit (jak `Ci::host`)
    host: &'static str,
}

/// Odpowiedź API GitHuba o commicie; przy błędzie pusta.
fn commit_api(folder: &Path, sha: &str, what: &str) -> serde_json::Value {
    let out = gh(folder, &["api", &format!("repos/{{owner}}/{{repo}}/commits/{sha}/{what}")]).output().ok().filter(|out| out.status.success());
    out.and_then(|out| serde_json::from_slice(&out.stdout).ok()).unwrap_or_default()
}

/// Wdrożenia Cloudflare i Vercela dla commita oraz nazwa hostingu.
fn hosting(folder: &Path, sha: &str) -> (Vec<serde_json::Value>, &'static str) {
    let mut runs = cloud_runs(&commit_api(folder, sha, "check-runs"));
    let cloud = !runs.is_empty();
    runs.extend(vercel_runs(&commit_api(folder, sha, "status")));
    let host = if cloud { "Cloudflare" } else if runs.is_empty() { "" } else { "Vercel" };
    (runs, host)
}

fn gh(folder: &Path, args: &[&str]) -> Command {
    let mut command = Command::new("gh");
    command.args(args).current_dir(folder).stdin(Stdio::null()).env("GH_PROMPT_DISABLED", "1");
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
    command
}

pub fn has_repo(folder: &Path) -> bool {
    repo(folder).is_some()
}

/// Token zalogowanego `gh`, tylko dla oficjalnego serwera MCP GitHuba.
pub fn token(folder: &Path) -> Option<String> {
    let out = gh(folder, &["auth", "token"]).output().ok()?;
    let token = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (out.status.success() && !token.is_empty()).then_some(token)
}

/// Numer i login aktywnego konta; `None` w środku oznacza brak logowania.
fn account(folder: &Path) -> (bool, Option<(String, String)>) {
    match gh(folder, &["api", "user", "--jq", r#""\(.id) \(.login)""#]).output() {
        Err(_) => (false, None),
        Ok(out) => {
            let text = String::from_utf8_lossy(&out.stdout);
            let found = text.trim().split_once(' ').filter(|_| out.status.success());
            (true, found.map(|(id, login)| (id.to_string(), login.to_string())))
        }
    }
}

/// Nie idzie na GitHuba, cokolwiek mówi `.gitignore`.
fn forbidden(path: &str) -> bool {
    let path = path.to_lowercase();
    let name = path.rsplit('/').next().unwrap_or_default();
    path.split('/').any(|part| ["node_modules", ".koordo", ".wrangler"].contains(&part))
        || name == ".env"
        || name == ".dev.vars" || name.starts_with(".dev.vars.")
        || matches!(name, ".npmrc" | ".netrc" | "_netrc")
        || matches!(path.as_str(), "historia.json" | "historia.json.tmp" | "resend.json" | "remote.json" | "scripts.json" | "koordo.json")
        || (name.starts_with(".env.") && !name.ends_with(".example") && !name.ends_with(".sample"))
        || [".pem", ".key", ".pfx", ".p12"].iter().any(|end| name.ends_with(end))
        || name.starts_with("id_rsa")
        || name.starts_with("id_ed25519")
}

/// ponytail: kilka znanych kształtów kluczy; pełny skaner (np. gitleaks), gdy to nie wystarczy.
fn secret_in(text: &str) -> bool {
    let tail = |from: &str| from.bytes().take_while(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'-').count();
    text.lines().any(|line| line.starts_with("-----BEGIN ") && line.contains("PRIVATE KEY-----"))
        || [("ghp_", 36), ("github_pat_", 40), ("sk-ant-", 30), ("sk-proj-", 30), ("AKIA", 16)]
            .iter()
            .any(|(start, length)| text.match_indices(start).any(|(at, _)| tail(&text[at + start.len()..]) >= *length))
}

#[derive(Default)]
struct Changes {
    send: Vec<String>,
    skipped: usize,
    blocked: Vec<String>,
}

/// Niezacommitowane pliki, które wolno dodać do commita (bez sekretów i paczek). Błąd, gdy w którymś jest klucz.
pub(crate) fn safe_changes(folder: &Path) -> Result<Vec<String>, String> {
    let changes = changes(folder)?;
    if !changes.blocked.is_empty() {
        return Err(format!("{}: {}", tr("Looks like a password or key in", "Wygląda na hasło lub klucz w", "Parece que hay una contraseña o una clave en"), changes.blocked.join(", ")));
    }
    Ok(changes.send)
}

fn changes(folder: &Path) -> Result<Changes, String> {
    let list = ["status", "--porcelain", "-z", "-uall", "--no-renames"];
    let out = if folder.join(".git").exists() {
        git(folder, &list)?
    } else {
        // podgląd bez zakładania repozytorium w projekcie, zanim klikniesz
        // karta potrafi zapytać dwa razy naraz, więc każdy podgląd ma własny folder
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let temp = std::env::temp_dir().join(format!("koordo-preview-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
        let dir = temp.to_string_lossy().into_owned();
        let result = git(folder, &["--git-dir", &dir, "init", "-q"])
            .and_then(|_| git(folder, &[&["--git-dir", &dir, "--work-tree", "."][..], &list[..]].concat()));
        let _ = std::fs::remove_dir_all(temp);
        result?
    };
    let mut changes = Changes::default();
    for path in out.split('\0').filter_map(|entry| entry.get(3..)).filter(|path| !path.is_empty()) {
        let file = folder.join(path);
        if forbidden(path) || crate::memory::local_document(folder, path) {
            changes.skipped += 1;
        } else if file.metadata().is_ok_and(|m| m.len() < 1_000_000) && std::fs::read_to_string(file).is_ok_and(|text| secret_in(&text)) {
            changes.blocked.push(path.to_string());
        } else {
            changes.send.push(path.to_string());
        }
    }
    // klucz dodany do commita idzie na GitHuba, nawet gdy w plikach już go nie ma
    let patch = unsent(folder, &["-p", "--format=", "--no-color", "--no-ext-diff", "--no-textconv", "--diff-merges=first-parent"]);
    for path in leaked_in(&patch) {
        let found = format!("{path} (commit)");
        if !changes.blocked.contains(&found) {
            changes.blocked.push(found);
        }
    }
    Ok(changes)
}

/// Pliki, do których któryś commit z `git log -p` dodał coś wyglądającego na klucz.
fn leaked_in(patch: &str) -> Vec<String> {
    let (mut found, mut path, mut added) = (Vec::new(), "", String::new());
    for line in patch.lines().chain(["diff --git"]) {
        if line.starts_with("diff --git") {
            if secret_in(&added) {
                found.push(path.to_string());
            }
            added.clear();
        } else if let Some(name) = line.strip_prefix("+++ ") {
            path = name.trim_start_matches("b/");
        } else if let Some(text) = line.strip_prefix('+') {
            added.push_str(text);
            added.push('\n');
        }
    }
    found
}

fn repo(folder: &Path) -> Option<String> {
    crate::github_repo(&std::fs::read_to_string(folder.join(".git/config")).ok()?)
}

/// Commity, których nie ma jeszcze w żadnym zdalnym repozytorium.
fn unsent(folder: &Path, extra: &[&str]) -> String {
    let args = [&["-c", "core.quotepath=false", "log", "HEAD", "--not", "--remotes"][..], extra].concat();
    // bez żadnego commita nie ma też HEAD
    if folder.join(".git").exists() { git(folder, &args).unwrap_or_default() } else { String::new() }
}

pub fn status(folder: &Path) -> Result<Status, String> {
    let (installed, account) = account(folder);
    let changes = changes(folder)?;
    let emails = unsent(folder, &["--format=%ae"]);
    let name: String = folder
        .file_name()
        .map(|n| n.to_string_lossy().chars().map(|c| if c.is_ascii_alphanumeric() || "._-".contains(c) { c } else { '-' }).collect())
        .unwrap_or_default();
    let repo = repo(folder);
    // ostatni wysłany commit mówi, czy wysyłka od razu aktualizuje stronę
    let pushed = repo.as_ref().filter(|_| account.is_some()).and_then(|_| git(folder, &["rev-parse", "--verify", "-q", "@{u}"]).ok());
    let host = pushed.map(|sha| hosting(folder, &sha).1).unwrap_or_default();
    Ok(Status {
        host,
        gh: installed,
        account: account.map(|(_, login)| login),
        repo,
        files: changes.send,
        skipped: changes.skipped,
        blocked: changes.blocked,
        unpushed: emails.lines().count(),
        own_email: emails.lines().any(|email| !email.ends_with("noreply.github.com") && email != crate::worktree::EMAIL),
        name,
    })
}

/// Zwraca jednorazowy kod; `gh` czeka w tle, aż wpiszesz go na github.com/login/device.
pub fn login(folder: &Path) -> Result<String, String> {
    let mut child = gh(folder, &["auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web", "--scopes", "workflow"])
        .env_remove("GH_PROMPT_DISABLED")
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("gh: {e}"))?;
    let mut lines = BufReader::new(child.stderr.take().ok_or("gh")?).lines();
    let mut seen = String::new();
    let code = lines.by_ref().map_while(Result::ok).find_map(|line| {
        seen.push_str(&line);
        seen.push('\n');
        code_in(&line)
    });
    // kod wygasa po kwadransie i wtedy `gh` sam kończy
    std::thread::spawn(move || {
        lines.map_while(Result::ok).for_each(drop);
        let _ = child.wait();
    });
    code.ok_or(seen)
}

fn code_in(line: &str) -> Option<String> {
    let is_code = |word: &&str| word.len() == 9 && word.char_indices().all(|(i, c)| if i == 4 { c == '-' } else { c.is_ascii_uppercase() || c.is_ascii_digit() });
    line.split_whitespace().find(is_code).map(String::from)
}

fn valid_name(name: &str) -> bool {
    !name.is_empty() && !name.starts_with(['-', '.']) && name.len() <= 100 && name.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
}

#[derive(Serialize)]
pub struct Published {
    url: String,
    /// wysłany commit; po nim szukamy wyników testów GitHuba
    sha: String,
}

/// Commit i push, a gdy projekt nie ma repozytorium, najpierw je zakłada.
/// `hold`: zmiany idą na gałąź `koordo-preview` zamiast na główną, więc Cloudflare nie wdraża produkcji.
pub fn publish(folder: &Path, name: &str, private: bool, message: &str, hold: bool) -> Result<Published, String> {
    let (id, login) = account(folder).1.ok_or_else(|| tr("Not signed in to GitHub.", "Nie jesteś zalogowany do GitHuba.", "No has iniciado sesión en GitHub.").to_string())?;
    let changes = changes(folder)?;
    if !changes.blocked.is_empty() {
        return Err(format!("{}: {}", tr("Looks like a password or key in", "Wygląda na hasło lub klucz w", "Parece que hay una contraseña o una clave en"), changes.blocked.join(", ")));
    }
    if let Some(branch) = git(folder, &["symbolic-ref", "--short", "-q", "HEAD"]).ok().filter(|b| b.starts_with("koordo/")) {
        return Err(format!("{} {branch}", tr("A task is not merged yet. Finish it or switch to main first:", "Zadanie nie jest jeszcze scalone. Dokończ je albo przełącz się na main:", "Hay una tarea sin fusionar. Termínala o cambia a main primero:")));
    }
    if !folder.join(".git").exists() {
        git(folder, &["init", "-q", "-b", "main"])?;
    }
    let existing = repo(folder);
    if existing.is_none() {
        if git(folder, &["remote", "get-url", "origin"]).is_ok() {
            return Err(tr("This project already points somewhere other than GitHub.", "Ten projekt ma już zdalne repozytorium poza GitHubem.", "Este proyecto ya apunta a un sitio que no es GitHub.").into());
        }
        if !valid_name(name) {
            return Err(tr("Use letters, digits, . _ - in the repository name.", "W nazwie repozytorium użyj liter, cyfr, . _ -", "Usa letras, cifras, . _ - en el nombre del repositorio.").into());
        }
    }
    if !changes.send.is_empty() {
        for chunk in changes.send.chunks(50) {
            let paths: Vec<&str> = chunk.iter().map(String::as_str).collect();
            git(folder, &[&["--literal-pathspecs", "add", "-A", "--"][..], &paths[..]].concat())?;
        }
    }
    let staged = git(folder, &["-c", "core.quotepath=false", "diff", "--cached", "--name-only", "--diff-filter=d"])?;
    let history = unsent(folder, &["--format=", "--name-only", "--diff-filter=d"]);
    if let Some(bad) = staged.lines().chain(history.lines()).find(|path| forbidden(path) || crate::memory::local_document(folder, path)) {
        return Err(format!("{}: {bad}", tr("A private file is already staged or committed", "Prywatny plik jest już dodany albo w historii", "Ya hay un archivo privado preparado o con commit")));
    }
    if !staged.is_empty() {
        let user = format!("user.name={login}");
        let email = format!("user.email={id}+{login}@users.noreply.github.com");
        let message = if message.trim().is_empty() { "Update" } else { message.trim() };
        git(folder, &["-c", &user, "-c", &email, "commit", "-q", "-m", message])?;
    }
    git(folder, &["rev-parse", "--verify", "-q", "HEAD"]).map_err(|_| tr("There is nothing to send.", "Nie ma czego wysłać.", "No hay nada que enviar.").to_string())?;
    let repo = match existing {
        Some(repo) => repo,
        None => {
            let visibility = if private { "--private" } else { "--public" };
            let out = gh(folder, &["repo", "create", name, visibility]).output().map_err(|e| format!("gh: {e}"))?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
            git(folder, &["remote", "add", "origin", &format!("https://github.com/{login}/{name}.git")])?;
            format!("{login}/{name}")
        }
    };
    // hasło daje `gh`, więc wysyłka idzie z konta pokazanego na karcie
    let push: &[&str] = if hold { &["push", "-q", "origin", "HEAD:refs/heads/koordo-preview"] } else { &["push", "-q", "-u", "origin", "HEAD"] };
    git(folder, &[&["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"][..], push].concat())?;
    Ok(Published { url: format!("https://github.com/{repo}"), sha: git(folder, &["rev-parse", "HEAD"])? })
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Ci {
    /// "none": projekt nie ma testów na GitHubie; "waiting": jeszcze nie ruszyły; dalej "running", "passed", "failed"
    state: &'static str,
    name: String,
    url: String,
    log: String,
    /// hosting, który sam buduje i wdraża ten commit: "Cloudflare", "Vercel" albo żaden ("")
    host: &'static str,
}

/// Budowania Cloudflare to „check runs” na GitHubie, a nie przebiegi Actions.
fn cloud_runs(checks: &serde_json::Value) -> Vec<serde_json::Value> {
    checks["check_runs"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| c["app"]["slug"].as_str().is_some_and(|slug| slug.contains("cloudflare")))
        .map(|c| serde_json::json!({ "status": c["status"], "conclusion": c["conclusion"], "name": c["name"], "url": c["details_url"] }))
        .collect()
}

/// Vercel zgłasza się nie jako „check run”, tylko jako status commita („Vercel” albo „Vercel – projekt”).
fn vercel_runs(status: &serde_json::Value) -> Vec<serde_json::Value> {
    status["statuses"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|s| s["context"].as_str().is_some_and(|context| context.starts_with("Vercel")))
        .map(|s| {
            let done = s["state"] != "pending";
            serde_json::json!({ "status": if done { "completed" } else { "in_progress" }, "conclusion": s["state"], "name": s["context"], "url": s["target_url"] })
        })
        .collect()
}

fn has_workflows(folder: &Path) -> bool {
    std::fs::read_dir(folder.join(".github/workflows"))
        .is_ok_and(|files| files.flatten().any(|f| f.path().extension().is_some_and(|e| e == "yml" || e == "yaml")))
}

/// Ocena z odpowiedzi `gh run list`; przy błędzie zwraca też numer nieudanego przebiegu.
fn judge(runs: &[serde_json::Value], workflows: bool) -> (Ci, Option<u64>) {
    let ci = |state: &'static str, run: Option<&serde_json::Value>| Ci {
        state,
        name: run.and_then(|r| r["name"].as_str()).unwrap_or_default().into(),
        url: run.and_then(|r| r["url"].as_str()).unwrap_or_default().into(),
        log: String::new(),
        host: "",
    };
    if runs.is_empty() {
        return (ci(if workflows { "waiting" } else { "none" }, None), None);
    }
    let bad = runs.iter().find(|r| r["status"] == "completed" && !["success", "skipped", "neutral"].iter().any(|ok| r["conclusion"] == *ok));
    match bad {
        Some(run) => (ci("failed", Some(run)), run["databaseId"].as_u64()),
        None if runs.iter().any(|r| r["status"] != "completed") => (ci("running", None), None),
        None => (ci("passed", runs.first()), None),
    }
}

fn gh_text(folder: &Path, args: &[&str]) -> Result<String, String> {
    let out = gh(folder, args).output().map_err(|e| format!("gh: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Stan przebiegu, zadania albo kroku dla karty (`Phase` w actions.ts).
fn phase(v: &serde_json::Value) -> &'static str {
    match (v["status"].as_str().unwrap_or_default(), v["conclusion"].as_str().unwrap_or_default()) {
        ("in_progress", _) => "now",
        ("completed", "success" | "neutral") => "done",
        ("completed", "skipped" | "cancelled" | "stale") => "skipped",
        ("completed", _) => "failed",
        _ => "wait",
    }
}

/// Przebieg Actions z zadaniami i krokami w kształcie `Run` z actions.ts.
fn run_card(run: &serde_json::Value, details: &serde_json::Value) -> serde_json::Value {
    let list = |v: &serde_json::Value| v.as_array().cloned().unwrap_or_default();
    let jobs: Vec<_> = list(&details["jobs"]).iter().map(|job| {
        let steps: Vec<_> = list(&job["steps"]).iter().map(|step| serde_json::json!({ "name": step["name"], "state": phase(step) })).collect();
        serde_json::json!({ "name": job["name"], "state": phase(job), "steps": steps })
    }).collect();
    serde_json::json!({
        "id": run["databaseId"], "name": run["name"], "title": run["displayTitle"], "branch": run["headBranch"], "sha": run["headSha"],
        "url": run["url"], "started": run["startedAt"], "updated": run["updatedAt"], "state": phase(run), "jobs": jobs,
    })
}

/// Trwające przebiegi Actions w repozytorium, skądkolwiek ruszyły, oraz te z `follow`, żeby karta poznała ich wynik.
// ponytail: 20 ostatnich i najwyżej 5 kart naraz; więcej, gdy ktoś ma tyle równoległych przebiegów
pub fn runs(folder: &Path, follow: &[u64]) -> Result<Vec<serde_json::Value>, String> {
    if !has_workflows(folder) {
        return Ok(Vec::new());
    }
    let list = gh_text(folder, &["run", "list", "--limit", "20", "--json", "databaseId,name,displayTitle,headBranch,headSha,status,conclusion,startedAt,updatedAt,url"])?;
    let list: Vec<serde_json::Value> = serde_json::from_str(&list).map_err(|e| e.to_string())?;
    let wanted = list.iter().filter(|run| run["status"] != "completed" || run["databaseId"].as_u64().is_some_and(|id| follow.contains(&id)));
    wanted.take(5).map(|run| {
        let details = gh_text(folder, &["run", "view", &run["databaseId"].to_string(), "--json", "jobs"])?;
        Ok(run_card(run, &serde_json::from_str(&details).map_err(|e| e.to_string())?))
    }).collect()
}

pub fn ci(folder: &Path, sha: &str) -> Result<Ci, String> {
    let run = |args: &[&str]| gh_text(folder, args);
    let list = run(&["run", "list", "--commit", sha, "--json", "databaseId,status,conclusion,name,url"])?;
    let mut runs: Vec<serde_json::Value> = serde_json::from_str(&list).map_err(|e| e.to_string())?;
    let (deployments, host) = hosting(folder, sha);
    let workflows = has_workflows(folder);
    let actions_missing = workflows && runs.is_empty();
    runs.extend(deployments);
    let (mut result, failed) = judge(&runs, workflows);
    result.host = host;
    // samo udane wdrożenie nie znaczy, że testy z Actions już przeszły
    if actions_missing && result.state == "passed" {
        result.state = "waiting";
    }
    // hosting nie daje logu bez osobnego tokenu, więc powtarzamy sprawdzenia u siebie
    if result.state == "failed" && failed.is_none() {
        let dir = crate::cloud::config_dir(folder).unwrap_or_else(|| folder.to_path_buf());
        result.log = crate::check::all(&dir).into_iter().find(|c| !c.ok).map(|c| format!("{}\n{}", c.name, c.output)).unwrap_or_default();
    }
    if let Some(id) = failed {
        let log = run(&["run", "view", &id.to_string(), "--log-failed"]).unwrap_or_default();
        let lines: Vec<&str> = log.lines().collect();
        // końcówka mówi, co się wywaliło; całość potrafi mieć tysiące linii
        result.log = lines[lines.len().saturating_sub(60)..].join("\n");
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sees_vercel_deployments() {
        let status = serde_json::json!({ "statuses": [
            { "context": "Vercel", "state": "failure", "target_url": "u" },
            { "context": "ci/other", "state": "success", "target_url": "o" },
        ] });
        let (ci, run) = judge(&vercel_runs(&status), false);
        assert_eq!((ci.state, ci.name.as_str(), run), ("failed", "Vercel", None));
        let pending = serde_json::json!({ "statuses": [{ "context": "Vercel – a", "state": "pending" }] });
        assert_eq!(judge(&vercel_runs(&pending), false).0.state, "running");
    }

    #[test]
    fn sees_cloudflare_builds() {
        let checks = serde_json::json!({ "check_runs": [
            { "app": { "slug": "github-actions" }, "name": "test", "status": "completed", "conclusion": "success" },
            { "app": { "slug": "cloudflare-workers-and-pages" }, "name": "Workers Builds: koordo", "status": "completed", "conclusion": "failure", "details_url": "u" },
        ] });
        let (ci, id) = judge(&cloud_runs(&checks), false);
        assert_eq!((ci.state, ci.name.as_str(), ci.url.as_str(), id), ("failed", "Workers Builds: koordo", "u", None));
        assert!(cloud_runs(&serde_json::Value::Null).is_empty());
    }

    /// Wymaga zalogowanego `gh`; wysyła do lokalnego repozytorium podstawionego pod github.com.
    #[test]
    #[ignore]
    fn publishes() {
        let root = std::env::temp_dir().join(format!("koordo-push-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (project, remote) = (root.join("project"), root.join("remote.git"));
        std::fs::create_dir_all(project.join("node_modules")).unwrap();
        std::fs::create_dir_all(&remote).unwrap();
        git(&remote, &["init", "-q", "--bare"]).unwrap();
        git(&project, &["init", "-q", "-b", "main"]).unwrap();
        git(&project, &["remote", "add", "origin", "https://github.com/koordo-test/demo.git"]).unwrap();
        let local = format!("url.{}.insteadOf", remote.to_string_lossy().replace('\\', "/"));
        git(&project, &["config", &local, "https://github.com/koordo-test/demo.git"]).unwrap();
        for path in ["index.html", "spacja w nazwie [1].txt", ".env", "node_modules/a.js"] {
            std::fs::write(project.join(path), "x").unwrap();
        }
        assert_eq!(publish(&project, "", true, "First", false).unwrap().url, "https://github.com/koordo-test/demo");
        let sent = git(&remote, &["-c", "core.quotepath=false", "ls-tree", "-r", "--name-only", "main"]).unwrap();
        assert_eq!(sent, "index.html\nspacja w nazwie [1].txt");
        let author = git(&remote, &["log", "-1", "--format=%ae %s", "main"]).unwrap();
        assert!(author.ends_with("@users.noreply.github.com First"), "{author}");
        // prywatny plik dodany ręcznie zatrzymuje wysyłkę
        git(&project, &["add", "-f", ".env"]).unwrap();
        assert!(publish(&project, "", true, "Second", false).err().unwrap().contains(".env"));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn run_card_shows_jobs_and_steps() {
        let step = |name: &str, status: &str, conclusion: &str| serde_json::json!({ "name": name, "status": status, "conclusion": conclusion });
        let run = serde_json::json!({ "databaseId": 50568286818u64, "name": "test", "displayTitle": "Add x", "headBranch": "main", "headSha": "a", "status": "in_progress", "conclusion": "", "startedAt": "s", "updatedAt": "u", "url": "l" });
        let mut job = step("windows", "in_progress", "");
        job["steps"] = serde_json::json!([step("a", "completed", "success"), step("b", "completed", "failure"), step("c", "completed", "skipped"), step("d", "in_progress", ""), step("e", "pending", ""), step("f", "completed", "timed_out")]);
        let card = run_card(&run, &serde_json::json!({ "jobs": [job] }));
        assert_eq!((card["id"].as_u64(), &card["state"], &card["jobs"][0]["state"]), (Some(50568286818), &"now".into(), &"now".into()));
        let states: Vec<_> = card["jobs"][0]["steps"].as_array().unwrap().iter().map(|s| s["state"].as_str().unwrap()).collect();
        assert_eq!(states, ["done", "failed", "skipped", "now", "wait", "failed"]);
        assert_eq!(phase(&step("q", "queued", "")), "wait");
        assert_eq!(run_card(&run, &serde_json::Value::Null)["jobs"], serde_json::json!([]));
    }

    /// Wymaga sieci i `gh`: `cargo test -- --ignored live_runs`
    #[test]
    #[ignore]
    fn live_runs() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let list = gh_text(root, &["run", "list", "--limit", "1", "--json", "databaseId", "--jq", ".[0].databaseId"]).unwrap();
        let id: u64 = list.trim().parse().unwrap();
        let found = runs(root, &[id]).unwrap();
        println!("{}", serde_json::to_string(&found).unwrap());
        assert!(found.iter().any(|run| run["id"] == id && !run["jobs"].as_array().unwrap().is_empty()));
    }

    #[test]
    fn judges_github_runs() {
        let run = |status: &str, conclusion: &str| serde_json::json!({ "databaseId": 7, "status": status, "conclusion": conclusion, "name": "CI", "url": "u" });
        assert_eq!(judge(&[], false).0.state, "none");
        assert_eq!(judge(&[], true).0.state, "waiting");
        assert_eq!(judge(&[run("in_progress", ""), run("completed", "success")], true).0.state, "running");
        assert_eq!(judge(&[run("completed", "success"), run("completed", "skipped")], true).0.state, "passed");
        let (failed, id) = judge(&[run("in_progress", ""), run("completed", "failure")], true);
        assert_eq!((failed.state, failed.name.as_str(), id), ("failed", "CI", Some(7)));
    }

    #[test]
    fn excludes_local_state_and_auth_files() {
        for name in ["historia.json", "historia.json.tmp", "resend.json", "remote.json", "scripts.json", "sub/.dev.vars.local", ".npmrc", ".netrc"] {
            assert!(forbidden(name), "{name}");
        }
        assert!(!forbidden("src/fixtures/historia.json"));
    }

    #[test]
    fn keeps_secrets_at_home() {
        let dir = std::env::temp_dir().join(format!("koordo-publish-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        for sub in ["node_modules", ".koordo", "app"] {
            std::fs::create_dir_all(dir.join(sub)).unwrap();
        }
        let key = format!("const key = 'ghp_{}';", "a".repeat(36));
        for (path, text) in [("app/page.js", "ok"), (".env.local", "X=1"), ("node_modules/a.js", ""), (".koordo/shot.png", ""), (".env.example", "X="), ("config.js", &key)] {
            std::fs::write(dir.join(path), text).unwrap();
        }
        let found = changes(&dir).unwrap();
        assert_eq!(found.send, [".env.example", "app/page.js"]);
        assert_eq!((found.skipped, found.blocked), (3, vec!["config.js".to_string()]));
        assert!(!dir.join(".git").exists(), "podgląd nie zakłada repozytorium");
        std::thread::scope(|scope| {
            let parallel: Vec<_> = (0..4).map(|_| scope.spawn(|| changes(&dir).map(|c| c.send.len()))).collect();
            for one in parallel {
                assert_eq!(one.join().unwrap(), Ok(2));
            }
        });
        let _ = std::fs::remove_dir_all(dir);

        let patch = format!("diff --git a/a.js b/a.js\n+++ b/a.js\n+{key}\ndiff --git a/b.js b/b.js\n+++ b/b.js\n-{key}\n+ok");
        assert_eq!(leaked_in(&patch), ["a.js"]);
        assert!(!secret_in("[(\"ghp_\", 36), (\"AKIA\", 16)]"));
        assert_eq!(code_in("! First copy your one-time code: AB12-CD34").as_deref(), Some("AB12-CD34"));
        assert!(valid_name("koordo.dev") && !valid_name("-x") && !valid_name("a b") && !valid_name(""));
    }
}
