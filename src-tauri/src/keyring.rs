//! Dane logowania na macOS i Linuksie: zaszyfrowany plik (AES-256-GCM), a klucz do niego w pęku kluczy systemu.
//! Odpowiednik vault.rs z Windows. Pęk obsługują programy systemu (`security`, `secret-tool`): nasza aplikacja nie ma stałego
//! podpisu, więc macOS pytałby o hasło po każdej aktualizacji. Gdzie pęku nie ma, plik zostaje jawny, tylko dla właściciela (oauth.rs).
use base64::{engine::general_purpose::STANDARD, Engine};
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN};
use std::collections::HashMap;
use std::io::Write;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

pub const PREFIX: &str = "koordo-keyring-v1:";
type Key = [u8; 32];
static KEYS: Mutex<Option<HashMap<String, Key>>> = Mutex::new(None);
/// Pęk raz odmówił zapisu: nie pytamy użytkownika o hasło przy każdym odczycie.
static REFUSED: AtomicBool = AtomicBool::new(false);

/// Odczyt klucza; `None`, gdy pęk działa, ale klucza w nim nie ma.
fn lookup(name: &str) -> Result<Option<Key>, String> {
    let mut command = if cfg!(target_os = "macos") {
        let mut command = Command::new("/usr/bin/security");
        command.args(["find-generic-password", "-a", "koordo", "-s", name, "-w"]);
        command
    } else {
        let mut command = Command::new("secret-tool");
        command.args(["lookup", "app", "koordo", "store", name]);
        command
    };
    let out = crate::check::output(&mut command, 60).map_err(|e| e.to_string())?;
    let error = String::from_utf8_lossy(&out.stderr).trim().to_string();
    if !out.status.success() {
        // 44: errSecItemNotFound; secret-tool przy braku wpisu nic nie wypisuje
        let absent = if cfg!(target_os = "macos") { out.status.code() == Some(44) } else { error.is_empty() };
        return if absent { Ok(None) } else { Err(error) };
    }
    let text = String::from_utf8_lossy(&out.stdout);
    STANDARD.decode(text.trim()).ok().and_then(|bytes| bytes.try_into().ok()).map(Some).ok_or_else(|| "Invalid Koordo credential".into())
}

/// Klucz idzie przez stdin, żeby nie było go widać na liście procesów.
fn store(name: &str, key: &Key) -> Result<(), String> {
    let secret = STANDARD.encode(key);
    let (mut command, input) = if cfg!(target_os = "macos") {
        let mut command = Command::new("/usr/bin/security");
        command.arg("-i");
        (command, format!("add-generic-password -a koordo -s \"{name}\" -w \"{secret}\"\n"))
    } else {
        let mut command = Command::new("secret-tool");
        command.args(["store", "--label", "Koordo", "app", "koordo", "store", name]);
        (command, secret)
    };
    let mut child = command.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
    child.stdin.take().ok_or("stdin")?.write_all(input.as_bytes()).map_err(|e| e.to_string())?;
    // zablokowany pęk pokazuje okienko z hasłem
    let until = std::time::Instant::now() + std::time::Duration::from_secs(60);
    while child.try_wait().map_err(|e| e.to_string())?.is_none() {
        if std::time::Instant::now() >= until {
            crate::engine::kill_tree(&mut child);
            let _ = child.wait();
            return Err("The keyring did not answer".into());
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    Ok(())
}

fn key(name: &str, create: bool) -> Result<Key, String> {
    if !name.chars().all(|c| c.is_ascii_alphanumeric() || "/-_.".contains(c)) {
        return Err(format!("? {name}"));
    }
    let mut keys = KEYS.lock().map_err(|e| e.to_string())?;
    let keys = keys.get_or_insert_default();
    if let Some(key) = keys.get(name) {
        return Ok(*key);
    }
    let key = match lookup(name)? {
        Some(key) => key,
        None if !create => return Err("No Koordo credential in the keyring".into()),
        None => {
            let mut key = Key::default();
            getrandom::fill(&mut key).map_err(|e| e.to_string())?;
            store(name, &key)?;
            // `security -i` kończy się bez błędu także wtedy, gdy nic nie zapisał
            if lookup(name)? != Some(key) {
                return Err("The keyring did not keep the credential".into());
            }
            key
        }
    };
    keys.insert(name.into(), key);
    Ok(key)
}

/// Czy da się szyfrować. Bez pęku (np. Linux bez GNOME Keyring i KWallet) dane zostają w zwykłym pliku.
pub fn available(name: &str) -> bool {
    !REFUSED.load(Ordering::Relaxed) && key(name, true).inspect_err(|_| REFUSED.store(true, Ordering::Relaxed)).is_ok()
}

fn cipher(key: &Key) -> Result<LessSafeKey, String> {
    UnboundKey::new(&AES_256_GCM, key).map(LessSafeKey::new).map_err(|e| e.to_string())
}

fn encrypt(key: &Key, name: &str, text: &str) -> Result<String, String> {
    let mut nonce = [0; NONCE_LEN];
    getrandom::fill(&mut nonce).map_err(|e| e.to_string())?;
    let mut data = text.as_bytes().to_vec();
    cipher(key)?.seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::from(name.as_bytes()), &mut data).map_err(|e| e.to_string())?;
    Ok(format!("{PREFIX}{}", STANDARD.encode([&nonce[..], &data].concat())))
}

fn decrypt(key: &Key, name: &str, text: &str) -> Result<String, String> {
    let mut data = STANDARD.decode(text.strip_prefix(PREFIX).ok_or("Unknown storage format")?).map_err(|e| e.to_string())?;
    if data.len() < NONCE_LEN {
        return Err("Unknown storage format".into());
    }
    let mut sealed = data.split_off(NONCE_LEN);
    let nonce = Nonce::try_assume_unique_for_key(&data).map_err(|e| e.to_string())?;
    let plain = cipher(key)?.open_in_place(nonce, Aad::from(name.as_bytes()), &mut sealed).map_err(|e| e.to_string())?;
    String::from_utf8(plain.to_vec()).map_err(|e| e.to_string())
}

pub fn seal(name: &str, text: &str) -> Result<String, String> {
    encrypt(&key(name, true)?, name, text)
}

pub fn open(name: &str, text: &str) -> Result<String, String> {
    decrypt(&key(name, false)?, name, text)
}

#[cfg(test)]
pub fn remove_test_key(name: &str) {
    assert!(name.starts_with("Koordo/test-"));
    if cfg!(target_os = "macos") {
        let _ = Command::new("/usr/bin/security").args(["delete-generic-password", "-a", "koordo", "-s", name]).output();
    } else {
        let _ = Command::new("secret-tool").args(["clear", "app", "koordo", "store", name]).output();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypts_and_detects_changes() {
        let sealed = encrypt(&[7; 32], "a", "tajne").unwrap();
        assert!(!sealed.contains("tajne") && sealed != encrypt(&[7; 32], "a", "tajne").unwrap());
        assert_eq!(decrypt(&[7; 32], "a", &sealed).unwrap(), "tajne");
        assert!(decrypt(&[8; 32], "a", &sealed).is_err() && decrypt(&[7; 32], "b", &sealed).is_err());
        assert!(decrypt(&[7; 32], "a", PREFIX).is_err() && decrypt(&[7; 32], "a", "{}").is_err());
    }
}
