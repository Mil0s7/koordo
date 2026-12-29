//! Technologie projektu, jak w Wappalyzerze, ale z plików projektu: zależności i pliki w folderze. Bez sieci.

use crate::engine::tr;
use serde::Serialize;
use std::path::Path;

#[derive(Serialize)]
pub struct Tech {
    category: &'static str,
    name: &'static str,
    /// Zainstalowana wersja; tylko dla paczek npm.
    version: Option<String>,
    /// Paczka npm, z której wzięliśmy wersję; po niej pytamy rejestr o nowszą.
    #[serde(skip)]
    package: Option<&'static str>,
}

/// Paczka w `package.json` (dependencies lub devDependencies).
const DEPS: [(&str, &str); 24] = [
    ("react", "React"),
    ("next", "Next.js"),
    ("nuxt", "Nuxt"),
    ("electron", "Electron"),
    ("vue", "Vue"),
    ("svelte", "Svelte"),
    ("astro", "Astro"),
    ("vite", "Vite"),
    ("tailwindcss", "Tailwind CSS"),
    ("express", "Express"),
    ("prisma", "Prisma"),
    ("vitest", "Vitest"),
    ("jest", "Jest"),
    ("@playwright/test", "Playwright"),
    ("eslint", "ESLint"),
    ("typescript", "TypeScript"),
    ("@tauri-apps/api", "Tauri"),
    ("stripe", "Stripe"),
    ("@stripe/stripe-js", "Stripe"),
    // TanStack to wiele paczek; po jednej nazwie na produkt, z wersją dla Reacta i Vue tam, gdzie obie są popularne
    ("@tanstack/react-query", "TanStack Query"),
    ("@tanstack/vue-query", "TanStack Query"),
    ("@tanstack/react-router", "TanStack Router"),
    ("@tanstack/react-start", "TanStack Start"),
    ("@tanstack/react-table", "TanStack Table"),
];

/// Plik albo folder w projekcie.
const FILES: [(&str, &str); 11] = [
    ("tsconfig.json", "TypeScript"),
    ("Cargo.toml", "Rust"),
    ("pyproject.toml", "Python"),
    ("requirements.txt", "Python"),
    ("go.mod", "Go"),
    ("package-lock.json", "npm"),
    ("pnpm-lock.yaml", "pnpm"),
    ("yarn.lock", "Yarn"),
    ("bun.lock", "Bun"),
    ("Dockerfile", "Docker"),
    (".github/workflows", "GitHub Actions"),
];

fn category(name: &str) -> &'static str {
    match name {
        "TypeScript" | "Rust" | "Python" | "Go" => tr("Language", "Język", "Lenguaje"),
        "npm" | "pnpm" | "Yarn" | "Bun" => tr("Package manager", "Menedżer paczek", "Gestor de paquetes"),
        "Vitest" | "Jest" | "Playwright" => tr("Testing", "Testy", "Pruebas"),
        "ESLint" | "Vite" | "Prisma" => tr("Tooling", "Narzędzia", "Herramientas"),
        "Mintlify" => tr("Documentation", "Dokumentacja", "Documentación"),
        "Shopify" | "Stripe" => tr("Commerce", "Sprzedaż", "Comercio"),
        "Docker" | "GitHub Actions" => tr("Infrastructure", "Infrastruktura", "Infraestructura"),
        _ => tr("Framework", "Framework", "Framework"),
    }
}

/// Wersja z `node_modules` (to, co naprawdę zainstalowano), a bez niej z zapisu w `package.json`, o ile to zwykły numer.
fn version_of(folder: &Path, package: &serde_json::Value, dep: &str) -> Option<String> {
    let installed = std::fs::read_to_string(folder.join("node_modules").join(dep).join("package.json")).ok().and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok());
    let installed = installed.and_then(|v| v["version"].as_str().map(String::from));
    let declared = ["dependencies", "devDependencies"].iter().find_map(|key| package[*key][dep].as_str()).map(|v| v.trim_start_matches(['^', '~', '=', 'v', ' ']).to_string());
    installed.or(declared).filter(|v| v.starts_with(|c: char| c.is_ascii_digit()))
}

/// Paczki tylko dla sklepów i aplikacji Shopify; samo `@shopify/` nie wystarczy, bo są tam też ogólne biblioteki (flash-list, react-native-skia).
const SHOPIFY: [&str; 13] = [
    "@shopify/hydrogen",
    "@shopify/hydrogen-react",
    "@shopify/shopify-api",
    "@shopify/shopify-app-remix",
    "@shopify/shopify-app-react-router",
    "@shopify/shopify-app-express",
    "@shopify/app-bridge",
    "@shopify/app-bridge-react",
    "@shopify/polaris",
    "@shopify/ui-extensions",
    "@shopify/admin-api-client",
    "@shopify/storefront-api-client",
    "shopify-buy",
];

/// Aplikacja (`shopify.app.toml`), motyw (`layout/theme.liquid`) albo sklep na paczkach Shopify.
pub fn shopify(folder: &Path) -> bool {
    let package = crate::check::package(folder);
    ["shopify.app.toml", "layout/theme.liquid"].iter().any(|f| folder.join(f).is_file())
        || SHOPIFY.iter().any(|dep| ["dependencies", "devDependencies"].iter().any(|key| package[*key].get(*dep).is_some()))
}

/// Dokumentacja Mintlify w projekcie albo w `docs/`. Samo `docs.json` to za mało, bo tak może nazywać się każdy plik.
pub fn mintlify(folder: &Path) -> bool {
    [folder.to_path_buf(), folder.join("docs")].iter().any(|dir| {
        let docs: serde_json::Value = std::fs::read_to_string(dir.join("docs.json")).ok().and_then(|text| serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()).unwrap_or_default();
        // mint.json to starsza nazwa tego samego pliku
        dir.join("mint.json").is_file() || docs["$schema"].as_str().is_some_and(|s| s.contains("mintlify.com")) || (docs["theme"].is_string() && docs["navigation"].is_object())
    })
}

pub fn detect(folder: &Path) -> Vec<Tech> {
    let package = crate::check::package(folder);
    let has_dep = |dep: &str| ["dependencies", "devDependencies"].iter().any(|key| package[*key].get(dep).is_some());
    let mut found: Vec<Tech> = Vec::new();
    let mut add = |name: &'static str, package: Option<&'static str>, version: Option<String>| {
        // jedna pozycja na technologię; pierwsza, która ma wersję, wygrywa
        match found.iter_mut().find(|t| t.name == name) {
            Some(old) if old.version.is_none() && version.is_some() => (old.version, old.package) = (version, package),
            Some(_) => {}
            None => found.push(Tech { category: category(name), name, version, package }),
        }
    };
    for (dep, name) in DEPS.iter().filter(|(dep, _)| has_dep(dep)) {
        add(name, Some(dep), version_of(folder, &package, dep));
    }
    for (_, name) in FILES.iter().filter(|(file, _)| folder.join(file).exists()) {
        add(name, None, None);
    }
    if shopify(folder) {
        add("Shopify", None, None);
    }
    if mintlify(folder) {
        add("Mintlify", None, None);
    }
    // Tauri bywa tylko po stronie Rusta
    if std::fs::read_to_string(folder.join("src-tauri/Cargo.toml")).is_ok_and(|text| text.contains("tauri")) {
        add("Tauri", None, None);
    }
    found.sort_by_key(|t| t.category);
    found
}

#[derive(Serialize)]
pub struct Update {
    name: &'static str,
    latest: String,
}

/// Czy `latest` jest nowsze od `current`: porównanie liczb przed myślnikiem, tak jak w semver. Wersje próbne (`-beta`) nie liczą się jako nowsze.
fn newer(latest: &str, current: &str) -> bool {
    let nums = |v: &str| -> Vec<u64> { v.split(['-', '+']).next().unwrap_or("").split('.').map(|p| p.parse().unwrap_or(0)).collect() };
    !latest.contains('-') && nums(latest) > nums(current)
}

fn latest(package: &str) -> Option<String> {
    let url = format!("https://registry.npmjs.org/{package}/latest");
    let out = crate::engine::hidden("curl").args(["-sf", "-L", "--max-time", "10", "-A", "Koordo", &url]).output().ok()?;
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    v["version"].as_str().map(String::from)
}

/// Technologie z nowszą wersją w rejestrze npm. Pytamy tylko o paczki z naszej tablicy (publiczne nazwy), po jednej na technologię.
pub fn updates(folder: &Path) -> Vec<Update> {
    let techs = detect(folder);
    std::thread::scope(|scope| {
        let jobs: Vec<_> = techs
            .iter()
            .filter_map(|t| Some((t.name, t.package?, t.version.as_deref()?)))
            .map(|(name, package, version)| scope.spawn(move || latest(package).filter(|l| newer(l, version)).map(|latest| Update { name, latest })))
            .collect();
        jobs.into_iter().filter_map(|job| job.join().ok().flatten()).collect()
    })
}

/// Menedżer paczek projektu po pliku lockfile; bez niego npm. Inny menedżer niż ten, którego używa projekt, rozjechałby lockfile.
fn manager(folder: &Path) -> &'static str {
    let has = |file: &str| folder.join(file).is_file();
    if has("pnpm-lock.yaml") { "pnpm" } else if has("yarn.lock") { "yarn" } else if has("bun.lock") || has("bun.lockb") { "bun" } else { "npm" }
}

/// Polecenie podnoszące paczki do najnowszych wersji, każdą w tej sekcji `package.json`, w której już jest.
fn upgrade_args(manager: &str, packages: &[&str]) -> Vec<String> {
    let all = packages.iter().map(|p| p.to_string());
    match manager {
        "pnpm" => ["update", "--latest"].map(String::from).into_iter().chain(all).collect(),
        // ponytail: składnia Yarna 1; Yarn 2+ ma `yarn up`, dodać, gdy ktoś o to poprosi
        "yarn" => ["upgrade", "--latest"].map(String::from).into_iter().chain(all).collect(),
        "bun" => ["update", "--latest"].map(String::from).into_iter().chain(all).collect(),
        _ => ["install".to_string()].into_iter().chain(packages.iter().map(|p| format!("{p}@latest"))).collect(),
    }
}

// paczki, które muszą mieć tę samą wersję: sam `react` bez `react-dom` psuje projekt („Incompatible React versions”)
const TOGETHER: &[(&str, &[&str])] = &[("react", &["react-dom", "@types/react", "@types/react-dom"]), ("vue", &["@vue/compiler-sfc", "vue-template-compiler"])];

/// Dokłada do aktualizacji paczki z `TOGETHER`, które projekt ma.
fn together(folder: &Path, packages: &mut Vec<&str>) {
    let package = crate::check::package(folder);
    let has = |dep: &str| ["dependencies", "devDependencies"].iter().any(|key| package[*key].get(dep).is_some());
    for (main, with) in TOGETHER {
        if packages.contains(main) {
            for p in *with {
                if has(p) && !packages.contains(p) {
                    packages.push(p);
                }
            }
        }
    }
}

/// Aktualizuje technologie po Twoim kliknięciu, jednym poleceniem (jeden zapis lockfile). Paczki bierzemy z własnej tablicy, nie z tego, co przyszło z okna.
pub fn update(folder: &Path, names: &[String]) -> Result<String, String> {
    let techs = detect(folder);
    let mut packages: Vec<&str> = techs.iter().filter(|t| names.iter().any(|n| n == t.name)).filter_map(|t| t.package).collect();
    packages.dedup();
    together(folder, &mut packages);
    if packages.is_empty() {
        return Err(tr("This technology cannot be updated here.", "Tej technologii nie da się tu zaktualizować.", "Esta tecnología no se puede actualizar aquí.").to_string());
    }
    let manager = manager(folder);
    let program = if cfg!(windows) && manager != "bun" { format!("{manager}.cmd") } else { manager.to_string() };
    let args = upgrade_args(manager, &packages);
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let result = crate::check::run(folder, &program, &args, true, std::time::Duration::from_secs(900));
    result.ok.then_some(result.output.clone()).ok_or(result.output)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_technologies_from_files() {
        let dir = std::env::temp_dir().join(format!("koordo-stack-{}", std::process::id()));
        std::fs::create_dir_all(dir.join(".github/workflows")).unwrap();
        std::fs::create_dir_all(dir.join("node_modules/react")).unwrap();
        std::fs::write(dir.join("node_modules/react/package.json"), r#"{"version":"18.3.1"}"#).unwrap();
        std::fs::write(dir.join("package.json"), r#"{"dependencies":{"react":"^17.0.0","nuxt":"workspace:*","electron":"1","@tanstack/react-query":"1"},"devDependencies":{"vite":"1","vitest":"1"}}"#).unwrap();
        std::fs::write(dir.join("tsconfig.json"), "{}").unwrap();
        std::fs::write(dir.join("pnpm-lock.yaml"), "").unwrap();
        std::fs::write(dir.join("requirements.txt"), "").unwrap();
        std::fs::write(dir.join("pyproject.toml"), "").unwrap();
        let found = detect(&dir);
        let names: Vec<&str> = found.iter().map(|t| t.name).collect();
        let _ = std::fs::remove_dir_all(&dir);
        for want in ["React", "Nuxt", "Electron", "TanStack Query", "Vite", "Vitest", "TypeScript", "pnpm", "GitHub Actions", "Python"] {
            assert!(names.contains(&want), "{want} in {names:?}");
        }
        assert_eq!(names.iter().filter(|n| **n == "Python").count(), 1);
        assert!(!names.contains(&"Vue"));
        let versions: Vec<(&str, Option<&str>)> = found.iter().map(|t| (t.name, t.version.as_deref())).collect();
        // zainstalowana wersja wygrywa z zapisem w package.json; zapis inny niż numer to brak wersji
        assert!(versions.contains(&("React", Some("18.3.1"))) && versions.contains(&("Nuxt", None)) && versions.contains(&("Electron", Some("1"))));
    }

    #[test]
    fn react_dom_goes_with_react() {
        let dir = std::env::temp_dir().join(format!("koordo-together-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("package.json"), r#"{"dependencies":{"react":"19.1.1","react-dom":"19.1.1"},"devDependencies":{"@types/react":"19"}}"#).unwrap();
        let mut packages = vec!["react", "typescript"];
        together(&dir, &mut packages);
        let mut alone = vec!["typescript"];
        together(&dir, &mut alone);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(packages, ["react", "typescript", "react-dom", "@types/react"]);
        assert_eq!(alone, ["typescript"]);
    }

    #[test]
    fn recognizes_mintlify_docs() {
        let dir = std::env::temp_dir().join(format!("koordo-mintlify-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("docs")).unwrap();
        let write = |name: &str, text: &str| std::fs::write(dir.join(name), text).unwrap();
        assert!(!mintlify(&dir));
        write("docs.json", r#"{"pages":["a"]}"#);
        assert!(!mintlify(&dir));
        write("docs.json", r#"{"$schema":"https://mintlify.com/docs.json"}"#);
        assert!(mintlify(&dir) && detect(&dir).iter().any(|t| t.name == "Mintlify"));
        std::fs::remove_file(dir.join("docs.json")).unwrap();
        write("docs/docs.json", r#"{"theme":"mint","name":"A","navigation":{"pages":["a"]}}"#);
        assert!(mintlify(&dir));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn recognizes_shopify_projects() {
        let dir = std::env::temp_dir().join(format!("koordo-shopify-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("layout")).unwrap();
        let package = |text: &str| std::fs::write(dir.join("package.json"), text).unwrap();
        package(r#"{"dependencies":{"@shopify/flash-list":"1"}}"#);
        assert!(!shopify(&dir));
        package(r#"{"dependencies":{"@shopify/hydrogen":"2025.7.0","stripe":"^20.1.0"}}"#);
        let found = detect(&dir);
        assert!(found.iter().any(|t| t.name == "Shopify") && found.iter().any(|t| t.name == "Stripe" && t.version.as_deref() == Some("20.1.0")));
        package("{}");
        assert!(!shopify(&dir));
        std::fs::write(dir.join("layout/theme.liquid"), "").unwrap();
        assert!(shopify(&dir));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn upgrades_with_the_projects_own_manager() {
        assert_eq!(upgrade_args("npm", &["react", "vite"]), ["install", "react@latest", "vite@latest"]);
        assert_eq!(upgrade_args("pnpm", &["@tanstack/react-query"]), ["update", "--latest", "@tanstack/react-query"]);
        let dir = std::env::temp_dir().join(format!("koordo-manager-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(manager(&dir), "npm");
        std::fs::write(dir.join("yarn.lock"), "").unwrap();
        assert_eq!(manager(&dir), "yarn");
        let _ = std::fs::remove_dir_all(&dir);
        assert!(update(Path::new("."), &["Nie ma takiej".to_string()]).is_err());
    }

    #[test]
    fn compares_versions() {
        assert!(newer("19.0.0", "18.3.1") && newer("1.10.0", "1.9.9") && newer("2.0", "1.9.9"));
        assert!(!newer("18.3.1", "18.3.1") && !newer("18.3.0", "18.3.1") && !newer("19.0.0-beta.1", "18.3.1"));
    }
}
