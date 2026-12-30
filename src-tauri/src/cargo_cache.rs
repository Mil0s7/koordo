//! One disposable Cargo target per working copy. Never clean project or Claude paths.
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    path::{Path, PathBuf},
    time::Duration,
};

fn root() -> Option<PathBuf> {
    let dir = crate::engine::home(".koordo/cargo-v1");
    dir.is_absolute().then_some(dir)
}

fn entry(folder: &Path) -> Option<PathBuf> {
    let path = folder.canonicalize().ok()?;
    let key: String = Sha256::digest(path.as_os_str().as_encoded_bytes())
        .iter()
        .take(16)
        .map(|b| format!("{b:02x}"))
        .collect();
    Some(root()?.join(key))
}

pub struct Lease {
    pub target: PathBuf,
    _lock: File,
}

fn acquire(dir: &Path) -> Option<Lease> {
    fs::create_dir_all(dir).ok()?;
    let lock = File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join("lease"))
        .ok()?;
    lock.try_lock_shared().ok()?;
    lock.set_modified(std::time::SystemTime::now()).ok()?;
    Some(Lease {
        target: dir.join("target"),
        _lock: lock,
    })
}

pub fn for_agent(folder: &Path) -> Option<Lease> {
    if std::env::var_os("CARGO_TARGET_DIR").is_some()
        || !(folder.join("Cargo.toml").is_file() || folder.join("src-tauri/Cargo.toml").is_file())
    {
        return None;
    }
    acquire(&entry(folder)?)
}

fn plain_dir(path: &Path) -> bool {
    let Ok(meta) = path.symlink_metadata() else {
        return false;
    };
    #[cfg(windows)]
    if std::os::windows::fs::MetadataExt::file_attributes(&meta) & 0x400 != 0 {
        return false;
    }
    meta.is_dir()
}

fn purge(dir: &Path, age: Duration) {
    let target = dir.join("target");
    if !plain_dir(dir) || !plain_dir(&target) {
        return;
    }
    let Ok(lock) = File::options()
        .read(true)
        .write(true)
        .open(dir.join("lease"))
    else {
        return;
    };
    if lock.try_lock().is_err() {
        return;
    }
    if !age.is_zero()
        && !lock
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|elapsed| elapsed >= age)
    {
        return;
    }
    if let Err(err) = fs::remove_dir_all(target) {
        eprintln!("Koordo Cargo cache cleanup: {err}");
    }
}

pub fn pending_cleanup(folder: &Path) -> impl FnOnce() + use<> {
    let key = entry(folder);
    move || {
        if let Some(dir) = key {
            purge(&dir, Duration::ZERO);
        }
    }
}

pub fn sweep() {
    let Some(root) = root() else { return };
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for item in entries.flatten() {
        let name = item.file_name();
        if name.len() == 32 && name.as_encoded_bytes().iter().all(u8::is_ascii_hexdigit) {
            purge(&item.path(), Duration::from_secs(7 * 86400));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protects_active_shared_builds_and_only_removes_owned_target() {
        let dir = std::env::temp_dir().join(format!(
            "koordo-cache-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&dir).unwrap();
        let target = dir.join("target");
        fs::create_dir(&target).unwrap();
        purge(&dir, Duration::ZERO);
        assert!(target.exists());
        let first = acquire(&dir).unwrap();
        let second = acquire(&dir).unwrap();
        assert_eq!(first.target, second.target);
        drop(first);
        purge(&dir, Duration::ZERO);
        assert!(target.exists());
        drop(second);
        purge(&dir, Duration::from_secs(3600));
        assert!(target.exists());
        purge(&dir, Duration::ZERO);
        assert!(!target.exists());
        assert!(dir.join("lease").exists());
        fs::remove_dir_all(dir).unwrap();
    }
}
