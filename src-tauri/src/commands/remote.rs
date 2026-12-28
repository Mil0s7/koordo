//! Praca zdalna: konto Koordo i telefon w tej samej sieci.

use super::files::browse;
use crate::{engine, lan, oauth, vault};
use std::collections::HashMap;
use std::sync::Mutex;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{Emitter, Manager, State};

/// Konta Koordo. Klucz jest jawny (ten sam wysyła koordo.dev), a dostępu pilnują reguły w bazie. Nigdy nie wpisuj tu `sb_secret_` ani `service_role`.
pub(crate) const ACCOUNTS: &str = r#"{"url":"https://ojhgrbcfranralodgjao.supabase.co","anonKey":"sb_publishable_1onb76eWBJfb7iw-WadlXw_aTZHUmfs"}"#;

/// Adres i klucz publiczny Supabase, przez który komputer łączy się z przeglądarką. `remote.json` obok koordo.json wskazuje własny projekt.
#[tauri::command(async)]
pub(crate) fn remote_config() -> Option<Value> {
    remote_from(std::fs::read_to_string("remote.json"))
}

/// Tylko brak pliku oznacza konta Koordo: zepsuty plik nie może po cichu przełączyć na cudzy serwer.
pub(crate) fn remote_from(file: std::io::Result<String>) -> Option<Value> {
    let text = match file {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => ACCOUNTS.to_string(),
        other => other.ok()?,
    };
    let config: Value = serde_json::from_str(&text).ok()?;
    let url = config["url"].as_str().filter(|u| u.starts_with("https://") && u.ends_with(".supabase.co"))?;
    Some(serde_json::json!({ "url": url, "anonKey": config["anonKey"].as_str()?, "vault": vault::available(REMOTE) }))
}

pub(crate) const REMOTE: &str = "Koordo/Remote";

#[tauri::command(async)]
pub(crate) fn remote_session(text: String, seal: bool) -> Result<String, String> {
    if seal { vault::seal(REMOTE, &text) } else { vault::open(REMOTE, &text) }
}

#[tauri::command(async)]
pub(crate) fn account_start(account: State<oauth::Account>) -> Result<String, String> {
    account.start()
}

#[tauri::command(async)]
pub(crate) fn account_wait(account: State<oauth::Account>) -> Result<String, String> {
    account.wait()
}

#[tauri::command]
pub(crate) fn account_cancel(account: State<oauth::Account>) {
    account.cancel()
}

/// Polecenia z przeglądarki, które czekają na odpowiedź okna.
#[derive(Default)]
pub(crate) struct Asked(Mutex<HashMap<u64, std::sync::mpsc::Sender<String>>>, AtomicU64);

#[tauri::command(async)]
pub(crate) fn lan_start(app: tauri::AppHandle, lan: State<lan::Lan>) -> Result<lan::Link, String> {
    let assets = app.clone();
    lan.start(lan::Host {
        // to okno zna stan, więc ono wykonuje polecenie; tu tylko czekamy na odpowiedź
        call: Box::new(move |body| {
            let asked = app.state::<Asked>();
            let id = asked.1.fetch_add(1, Ordering::SeqCst);
            let (answer, wait) = std::sync::mpsc::channel();
            asked.0.lock().ok()?.insert(id, answer);
            let got = app.emit("remote-request", serde_json::json!({ "id": id, "body": body })).ok().and_then(|()| wait.recv_timeout(std::time::Duration::from_secs(600)).ok());
            asked.0.lock().ok()?.remove(&id);
            got
        }),
        asset: Box::new(move |path| assets.asset_resolver().get(path.into()).map(|a| (a.mime_type, a.bytes))),
    })
}

#[tauri::command]
pub(crate) fn lan_reply(asked: State<Asked>, id: u64, body: String) {
    if let Some(answer) = asked.0.lock().ok().and_then(|mut waiting| waiting.remove(&id)) {
        let _ = answer.send(body);
    }
}

#[tauri::command]
pub(crate) fn lan_current(lan: State<lan::Lan>) -> Option<lan::Link> {
    lan.current()
}

/// Foldery do wyboru projektu z przeglądarki, gdzie nie widać systemowego okna.
#[tauri::command(async)]
pub(crate) fn list_dirs(path: String) -> Result<Value, String> {
    let dir = if path.trim().is_empty() { engine::home("") } else { PathBuf::from(path) };
    let mut dirs: Vec<String> = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| !name.starts_with('.') && !name.starts_with('$'))
        .collect();
    dirs.sort_by_key(|name| name.to_lowercase());
    Ok(serde_json::json!({ "path": dir, "parent": dir.parent(), "dirs": dirs }))
}

/// Klikalny adres w karcie telefonu: otwiera tylko ten, który sami podaliśmy.
#[tauri::command]
pub(crate) fn lan_open(lan: State<lan::Lan>) -> Result<(), String> {
    lan.url().map_or(Ok(()), browse)
}

#[tauri::command]
pub(crate) fn lan_publish(lan: State<lan::Lan>, shot: String) {
    lan.publish(shot);
}

#[tauri::command(async)]
pub(crate) fn lan_stop(lan: State<lan::Lan>) {
    lan.stop();
}

#[cfg(test)]
mod tests {
    #[test]
    fn clone_signs_in_without_remote_json() {
        let own = super::remote_from(Err(std::io::ErrorKind::NotFound.into())).unwrap();
        assert!(own["anonKey"].as_str().unwrap().starts_with("sb_publishable_"));
        let other = super::remote_from(Ok(r#"{"url":"https://x.supabase.co","anonKey":"k"}"#.into())).unwrap();
        assert_eq!(other["url"], "https://x.supabase.co");
        assert!(super::remote_from(Ok("{".into())).is_none());
        assert!(super::remote_from(Err(std::io::ErrorKind::PermissionDenied.into())).is_none());
    }
}
