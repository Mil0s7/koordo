//! Google Cloud CLI owns the credentials. Koordo remembers only the default project.
use crate::engine::{hidden, home, tr};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

fn selection(folder: &Path) -> PathBuf {
    let key = Sha256::digest(crate::worktree::key(folder).as_bytes());
    home(".local/share/koordo/gcloud").join(URL_SAFE_NO_PAD.encode(key))
}

pub(crate) fn valid(id: &str) -> bool {
    (6..=30).contains(&id.len())
        && id.as_bytes()[0].is_ascii_lowercase()
        && !id.ends_with('-')
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

pub fn linked(folder: &Path) -> Option<String> {
    std::fs::read_to_string(selection(folder))
        .ok()
        .filter(|id| valid(id))
}

fn run(args: &[&str], timeout: u64) -> Result<String, String> {
    let mut cmd = hidden(if cfg!(windows) {
        "gcloud.cmd"
    } else {
        "gcloud"
    });
    cmd.current_dir(home("")).args(args).arg("--quiet");
    let out = crate::check::output(&mut cmd, timeout).map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(tr(
            "Check your gcloud sign-in and project permissions.",
            "Sprawdź logowanie gcloud i uprawnienia do projektu.",
            "Comprueba tu sesión de gcloud y los permisos del proyecto.",
        )
        .into());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_owned())
}

#[tauri::command(async)]
pub fn gcloud_status(folder: PathBuf, login: bool) -> Result<Value, String> {
    let project = linked(&folder);
    let node = crate::check::output(hidden("node").current_dir(home("")).arg("--version"), 5)
        .is_ok_and(|o| {
            o.status.success()
                && String::from_utf8_lossy(&o.stdout)
                    .trim_start_matches('v')
                    .split('.')
                    .next()
                    .and_then(|v| v.parse::<u32>().ok())
                    .is_some_and(|v| v >= 20)
        });
    let npx = crate::check::output(
        hidden(if cfg!(windows) { "npx.cmd" } else { "npx" })
            .current_dir(home(""))
            .arg("--version"),
        8,
    )
    .is_ok_and(|o| o.status.success());
    let found = || run(&["--version"], 12).is_ok();
    // installed after Koordo started: its folder is only on the system PATH
    let installed = found() || {
        crate::install::refresh_path();
        found()
    };
    let mut status = json!({"node":node && npx, "installed":installed, "project":project});
    if !installed || !node || !npx {
        return Ok(status);
    }
    if login {
        run(&["auth", "login"], 300)?;
    }
    let account = run(
        &[
            "auth",
            "list",
            "--filter=status:ACTIVE",
            "--format=value(account)",
        ],
        15,
    )?;
    if !account.is_empty() {
        status["account"] = json!(account);
        match run(
            &[
                "projects",
                "list",
                "--filter=lifecycleState:ACTIVE",
                "--format=value(projectId)",
            ],
            45,
        ) {
            Ok(list) => {
                status["projects"] = json!(
                    list.lines()
                        .map(str::trim)
                        .filter(|id| valid(id))
                        .collect::<Vec<_>>()
                )
            }
            Err(message) => status["error"] = json!(message),
        }
    }
    Ok(status)
}

#[tauri::command(async)]
pub fn gcloud_select(folder: PathBuf, project: Option<String>) -> Result<(), String> {
    let path = selection(&folder);
    let Some(id) = project else {
        return match std::fs::remove_file(path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        };
    };
    if !valid(&id) {
        return Err("Invalid Google Cloud project ID".into());
    }
    if run(
        &["projects", "describe", &id, "--format=value(projectId)"],
        30,
    )? != id
    {
        return Err("Google Cloud project ID mismatch".into());
    }
    std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    std::fs::write(path, id).map_err(|e| e.to_string())
}

#[test]
#[ignore = "requires Google Cloud CLI on PATH"]
fn gcloud_cli_can_read_local_configuration() {
    assert!(
        run(&["--version"], 30)
            .unwrap()
            .contains("Google Cloud SDK")
    );
    run(
        &[
            "auth",
            "list",
            "--filter=status:ACTIVE",
            "--format=value(account)",
        ],
        30,
    )
    .unwrap();
}

#[test]
fn validates_project_ids_before_invoking_cli() {
    assert!(valid("koordo-123456"));
    for bad in [
        "",
        "short",
        "-flag123",
        "test123-",
        "project & echo",
        "../project",
        "test\nproject",
        "PROJECT",
    ] {
        assert!(!valid(bad));
    }
}
