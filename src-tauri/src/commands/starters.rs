//! Nowy projekt ze startera: oficjalny kreator frameworka, uruchamiany bez pytań.

use super::projects::{err_exists, err_location, err_name, project_name};
use crate::{check, engine};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

/// Polecenia kreatora, po kolei; `{}` to nazwa projektu, a `{_}` ta sama z podkreśleniami.
/// Okno podaje tylko nazwę z tej listy (`scaffoldOf` w starters.ts), nigdy samo polecenie.
fn steps(scaffold: &str) -> Option<&'static [&'static [&'static str]]> {
    Some(match scaffold {
        "next" => &[&["npx", "--yes", "create-next-app@latest", "{}", "--yes", "--ts", "--tailwind", "--eslint", "--app", "--src-dir", "--use-npm", "--skip-install", "--disable-git"]],
        "react" => &[&["npx", "--yes", "create-vite@latest", "{}", "--template", "react-ts", "--no-interactive"]],
        "vue" => &[&["npx", "--yes", "create-vite@latest", "{}", "--template", "vue-ts", "--no-interactive"]],
        "vanilla" => &[&["npx", "--yes", "create-vite@latest", "{}", "--template", "vanilla-ts", "--no-interactive"]],
        "nuxt" => &[&["npx", "--yes", "nuxi@latest", "init", "{}", "--template", "minimal", "--packageManager", "npm", "--no-install", "--no-gitInit", "--no-modules"]],
        "astro" => &[&["npx", "--yes", "create-astro@latest", "{}", "--template", "minimal", "--no-install", "--no-git", "--yes"]],
        "starlight" => &[&["npx", "--yes", "create-astro@latest", "{}", "--template", "starlight", "--no-install", "--no-git", "--yes"]],
        "sveltekit" => &[&["npx", "--yes", "sv@latest", "create", "{}", "--template", "minimal", "--types", "ts", "--no-add-ons", "--no-install"]],
        "angular" => &[&["npx", "--yes", "@angular/cli@latest", "new", "{}", "--defaults", "--skip-git", "--skip-install"]],
        "react-router" => &[&["npx", "--yes", "create-react-router@latest", "{}", "--yes", "--no-install", "--no-git-init"]],
        "tanstack" => &[&["npx", "--yes", "@tanstack/cli@latest", "create", "{}", "--yes", "--no-install", "--no-git"]],
        "solid" => &[&["npx", "--yes", "create-solid@latest", "{}", "basic", "--solidstart", "--v2", "--ts"]],
        "qwik" => &[&["npx", "--yes", "create-qwik@latest", "empty", "{}"]],
        "docusaurus" => &[&["npx", "--yes", "create-docusaurus@latest", "{}", "classic", "--typescript", "--skip-install"]],
        // bez --install kreator Hono pyta o instalację i kończy się kodem 0 bez żadnego pliku
        "hono" => &[&["npx", "--yes", "create-hono@latest", "{}", "--template", "nodejs", "--pm", "npm", "--install"]],
        "hono-workers" => &[&["npx", "--yes", "create-hono@latest", "{}", "--template", "cloudflare-workers", "--pm", "npm", "--install"]],
        "nest" => &[&["npx", "--yes", "@nestjs/cli@latest", "new", "{}", "--package-manager", "npm", "--skip-install", "--skip-git", "--strict"]],
        "fastify" => &[&["npx", "--yes", "fastify-cli@latest", "generate", "{}", "--lang=ts"]],
        "express" => &[&["npx", "--yes", "express-generator@latest", "--no-view", "--git", "{}"]],
        "hydrogen" => &[&["npx", "--yes", "@shopify/create-hydrogen@latest", "--path", "{}", "--quickstart", "--no-install-deps", "--no-git"]],
        "electron-react" => &[&["npx", "--yes", "@quick-start/create-electron@latest", "{}", "--template", "react-ts", "--skip"]],
        "electron-vue" => &[&["npx", "--yes", "@quick-start/create-electron@latest", "{}", "--template", "vue-ts", "--skip"]],
        "tauri-react" => &[&["npx", "--yes", "create-tauri-app@latest", "{}", "--template", "react-ts", "--manager", "npm", "--yes"]],
        "tauri-svelte" => &[&["npx", "--yes", "create-tauri-app@latest", "{}", "--template", "svelte-ts", "--manager", "npm", "--yes"]],
        "ionic" => &[&["npx", "--yes", "@ionic/cli@latest", "start", "{}", "tabs", "--type=vue", "--no-deps", "--no-git", "--no-interactive", "--confirm"]],
        "expo" => &[&["npx", "--yes", "create-expo-app@latest", "{}", "--yes", "--no-install"]],
        "phaser" => &[&["git", "clone", "--depth", "1", "https://github.com/phaserjs/template-vite-ts.git", "{}"]],
        "shopify-theme" => &[&["git", "clone", "--depth", "1", "https://github.com/Shopify/skeleton-theme.git", "{}"]],
        "django" => &[
            &["uv", "init", "--bare", "--name", "{}", "{}"],
            &["uv", "add", "--no-sync", "--project", "{}", "django"],
            &["uv", "tool", "run", "--from", "django", "django-admin", "startproject", "config", "{}"],
        ],
        "fastapi" => &[&["uv", "init", "--app", "--vcs", "none", "{}"], &["uv", "add", "--no-sync", "--project", "{}", "fastapi[standard]"]],
        "rust" => &[&["cargo", "new", "{}", "--vcs", "none"]],
        "dotnet" => &[&["dotnet", "new", "webapi", "-o", "{}"]],
        "spring" => &[
            &["curl", "-sSfL", "https://start.spring.io/starter.tgz?type=maven-project&dependencies=web,data-jpa,postgresql,flyway&baseDir={}&artifactId={}&name={}", "-o", "starter.tgz"],
            &["tar", "-xzf", "starter.tgz"],
        ],
        "laravel" => &[&["composer", "create-project", "laravel/laravel", "{}", "--no-interaction"]],
        "rails" => &[&["rails", "new", "{}", "--database=postgresql", "--skip-git", "--skip-bundle"]],
        "flutter" => &[&["flutter", "create", "--project-name", "{_}", "{}"]],
        _ => return None,
    })
}

/// Plik programu i to, co trzeba zainstalować, gdy go brakuje.
fn program(name: &str) -> (String, &'static str) {
    // skryptów `.cmd` i `.bat` Windows nie znajdzie po samej nazwie
    let ending = match name {
        "npx" => ".cmd",
        "composer" | "rails" | "flutter" => ".bat",
        _ => "",
    };
    let title = match name {
        "npx" => "Node.js",
        "uv" => "uv (Python)",
        "cargo" => "Rust",
        "dotnet" => ".NET SDK",
        "composer" => "PHP + Composer",
        "rails" => "Ruby on Rails",
        "flutter" => "Flutter",
        "git" => "Git",
        "curl" => "curl",
        _ => "tar",
    };
    (format!("{name}{}", if cfg!(windows) { ending } else { "" }), title)
}

/// Nazwa, którą przyjmie każdy kreator (npm, cargo, Python): małe litery bez ogonków, cyfry i myślniki, na początku litera.
fn slug(name: &str) -> String {
    let mut out = String::new();
    for c in name.to_lowercase().chars() {
        let c = match c {
            'ą' | 'á' | 'à' | 'ä' => 'a',
            'ć' => 'c',
            'ę' | 'é' => 'e',
            'í' => 'i',
            'ł' => 'l',
            'ń' | 'ñ' => 'n',
            'ó' | 'ö' => 'o',
            'ś' => 's',
            'ú' | 'ü' => 'u',
            'ź' | 'ż' => 'z',
            c if c.is_ascii_alphanumeric() => c,
            _ => '-',
        };
        if c != '-' || !(out.is_empty() || out.ends_with('-')) {
            out.push(c);
        }
    }
    let out = out.trim_end_matches('-');
    // sama `app` i same nazwy frameworków kłócą się z paczkami, od których projekt zależy; cyfry na początku nie przyjmuje cargo
    if out.starts_with(|c: char| c.is_ascii_lowercase()) { out.into() } else { format!("app-{out}").trim_end_matches('-').into() }
}

/// Uruchamia kreator w `work` i oddaje folder, w którym naprawdę powstały pliki.
fn build(work: &Path, slug: &str, steps: &[&[&str]]) -> Result<PathBuf, String> {
    for step in steps {
        let (file, title) = program(step[0]);
        let mut command = engine::hidden(&file);
        command.args(step[1..].iter().map(|arg| arg.replace("{}", slug).replace("{_}", &slug.replace('-', "_"))));
        // CI: kreatory nie zadają pytań. NO_CWD psuje skrypty npm i cargo (tak samo w check.rs)
        command.current_dir(work).env("CI", "true").env("GIT_TERMINAL_PROMPT", "0").env_remove(engine::NO_CWD);
        let out = check::output(&mut command, 300).map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                format!("{} {title}", engine::tr("This starter needs a program that is not on this computer:", "Ten starter wymaga programu, którego nie ma na tym komputerze:", "Esta plantilla necesita un programa que no está en este equipo:"))
            } else {
                format!("{title}: {e}")
            }
        })?;
        if !out.status.success() {
            return Err(failed(&out));
        }
        // kreator, który chciał o coś zapytać, potrafi skończyć „sukcesem” bez żadnego pliku
        if step == steps.last().unwrap() && std::fs::read_dir(work.join(slug)).map_or(true, |mut files| files.next().is_none()) {
            return Err(failed(&out));
        }
    }
    let made = work.join(slug);
    // historia cudzego szablonu; własne repozytorium zakłada potem `git_prepare`
    if made.join(".git").exists() {
        remove(&made.join(".git"));
    }
    Ok(made)
}

/// Końcówka tego, co wypisał kreator: przyczyna jest zwykle w ostatnich linijkach.
fn failed(out: &std::process::Output) -> String {
    let text = [&out.stderr, &out.stdout].map(|bytes| engine::without_colors(&String::from_utf8_lossy(bytes))).into_iter().find(|text| !text.trim().is_empty()).unwrap_or_default();
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|line| !line.is_empty()).collect();
    let end = lines[lines.len().saturating_sub(4)..].join("\n");
    format!("{}\n{end}", engine::tr("The project generator did not finish:", "Kreator projektu nie dokończył pracy:", "El generador del proyecto no terminó:")).trim_end().into()
}

/// Usuwa folder; git zapisuje swoje obiekty jako tylko do odczytu, a takich Windows nie kasuje.
fn remove(folder: &Path) {
    if std::fs::remove_dir_all(folder).is_ok() {
        return;
    }
    fn unlock(folder: &Path) {
        for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
            let Ok(meta) = entry.path().symlink_metadata() else { continue };
            if meta.is_dir() {
                unlock(&entry.path());
            } else if meta.is_file() && meta.permissions().readonly() {
                let mut open = meta.permissions();
                #[allow(clippy::permissions_set_readonly_false)]
                open.set_readonly(false);
                let _ = std::fs::set_permissions(entry.path(), open);
            }
        }
    }
    unlock(folder);
    let _ = std::fs::remove_dir_all(folder);
}

/// Zakłada projekt kreatorem `scaffold`. Praca idzie w folderze tymczasowym obok, więc po błędzie nic nie zostaje.
#[tauri::command(async)]
pub(crate) fn starter_create(parent: PathBuf, name: String, scaffold: String) -> Result<PathBuf, String> {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let name = name.trim();
    if !project_name(name) {
        return Err(err_name());
    }
    let steps = steps(&scaffold).ok_or_else(|| engine::tr("Unknown starter.", "Nieznany starter.", "Plantilla desconocida."))?;
    if !parent.is_absolute() || !parent.is_dir() {
        return Err(err_location());
    }
    let folder = parent.join(name);
    if folder.exists() {
        return Err(err_exists());
    }
    let cannot = |e: std::io::Error| format!("{}: {e}", engine::tr("Could not create the folder", "Nie udało się założyć folderu", "No se pudo crear la carpeta"));
    let work = parent.join(format!(".koordo-new-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    std::fs::create_dir(&work).map_err(cannot)?;
    let made = build(&work, &slug(name), steps).and_then(|made| {
        // antywirus potrafi jeszcze chwilę trzymać świeże pliki
        for _ in 0..20 {
            if std::fs::rename(&made, &folder).is_ok() {
                return Ok(());
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
        std::fs::rename(&made, &folder).map_err(cannot)
    });
    remove(&work);
    made.map(|()| folder)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parent(name: &str) -> PathBuf {
        let parent = std::env::temp_dir().join(format!("koordo-starters-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&parent).unwrap();
        parent
    }

    #[test]
    fn slug_is_safe_for_every_generator() {
        for (name, want) in [("Mój sklep 2", "moj-sklep-2"), ("speedtest", "speedtest"), ("Żółć", "zolc"), ("2048", "app-2048"), ("日本", "app"), ("a.b_c - d", "a-b-c-d")] {
            assert_eq!(slug(name), want);
        }
    }

    #[test]
    fn refuses_bad_input_and_leaves_nothing_behind() {
        let parent = parent("bad");
        assert!(starter_create(parent.clone(), "../zly".into(), "next".into()).is_err());
        assert!(starter_create(parent.clone(), "ok".into(), "next && calc".into()).is_err());
        assert!(starter_create("wzgledny".into(), "ok".into(), "next".into()).is_err());
        std::fs::create_dir(parent.join("jest")).unwrap();
        assert!(starter_create(parent.clone(), "jest".into(), "next".into()).is_err());
        // sukces bez plików to błąd, brak programu ma czytelny opis
        let work = parent.join("work");
        std::fs::create_dir(&work).unwrap();
        assert!(build(&work, "x", &[&["git", "--version"]]).is_err());
        assert!(build(&work, "x", &[&["koordo-nie-ma-takiego"]]).unwrap_err().contains(':'));
        assert_eq!(std::fs::read_dir(&parent).unwrap().count(), 2);
        remove(&parent);
    }

    /// Prawdziwe kreatory z sieci: `cargo test real_generators -- --ignored --nocapture`. Bez programu (np. Fluttera) starter jest pomijany.
    #[test]
    #[ignore]
    fn real_generators() {
        let parent = parent("real");
        let kinds = ["next", "react", "vue", "vanilla", "nuxt", "astro", "starlight", "sveltekit", "angular", "react-router", "tanstack", "solid", "qwik", "docusaurus", "hono", "hono-workers", "nest", "fastify", "express", "hydrogen", "electron-react", "electron-vue", "tauri-react", "tauri-svelte", "ionic", "expo", "phaser", "shopify-theme", "django", "fastapi", "rust", "dotnet", "spring", "laravel", "rails", "flutter"];
        let queue = std::sync::Mutex::new(kinds.iter());
        let bad = std::sync::Mutex::new(vec![]);
        std::thread::scope(|scope| {
            for _ in 0..4 {
                scope.spawn(|| loop {
                    let Some(kind) = queue.lock().unwrap().next() else { break };
                    let started = std::time::Instant::now();
                    match starter_create(parent.clone(), format!("Mój {kind}"), kind.to_string()) {
                        Ok(folder) => {
                            let files = std::fs::read_dir(&folder).unwrap().count();
                            println!("{kind}: {files} plików, {} s", started.elapsed().as_secs());
                            if files < 2 || folder.join(".git").exists() {
                                bad.lock().unwrap().push(kind.to_string());
                            }
                        }
                        Err(error) if error.contains("nie ma na tym") || error.contains("not on this") => println!("{kind}: pominięty, {error}"),
                        Err(error) => bad.lock().unwrap().push(format!("{kind}: {error}")),
                    }
                });
            }
        });
        let left: Vec<_> = std::fs::read_dir(&parent).unwrap().flatten().map(|x| x.file_name().to_string_lossy().into_owned()).filter(|x| x.starts_with('.')).collect();
        remove(&parent);
        let bad = bad.into_inner().unwrap();
        assert!(bad.is_empty() && left.is_empty(), "{bad:#?} {left:?}");
    }
}
