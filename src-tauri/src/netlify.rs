//! Netlify przez `netlify-cli` (pobierane przez npx). Logowanie i wdrożenie uruchamia program po Twoim kliknięciu, nigdy agent.

use crate::{check, engine::tr};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

/// Folder projektu → adres wdrożenia, obok koordo.json.
const SITES: &str = "netlify-sites.json";

fn sites() -> HashMap<String, String> {
    std::fs::read_to_string(SITES).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

pub fn site(folder: &Path) -> Option<String> {
    sites().remove(&crate::worktree::key(folder))
}

/// Projekt podpięty pod Netlify: powiązanie CLI (`.netlify/state.json`) albo konfiguracja. Tylko nazwy plików.
pub fn configured(folder: &Path) -> bool {
    crate::worktree::owner(folder).join(".netlify/state.json").is_file() || folder.join("netlify.toml").is_file()
}

pub(crate) fn cli(dir: &Path, args: &[&str], limit: u64) -> check::Check {
    let npx = if cfg!(windows) { "npx.cmd" } else { "npx" };
    let mut all = vec!["--yes", "netlify-cli"];
    all.extend(args);
    // npx pobiera CLI przy pierwszym użyciu, jeśli projekt go nie ma
    check::run(dir, npx, &all, false, Duration::from_secs(limit))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub logged_in: bool,
    pub account: Option<String>,
}

/// Konto: adres e-mail, a bez niego nazwa; zależnie od wersji CLI to tekst albo obiekt, z kluczami małą albo wielką literą (`Email`).
fn account_of(v: &serde_json::Value) -> Option<String> {
    let a = &v["account"];
    a.as_str().or_else(|| ["email", "Email", "name", "Name"].iter().find_map(|k| a[*k].as_str())).filter(|n| !n.is_empty()).map(String::from)
}

fn status_of(v: &serde_json::Value) -> Status {
    let account = account_of(v);
    Status { logged_in: v["loggedIn"] == true || account.is_some(), account }
}

pub fn status(folder: &Path) -> Status {
    // w folderze bez strony CLI kończy się błędem, choć podaje konto, więc liczy się treść, nie kod wyjścia
    let json = check::json_in(&cli(folder, &["status", "--json"], 60).output);
    json.as_ref().map_or(Status { logged_in: false, account: None }, status_of)
}

/// CLI samo otwiera przeglądarkę i czeka na zgodę; hasła program nie widzi.
pub fn login(folder: &Path) -> Result<(), String> {
    let result = cli(folder, &["login"], 300);
    result.ok.then_some(()).ok_or(result.output)
}

/// Inne konto: CLI nie zaloguje nowego, dopóki stare jest zalogowane.
pub fn switch(folder: &Path) -> Result<(), String> {
    cli(folder, &["logout"], 60);
    login(folder)
}

/// Numer strony, z którą CLI powiązało folder.
fn site_id(folder: &Path) -> Option<String> {
    let text = std::fs::read_to_string(crate::worktree::owner(folder).join(".netlify/state.json")).ok()?;
    serde_json::from_str::<serde_json::Value>(&text).ok()?["siteId"].as_str().map(String::from)
}

/// Metoda API Netlify przez zalogowane CLI; tokenu program nie widzi.
fn api(folder: &Path, method: &str, data: serde_json::Value) -> Result<serde_json::Value, String> {
    let npx = if cfg!(windows) { "npx.cmd" } else { "npx" };
    check::run_json(folder, npx, &["--yes", "netlify-cli", "api", method, "--data", &data.to_string()], Duration::from_secs(60))
        .ok_or_else(|| format!("{}: {method}", tr("Netlify refused or did not answer", "Netlify odmówiło albo nie odpowiedziało", "Netlify lo rechazó o no respondió")))
}

/// Powiadomienie GitHuba, które po pushu uruchamia budowanie na Netlify.
fn has_hook(hooks: &serde_json::Value, url: &str) -> bool {
    hooks.as_array().is_some_and(|all| all.iter().any(|h| h["active"] == true && h["config"]["url"] == url))
}

/// Czy push na GitHuba wdraża tę stronę: repozytorium w ustawieniach strony i działające powiadomienie.
pub fn auto(folder: &Path) -> Result<bool, String> {
    let Some(id) = site_id(folder) else { return Ok(false) };
    let site = api(folder, "getSite", serde_json::json!({ "site_id": id }))?;
    let build = &site["build_settings"];
    let Some(repo) = build["repo_path"].as_str() else { return Ok(false) };
    // połączone w panelu Netlify: pushe zgłasza ich aplikacja na GitHubie, bez powiadomienia w repozytorium
    if build["installation_id"].is_number() {
        return Ok(true);
    }
    let Some(url) = site["deploy_hook"].as_str() else { return Ok(false) };
    Ok(has_hook(&crate::publish::github_api(folder, &[&format!("repos/{repo}/hooks?per_page=100")])?, url))
}

/// Czym zbudować stronę i co z niej opublikować.
#[derive(Debug, PartialEq)]
struct Build {
    cmd: Option<String>,
    dir: String,
}

/// Skąd Netlify ma wiedzieć, jak zbudować stronę: z `netlify.toml`, a bez niego z tego, co samo rozpoznaje w projekcie.
/// Strona bez budowania idzie w całości.
fn build_settings(folder: &Path, detect: impl Fn() -> Option<serde_json::Value>) -> Result<Option<Build>, String> {
    if folder.join("netlify.toml").is_file() {
        return Ok(None);
    }
    let package = check::package(folder);
    let Some(script) = package["scripts"]["build"].as_str() else { return Ok(Some(Build { cmd: None, dir: ".".into() })) };
    let found = detect().ok_or_else(|| tr(
        "Could not check how to build this site. Check your internet connection and try again.",
        "Nie udało się sprawdzić, jak zbudować tę stronę. Sprawdź połączenie z internetem i spróbuj ponownie.",
        "No se pudo comprobar cómo compilar este sitio. Revisa tu conexión a internet e inténtalo de nuevo.",
    ))?;
    // zły folder opublikowałby pustą stronę, więc przy każdej wątpliwości plik przygotowuje zespół (przycisk na karcie szuka tej nazwy w treści)
    known_build(folder, script, &found).map(Some).ok_or_else(|| tr(
        "This project has its own build setup, so Netlify needs a netlify.toml file.",
        "Ten projekt ma własny sposób budowania, więc Netlify potrzebuje pliku netlify.toml.",
        "Este proyecto tiene su propia forma de compilarse, así que Netlify necesita un archivo netlify.toml.",
    ).into())
}

/// Narzędzie Netlify, którym ich panel rozpoznaje framework. Samo czyta pliki projektu, niczego nie uruchamia ani nie zapisuje.
fn detected(folder: &Path) -> Option<serde_json::Value> {
    let npx = if cfg!(windows) { "npx.cmd" } else { "npx" };
    check::run_json(folder, npx, &["--yes", "@netlify/build-info"], Duration::from_secs(120))
}

/// Ustawienia z rozpoznania, o ile projekt buduje się zwyczajnie. Netlify podaje domyślny folder frameworka i nie widzi, że projekt
/// go zmienił ani że serwer strony jest przygotowany pod inny hosting, więc to sprawdzamy sami.
fn known_build(folder: &Path, script: &str, found: &serde_json::Value) -> Option<Build> {
    let ([framework], [settings]) = (found["frameworks"].as_array()?.as_slice(), found["settings"].as_array()?.as_slice()) else { return None };
    let id = framework["id"].as_str()?;
    // inne wymagają wtyczki Netlify w kodzie
    if !["astro", "vite", "next", "nuxt", "svelte-kit", "tanstack-router"].contains(&id) || settings["baseDirectory"].as_str().is_some_and(|d| !d.is_empty()) {
        return None;
    }
    let last = script.rsplit("&&").next()?.trim();
    if last.strip_suffix(" --turbopack").unwrap_or(last) != framework["build"]["commands"][0].as_str()? {
        return None;
    }
    let config: String = std::fs::read_dir(folder).ok()?.flatten()
        .filter(|e| ["astro", "vite", "next", "nuxt", "svelte"].iter().any(|name| e.file_name().to_string_lossy().starts_with(&format!("{name}.config."))))
        .map(|e| std::fs::read_to_string(e.path()).unwrap_or_default())
        .collect();
    let own: &[&str] = match id {
        "next" => &["distDir", "output"],
        "nuxt" => &["preset", "buildDir", "nitro"],
        "svelte-kit" => &["pages:", "publish"],
        _ => &["outDir", "root:"],
    };
    let ours = ["@astrojs/netlify", "adapter-netlify", "adapter-auto", "adapter-static"].iter().any(|name| config.contains(name));
    if own.iter().any(|word| config.contains(word)) || (config.contains("adapter") && !ours) {
        return None;
    }
    Some(Build { cmd: Some(settings["buildCommand"].as_str()?.into()), dir: settings["dist"].as_str()?.into() })
}

/// Włącza wdrażanie po pushu, jak `netlify init`, tylko bez pytań w terminalu: klucz do odczytu tego repozytorium, ustawienia strony
/// i powiadomienie na GitHubie. Token GitHuba nie trafia do Netlify (CLI oddaje go, żeby pisać statusy; my pytamy Netlify sami).
/// `build`: kod właśnie wysłano, więc budujemy go od razu; inaczej strona zostaje bez zmian do następnego pushu.
pub fn connect(folder: &Path, build: bool) -> Result<(), String> {
    let id = site_id(folder).ok_or_else(|| tr("Deploy the site first.", "Najpierw wdróż stronę.", "Primero despliega el sitio."))?;
    let gh = |args: &[&str]| crate::publish::github_api(folder, args);
    let repo = gh(&["repos/{owner}/{repo}"])?;
    let (path, branch) = (repo["full_name"].as_str().unwrap_or_default(), repo["default_branch"].as_str().unwrap_or("main"));
    let mut site = api(folder, "getSite", serde_json::json!({ "site_id": id }))?;
    match site["build_settings"]["repo_path"].as_str() {
        Some(linked) if linked.eq_ignore_ascii_case(path) => {}
        Some(linked) => return Err(format!("{}: {linked}", tr("This site already builds from another repository", "Ta strona buduje się już z innego repozytorium", "Este sitio ya se compila desde otro repositorio"))),
        None => {
            let how = build_settings(folder, || detected(folder))?;
            let base = crate::update::git(folder, &["rev-parse", "--show-prefix"]).unwrap_or_default();
            let key = api(folder, "createDeployKey", serde_json::json!({}))?;
            let public = format!("key={}", key["public_key"].as_str().unwrap_or_default().trim());
            let added = gh(&[&format!("repos/{path}/keys"), "-f", "title=Netlify Deploy Key", "-f", &public, "-F", "read_only=true"])?;
            let mut settings = serde_json::json!({ "id": repo["id"], "provider": "github", "repo_path": path, "repo_branch": branch, "allowed_branches": [branch], "deploy_key_id": key["id"] });
            if let Some(Build { cmd, dir }) = how {
                settings["dir"] = dir.into();
                if let Some(cmd) = cmd {
                    settings["cmd"] = cmd.into();
                }
            }
            let base = base.trim().trim_end_matches('/');
            if !base.is_empty() {
                settings["base"] = base.into();
            }
            site = api(folder, "updateSite", serde_json::json!({ "site_id": id, "body": { "repo": settings } })).inspect_err(|_| {
                // nieużyty klucz nie zostaje w repozytorium
                let _ = gh(&["-X", "DELETE", &format!("repos/{path}/keys/{}", added["id"])]);
            })?;
        }
    }
    if !site["build_settings"]["installation_id"].is_number() {
        let url = site["deploy_hook"].as_str().ok_or_else(|| tr("Netlify gave no address for GitHub to notify.", "Netlify nie podało adresu, który GitHub ma powiadamiać.", "Netlify no dio la dirección que GitHub debe notificar."))?;
        if !has_hook(&gh(&[&format!("repos/{path}/hooks?per_page=100")])?, url) {
            gh(&[&format!("repos/{path}/hooks"), "-f", "name=web", "-F", "active=true", "-f", "events[]=push", "-f", "events[]=pull_request", "-f", "events[]=delete", "-f", &format!("config[url]={url}"), "-f", "config[content_type]=json"])?;
        }
    }
    // budowanie z GitHuba nie ma plików .env, więc publiczne klucze muszą być w ustawieniach strony
    crate::hostenv::sync_public(crate::hostenv::Host::Netlify, folder);
    if build {
        api(folder, "createSiteBuild", serde_json::json!({ "site_id": id }))?;
    }
    Ok(())
}

/// Budowanie tego commita w kształcie przebiegu Actions; Netlify nie zgłasza go na GitHubie, więc pytamy samo Netlify.
pub fn builds(folder: &Path, sha: &str) -> Vec<serde_json::Value> {
    let Some(id) = site_id(folder) else { return vec![] };
    api(folder, "listSiteDeploys", serde_json::json!({ "site_id": id, "per_page": 20 })).map_or(vec![], |all| build_of(&all, sha))
}

fn build_of(deploys: &serde_json::Value, sha: &str) -> Vec<serde_json::Value> {
    // najnowsze są pierwsze; ponowione budowanie zastępuje nieudane
    let found = deploys.as_array().into_iter().flatten().find(|d| d["commit_ref"] == sha && d["context"] == "production");
    found.map(|d| {
        let (status, conclusion) = match d["state"].as_str() {
            Some("ready") => ("completed", "success"),
            Some("error" | "rejected") => ("completed", "failure"),
            _ => ("in_progress", ""),
        };
        let url = format!("{}/deploys/{}", d["admin_url"].as_str().unwrap_or_default(), d["id"].as_str().unwrap_or_default());
        serde_json::json!({ "status": status, "conclusion": conclusion, "name": "Netlify", "url": url })
    }).into_iter().collect()
}

#[derive(Serialize)]
pub struct Deploy {
    ok: bool,
    url: Option<String>,
    log: String,
}

/// Adres produkcyjny `*.netlify.app` z wyniku CLI. Podglądy mają w nazwie `--` (`id--strona.netlify.app`), więc je pomijamy.
fn address(output: &str) -> Option<String> {
    output
        .split(|c: char| c.is_whitespace() || c == '"' || c == ',')
        .map(|w| w.trim_end_matches(['/', '.']))
        .find(|w| w.starts_with("https://") && w.ends_with(".netlify.app") && !w.contains("--"))
        .map(String::from)
}

/// Nazwa nowej strony: małe litery, cyfry i myślniki, z końcówką, bo nazwy są wspólne dla całego Netlify.
fn site_name(folder: &Path, salt: u64) -> String {
    let name: String = folder.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let name = name.trim_matches('-');
    format!("{}-{:x}", if name.is_empty() { "koordo-site" } else { name }, salt & 0xfffff)
}

/// Najpierw sprawdzenia projektu; niesprawdzone nie trafia do sieci.
pub fn deploy(folder: &Path) -> Result<Deploy, String> {
    if let Some(failed) = check::before_deploy(folder).into_iter().find(|c| !c.ok) {
        let why = tr("Not deployed, a check fails", "Nie wdrażam, nie przechodzi sprawdzenie", "No desplegado, una comprobación falla");
        return Ok(Deploy { ok: false, url: None, log: format!("{why}: {}\n{}", failed.name, failed.output) });
    }
    let salt = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos() as u64);
    let name = site_name(folder, salt);
    let mut args = vec!["deploy", "--prod", "--json"];
    // pierwszy raz: nowa strona na Netlify, powiązana z tym folderem
    // ponytail: przy kilku zespołach na koncie CLI zapyta o zespół i padnie; wtedy dodać `--team`
    if !configured(folder) {
        args.extend(["--site-name", &name]);
    }
    let result = cli(folder, &args, 900);
    let url = address(&result.output).filter(|_| result.ok);
    if url.is_some() {
        // budowanie u Ciebie widzi .env, ale funkcje i budowanie na Netlify już nie
        crate::hostenv::sync_public(crate::hostenv::Host::Netlify, folder);
    }
    if let Some(url) = &url {
        let mut all = sites();
        all.insert(crate::worktree::key(folder), url.clone());
        // nieudany zapis kosztuje tylko etykietę „wdrożone”
        let _ = std::fs::write(SITES, serde_json::to_string_pretty(&all).unwrap_or_default());
    }
    Ok(Deploy { ok: result.ok, url, log: result.output })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_builds_and_hooks() {
        let deploy = |state: &str, sha: &str, context: &str| serde_json::json!({ "id": "d1", "state": state, "commit_ref": sha, "context": context, "admin_url": "https://app.netlify.com/projects/x" });
        let all = serde_json::json!([deploy("ready", "b", "production"), deploy("ready", "a", "deploy-preview"), deploy("error", "a", "production"), deploy("ready", "a", "production"), { "state": "ready", "commit_ref": null, "context": "production" }]);
        assert_eq!(build_of(&all, "a"), [serde_json::json!({ "status": "completed", "conclusion": "failure", "name": "Netlify", "url": "https://app.netlify.com/projects/x/deploys/d1" })]);
        assert_eq!(build_of(&all, "b")[0]["conclusion"], "success");
        assert_eq!(build_of(&serde_json::json!([deploy("building", "c", "production")]), "c")[0]["status"], "in_progress");
        assert!(build_of(&all, "z").is_empty() && build_of(&serde_json::Value::Null, "a").is_empty());
        let hooks = serde_json::json!([{ "active": true, "config": { "url": "https://n/1" } }, { "active": false, "config": { "url": "https://n/2" } }]);
        assert!(has_hook(&hooks, "https://n/1") && !has_hook(&hooks, "https://n/2") && !has_hook(&serde_json::Value::Null, "https://n/1"));
    }

    #[test]
    fn asks_for_netlify_toml_only_when_the_build_is_unusual() {
        let dir = std::env::temp_dir().join(format!("koordo-netlify-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // odpowiedź @netlify/build-info 11.3.2, skrócona
        let info = |id: &str, command: &str, dist: &str| serde_json::json!({
            "frameworks": [{ "id": id, "build": { "commands": [command], "directory": dist } }],
            "settings": [{ "buildCommand": "npm run build", "dist": dist, "baseDirectory": "" }],
        });
        let script = |text: &str| std::fs::write(dir.join("package.json"), serde_json::json!({ "scripts": { "build": text } }).to_string()).unwrap();
        let ask = |found: serde_json::Value| build_settings(&dir, || Some(found.clone()));
        let built = |dist: &str| Ok(Some(Build { cmd: Some("npm run build".into()), dir: dist.into() }));
        let team = |answer: Result<Option<Build>, String>| answer.is_err_and(|e| e.contains("netlify.toml"));

        assert_eq!(build_settings(&dir, || unreachable!()), Ok(Some(Build { cmd: None, dir: ".".into() })));
        for (text, id, command, dist) in [
            ("astro check && astro build", "astro", "astro build", "dist"), ("tsc -b && vite build", "vite", "vite build", "dist"),
            ("next build --turbopack", "next", "next build", ".next"), ("nuxt build", "nuxt", "nuxt build", "dist"), ("vite build", "svelte-kit", "vite build", "build"),
        ] {
            script(text);
            assert_eq!(ask(info(id, command, dist)), built(dist), "{text}");
        }
        script("astro build");
        let astro = || info("astro", "astro build", "dist");
        let config = |text: &str| std::fs::write(dir.join("astro.config.mjs"), text).unwrap();
        config("export default { output: 'static' }");
        assert_eq!(ask(astro()), built("dist"));
        config("import netlify from '@astrojs/netlify'; export default { output: 'server', adapter: netlify() }");
        assert_eq!(ask(astro()), built("dist"));
        for text in ["export default { outDir: './public_html' }", "import node from '@astrojs/node'; export default { adapter: node() }"] {
            config(text);
            assert!(team(ask(astro())), "{text}");
        }
        config("");
        for text in ["astro build && node move.js", "astro build --outDir x", "node build.js"] {
            script(text);
            assert!(team(ask(astro())), "{text}");
        }
        script("vite build");
        assert!(team(ask(info("tanstack-start", "vite build", "dist"))) && team(ask(serde_json::json!({ "frameworks": [], "settings": [] }))));
        // brak odpowiedzi to nie powód, żeby zlecać pracę zespołowi
        assert!(build_settings(&dir, || None).is_err_and(|e| !e.contains("netlify.toml")));
        std::fs::write(dir.join("netlify.toml"), "").unwrap();
        assert_eq!(build_settings(&dir, || unreachable!()), Ok(None));
        assert_eq!(auto(&dir), Ok(false));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Prawdziwe narzędzie Netlify; pobiera je z npm.
    #[test]
    #[ignore]
    fn netlify_recognizes_a_real_project() {
        let dir = std::env::temp_dir().join(format!("koordo-netlify-real-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("package.json"), r#"{"scripts":{"build":"astro build"},"dependencies":{"astro":"^5.0.0"}}"#).unwrap();
        assert_eq!(build_settings(&dir, || detected(&dir)), Ok(Some(Build { cmd: Some("npm run build".into()), dir: "dist".into() })));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn reads_status_and_address() {
        let off = serde_json::json!({ "loggedIn": false, "account": null });
        assert!(!status_of(&off).logged_in && status_of(&off).account.is_none());
        let on = serde_json::json!({ "account": { "name": "Team", "email": "a@b.c" } });
        assert_eq!((status_of(&on).logged_in, status_of(&on).account.as_deref()), (true, Some("a@b.c")));
        let unlinked = serde_json::json!({ "loggedIn": true, "linked": false, "account": { "Name": "Ola", "Email": "a@b.c", "Teams": ["x"] } });
        assert_eq!((status_of(&unlinked).logged_in, status_of(&unlinked).account.as_deref()), (true, Some("a@b.c")));
        assert_eq!(account_of(&serde_json::json!({ "account": "ola" })).as_deref(), Some("ola"));
        let out = "{\n  \"deploy_url\": \"https://5f3a--moja.netlify.app\",\n  \"url\": \"https://moja.netlify.app\"\n}";
        assert_eq!(address(out).as_deref(), Some("https://moja.netlify.app"));
        assert_eq!(address("https://app.netlify.com/projects/moja"), None);
        assert_eq!(site_name(Path::new("C:/x/Moja Strona"), 0xabc), "moja-strona-abc");
        assert_eq!(site_name(Path::new("/"), 1), "koordo-site-1");
    }
}
