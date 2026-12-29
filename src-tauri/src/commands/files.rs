//! Załączniki z czatu i otwieranie adresów.

use crate::engine;
use std::path::{Path, PathBuf};

/// Adres strony, który wolno przekazać systemowi: tylko http i https, żeby odnośnik z czatu nie uruchomił programu ani pliku.
/// Adres z loginem (`https://github.com@zly.pl`) udaje inną stronę, więc odpada.
pub(crate) fn web_address(url: &str) -> Option<String> {
    let url = tauri::Url::parse(url).ok()?;
    (matches!(url.scheme(), "http" | "https") && url.username().is_empty() && url.password().is_none()).then(|| url.to_string())
}

/// Otwiera stronę w domyślnej przeglądarce.
#[tauri::command]
pub(crate) fn open_url(url: String) -> Result<(), String> {
    let url = web_address(&url).ok_or_else(|| engine::tr("I only open http and https addresses.", "Otwieram tylko adresy http i https.", "Solo abro direcciones http y https."))?;
    browse(url)
}

/// Otwiera adres w domyślnej przeglądarce; wołający pilnuje, co wolno.
pub(crate) fn browse(url: String) -> Result<(), String> {
    #[cfg(windows)]
    let mut command = std::process::Command::new("rundll32.exe");
    #[cfg(windows)]
    command.arg("url.dll,FileProtocolHandler");
    #[cfg(not(windows))]
    let mut command = std::process::Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" });
    command.arg(url).spawn().map(drop).map_err(|e| e.to_string())
}

pub(crate) const IMAGES: [&str; 4] = ["png", "jpg", "gif", "webp"];

/// Obraz z czatu ląduje w projekcie, bo tylko tam wszystkie narzędzia mogą czytać.
#[tauri::command(async)]
pub(crate) fn save_image(folder: PathBuf, ext: String, bytes: Vec<u8>) -> Result<PathBuf, String> {
    if !IMAGES.contains(&ext.as_str()) || bytes.len() > 10_000_000 || !folder.is_dir() {
        return Err(engine::tr("Only PNG, JPG, GIF and WebP images up to 10 MB.", "Przyjmuję obrazy PNG, JPG, GIF i WebP do 10 MB.", "Solo imágenes PNG, JPG, GIF y WebP de hasta 10 MB.").into());
    }
    let own = folder.join(".koordo");
    let dir = own.join("obrazy");
    let time = std::time::UNIX_EPOCH.elapsed().map_err(|e| e.to_string())?.as_micros();
    let path = dir.join(format!("{time}.{ext}"));
    std::fs::create_dir_all(&dir)
        // obrazy z czatu nie mają trafiać do repozytorium
        .and_then(|()| std::fs::write(own.join(".gitignore"), "*\n"))
        .and_then(|()| std::fs::write(&path, bytes))
        .map_err(|e| format!("{}: {e}", engine::tr("Could not save the image", "Nie udało się zapisać obrazu", "No se pudo guardar la imagen")))?;
    Ok(path)
}

/// Kopiuje wybrany plik do projektu, bo tylko tam wszystkie narzędzia mogą czytać. Obraz idzie tam, gdzie wklejone, więc ma miniaturę.
pub(crate) fn attach(folder: &Path, file: &Path) -> Result<PathBuf, String> {
    let name = file.file_name().unwrap_or_default().to_string_lossy();
    let failed = |e: std::io::Error| format!("{} {name}: {e}", engine::tr("Could not attach", "Nie udało się dołączyć", "No se pudo adjuntar"));
    let size = file.metadata().map_err(failed)?.len();
    let ext = file.extension().unwrap_or_default().to_string_lossy().to_lowercase().replace("jpeg", "jpg");
    if IMAGES.contains(&ext.as_str()) && size <= 10_000_000 {
        return save_image(folder.into(), ext, std::fs::read(file).map_err(failed)?);
    }
    if size > 50_000_000 {
        return Err(format!("{name}: {}", engine::tr("files can have up to 50 MB.", "pliki mogą mieć do 50 MB.", "los archivos pueden tener hasta 50 MB.")));
    }
    let own = folder.join(".koordo");
    let time = std::time::UNIX_EPOCH.elapsed().map_err(|e| e.to_string())?.as_micros();
    let path = own.join("files").join(format!("{time}-{name}"));
    std::fs::create_dir_all(own.join("files"))
        // załączniki z czatu nie mają trafiać do repozytorium
        .and_then(|()| std::fs::write(own.join(".gitignore"), "*\n"))
        .and_then(|()| std::fs::copy(file, &path))
        .map_err(failed)?;
    Ok(path)
}

/// Pliki z „+” w czacie: ścieżki kopii i pierwszy błąd, jeśli któregoś nie dało się dołączyć.
#[tauri::command(async)]
pub(crate) fn pick_files(window: tauri::WebviewWindow, folder: PathBuf) -> (Vec<PathBuf>, Option<String>) {
    let title = engine::tr("Add files to the message", "Dodaj pliki do wiadomości", "Añadir archivos al mensaje");
    let picked = rfd::FileDialog::new().set_title(title).set_parent(&window).pick_files().unwrap_or_default();
    let (done, failed): (Vec<_>, Vec<_>) = picked.iter().map(|file| attach(&folder, file)).partition(Result::is_ok);
    (done.into_iter().flatten().collect(), failed.into_iter().find_map(Result::err))
}

/// Okno czyta tylko obrazy zapisane przez `save_image`.
#[tauri::command(async)]
pub(crate) fn read_image(path: PathBuf) -> Option<Vec<u8>> {
    let ours = path.parent()?.ends_with(".koordo/obrazy") && IMAGES.contains(&path.extension()?.to_str()?);
    ours.then(|| std::fs::read(path).ok())?
}

/// Obraz, który agent pokazuje w odpowiedzi. Ścieżkę napisał agent, więc liczy się tylko plik leżący naprawdę w projekcie (także po rozwinięciu `..` i dowiązań).
#[tauri::command(async)]
pub(crate) fn project_image(folder: PathBuf, path: PathBuf) -> Option<Vec<u8>> {
    let root = folder.canonicalize().ok()?;
    let file = root.join(path).canonicalize().ok()?;
    let ext = file.extension()?.to_str()?.to_lowercase().replace("jpeg", "jpg");
    let fits = file.starts_with(&root) && IMAGES.contains(&ext.as_str()) && file.metadata().ok()?.len() <= 10_000_000;
    fits.then(|| std::fs::read(file).ok())?
}

#[cfg(test)]
mod tests {
    #[test]
    fn shows_only_images_from_the_project() {
        use super::project_image;
        let base = std::env::temp_dir().join(format!("koordo-project-image-{}", std::process::id()));
        let root = base.join("project");
        std::fs::create_dir_all(root.join("public")).unwrap();
        for file in ["project/public/cat.png", "project/public/dog.JPEG", "project/.env", "outside.png"] {
            std::fs::write(base.join(file), "x").unwrap();
        }
        let read = |path: &str| project_image(root.clone(), path.into()).is_some();
        assert!(read("public/cat.png") && read("./public/dog.JPEG"));
        assert!(project_image(root.clone(), root.join("public/cat.png")).is_some());
        assert!(!read("../outside.png") && !read("public/../../outside.png") && !read(".env") && !read("missing.png"));
        assert!(project_image(root.clone(), base.join("outside.png")).is_none());
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn opens_only_web_addresses() {
        use super::web_address;
        for url in ["https://raw.githubusercontent.com/a/b.svg", "http://localhost:3001/x?a=1#b", "https://koordo.dev/"] {
            assert_eq!(web_address(url).as_deref(), Some(url));
        }
        for url in ["file:///C:/Windows/System32/calc.exe", "C:\\Windows\\System32\\calc.exe", "javascript:alert(1)", "ms-settings:", "https://github.com@zly.pl/", "calc.exe", ""] {
            assert_eq!(web_address(url), None, "{url}");
        }
        assert_eq!(web_address("https://x.pl/\" --a").as_deref(), Some("https://x.pl/%22%20--a"));
    }

    #[test]
    fn images() {
        let dir = std::env::temp_dir().join("koordo-obrazy");
        std::fs::create_dir_all(&dir).unwrap();
        let path = super::save_image(dir.clone(), "png".into(), vec![1, 2]).unwrap();
        assert_eq!(super::read_image(path), Some(vec![1, 2]));
        assert!(super::save_image(dir.clone(), "exe".into(), vec![1]).is_err());
        // pliki z „+”: obraz tam, gdzie wklejone, reszta pod własną nazwą
        for name in ["Umowa 1.pdf", "Foto.JPEG"] {
            std::fs::write(dir.join(name), "x").unwrap();
        }
        let pdf = super::attach(&dir, &dir.join("Umowa 1.pdf")).unwrap();
        assert!(pdf.parent().unwrap().ends_with(".koordo/files") && pdf.to_string_lossy().ends_with("-Umowa 1.pdf") && pdf.is_file());
        assert_eq!(super::read_image(super::attach(&dir, &dir.join("Foto.JPEG")).unwrap()), Some(b"x".to_vec()));
        assert!(super::attach(&dir, &dir.join("brak.pdf")).is_err());
        std::fs::write(dir.join("sekret.png"), "x").unwrap();
        assert_eq!(super::read_image(dir.join("sekret.png")), None);
        assert_eq!(super::read_image(dir.join(".koordo/obrazy/../../sekret.png")), None);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
