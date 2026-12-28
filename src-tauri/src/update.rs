//! Aktualizacja z GitHuba. Koordo instaluje się przez `git clone`, więc aktualizacja to pobranie
//! nowych commitów i przebudowanie przez `start.bat`.

use crate::engine::{hidden, tr};
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Serialize, Debug)]
pub struct Update {
    /// skrót commita, na którym działa program
    current: String,
    /// tematy commitów, których jeszcze tu nie ma
    news: Vec<String>,
}

pub fn git(root: &Path, args: &[&str]) -> Result<String, String> {
    // system powiedziałby tylko „Nazwa katalogu jest nieprawidłowa (os error 267)”
    if !root.is_dir() {
        let (before, after) = (crate::engine::tr("The folder", "Nie ma już folderu", "La carpeta"), crate::engine::tr(" no longer exists.", ".", " ya no existe."));
        return Err(format!("{before} „{}”{after}", root.display()));
    }
    let mut command = Command::new("git");
    // publiczne repozytorium nie wymaga hasła; bez okna nie ma gdzie o nie pytać
    command.args(args).current_dir(root).env("GIT_TERMINAL_PROMPT", "0");
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
    // sieć dostaje więcej czasu; zawieszony push albo pytanie o hasło nie blokują programu na zawsze
    let limit = if matches!(args.first(), Some(&("push" | "fetch" | "pull" | "clone" | "ls-remote"))) { 300 } else { 120 };
    let out = crate::check::output(&mut command, limit).map_err(|e| format!("git: {e}"))?;
    if !out.status.success() {
        return Err(format!("git: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim_end().to_string())
}

/// Wersja i adres instalatora z najnowszego wydania na GitHubie. Adres musi wskazywać wydanie tego repozytorium, bo pobrany plik zostanie uruchomiony.
/// Bez pliku dla tego systemu (Mac buduje się kilka minut po Windowsie) wersja jest, ale nie ma czego pobrać.
fn pick(release: &str, ending: &str) -> Option<(String, Option<(String, String)>)> {
    let v: Value = serde_json::from_str(release).ok()?;
    let tag = v["tag_name"].as_str()?.trim_start_matches('v').to_string();
    if tag.split('.').count() != 3 || !tag.split('.').all(|n| n.parse::<u32>().is_ok()) {
        return None;
    }
    let base = format!("https://github.com/Mil0s7/koordo/releases/download/v{tag}/");
    let file = v["assets"].as_array()?.iter().find_map(|a| {
        let url = a["browser_download_url"].as_str()?;
        let name = url.strip_prefix(&base)?;
        let hash = a["digest"].as_str()?.strip_prefix("sha256:")?;
        (name.ends_with(ending) && !name.contains(['/', '\\', '?', '#']) && hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()))
            .then(|| (url.to_string(), hash.to_ascii_lowercase()))
    });
    Some((tag, file))
}

/// Jak zainstalowano ten program, a więc czym go podmienić.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    Windows,
    Mac,
    AppImage,
    Deb,
    /// np. zbudowany samemu na Linuksie: znamy tylko numer nowej wersji
    Other,
}

fn kind() -> Kind {
    if cfg!(windows) {
        Kind::Windows
    } else if cfg!(target_os = "macos") {
        Kind::Mac
    } else if std::env::var_os("APPIMAGE").is_some() {
        Kind::AppImage
    } else if Path::new("/var/lib/dpkg/info/koordo.list").is_file() && std::env::current_exe().is_ok_and(|exe| exe.starts_with("/usr")) {
        Kind::Deb
    } else {
        Kind::Other
    }
}

/// Czy przycisk sam zaktualizuje program; bez tego zostaje strona z wydaniem.
pub fn in_place() -> bool {
    kind() != Kind::Other
}

/// Końcówka nazwy pliku z wydania.
fn ending(kind: Kind, arch: &str) -> &'static str {
    match kind {
        Kind::Mac if arch == "aarch64" => "_aarch64.dmg",
        Kind::Mac => "_x64.dmg",
        Kind::AppImage => "_amd64.AppImage",
        Kind::Deb => "_amd64.deb",
        Kind::Windows | Kind::Other => "-setup.exe",
    }
}

fn latest() -> Result<(String, Option<(String, String)>), String> {
    let out = hidden("curl").args(["-q", "-sfL", "--proto", "=https", "--max-time", "15", "-A", "Koordo", "https://api.github.com/repos/Mil0s7/koordo/releases/latest"]).output().map_err(|e| e.to_string())?;
    pick(&String::from_utf8_lossy(&out.stdout), ending(kind(), std::env::consts::ARCH)).ok_or_else(|| tr("Could not read the latest release from GitHub.", "Nie udało się odczytać najnowszego wydania z GitHuba.", "No se pudo leer la última versión desde GitHub.").to_string())
}

/// Opis wydania: bez wersji najnowszego, z wersją tego o takim numerze.
pub fn notes(version: Option<&str>) -> Result<String, String> {
    let tail = match version {
        Some(v) if !v.is_empty() && v.chars().all(|c| c.is_ascii_digit() || c == '.') => format!("tags/v{v}"),
        Some(v) => return Err(v.to_string()),
        None => "latest".into(),
    };
    let out = hidden("curl").args(["-sfL", "--max-time", "15", "-A", "Koordo", &format!("https://api.github.com/repos/Mil0s7/koordo/releases/{tail}")]).output().map_err(|e| e.to_string())?;
    let v: Value = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    Ok(v["body"].as_str().unwrap_or_default().replace('\r', ""))
}

fn newer(latest: &str, current: &str) -> bool {
    let parts = |v: &str| v.split('.').map(|n| n.parse::<u32>().unwrap_or(0)).collect::<Vec<_>>();
    parts(latest) > parts(current)
}

/// Zainstalowany program nie ma `.git`, więc patrzymy na wydania; z kodu (`git clone`) na nowe commity.
pub fn check(root: &Path, version: &str) -> Result<Update, String> {
    if !installed_from_git(root) {
        let (tag, file) = latest()?;
        return Ok(Update { current: version.into(), news: if file.is_some() && newer(&tag, version) { vec![format!("Koordo {tag}")] } else { vec![] } });
    }
    git(root, &["fetch", "--quiet"])?;
    let news = git(root, &["log", "--format=%s", "HEAD..@{u}"])?;
    Ok(Update { current: git(root, &["rev-parse", "--short", "HEAD"])?, news: news.lines().map(String::from).collect() })
}

pub fn installed_from_git(root: &Path) -> bool {
    root.join(".git").exists()
}

fn matches_digest(file: &Path, expected: &str) -> bool {
    use sha2::{Digest, Sha256};
    let Ok(mut input) = std::fs::File::open(file) else { return false };
    let mut hash = Sha256::new();
    let mut buf = [0u8; 16384];
    loop {
        match std::io::Read::read(&mut input, &mut buf) {
            Ok(0) => break,
            Ok(n) => hash.update(&buf[..n]),
            Err(_) => return false,
        }
    }
    hash.finalize().iter().map(|b| format!("{b:02x}")).collect::<String>() == expected
}

/// Pobiera najnowsze wydanie i je instaluje; program zamyka się zaraz potem. Na Windowsie podmienia go instalator,
/// na Macu i Linuksie robimy to sami, a pomocnik otwiera nową wersję, gdy ta się zamknie.
pub fn install(current: &str) -> Result<(), String> {
    let (version, file) = latest()?;
    let Some((url, expected)) = file.filter(|_| newer(&version, current)) else {
        return Err(tr("No newer version.", "Brak nowszej wersji.", "No hay una versión más reciente.").into());
    };
    let kind = kind();
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    // co podmieniamy; przed pobraniem, żeby nie czekać na darmo
    let app = match kind {
        Kind::Mac => own_app(&exe)?,
        Kind::AppImage => std::env::var_os("APPIMAGE").map(PathBuf::from).unwrap_or(exe),
        _ => exe,
    };
    let mut bytes = [0; 16];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    let dir = std::env::temp_dir().join(format!("koordo-{:032x}", u128::from_le_bytes(bytes)));
    std::fs::create_dir(&dir).map_err(|e| e.to_string())?;
    let file = dir.join(match kind { Kind::Mac => "koordo.dmg", Kind::AppImage => "koordo.AppImage", Kind::Deb => "koordo.deb", _ => "setup.exe" });
    let done = hidden("curl").args(["-q", "-sfL", "--proto", "=https", "--max-time", "300", "-o"]).arg(&file).arg(&url).status().map_err(|e| e.to_string())?;
    if !done.success() || !matches_digest(&file, &expected) {
        let _ = std::fs::remove_file(&file);
        let _ = std::fs::remove_dir(&dir);
        return Err(tr("Could not download the installer.", "Nie udało się pobrać lub zweryfikować instalatora.", "No se pudo descargar el instalador.").into());
    }
    if kind != Kind::Windows {
        let done = match kind {
            Kind::Mac => replace_app(&file, &dir, &app),
            Kind::AppImage => replace_image(&file, &app),
            _ => install_deb(&file, "pkexec"),
        };
        let _ = std::fs::remove_dir_all(&dir);
        return done.and_then(|_| reopen(&app, std::process::id()));
    }
    // bez kreatora: sam pasek postępu, a po instalacji program uruchamia się ponownie
    Command::new(&file).args(["/P", "/UPDATE", "/R"]).spawn().map(drop).map_err(|e| e.to_string())
}

/// Aplikacja, w której działa ten program (`…/koordo.app/Contents/MacOS/koordo`). Z okienka .dmg i z tymczasowej kopii,
/// w której macOS uruchamia nieprzeniesione aplikacje, nie da się jej podmienić.
fn own_app(exe: &Path) -> Result<PathBuf, String> {
    let app = exe.ancestors().nth(3).filter(|app| app.extension().is_some_and(|x| x == "app"));
    app.filter(|app| !app.starts_with("/Volumes") && !app.to_string_lossy().contains("/AppTranslocation/")).map(Path::to_path_buf)
        .ok_or_else(|| tr("Move Koordo to the Applications folder, open it from there and update again.", "Przenieś Koordo do folderu Aplikacje, otwórz je stamtąd i zaktualizuj ponownie.", "Mueve Koordo a la carpeta Aplicaciones, ábrelo desde allí y vuelve a actualizar.").to_string())
}

/// Podmienia aplikację na Macu na tę z pliku .dmg. Nowa jest najpierw kopiowana obok i sprawdzana, więc przy błędzie zostaje stara.
fn replace_app(dmg: &Path, work: &Path, app: &Path) -> Result<(), String> {
    let mount = work.join("dmg");
    std::fs::create_dir_all(&mount).map_err(|e| e.to_string())?;
    let (fresh, old) = (app.with_extension("new.app"), app.with_extension("old.app"));
    let _ = std::fs::remove_dir_all(&fresh);
    let _ = std::fs::remove_dir_all(&old);
    run("hdiutil", &["attach".as_ref(), "-nobrowse".as_ref(), "-readonly".as_ref(), "-mountpoint".as_ref(), mount.as_ref(), dmg.as_ref()])?;
    let copied = run("ditto", &[mount.join("koordo.app").as_ref(), fresh.as_ref()]);
    let _ = run("hdiutil", &["detach".as_ref(), "-force".as_ref(), mount.as_ref()]);
    let ready = copied.and_then(|_| run("codesign", &["--verify".as_ref(), "--deep".as_ref(), "--strict".as_ref(), fresh.as_ref()]));
    let swapped = ready.and_then(|_| {
        std::fs::rename(app, &old).map_err(|e| e.to_string())?;
        std::fs::rename(&fresh, app).map_err(|e| {
            let _ = std::fs::rename(&old, app);
            e.to_string()
        })
    });
    let _ = std::fs::remove_dir_all(if swapped.is_ok() { &old } else { &fresh });
    swapped.map_err(not_replaced)
}

fn run(program: &str, args: &[&std::ffi::OsStr]) -> Result<(), String> {
    // 5 minut, bo pkexec czeka na hasło
    let out = crate::check::output(Command::new(program).args(args), 300).map_err(|e| format!("{program}: {e}"))?;
    out.status.success().then_some(()).ok_or_else(|| format!("{program}: {}", String::from_utf8_lossy(&out.stderr).trim()))
}

fn not_replaced(error: String) -> String {
    format!("{} {error}", tr("Could not replace the app. Download it from the release page.", "Nie udało się podmienić aplikacji. Pobierz ją ze strony wydania.", "No se pudo reemplazar la aplicación. Descárgala desde la página de la versión."))
}

/// AppImage to jeden plik: nowy jest kopiowany obok i wchodzi na miejsce starego jednym ruchem.
fn replace_image(file: &Path, image: &Path) -> Result<(), String> {
    let fresh = image.with_extension("new");
    let done = std::fs::copy(file, &fresh).map_err(|e| e.to_string())
        .and_then(|_| run("chmod", &["755".as_ref(), fresh.as_ref()]))
        .and_then(|_| std::fs::rename(&fresh, image).map_err(|e| e.to_string()));
    if done.is_err() {
        let _ = std::fs::remove_file(&fresh);
    }
    done.map_err(not_replaced)
}

/// Paczka .deb należy do systemu, więc `root` (pkexec) pyta o hasło we własnym okienku.
fn install_deb(file: &Path, root: &str) -> Result<(), String> {
    run(root, &["dpkg".as_ref(), "-i".as_ref(), file.as_ref()]).map_err(not_replaced)
}

/// Otwiera aplikację, gdy proces `pid` się zamknie.
fn reopen(app: &Path, pid: u32) -> Result<(), String> {
    let start = if cfg!(target_os = "macos") { "open" } else { "exec" };
    Command::new("sh").args(["-c", &format!("while kill -0 \"$1\" 2>/dev/null; do sleep 0.2; done; {start} \"$0\"")]).arg(app).arg(pid.to_string()).spawn().map(drop).map_err(|e| e.to_string())
}

/// Tylko do przodu: własnych zmian w kodzie nie nadpisze, zamiast tego zwróci błąd.
pub fn apply(root: &Path) -> Result<(), String> {
    git(root, &["merge", "--ff-only", "--quiet", "@{u}"]).map(drop)
}

/// Budowanie czeka, aż ten program się zamknie, bo działającego pliku .exe nie da się podmienić.
/// Na Windowsie w osobnym oknie (start.bat), na macOS i Linuksie w tle (start.sh, przebieg w src-tauri/target/update.log).
pub fn rebuild(root: &Path) -> Result<(), String> {
    // „.\”, bo z NoDefaultCurrentDirectoryInExePath cmd nie szuka programów w bieżącym folderze
    let (program, script): (&str, &[&str]) = if cfg!(windows) { ("cmd", &["/c", ".\\start.bat"]) } else { ("sh", &["start.sh"]) };
    let mut command = Command::new(program);
    command.args(script).args(["-Wait", &std::process::id().to_string()]).current_dir(root);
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
        assert!(check(&clone, "0").unwrap().news.is_empty());
        commit("nowość");
        assert_eq!(check(&clone, "0").unwrap().news, ["nowość"]);
        apply(&clone).unwrap();
        assert!(clone.join("nowość").is_file() && check(&clone, "0").unwrap().news.is_empty());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn reads_the_release_and_compares_versions() {
        let ok = r#"{"tag_name":"v0.0.34","assets":[{"browser_download_url":"https://github.com/Mil0s7/koordo/releases/download/v0.0.34/koordo_0.0.34_x64-setup.exe"}]}"#;
        let exe = |release: &str| pick(release, "-setup.exe").and_then(|(tag, file)| file.map(|_| tag));
        assert!(exe(ok).is_none(), "missing digest");
        let valid = ok.replace("\"browser_download_url\"", &format!(r#""digest":"sha256:{}","browser_download_url""#, "a".repeat(64)));
        assert_eq!(exe(&valid).as_deref(), Some("0.0.34"));
        // Mac jeszcze się buduje: numer jest, pliku nie ma
        assert_eq!(pick(&valid, ending(Kind::Mac, "aarch64")), Some(("0.0.34".into(), None)));
        let mac = valid.replace("_x64-setup.exe", "_aarch64.dmg");
        assert!(pick(&mac, ending(Kind::Mac, "aarch64")).unwrap().1.is_some() && pick(&mac, ending(Kind::Mac, "x86_64")).unwrap().1.is_none());
        assert!(exe(&valid.replace("sha256:", "md5:")).is_none());
        assert!(exe(&valid.replace("/v0.0.34/", "/v0.0.31/")).is_none());
        // plik spoza tego repozytorium nie zostanie uruchomiony
        assert!(exe(r#"{"tag_name":"v1","assets":[{"browser_download_url":"https://example.com/x-setup.exe"}]}"#).is_none());
        assert!(newer("0.0.34", "0.0.33") && newer("0.1.0", "0.0.99") && !newer("0.0.33", "0.0.33") && !newer("0.0.9", "0.0.10"));
    }

    #[test]
    fn checks_installer_bytes() {
        let file = std::env::temp_dir().join(format!("koordo-digest-{}", std::process::id()));
        std::fs::write(&file, "abc").unwrap();
        let digest = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert!(matches_digest(&file, digest));
        std::fs::write(&file, "abd").unwrap();
        assert!(!matches_digest(&file, digest));
        std::fs::remove_file(file).unwrap();
    }

    /// Wymaga sieci: `cargo test -- --ignored reads_the_live_release`
    #[test]
    #[ignore]
    fn reads_the_live_release() {
        assert!(latest().is_ok_and(|(tag, _)| !tag.is_empty()));
    }

    #[test]
    fn finds_its_own_mac_app() {
        let inside = |app: &str| own_app(&Path::new(app).join("Contents/MacOS/koordo"));
        assert_eq!(inside("/Applications/koordo.app"), Ok("/Applications/koordo.app".into()));
        assert!(inside("/Volumes/koordo/koordo.app").is_err());
        assert!(inside("/private/var/folders/x/AppTranslocation/1/d/koordo.app").is_err());
        assert!(own_app(Path::new("/usr/local/bin/koordo")).is_err());
    }

    /// Na prawdziwym Linuksie (cli-watch.yml): KOORDO_LINUX to folder z pobranymi .AppImage i .deb.
    #[test]
    #[ignore]
    fn live_linux_update() {
        let Some(dir) = std::env::var_os("KOORDO_LINUX").map(PathBuf::from) else { return };
        let find = |end: &str| std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.path()).find(|p| p.to_string_lossy().ends_with(end)).unwrap();
        let running = |path: &str| (0..60).any(|_| { std::thread::sleep(std::time::Duration::from_millis(500)); Command::new("pgrep").args(["-f", path]).output().unwrap().status.success() });
        let work = std::env::temp_dir().join(format!("koordo-linux-{}", std::process::id()));
        std::fs::create_dir_all(&work).unwrap();

        let image = work.join("Koordo.AppImage");
        std::fs::write(&image, "old").unwrap();
        assert!(replace_image(&work.join("missing"), &image).is_err() && std::fs::read(&image).unwrap() == b"old");
        replace_image(&find(".AppImage"), &image).unwrap();
        assert_eq!(std::fs::metadata(&image).unwrap().len(), std::fs::metadata(find(".AppImage")).unwrap().len());
        let mut before = Command::new("sleep").arg("2").spawn().unwrap();
        reopen(&image, before.id()).unwrap();
        before.wait().unwrap();
        assert!(running("^[^ ]*Koordo.AppImage|^[^ ]*/usr/bin/koordo"), "the new AppImage did not start");
        let _ = Command::new("pkill").args(["-f", "Koordo.AppImage|/usr/bin/koordo"]).status();
        std::thread::sleep(std::time::Duration::from_secs(2));

        install_deb(&find(".deb"), "sudo").unwrap();
        assert!(Path::new("/var/lib/dpkg/info/koordo.list").is_file() && Path::new("/usr/bin/koordo").is_file());
        reopen(Path::new("/usr/bin/koordo"), u32::MAX >> 1).unwrap();
        assert!(running("^/usr/bin/koordo"), "the installed package did not start");
        let _ = Command::new("pkill").args(["-f", "^/usr/bin/koordo"]).status();
        let _ = std::fs::remove_dir_all(&work);
    }

    /// Na prawdziwym Macu (cli-watch.yml): wydany .dmg zastępuje starą aplikację i uruchamia się po zamknięciu poprzedniej.
    /// KOORDO_DMG to pobrany plik.
    #[test]
    #[ignore]
    fn live_mac_update() {
        let Some(dmg) = std::env::var_os("KOORDO_DMG") else { return };
        let work = std::env::temp_dir().join(format!("koordo-mac-{}", std::process::id()));
        let app = work.join("koordo.app");
        std::fs::create_dir_all(app.join("Contents/MacOS")).unwrap();
        std::fs::write(app.join("Contents/MacOS/old"), "").unwrap();
        // zepsuty plik zostawia starą aplikację
        assert!(replace_app(&work.join("missing.dmg"), &work, &app).is_err() && app.join("Contents/MacOS/old").is_file());
        replace_app(Path::new(&dmg), &work, &app).unwrap();
        assert!(app.join("Contents/MacOS/koordo").is_file() && !app.join("Contents/MacOS/old").exists());
        assert_eq!(std::fs::read_dir(&work).unwrap().flatten().filter(|e| e.path().extension().is_some_and(|x| x == "app")).count(), 1);
        let running = || Command::new("pgrep").args(["-f", &app.join("Contents/MacOS/koordo").to_string_lossy()]).output().unwrap().status.success();
        let mut before = Command::new("sleep").arg("3").spawn().unwrap();
        reopen(&app, before.id()).unwrap();
        assert!(!running(), "opened before the old one closed");
        before.wait().unwrap();
        assert!((0..60).any(|_| { std::thread::sleep(std::time::Duration::from_millis(500)); running() }), "the new version did not start");
        let _ = Command::new("pkill").args(["-f", &app.join("Contents/MacOS/koordo").to_string_lossy()]).status();
    }
}
