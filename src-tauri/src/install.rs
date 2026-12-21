//! Instalacja programów z karty „Programy do zainstalowania” menedżerem pakietów systemu:
//! winget na Windowsie, Homebrew na macOS, apt, dnf albo pacman na Linuksie. Agenci zostają przy stronie programu.

use crate::engine::{hidden, tr};
use std::path::{Path, PathBuf};

/// Program z PATH. Aliasy z WindowsApps (np. winget) nie dają się otworzyć, więc wystarczy, że istnieją.
fn on_path(name: &str) -> Option<PathBuf> {
    let exe = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).map(|dir| dir.join(&exe)).find(|path| path.symlink_metadata().is_ok())
}

/// Okno uruchomione z Findera nie ma Homebrew na PATH, więc szukamy go też w jego stałych miejscach.
fn brew() -> Option<PathBuf> {
    ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"].map(PathBuf::from).into_iter().find(|path| path.is_file()).or_else(|| on_path("brew"))
}

/// Polecenie instalacji na tym komputerze; `None`, gdy nie ma czym zainstalować (wtedy zostaje strona programu).
pub fn plan(program: &str) -> Option<Vec<String>> {
    let os = std::env::consts::OS;
    let tool = match os {
        "windows" => on_path("winget"),
        "macos" => brew(),
        _ => None,
    };
    // pkexec pyta o hasło we własnym okienku, bo program nie ma terminala
    let linux = on_path("pkexec").and_then(|_| ["apt-get", "dnf", "pacman"].into_iter().find(|m| on_path(m).is_some()));
    command(program, os, tool.as_deref(), linux)
}

pub(crate) fn command(program: &str, os: &str, tool: Option<&Path>, linux: Option<&str>) -> Option<Vec<String>> {
    let words = |list: &[&str]| list.iter().map(|w| w.to_string()).collect::<Vec<_>>();
    match os {
        "windows" => {
            tool?;
            let id = match program {
                "git" => "Git.Git",
                "gh" => "GitHub.cli",
                "glab" => "GLab.GLab",
                "node" => "OpenJS.NodeJS.LTS",
                "python" => "Python.Python.3.14",
                _ => return None,
            };
            // --no-upgrade: kliknięcie niczego nie aktualizuje, gdy program już jest, tylko nie było go na PATH
            let mut args = words(&["winget", "install", "--id", id, "-e", "--silent", "--accept-source-agreements", "--accept-package-agreements", "--disable-interactivity", "--no-upgrade"]);
            // bez PrependPath instalator Pythona nie dopisuje się do PATH i agenci go nie znajdą
            if program == "python" {
                args.extend(words(&["--override", "/quiet InstallAllUsers=0 PrependPath=1 Include_launcher=1"]));
            }
            Some(args)
        }
        "macos" => {
            if !matches!(program, "git" | "gh" | "glab" | "node" | "python") {
                return None;
            }
            Some(vec![tool?.to_string_lossy().into_owned(), "install".into(), program.into()])
        }
        _ => {
            let manager = linux?;
            let names = match (program, manager) {
                ("node", _) => "nodejs npm",
                ("python", "pacman") => "python",
                ("python", _) => "python3",
                ("gh", "pacman") => "github-cli",
                ("git" | "gh" | "glab", _) => program,
                _ => return None,
            };
            let run = match manager {
                "apt-get" => format!("apt-get update && apt-get install -y {names}"),
                "dnf" => format!("dnf install -y {names}"),
                _ => format!("pacman -S --noconfirm {names}"),
            };
            Some(vec!["pkexec".into(), "sh".into(), "-c".into(), run])
        }
    }
}

/// Instaluje i od razu dopisuje nowe foldery do PATH, żeby Koordo i agenci widzieli program bez ponownego uruchomienia.
pub fn run(program: &str) -> Result<(), String> {
    let plan = plan(program).ok_or_else(|| tr("There is no installer on this computer. Download the program from its page.", "Na tym komputerze nie ma czym zainstalować. Pobierz program ze strony.", "No hay con qué instalar en este equipo. Descarga el programa desde su página.").to_string())?;
    let output = crate::check::output(hidden(&plan[0]).args(&plan[1..]), 1800).map_err(|e| e.to_string())?;
    refresh_path();
    if output.status.success() {
        return Ok(());
    }
    let text = [output.stdout, output.stderr].map(|o| String::from_utf8_lossy(&o).into_owned()).join("\n");
    // paski postępu wingeta to same znaki graficzne
    let mut lines: Vec<&str> = text.lines().map(str::trim).filter(|l| l.chars().any(char::is_alphanumeric)).rev().take(2).collect();
    lines.reverse();
    Err(format!("{} {program}: {}", tr("Could not install", "Nie udało się zainstalować", "No se pudo instalar"), lines.join(" ")))
}

fn refresh_path() {
    let old = std::env::var_os("PATH").unwrap_or_default();
    let mut dirs: Vec<PathBuf> = std::env::split_paths(&old).collect();
    let fresh: Vec<PathBuf> = if cfg!(windows) {
        let ask = "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')";
        let text = crate::check::output(hidden("powershell").args(["-NoProfile", "-Command", ask]), 30).map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
        std::env::split_paths(&text).collect()
    } else {
        brew().and_then(|b| b.parent().map(Path::to_path_buf)).into_iter().collect()
    };
    for dir in fresh {
        if !dir.as_os_str().is_empty() && !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }
    if let Ok(path) = std::env::join_paths(dirs) {
        // SAFETY: Koordo czyta zmienne środowiska tylko przez std, a std pilnuje ich wspólną blokadą
        unsafe { std::env::set_var("PATH", path) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_system_gets_its_own_command() {
        let brew = Path::new("/opt/homebrew/bin/brew");
        let win = command("python", "windows", Some(Path::new("winget.exe")), None).unwrap();
        assert!(win.join(" ").contains("--id Python.Python.3.14") && win.iter().any(|w| w.contains("PrependPath=1")));
        assert_eq!(command("node", "macos", Some(brew), None).unwrap(), ["/opt/homebrew/bin/brew", "install", "node"]);
        assert_eq!(command("gh", "linux", None, Some("pacman")).unwrap()[3], "pacman -S --noconfirm github-cli");
        assert_eq!(command("node", "linux", None, Some("apt-get")).unwrap()[3], "apt-get update && apt-get install -y nodejs npm");
        // bez menedżera pakietów i dla agentów zostaje strona programu
        assert!(command("git", "windows", None, None).is_none() && command("git", "linux", None, None).is_none());
        assert!(command("claude", "macos", Some(brew), None).is_none());
    }
}
