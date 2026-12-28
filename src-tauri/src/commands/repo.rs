//! GitHub i GitLab.

use super::run::Held;
use crate::{check, cloud, engine, publish};
use std::path::PathBuf;
use tauri::State;

#[tauri::command(async)]
pub(crate) fn repo_status(site: publish::Site, folder: PathBuf) -> Result<publish::Status, String> {
    publish::status(site, &folder)
}

#[tauri::command(async)]
pub(crate) fn repo_login(site: publish::Site, folder: PathBuf) -> Result<String, String> {
    publish::login(site, &folder)
}

#[tauri::command(async)]
pub(crate) fn repo_publish(held: State<Held>, site: publish::Site, folder: PathBuf, name: String, private: bool, message: String, hold: bool) -> Result<publish::Published, String> {
    held.accept(&folder);
    // push może od razu zmienić stronę (Workers Builds), więc najpierw sprawdzenia
    if let Some(dir) = cloud::config_dir(&folder) {
        if let Some(failed) = check::before_deploy(&dir).into_iter().find(|c| !c.ok) {
            let why = engine::tr("Not sent, a check fails", "Nie wysyłam, nie przechodzi sprawdzenie", "No enviado, una comprobación falla");
            return Err(format!("{why}: {}\n{}", failed.name, failed.output));
        }
    }
    publish::publish(site, &folder, &name, private, &message, hold)
}

#[tauri::command(async)]
pub(crate) fn github_runs(folder: PathBuf, follow: Vec<u64>) -> Result<Vec<serde_json::Value>, String> {
    publish::runs(&folder, &follow)
}

#[tauri::command(async)]
pub(crate) fn github_issues(folder: PathBuf) -> Result<serde_json::Value, String> {
    publish::issues(&folder)
}

#[tauri::command(async)]
pub(crate) fn github_ci(folder: PathBuf, sha: String) -> Result<publish::Ci, String> {
    publish::ci(&folder, &sha)
}

/// „właściciel/nazwa”, gdy origin projektu jest na GitHubie. Tylko odczyt `.git/config`.
#[tauri::command]
pub(crate) fn github(folder: PathBuf) -> Option<String> {
    publish::Site::Github.repo(&folder)
}

/// Jak `github`, dla gitlab.com; projekt może leżeć w podgrupie („grupa/podgrupa/nazwa”).
#[tauri::command]
pub(crate) fn gitlab(folder: PathBuf) -> Option<String> {
    publish::Site::Gitlab.repo(&folder)
}

/// Zwraca samą nazwę repozytorium, więc hasło lub token z adresu nie trafia do okna.
pub(crate) fn origin_repo(config: &str, domain: &str) -> Option<String> {
    let origin = config.split(r#"[remote "origin"]"#).nth(1)?.split("
[").next()?;
    let url = origin.lines().find_map(|line| line.trim().strip_prefix("url")?.trim_start().strip_prefix('='))?.trim();
    let path = url.split_once(domain).filter(|(before, _)| before.ends_with(['/', '@']))?.1;
    let repo = path.strip_prefix([':', '/'])?.trim_end_matches('/').trim_end_matches(".git");
    repo.contains('/').then(|| repo.to_string())
}

#[cfg(test)]
mod tests {
    #[test]
    fn github_origin() {
        let at = |domain: &str, url: &str| super::origin_repo(&format!("[core]
[remote \"origin\"]
	url = {url}
	fetch = x
[branch \"main\"]
"), domain);
        let repo = |url: &str| at("github.com", url);
        let lab = |url: &str| at("gitlab.com", url);
        assert_eq!(lab("https://gitlab.com/group/sub/b.git").as_deref(), Some("group/sub/b"));
        assert_eq!(lab("git@gitlab.com:a/b.git").as_deref(), Some("a/b"));
        assert_eq!(lab("https://oauth2:token@gitlab.com/a/b.git").as_deref(), Some("a/b"));
        assert_eq!(lab("https://github.com/a/b.git"), None);
        assert_eq!(repo("https://github.com/a/b.git").as_deref(), Some("a/b"));
        assert_eq!(repo("git@github.com:a/b").as_deref(), Some("a/b"));
        assert_eq!(repo("https://user:token@github.com/a/b.git").as_deref(), Some("a/b"));
        assert_eq!(repo("https://gitlab.com/a/b.git"), None);
        assert_eq!(repo("https://notgithub.com/a/b"), None);
    }
}
