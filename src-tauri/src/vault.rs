//! Windows user DPAPI, with per-store entropy kept in Credential Manager.
//! The ciphertext may exceed the size limit of a generic credential.
use base64::{Engine, engine::general_purpose::STANDARD};
use std::ptr::{null, null_mut};
use windows_sys::Win32::{
    Foundation::{ERROR_NOT_FOUND, LocalFree},
    Security::{Credentials::*, Cryptography::*},
};

pub const PREFIX: &str = "koordo-dpapi-v1:";
static ACCESS: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn wide(name: &str) -> Vec<u16> {
    name.encode_utf16().chain([0]).collect()
}

fn key(name: &str, create: bool) -> Result<[u8; 32], String> {
    let _guard = ACCESS.lock().map_err(|e| e.to_string())?;
    let mut name = wide(name);
    let mut credential = null_mut();
    let mut bytes = [0; 32];
    // SAFETY: NUL-terminated target, OS-owned result copied before CredFree.
    unsafe {
        if CredReadW(name.as_ptr(), CRED_TYPE_GENERIC, 0, &mut credential) != 0 {
            let item = &*credential;
            let valid = item.CredentialBlobSize == 32 && !item.CredentialBlob.is_null();
            if valid {
                bytes.copy_from_slice(std::slice::from_raw_parts(item.CredentialBlob, 32));
            }
            CredFree(credential.cast());
            return valid
                .then_some(bytes)
                .ok_or_else(|| "Invalid Koordo credential".into());
        }
        let error = std::io::Error::last_os_error();
        if !create || error.raw_os_error() != Some(ERROR_NOT_FOUND as i32) {
            return Err(error.to_string());
        }
        getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
        let entry = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: name.as_mut_ptr(),
            CredentialBlobSize: bytes.len() as u32,
            CredentialBlob: bytes.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        if CredWriteW(&entry, 0) == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
    }
    Ok(bytes)
}

fn transform(name: &str, input: &[u8], protect: bool) -> Result<Vec<u8>, String> {
    let mut entropy = key(name, protect)?;
    let salt = CRYPT_INTEGER_BLOB {
        cbData: 32,
        pbData: entropy.as_mut_ptr(),
    };
    let data = CRYPT_INTEGER_BLOB {
        cbData: input.len().try_into().map_err(|_| "Too large")?,
        pbData: input.as_ptr().cast_mut(),
    };
    let mut out = CRYPT_INTEGER_BLOB::default();
    // SAFETY: both input blobs remain live throughout the call. DPAPI allocates
    // the output with LocalAlloc. Only copy it on success and free it once.
    unsafe {
        let ok = if protect {
            CryptProtectData(
                &data,
                null(),
                &salt,
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &data,
                null_mut(),
                &salt,
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let bytes = if out.cbData == 0 {
            vec![]
        } else {
            std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec()
        };
        LocalFree(out.pbData.cast());
        Ok(bytes)
    }
}

/// Na Windowsie magazyn poświadczeń jest zawsze (na macOS i Linuksie: keyring.rs).
pub fn available(_name: &str) -> bool {
    true
}

pub fn seal(name: &str, text: &str) -> Result<String, String> {
    let encoded = format!(
        "{PREFIX}{}",
        STANDARD.encode(transform(name, text.as_bytes(), true)?)
    );
    if open(name, &encoded)? != text {
        return Err("Credential verification failed".into());
    }
    Ok(encoded)
}

pub fn open(name: &str, text: &str) -> Result<String, String> {
    let raw = STANDARD
        .decode(text.strip_prefix(PREFIX).ok_or("Unknown storage format")?)
        .map_err(|e| e.to_string())?;
    String::from_utf8(transform(name, &raw, false)?).map_err(|e| e.to_string())
}

#[cfg(test)]
pub fn remove_test_key(name: &str) {
    assert!(name.starts_with("Koordo/test-"));
    // SAFETY: test-only target, terminated, and live for this call.
    unsafe {
        CredDeleteW(wide(name).as_ptr(), CRED_TYPE_GENERIC, 0);
    }
}
