//! Aktualizacja z GitHuba. Koordo instaluje się przez `git clone`, więc aktualizacja to pobranie
//! nowych commitów i przebudowanie przez `start.bat`.

use crate::engine::tr;
use serde::Serialize;
use std::path::Path;
use std::process::Command;

#[derive(Serialize, Debug)]
pub struct Update {
    /// skrót commita, na którym działa program
    current: String,
    /// tematy commitów, których jeszcze tu nie ma
    news: Vec<String>,
}

pub fn git(root: &Path, args: &[&str]) -> Result<String, String> {
    let mut command = Command::new("git");
    // publiczne repozytorium nie wymaga hasła; bez okna nie ma gdzie o nie pytać
    command.args(args).current_dir(root).env("GIT_TERMINAL_PROMPT", "0");
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
    let out = command.output().map_err(|e| format!("git: {e}"))?;
    if !out.status.success() {
        return Err(format!("git: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim_end().to_string())
}

pub fn check(root: &Path) -> Result<Update, String> {
    if !root.join(".git").exists() {
        return Err(tr(
            "Updates work when Koordo was installed with git clone.",
            "Aktualizacje działają, gdy Koordo zainstalowano przez git clone.",
        )
        .into());
    }
    git(root, &["fetch", "--quiet"])?;
    let news = git(root, &["log", "--format=%s", "HEAD..@{u}"])?;
    Ok(Update { current: git(root, &["rev-parse", "--short", "HEAD"])?, news: news.lines().map(String::from).collect() })
}

/// Tylko do przodu: własnych zmian w kodzie nie nadpisze, zamiast tego zwróci błąd.
pub fn apply(root: &Path) -> Result<(), String> {
    git(root, &["merge", "--ff-only", "--quiet", "@{u}"]).map(drop)
}

/// Okno z budowaniem czeka, aż ten program się zamknie, bo działającego pliku .exe nie da się podmienić.
pub fn rebuild(root: &Path) -> Result<(), String> {
    let mut command = Command::new("cmd");
    command.args(["/c", "start.bat", "-Wait", &std::process::id().to_string()]).current_dir(root);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0000_0010); // własne okno: widać postęp i błędy
    command.spawn().map(drop).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_and_takes_news() {
        let base = std::env::temp_dir().join(format!("koordo-update-{}", std::process::id()));
        let (origin, clone) = (base.join("origin"), base.join("clone"));
        std::fs::create_dir_all(&origin).unwrap();
        let commit = |name: &str| {
            std::fs::write(origin.join(name), name).unwrap();
            git(&origin, &["add", "-A"]).unwrap();
            git(&origin, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", name]).unwrap();
        };
        git(&origin, &["init", "-q"]).unwrap();
        commit("pierwszy");
        git(&base, &["clone", "-q", "origin", "clone"]).unwrap();
        assert!(check(&clone).unwrap().news.is_empty());
        commit("nowość");
        assert_eq!(check(&clone).unwrap().news, ["nowość"]);
        apply(&clone).unwrap();
        assert!(clone.join("nowość").is_file() && check(&clone).unwrap().news.is_empty());
        let _ = std::fs::remove_dir_all(&base);
    }
}
