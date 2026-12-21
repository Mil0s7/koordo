//! Resend: co mówią o nim pliki projektu. Logowanie jest w oauth.rs.

use std::path::Path;

/// Pokazujemy tylko adres nadawcy, bez nazwy, komentarzy i pozostałych zmiennych.
pub fn sender(folder: &Path) -> Option<String> {
    for file in [".env.local", ".env"] {
        let path = folder.join(file);
        if path.is_symlink() || !path.is_file() {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(path) else { continue };
        let Some(value) = text.lines().rev().find_map(|line| {
            let (key, value) = line.split_once('=')?;
            (key.trim() == "RESEND_FROM_EMAIL").then_some(value.trim())
        }) else { continue };
        let value = value.trim_matches(['"', '\'']);
        let address = match value.rsplit_once('<') {
            Some((_, rest)) => rest.split_once('>')?.0.trim(),
            None => value,
        };
        let (local, domain) = address.split_once('@')?;
        if !local.is_empty() && local.chars().all(|c| c.is_ascii_alphanumeric() || ".-_+".contains(c))
            && domain.contains('.') && domain.chars().all(|c| c.is_ascii_alphanumeric() || ".-".contains(c))
        {
            return Some(address.to_owned());
        }
        return None;
    }
    None
}
