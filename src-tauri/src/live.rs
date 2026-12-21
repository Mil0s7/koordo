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
    prints(npx(), &args, &[], 180, |l| url_in(l, "https://vercel.com/").is_some()).unwrap();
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
    prints(npx(), &["--yes", "wrangler@latest", "login", "--browser=false"], &[], 180, |l| url_in(l, "https://dash.cloudflare.com/").is_some()).unwrap();
}

// Netlify i Sentry nie dają wyłączyć własnego otwierania przeglądarki; sprawdzamy, że nadal podają adres logowania.
#[test]
#[ignore]
fn live_netlify_address() {
    if !live() {
        return;
    }
    prints(npx(), &["--yes", "netlify-cli@latest", "login"], &[], 180, |l| url_in(l, "https://app.netlify.com/").is_some()).unwrap();
}

#[test]
#[ignore]
fn live_sentry_address() {
    if !live() {
        return;
    }
    let args = ["--yes", "sentry@latest", "auth", "login", "--force", "--scope", "org:read"];
    prints(npx(), &args, &[], 180, |l| url_in(l, "https://sentry.io/").is_some()).unwrap();
}
