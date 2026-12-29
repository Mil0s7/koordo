//! Codzienne sprawdzanie (.github/workflows/cli-watch.yml): najnowsze wersje programów, czyste konto, a ich prawdziwe
//! komunikaty idą do tego samego kodu, którym Koordo je czyta. Gdy któryś program zmieni sposób logowania, test się nie uda,
//! zanim zmiana trafi do użytkowników. Lokalnie: `KOORDO_LIVE=1 cargo test -- --ignored live::` (część otwiera przeglądarkę).

use crate::{check::url_in, publish::code_in};
use std::ffi::OsStr;
use std::io::{BufRead, BufReader, Read};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

fn npx() -> &'static str {
    if cfg!(windows) { "npx.cmd" } else { "npx" }
}

/// Bez KOORDO_LIVE testy nic nie robią, więc zwykłe `--ignored` nie otwiera przeglądarek.
fn live() -> bool {
    std::env::var_os("KOORDO_LIVE").is_some()
}

/// Pusty folder na konfigurację: żadne prawdziwe konto nie bierze udziału.
fn empty(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("koordo-live-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// Czy program w ciągu `secs` sekund wypisał wiersz, który `found` rozumie. Program jest potem zatrzymywany;
/// przy porażce wynik zawiera wszystko, co wypisał, żeby było widać, co się zmieniło.
fn prints(program: &str, args: &[&str], env: &[(&str, &OsStr)], secs: u64, found: impl Fn(&str) -> bool) -> Result<(), String> {
    let mut command = Command::new(program);
    command.args(args).envs(env.iter().copied()).env_remove("GH_TOKEN").env_remove("GITHUB_TOKEN").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command.spawn().map_err(|e| format!("{program}: {e}"))?;
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    let pipes: [Option<Box<dyn Read + Send>>; 2] = [child.stdout.take().map(|p| Box::new(p) as _), child.stderr.take().map(|p| Box::new(p) as _)];
    for pipe in pipes.into_iter().flatten() {
        let tx = tx.clone();
        std::thread::spawn(move || BufReader::new(pipe).lines().map_while(Result::ok).for_each(|line| drop(tx.send(line))));
    }
    drop(tx);
    let until = Instant::now() + Duration::from_secs(secs);
    let mut seen = String::new();
    let mut ok = false;
    while let Ok(line) = rx.recv_timeout(until.saturating_duration_since(Instant::now())) {
        seen.push_str(&line);
        seen.push('\n');
        if found(&line) {
            ok = true;
            break;
        }
    }
    crate::engine::kill_tree(&mut child);
    let _ = child.wait();
    ok.then_some(()).ok_or(format!("{program} {}:\n{seen}", args.join(" ")))
}

#[test]
#[ignore]
fn live_github_code() {
    if !live() {
        return;
    }
    let config = empty("gh");
    let args = ["auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web", "--scopes", "workflow"];
    prints("gh", &args, &[("GH_CONFIG_DIR", config.as_os_str())], 60, |l| code_in(l).is_some()).unwrap();
}

#[test]
#[ignore]
fn live_gitlab_code() {
    if !live() {
        return;
    }
    let config = empty("glab");
    let args = ["auth", "login", "--hostname", "gitlab.com", "--git-protocol", "https", "--device"];
    prints("glab", &args, &[("GLAB_CONFIG_DIR", config.as_os_str())], 60, |l| code_in(l).is_some()).unwrap();
}

#[test]
#[ignore]
fn live_vercel_address() {
    if !live() {
        return;
    }
    let config = empty("vercel");
    let args = ["--yes", "vercel@latest", "login", "--global-config", config.to_str().unwrap()];
    prints(npx(), &args, &[], 300, |l| url_in(l, "https://vercel.com/").is_some()).unwrap();
}

#[test]
#[ignore]
fn live_railway_address() {
    if !live() {
        return;
    }
    let home = empty("railway");
    let env = [("CI", OsStr::new("1")), ("HOME", home.as_os_str()), ("USERPROFILE", home.as_os_str())];
    prints("railway", &["login"], &env, 60, |l| url_in(l, "https://railway.com/").is_some()).unwrap();
}

#[test]
#[ignore]
fn live_cloudflare_address() {
    if !live() {
        return;
    }
    prints(npx(), &["--yes", "wrangler@latest", "login", "--browser=false"], &[], 300, |l| url_in(l, "https://dash.cloudflare.com/").is_some()).unwrap();
}

// Netlify i Sentry nie dają wyłączyć własnego otwierania przeglądarki; sprawdzamy, że nadal podają adres logowania.
#[test]
#[ignore]
fn live_netlify_address() {
    if !live() {
        return;
    }
    prints(npx(), &["--yes", "netlify-cli@latest", "login"], &[], 300, |l| url_in(l, "https://app.netlify.com/").is_some()).unwrap();
}

#[test]
#[ignore]
fn live_sentry_address() {
    if !live() {
        return;
    }
    let args = ["--yes", "sentry@latest", "auth", "login", "--force", "--scope", "org:read"];
    prints(npx(), &args, &[], 300, |l| url_in(l, "https://sentry.io/").is_some()).unwrap();
}

/// Kod HTTP adresu (POST z `initialize` dla serwera MCP albo zwykły GET).
fn http(url: &str, mcp: bool) -> String {
    let body = std::env::temp_dir().join(format!("koordo-live-http-{}", std::process::id()));
    let mut command = Command::new("curl");
    command.args(["-s", "--max-time", "30", "-A", "Koordo", "-o"]).arg(&body).args(["-w", "%{http_code}"]);
    if mcp {
        command.args(["-X", "POST", "-H", "Content-Type: application/json", "-H", "Accept: application/json, text/event-stream", "--data", &HELLO.to_string()]);
    }
    let out = crate::check::output(command.arg(url), 60).map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
    let _ = std::fs::remove_file(&body);
    out
}

static HELLO: std::sync::LazyLock<serde_json::Value> = std::sync::LazyLock::new(|| {
    serde_json::json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "koordo-watch", "version": "1"}}})
});

/// Ile narzędzi podaje serwer MCP uruchomiony tak jak dla agenta: `initialize`, potem `tools/list` przez stdin.
fn tools(server: &crate::mcp::Server) -> Result<usize, String> {
    use std::io::Write;
    let (program, args) = server.command.split_first().ok_or("no command")?;
    let mut command = Command::new(program);
    command.args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    for (key, value) in &server.env {
        command.env(key, value.as_str().unwrap_or_default());
    }
    let mut child = command.spawn().map_err(|e| format!("{program}: {e}"))?;
    let mut stdin = child.stdin.take().ok_or("stdin")?;
    let stdout = child.stdout.take().ok_or("stdout")?;
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    std::thread::spawn(move || BufReader::new(stdout).lines().map_while(Result::ok).for_each(|line| drop(tx.send(line))));
    let send = |stdin: &mut std::process::ChildStdin, message: serde_json::Value| writeln!(stdin, "{message}").and_then(|_| stdin.flush());
    let mut result = Err(format!("{}: no answer", server.name));
    if send(&mut stdin, HELLO.clone()).is_ok() {
        // pierwsze uruchomienie przez npx pobiera paczkę
        let until = Instant::now() + Duration::from_secs(240);
        while let Ok(line) = rx.recv_timeout(until.saturating_duration_since(Instant::now())) {
            let Ok(message) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
            if message["id"] == 1 {
                let _ = send(&mut stdin, serde_json::json!({"jsonrpc": "2.0", "method": "notifications/initialized"}));
                let _ = send(&mut stdin, serde_json::json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}));
            } else if message["id"] == 2 {
                result = message["result"]["tools"].as_array().map(Vec::len).ok_or(format!("{}: {line}", server.name));
                break;
            }
        }
    }
    crate::engine::kill_tree(&mut child);
    let _ = child.wait();
    result
}

/// Serwery MCP, które Koordo dodaje projektom: lokalne wstają i podają narzędzia, zdalne odpowiadają i żądają logowania jak dotąd.
#[test]
#[ignore]
fn live_mcp_servers() {
    if !live() {
        return;
    }
    let dir = empty("mcp");
    for file in ["package.json", "shopify.app.toml", "netlify.toml", "railway.json"] {
        std::fs::write(dir.join(file), if file.ends_with(".json") { "{}" } else { "" }).unwrap();
    }
    let servers = crate::mcp::servers(&dir);
    let names: Vec<&str> = servers.iter().map(|s| s.name.as_str()).collect();
    for want in ["shopify", "railway", "netlify", "browser", "context7"] {
        assert!(names.contains(&want), "{want} in {names:?}");
    }
    let mut failed = Vec::new();
    for server in servers.iter().filter(|s| s.url.is_none()) {
        match tools(server) {
            Ok(n) if n > 0 => {}
            // Railway bez konta odpowiada, ale narzędzia podaje dopiero po `railway login`
            Err(e) if server.name == "railway" && e.contains("railway login") => {}
            other => failed.push(format!("{}: {other:?}", server.name)),
        }
    }
    let mut remote: Vec<(String, &str)> = vec![(crate::mcp::DOCS_URL.into(), "200"), (crate::mcp::GITHUB_URL.into(), "401"), (crate::cloud::MCP_URL.into(), "401")];
    remote.extend(crate::oauth::ALL.iter().map(|s| (s.url.to_string(), "401")));
    for (url, want) in remote {
        let got = http(&url, true);
        if got != want {
            failed.push(format!("{url}: {got}, expected {want}"));
        }
    }
    // logowanie przez stronę: adres musi istnieć (przekierowanie albo błąd o brakujących danych, nie 404)
    for service in crate::oauth::ALL.iter().filter(|s| !s.authorize.is_empty()) {
        let got = http(service.authorize, false);
        if !matches!(got.as_str(), "200" | "302" | "303" | "400") {
            failed.push(format!("{} authorize: {got}", service.id));
        }
    }
    // opis Koordo, po którym Vercel wpuszcza logowanie
    let client = http("https://koordo.dev/oauth/client.json", false);
    if client != "200" {
        failed.push(format!("koordo.dev/oauth/client.json: {client}"));
    }
    assert!(failed.is_empty(), "{failed:#?}");
}

/// Serwery, których bez konta nie da się uruchomić: paczka i opcje, których używa Koordo, muszą nadal istnieć.
#[test]
#[ignore]
fn live_mcp_packages() {
    if !live() {
        return;
    }
    let sentry = crate::check::output(Command::new(npx()).args(["--yes", "sentry@latest", "mcp", "--help"]), 300).unwrap();
    assert!(String::from_utf8_lossy(&sentry.stdout).contains("--skills"), "sentry mcp --help: {}", String::from_utf8_lossy(&sentry.stderr));
    let npm = if cfg!(windows) { "npm.cmd" } else { "npm" };
    let supabase = crate::check::output(Command::new(npm).args(["view", "@supabase/mcp-server-supabase", "version"]), 120).unwrap();
    assert!(supabase.status.success(), "{}", String::from_utf8_lossy(&supabase.stderr));
}

/// Agenci w najnowszych wersjach nadal mają opcje, z którymi Koordo ich uruchamia (bez rozmowy, bo ta wymaga konta).
#[test]
#[ignore]
fn live_agent_options() {
    use crate::engine::{command, Tool};
    if !live() {
        return;
    }
    let claude = ["--output-format", "stream-json", "--verbose", "--add-dir", "--disallowedTools", "--tools", "--strict-mcp-config", "--append-system-prompt", "--permission-mode", "--settings", "--allowedTools", "--model", "--effort", "--resume"];
    let checks: [(Tool, &[&str], &[&str]); 7] = [
        (Tool::Claude, &["--help"], &claude),
        (Tool::Claude, &["auth", "--help"], &["status"]),
        (Tool::Codex, &["exec", "--help"], &["--json", "--sandbox", "--skip-git-repo-check", "--model", "--config", "resume"]),
        (Tool::Codex, &["login", "--help"], &["status"]),
        (Tool::OpenCode, &["run", "--help"], &["--format", "--agent", "--model", "--standalone"]),
        (Tool::OpenCode, &["models", "--help"], &["--standalone"]),
        (Tool::Qwen, &["--help"], &["--output-format", "stream-json", "--approval-mode", "--add-dir", "--append-system-prompt", "--model", "--resume"]),
    ];
    let mut failed = Vec::new();
    for (tool, help, options) in checks {
        let out = crate::check::output(command(tool).args(help), 120).map(|o| format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)));
        let text = out.unwrap_or_else(|e| e.to_string());
        let missing: Vec<&&str> = options.iter().filter(|o| !text.contains(**o)).collect();
        if !missing.is_empty() {
            failed.push(format!("{tool:?} {}: {missing:?} in {:?}", help.join(" "), text.chars().take(300).collect::<String>()));
        }
    }
    assert!(failed.is_empty(), "{failed:#?}");
}

/// Każdy agent zainstalowany przyciskiem Koordo daje się potem znaleźć i uruchomić, bez dopisywania czegokolwiek do PATH.
/// Naprawdę instaluje programy, więc działa tylko z KOORDO_INSTALL (cli-watch.yml, na czystych Windowsie, macOS i Linuksie).
#[test]
#[ignore]
fn live_agent_installs() {
    use crate::engine::{cli, program, Tool};
    if std::env::var_os("KOORDO_INSTALL").is_none() {
        return;
    }
    let path = std::env::var_os("PATH").unwrap_or_default();
    let mut failed = Vec::new();
    for tool in [Tool::Claude, Tool::Codex, Tool::OpenCode, Tool::Agy, Tool::Qwen, Tool::Cursor] {
        if crate::install::plan(tool.name()).is_none() {
            println!("{tool:?}: only a download page on this system");
            continue;
        }
        let installed = crate::install::run(tool.name(), false);
        // SAFETY: jedyny test w tym uruchomieniu; PATH sprzed instalacji, jak w Koordo otwartym wcześniej
        unsafe { std::env::set_var("PATH", &path) };
        match cli(tool) {
            Some(found) => println!("{tool:?}: {} in {}", found.current, program(tool).display()),
            None => failed.push(format!("{tool:?}: installer {installed:?}, program {}", program(tool).display())),
        }
    }
    assert!(failed.is_empty(), "{failed:#?}");
}

/// GitHub CLI, GitLab CLI i Node bez menedżera pakietów (get.sh) instalują się i uruchamiają na czystym macOS i Linuksie.
#[test]
#[ignore]
fn live_package_installs() {
    if std::env::var_os("KOORDO_INSTALL").is_none() || cfg!(windows) {
        return;
    }
    let home = std::path::PathBuf::from(std::env::var_os("HOME").unwrap());
    for (program, file) in [("gh", ".local/bin/gh"), ("glab", ".local/bin/glab"), ("node", ".local/share/koordo/node/bin/node")] {
        let plan = crate::install::command(program, std::env::consts::OS, None, None).unwrap();
        let out = crate::check::output(Command::new(&plan[0]).args(&plan[1..]), 600).unwrap();
        assert!(out.status.success(), "{program}: {}", String::from_utf8_lossy(&out.stderr));
        let version = Command::new(home.join(file)).arg("--version").output().unwrap();
        assert!(version.status.success(), "{program} does not start");
        println!("{program}: {}", String::from_utf8_lossy(&version.stdout).lines().next().unwrap_or_default());
    }
    // start z Findera: bez tych folderów na PATH
    // SAFETY: jedyny test w tym uruchomieniu
    unsafe { std::env::set_var("PATH", "/usr/bin:/bin") };
    crate::install::refresh_path();
    let missing = crate::engine::missing(None);
    assert!(!missing.iter().any(|m| m == "gh" || m == "glab"), "{missing:?}");
}

/// Sama aplikacja (bez CLI) też wystarcza. KOORDO_APPS to agenci, których aplikacje są zainstalowane, np. „opencode,codex”.
#[test]
#[ignore]
fn live_agent_apps() {
    use crate::engine::{cli, program, Tool};
    let Ok(apps) = std::env::var("KOORDO_APPS") else { return };
    for tool in [Tool::OpenCode, Tool::Codex].into_iter().filter(|tool| apps.split(',').any(|name| name == tool.name())) {
        let path = program(tool);
        let found = cli(tool).unwrap_or_else(|| panic!("{tool:?}: the app is not found or does not start: {}", path.display()));
        println!("{tool:?}: {} in {}", found.current, path.display());
    }
}

/// Programy z karty instalacji nadal istnieją w winget i Homebrew pod nazwami, których używa Koordo.
#[test]
#[ignore]
fn live_install_names() {
    if !live() {
        return;
    }
    let exists = |path: &str| {
        let mut curl = Command::new("curl");
        curl.args(["-s", "-o", if cfg!(windows) { "NUL" } else { "/dev/null" }, "-w", "%{http_code}", "--max-time", "30", "-A", "Koordo"]);
        if let Ok(token) = std::env::var("GITHUB_TOKEN") {
            curl.args(["-H", &format!("Authorization: Bearer {token}")]);
        }
        crate::check::output(curl.arg(format!("https://api.github.com/repos/{path}")), 60).is_ok_and(|o| o.stdout == b"200")
    };
    let mut failed = Vec::new();
    for program in ["git", "gh", "glab", "node", "python"] {
        let windows = crate::install::command(program, "windows", Some(std::path::Path::new("winget")), None).unwrap();
        let id = &windows[windows.iter().position(|w| w == "--id").unwrap() + 1];
        let path = id.replace('.', "/");
        if !exists(&format!("microsoft/winget-pkgs/contents/manifests/{}/{path}", path[..1].to_lowercase())) {
            failed.push(format!("winget {id}"));
        }
        let mac = crate::install::command(program, "macos", Some(std::path::Path::new("brew")), None).unwrap();
        let name = mac.last().unwrap();
        let formula = format!("Homebrew/homebrew-core/contents/Formula/{}/{name}.rb", &name[..1]);
        if !exists(&formula) && !exists(&format!("Homebrew/homebrew-core/contents/Aliases/{name}")) {
            failed.push(format!("brew {name}"));
        }
    }
    assert!(failed.is_empty(), "{failed:#?}");
}

/// Zakładanie organizacji i projektu w Supabase nie czeka na potwierdzenie (od CLI 3 bez `--yes` nic się nie dzieje).
/// Fałszywy token: polecenie dochodzi do API i kończy się odmową, niczego nie zakładając.
#[test]
#[ignore]
fn live_supabase_create() {
    if !live() {
        return;
    }
    let token = format!("sbp_{}", "0".repeat(40));
    for args in [&["orgs", "create", "Koordo test", "--yes"][..], &["projects", "create", "koordo-test", "--org-id", "x", "--region", "eu-central-1", "--db-password", "Koordo-test-123456", "-o", "json", "--yes"]] {
        let out = crate::check::output(Command::new(npx()).args(["--yes", "supabase"]).args(args).env("SUPABASE_ACCESS_TOKEN", &token), 300).unwrap();
        let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        assert!(text.contains("access token") && !text.contains("Confirmation required"), "{args:?}: {text}");
    }
}
