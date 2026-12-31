//! Instalacja programów z karty „Programy do zainstalowania” menedżerem pakietów systemu:
//! winget na Windowsie, Homebrew na macOS, apt, dnf albo pacman na Linuksie.
//! GitHub CLI, GitLab CLI i Node bez Homebrew albo na Linuksie pobiera get.sh: oficjalna paczka do folderu użytkownika.
//! Agentów instalują ich oficjalne skrypty; OpenCode na Windowsie takiego nie ma, więc get-opencode.ps1 bierze jego oficjalną paczkę z npm (bez Node).

use crate::engine::{hidden, tr};
use std::path::{Path, PathBuf};

/// Program z PATH. Aliasy z WindowsApps (np. winget) nie dają się otworzyć, więc wystarczy, że istnieją.
pub(crate) fn on_path(name: &str) -> Option<PathBuf> {
    let exe = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).map(|dir| dir.join(&exe)).find(|path| path.symlink_metadata().is_ok())
}

/// Okno uruchomione z Findera nie ma Homebrew na PATH, więc szukamy go też w jego stałych miejscach.
fn brew() -> Option<PathBuf> {
    ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"].map(PathBuf::from).into_iter().find(|path| path.is_file()).or_else(|| on_path("brew"))
}

/// Polecenie instalacji na tym komputerze; `None`, gdy nie ma czym zainstalować (wtedy zostaje strona programu).
pub fn plan(program: &str) -> Option<Vec<String>> {
    let os = std::env::consts::OS;
    let tool = match os {
        "windows" => on_path("winget"),
        "macos" => brew(),
        _ => None,
    };
    // pkexec pyta o hasło we własnym okienku, bo program nie ma terminala
    let linux = on_path("pkexec").and_then(|_| ["apt-get", "dnf", "pacman"].into_iter().find(|m| on_path(m).is_some()));
    command(program, os, tool.as_deref(), linux)
}

/// Oficjalny skrypt instalacyjny agenta, ten sam, który podaje jego strona.
fn agent_script(program: &str, windows: bool) -> Option<&'static str> {
    Some(match (program, windows) {
        ("claude", true) => "https://claude.ai/install.ps1",
        ("claude", false) => "https://claude.ai/install.sh",
        ("codex", true) => "https://chatgpt.com/codex/install.ps1",
        ("codex", false) => "https://chatgpt.com/codex/install.sh",
        ("opencode", false) => "https://opencode.ai/v2/install",
        ("agy", true) => "https://antigravity.google/cli/install.ps1",
        ("agy", false) => "https://antigravity.google/cli/install.sh",
        ("qwen", true) => "https://qwen-code-assets.oss-cn-hangzhou.aliyuncs.com/installation/install-qwen-standalone.ps1",
        ("qwen", false) => "https://qwen-code-assets.oss-cn-hangzhou.aliyuncs.com/installation/install-qwen-standalone.sh",
        ("cursor", true) => "https://cursor.com/install?win32=true",
        ("cursor", false) => "https://cursor.com/install",
        // uv instaluje serwer Blendera (mcp.rs)
        ("uv", true) => "https://astral.sh/uv/install.ps1",
        ("uv", false) => "https://astral.sh/uv/install.sh",
        _ => return None,
    })
}

/// Pobiera oficjalną paczkę; argumenty to program i adres jego wydań.
pub const GET: &str = include_str!("get.sh");

/// OpenCode dla Windowsa do `~/.opencode/bin`, czyli tam, gdzie kładzie go oficjalny skrypt na innych systemach.
pub const GET_OPENCODE: &str = include_str!("get-opencode.ps1");

fn package(program: &str) -> Option<Vec<String>> {
    let url = match program {
        "gh" => "https://github.com/cli/cli/releases/latest",
        "glab" => "https://gitlab.com/gitlab-org/cli/-/releases/permalink/latest",
        "node" => "https://nodejs.org/dist",
        _ => return None,
    };
    Some(["sh", "-c", GET, program, url].map(String::from).to_vec())
}

pub(crate) fn command(program: &str, os: &str, tool: Option<&Path>, linux: Option<&str>) -> Option<Vec<String>> {
    let words = |list: &[&str]| list.iter().map(|w| w.to_string()).collect::<Vec<_>>();
    if let Some(url) = agent_script(program, os == "windows") {
        // bez CODEX_NON_INTERACTIVE instalator Codexa czeka na odpowiedź, której nie ma kto wpisać
        return Some(if os == "windows" {
            words(&["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &format!("$ErrorActionPreference='Stop'; $env:CODEX_NON_INTERACTIVE='1'; irm '{url}' | iex")])
        } else {
            words(&["bash", "-c", &format!("set -o pipefail; export CODEX_NON_INTERACTIVE=1; curl -fsSL '{url}' | bash")])
        });
    }
    if program == "opencode" {
        return Some(words(&["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", GET_OPENCODE]));
    }
    match os {
        "windows" => {
            tool?;
            let id = match program {
                "git" => "Git.Git",
                "gh" => "GitHub.cli",
                "glab" => "GLab.GLab",
                "node" => "OpenJS.NodeJS.LTS",
                "gcloud" => "Google.CloudSDK",
                "aws" => "Amazon.AWSCLI",
                "python" => "Python.Python.3.14",
                "rust" => "Rustlang.Rustup",
                "roblox" => "Roblox.RobloxStudio",
                "blender" => "BlenderFoundation.Blender",
                "comfyui" => "Comfy.ComfyUI-Desktop",
                "ollama" => "Ollama.Ollama",
                "llamacpp" => "ggml.llamacpp",
                _ => return None,
            };
            // --no-upgrade: kliknięcie niczego nie aktualizuje, gdy program już jest, tylko nie było go na PATH
            let mut args = words(&["winget", "install", "--id", id, "-e", "--silent", "--accept-source-agreements", "--accept-package-agreements", "--disable-interactivity", "--no-upgrade"]);
            // karta pyta o te programy także wtedy, gdy są za stare
            if matches!(program, "blender" | "aws") {
                args.retain(|w| w != "--no-upgrade");
            }
            // bez PrependPath instalator Pythona nie dopisuje się do PATH i agenci go nie znajdą
            if program == "python" {
                args.extend(words(&["--override", "/quiet InstallAllUsers=0 PrependPath=1 Include_launcher=1"]));
            }
            Some(args)
        }
        "macos" => {
            if let Some(cask) = match program { "roblox" => Some("robloxstudio"), "blender" => Some("blender"), "gcloud" => Some("gcloud-cli"), _ => None } {
                return tool.map(|brew| words(&[&brew.to_string_lossy(), "install", "--cask", cask]));
            }
            let program = match program { "llamacpp" => "llama.cpp", "aws" => "awscli", other => other };
            if !matches!(program, "awscli" | "ollama" | "llama.cpp" | "git" | "gh" | "glab" | "node" | "python" | "rust") {
                return None;
            }
            let Some(brew) = tool else { return package(program) };
            Some(vec![brew.to_string_lossy().into_owned(), "install".into(), program.into()])
        }
        _ => {
            // paczki dystrybucji bywają stare albo ich nie ma (glab w Ubuntu 22.04), a do tego proszą o hasło
            if matches!(program, "gh" | "glab") {
                return package(program);
            }
            let Some(manager) = linux else { return package(program) };
            let names = match (program, manager) {
                ("node", _) => "nodejs npm",
                // Korzystamy z repozytoriów skonfigurowanych przez użytkownika.
                ("gcloud", "apt-get" | "dnf") => "google-cloud-cli",
                ("python", "pacman") => "python",
                ("python", _) => "python3",
                ("git", _) => program,
                _ => return None,
            };
            let run = match manager {
                "apt-get" => format!("apt-get update && apt-get install -y {names}"),
                "dnf" => format!("dnf install -y {names}"),
                _ => format!("pacman -S --noconfirm {names}"),
            };
            Some(vec!["pkexec".into(), "sh".into(), "-c".into(), run])
        }
    }
}

/// Zainstalowana i nowsza wersja programu, którego pilnuje winget albo Homebrew. Pytamy ten sam menedżer, który potem
/// aktualizuje: GitHub ma nowe llama.cpp kilka razy dziennie, a winget dopiero po czasie. `None`, gdy menedżer go nie zna.
/// ponytail: na Linuksie nie sprawdzamy, bo Ollama i llama.cpp nie mają tam wspólnego menedżera
fn managed(program: &str) -> Option<(String, Option<String>)> {
    let plan = plan(program)?;
    let ask = |args: &[&str]| {
        let output = crate::check::output(hidden(&plan[0]).args(args), 20).ok().filter(|o| o.status.success())?;
        Some(String::from_utf8_lossy(&output.stdout).into_owned())
    };
    if cfg!(windows) {
        let id = &plan[plan.iter().position(|w| w == "--id")? + 1];
        return winget_versions(&ask(&["list", "--id", id, "-e", "--accept-source-agreements", "--disable-interactivity"])?, id);
    }
    let name = plan.last()?;
    // „ollama 0.34.4_1”: po podkreślniku jest numer poprawki Homebrew
    let current = ask(&["list", "--versions", name])?.split_whitespace().last()?.split('_').next()?.to_string();
    let page = hidden("curl").args(["-s", "--max-time", "8", &format!("https://formulae.brew.sh/api/formula/{name}.json")]).output().ok()?;
    let latest = serde_json::from_slice::<serde_json::Value>(&page.stdout).ok().and_then(|v| v["versions"]["stable"].as_str().map(String::from));
    Some((current.clone(), latest.filter(|latest| *latest != current)))
}

/// Podmienia llama.cpp rozpakowane ręcznie; folder i wydanie dostaje w zmiennych.
const GET_LLAMA: &str = include_str!("get-llama.ps1");

/// Numer kompilacji llama.cpp: „version: 1.1.1-dev (build 12987, commit …)”, a w starszych „version: 5432 (abc)”.
fn llama_build(text: &str) -> Option<u32> {
    let rest = text.split_once("(build ").or_else(|| text.split_once("version: "))?.1;
    rest.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()
}

/// llama.cpp z PATH, którego nie zna menedżer pakietów: folder, zainstalowana i nowsza kompilacja.
/// ponytail: podmieniamy tylko oficjalną paczkę dla Windows x64; inną i własną kompilację tylko pokazujemy
fn unpacked_llama() -> Option<(PathBuf, u32, Option<u32>)> {
    // paczka nie dopisuje się do PATH, więc zaglądamy też tam, gdzie zwykle się ją rozpakowuje
    let roots = [std::env::var_os("SystemDrive").map(|drive| PathBuf::from(drive).join("\\")), std::env::home_dir()];
    let usual = roots.into_iter().flatten().flat_map(|root| ["llama", "llama.cpp"].map(|dir| root.join(dir).join(format!("llama-server{}", std::env::consts::EXE_SUFFIX))));
    let server = on_path("llama-server").or_else(|| usual.into_iter().find(|path| path.is_file()))?;
    let output = crate::check::output(hidden(&server.to_string_lossy()).arg("--version"), 20).ok()?;
    let current = llama_build(&[output.stdout, output.stderr].map(|o| String::from_utf8_lossy(&o).into_owned()).join("\n"))?;
    let dir = server.parent()?.to_path_buf();
    if !cfg!(windows) || !["ggml-base.dll", "ggml-cpu-x64.dll"].iter().all(|file| dir.join(file).is_file()) {
        return Some((dir, current, None));
    }
    // kompilacje wychodzą kilka razy dziennie, więc liczy się ta, z której powstało ostatnie stabilne wydanie
    let page = hidden("curl").args(["-sL", "--fail", "--max-time", "8", "https://github.com/ggml-org/llama.cpp/releases/latest/download/nightly-tag.txt"]).output().ok();
    let latest = page.and_then(|page| String::from_utf8_lossy(&page.stdout).trim().strip_prefix('b')?.parse::<u32>().ok());
    Some((dir, current, latest.filter(|latest| *latest > current)))
}

/// Zainstalowana i nowsza wersja Ollamy albo llama.cpp.
pub fn local_versions(program: &str) -> Option<(String, Option<String>)> {
    managed(program).or_else(|| {
        let (_, current, newer) = (program == "llamacpp").then(unpacked_llama)??;
        Some((format!("b{current}"), newer.map(|n| format!("b{n}"))))
    })
}

/// Aktualizuje Ollamę albo llama.cpp tak, jak zostały zainstalowane.
pub fn update_local(program: &str) -> Result<(), String> {
    if program == "llamacpp" && managed(program).is_none() {
        if let Some((dir, _, Some(newer))) = unpacked_llama() {
            return replace_llama(&dir, newer);
        }
    }
    run(program, true)
}

fn replace_llama(dir: &Path, build: u32) -> Result<(), String> {
    let mut script = hidden("powershell");
    script.args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", GET_LLAMA]).env("KOORDO_LLAMA_DIR", dir).env("KOORDO_LLAMA_TAG", format!("b{build}"));
    execute("llama.cpp", &mut script)
}

/// Wiersz `winget list`: „nazwa, id, wersja, [dostępna], źródło”. Nagłówki są w języku systemu, a nazwa miewa spacje, więc liczymy od id.
fn winget_versions(list: &str, id: &str) -> Option<(String, Option<String>)> {
    let row = list.lines().find_map(|line| line.split_once(&format!(" {id} ")))?.1;
    // „< 1.2”: winget zna wersję tylko w przybliżeniu
    let words: Vec<&str> = row.split_whitespace().filter(|w| !matches!(*w, "<" | ">")).collect();
    Some((words.first()?.to_string(), (words.len() > 2).then(|| words[1].to_string())))
}

/// Instaluje (albo aktualizuje: `update`) i od razu dopisuje nowe foldery do PATH, żeby Koordo i agenci widzieli program bez ponownego uruchomienia.
pub fn run(program: &str, update: bool) -> Result<(), String> {
    let mut plan = plan(program).ok_or_else(|| tr("There is no installer on this computer. Download the program from its page.", "Na tym komputerze nie ma czym zainstalować. Pobierz program ze strony.", "No hay con qué instalar en este equipo. Descarga el programa desde su página.").to_string())?;
    if update {
        // winget install bez --no-upgrade podnosi zainstalowany program; Homebrew ma do tego osobne polecenie
        plan.retain(|w| w != "--no-upgrade");
        if cfg!(target_os = "macos") && plan.get(1).is_some_and(|w| w == "install") {
            plan[1] = "upgrade".into();
        }
    }
    execute(program, hidden(&plan[0]).args(&plan[1..]))
}

fn execute(program: &str, command: &mut std::process::Command) -> Result<(), String> {
    // Koordo uruchomione z PowerShella 7 dostaje jego foldery modułów, a z nimi Windows PowerShell nie ma np. Get-FileHash
    let output = crate::check::output(command.env_remove("PSModulePath"), 1800).map_err(|e| e.to_string())?;
    refresh_path();
    if output.status.success() {
        return Ok(());
    }
    let text = [output.stdout, output.stderr].map(|o| String::from_utf8_lossy(&o).into_owned()).join("\n");
    // paski postępu wingeta to same znaki graficzne
    let mut lines: Vec<&str> = text.lines().map(str::trim).filter(|l| l.chars().any(char::is_alphanumeric)).rev().take(2).collect();
    lines.reverse();
    Err(format!("{} {program}: {}", tr("Could not install", "Nie udało się zainstalować", "No se pudo instalar"), lines.join(" ")))
}

/// Dopisuje do PATH foldery, w których instalatory zostawiają programy. Poza Windowsem także przy starcie:
/// okno z Findera albo menu nie dostaje PATH z terminala.
pub fn refresh_path() {
    let old = std::env::var_os("PATH").unwrap_or_default();
    let mut dirs: Vec<PathBuf> = std::env::split_paths(&old).collect();
    let fresh: Vec<PathBuf> = if cfg!(windows) {
        let ask = "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')";
        let text = crate::check::output(hidden("powershell").args(["-NoProfile", "-Command", ask]), 30).map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
        std::env::split_paths(&text).collect()
    } else {
        let home = PathBuf::from(std::env::var_os("HOME").unwrap_or_default());
        let own = [home.join(".local/bin"), home.join(".local/share/koordo/node/bin")];
        brew().and_then(|b| b.parent().map(Path::to_path_buf)).into_iter().chain(own).collect()
    };
    for dir in fresh {
        if !dir.as_os_str().is_empty() && !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }
    if let Ok(path) = std::env::join_paths(dirs) {
        // SAFETY: Koordo czyta zmienne środowiska tylko przez std, a std pilnuje ich wspólną blokadą
        unsafe { std::env::set_var("PATH", path) };
    }
    real_node();
}

/// Niektóre menedżery wersji Node (np. nvm od Author Software) dają w PATH same `npm.exe` i `npx.exe`, bez skryptów `.cmd`, których szuka Koordo.
fn only_shims(dirs: &[PathBuf]) -> bool {
    let has = |name: &str| dirs.iter().any(|dir| dir.join(name).is_file());
    has("npm.exe") && !has("npm.cmd")
}

/// Dopisuje wtedy na koniec PATH folder prawdziwego Node, w którym te skrypty leżą.
// ponytail: wersja Node z chwili startu; po przełączeniu jej w menedżerze `npm` zmieni się dopiero po ponownym uruchomieniu Koordo
pub fn real_node() {
    let old = std::env::var_os("PATH").unwrap_or_default();
    let mut dirs: Vec<PathBuf> = std::env::split_paths(&old).collect();
    if !cfg!(windows) || !only_shims(&dirs) {
        return;
    }
    let Ok(out) = crate::check::output(hidden("node").args(["-p", "process.execPath"]), 10) else { return };
    let exe = PathBuf::from(String::from_utf8_lossy(&out.stdout).trim());
    let Some(dir) = exe.parent().filter(|dir| dir.join("npm.cmd").is_file()) else { return };
    dirs.push(dir.to_path_buf());
    if let Ok(path) = std::env::join_paths(dirs) {
        // SAFETY: jak w `refresh_path`
        unsafe { std::env::set_var("PATH", path) };
    }
}

/// Programy w wersji, której projekt nie przyjmie: `engines.node` projektu i jego bibliotek albo `requires-python`.
/// Same nowsze wersje nie są powodem do ostrzeżenia; liczy się tylko to, co realnie zepsuje budowanie.
pub fn outdated(folder: &Path) -> Vec<serde_json::Value> {
    let mut found = Vec::new();
    let package = crate::check::package(folder);
    if package.is_object() {
        let engines = |p: &serde_json::Value| p["engines"]["node"].as_str().map(str::to_string);
        // pusta nazwa: sam projekt
        let mut needs: Vec<(String, String)> = engines(&package).map(|n| (String::new(), n)).into_iter().collect();
        for key in ["dependencies", "devDependencies"] {
            for name in package[key].as_object().into_iter().flat_map(|deps| deps.keys()) {
                let dep: serde_json::Value = std::fs::read_to_string(folder.join("node_modules").join(name).join("package.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
                needs.extend(engines(&dep).map(|n| (name.clone(), n)));
            }
        }
        if !needs.is_empty() {
            if let Some(version) = version_of("node", &["--version"]) {
                if let Some((by, need)) = needs.into_iter().find(|(_, need)| satisfies(&version, need) == Some(false)) {
                    found.push(serde_json::json!({ "program": "node", "version": version, "need": need, "by": by }));
                }
            }
        }
    }
    let pyproject = std::fs::read_to_string(folder.join("pyproject.toml")).unwrap_or_default();
    let need = pyproject.lines().find_map(|line| {
        let (key, value) = line.split_once('=')?;
        (key.trim() == "requires-python").then(|| value.trim().trim_matches(['"', '\'']).to_string())
    });
    if let Some(need) = need {
        // zaślepka `python.exe` z WindowsApps nic nie wypisuje, więc próbujemy dalej
        let version = ["python", "python3", "py"].into_iter().find_map(|p| version_of(p, &["--version"]));
        if let Some(version) = version.filter(|v| satisfies(v, &need) == Some(false)) {
            found.push(serde_json::json!({ "program": "python", "version": version, "need": need, "by": "" }));
        }
    }
    found
}

/// Numer wersji z `node --version` („v18.20.4”) albo `python --version` („Python 3.9.7”).
fn version_of(program: &str, args: &[&str]) -> Option<String> {
    let out = crate::check::output(hidden(program).args(args), 15).ok().filter(|o| o.status.success())?;
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    text.split_whitespace().map(|w| w.trim_start_matches('v')).find(|w| w.starts_with(|c: char| c.is_ascii_digit()) && w.contains('.')).map(str::to_string)
}

/// Czy wersja spełnia zakres npm (`^20.19.0 || >=22.12.0`, `18.x`) albo PEP 440 (`>=3.10,<4`, `~=3.10`).
/// `None`, gdy zakresu nie rozumiemy: wtedy nie ostrzegamy.
pub(crate) fn satisfies(version: &str, range: &str) -> Option<bool> {
    let parse = |v: &str| -> Option<(Vec<u64>, usize)> {
        let mut full = Vec::new();
        for part in v.trim_start_matches(['v', '=']).split('.').take(3) {
            if matches!(part, "x" | "X" | "*") {
                break;
            }
            // „0-beta.1”: liczy się sama liczba
            full.push(part.split(['-', '+']).next()?.parse::<u64>().ok()?);
        }
        if full.is_empty() {
            return None;
        }
        let given = full.len();
        full.resize(3, 0);
        Some((full, given))
    };
    let have = parse(version)?.0;
    // górna granica „następnej” wersji na danej pozycji: 20.19 → 20.20, 3 → 4
    let bump = |v: &[u64], at: usize| -> Vec<u64> {
        let mut up = v.to_vec();
        up[at] += 1;
        up[at + 1..].iter_mut().for_each(|x| *x = 0);
        up
    };
    let one = |token: &str| -> Option<bool> {
        let (op, rest) = ["~=", ">=", "<=", "==", "!=", ">", "<", "=", "^", "~"].into_iter().find_map(|op| token.strip_prefix(op).map(|r| (op, r))).unwrap_or(("", token));
        if matches!(rest, "*" | "x" | "X" | "") {
            return Some(true);
        }
        let (v, given) = parse(rest)?;
        Some(match op {
            ">=" => have >= v,
            ">" => have > v,
            "<=" => have <= v,
            "<" => have < v,
            "!=" => have != v,
            "^" => {
                let at = v.iter().position(|&x| x != 0).unwrap_or(given.saturating_sub(1)).min(given.saturating_sub(1));
                have >= v && have < bump(&v, at)
            }
            "~" => have >= v && have < bump(&v, if given > 1 { 1 } else { 0 }),
            "~=" => have >= v && have < bump(&v, given.saturating_sub(2)),
            // „20”, „20.19” i „20.x” to wszystkie wersje z tym początkiem
            _ => have >= v && (given == 3 || have < bump(&v, given - 1)),
        })
    };
    let mut any = false;
    for alternative in range.split("||") {
        // „>= 3.10” ze spacją sklejamy z liczbą
        let mut tokens: Vec<String> = Vec::new();
        for word in alternative.split([' ', ',']).filter(|w| !w.is_empty()) {
            match tokens.last_mut() {
                Some(last) if last.chars().all(|c| "<>=!~^".contains(c)) => last.push_str(word),
                _ => tokens.push(word.to_string()),
            }
        }
        if tokens.iter().any(|t| t == "-") {
            return None;
        }
        let mut all = true;
        for token in &tokens {
            all &= one(token)?;
        }
        any |= all;
    }
    Some(any)
}

#[cfg(test)]
mod tests {
    #[test]
    fn node_manager_without_npm_scripts_is_recognised() {
        let dir = std::env::temp_dir().join(format!("koordo-shims-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let shims = || super::only_shims(std::slice::from_ref(&dir));
        assert!(!shims(), "bez Node nie ma czego szukać");
        std::fs::write(dir.join("npm.exe"), "").unwrap();
        assert!(shims());
        std::fs::write(dir.join("npm.cmd"), "").unwrap();
        assert!(!shims());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reads_version_ranges() {
        use super::satisfies;
        let vite = "^20.19.0 || >=22.12.0";
        assert_eq!(satisfies("18.20.4", vite), Some(false));
        assert_eq!(satisfies("20.18.0", vite), Some(false));
        assert_eq!(satisfies("20.19.1", vite), Some(true));
        assert_eq!(satisfies("22.11.0", vite), Some(false));
        assert_eq!(satisfies("24.1.0", vite), Some(true));
        assert_eq!(satisfies("20.5.0", ">=18"), Some(true));
        assert_eq!(satisfies("16.0.0", "18.x || >=20"), Some(false));
        assert_eq!(satisfies("18.3.0", "18.x || >=20"), Some(true));
        assert_eq!(satisfies("21.0.0", "^20"), Some(false));
        assert_eq!(satisfies("0.3.0", "^0.2.3"), Some(false));
        assert_eq!(satisfies("3.9.7", ">=3.10"), Some(false));
        assert_eq!(satisfies("3.12.1", ">= 3.10, <4"), Some(true));
        assert_eq!(satisfies("3.11.0", "~=3.10"), Some(true));
        assert_eq!(satisfies("3.11.0", "~=3.10.2"), Some(false));
        assert_eq!(satisfies("3.10.4", "==3.10.*"), Some(true));
        assert_eq!(satisfies("22.0.0", "*"), Some(true));
        assert_eq!(satisfies("22.0.0", "1.0.0 - 2.0.0"), None);
        assert_eq!(satisfies("22.0.0", "lts"), None);
    }

    /// Prawdziwy Node z PATH i wymaganie z biblioteki w node_modules.
    #[test]
    fn finds_a_node_too_old_for_a_library() {
        let dir = std::env::temp_dir().join(format!("koordo-old-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("node_modules/future")).unwrap();
        std::fs::write(dir.join("package.json"), r#"{"dependencies":{"future":"1.0.0"}}"#).unwrap();
        std::fs::write(dir.join("node_modules/future/package.json"), r#"{"engines":{"node":">=999"}}"#).unwrap();
        let found = super::outdated(&dir);
        std::fs::write(dir.join("node_modules/future/package.json"), r#"{"engines":{"node":">=1"}}"#).unwrap();
        let fine = super::outdated(&dir);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(found[0]["by"], "future", "{found:?}");
        assert!(fine.is_empty(), "{fine:?}");
    }

    use super::*;

    #[test]
    fn reads_versions_from_winget() {
        let list = "Name                  Id            Version Available Source\n----\nOllama version 0.34.4 Ollama.Ollama 0.34.4  0.40.26   winget\n";
        assert_eq!(super::winget_versions(list, "Ollama.Ollama"), Some(("0.34.4".into(), Some("0.40.26".into()))));
        assert_eq!(super::winget_versions("llama.cpp ggml.llamacpp b13741 winget", "ggml.llamacpp"), Some(("b13741".into(), None)));
        assert_eq!(super::winget_versions("No installed package found matching input criteria.", "ggml.llamacpp"), None);
        assert!(command("llamacpp", "windows", Some(Path::new("winget")), None).unwrap().contains(&"ggml.llamacpp".to_string()));
        assert_eq!(command("llamacpp", "macos", Some(Path::new("brew")), None).unwrap(), ["brew", "install", "llama.cpp"]);
    }

    /// `cargo test -- --ignored managed`
    #[test]
    #[ignore = "pyta prawdziwy menedżer pakietów"]
    fn live_managed() {
        for program in ["ollama", "llamacpp"] {
            println!("{program}: {:?}", super::local_versions(program));
        }
    }

    #[test]
    fn reads_the_llama_build() {
        assert_eq!(super::llama_build("version: 1.1.1-dev (build 12987, commit ef708d40d)\nbuilt with Clang 22.1.8"), Some(12987));
        assert_eq!(super::llama_build("version: 5432 (abc1234)"), Some(5432));
        assert_eq!(super::llama_build("command not found"), None);
    }

    /// Podmienia program w KOORDO_TEST_LLAMA, czyli w kopii: `cargo test -- --ignored replaces_llama`
    #[test]
    #[ignore = "pobiera prawdziwą paczkę"]
    fn live_replaces_llama() {
        let Some(dir) = std::env::var_os("KOORDO_TEST_LLAMA") else { return };
        super::replace_llama(Path::new(&dir), 13368).unwrap();
    }

    #[test]
    fn google_cloud_uses_the_system_installer() {
        let win = command("gcloud", "windows", Some(Path::new("winget.exe")), None).unwrap();
        assert_eq!(&win[..6], ["winget", "install", "--id", "Google.CloudSDK", "-e", "--silent"]);
        assert!(win.iter().any(|arg| arg == "--no-upgrade"));
        assert!(command("gcloud", "windows", None, None).is_none());
        assert_eq!(command("gcloud", "macos", Some(Path::new("brew")), None).unwrap(), ["brew", "install", "--cask", "gcloud-cli"]);
        assert_eq!(command("gcloud", "linux", None, Some("dnf")).unwrap()[3], "dnf install -y google-cloud-cli");
        assert!(command("gcloud", "linux", None, Some("pacman")).is_none());
        // dystrybucje mają w paczkach AWS CLI 1, bez `aws login`
        assert!(command("aws", "linux", None, Some("apt-get")).is_none());
        let aws = command("aws", "windows", Some(Path::new("winget.exe")), None).unwrap();
        assert!(aws.contains(&"Amazon.AWSCLI".to_string()) && !aws.contains(&"--no-upgrade".to_string()));
        assert_eq!(command("aws", "macos", Some(Path::new("brew")), None).unwrap(), ["brew", "install", "awscli"]);
    }

    #[test]
    fn each_system_gets_its_own_command() {
        let brew = Path::new("/opt/homebrew/bin/brew");
        let win = command("python", "windows", Some(Path::new("winget.exe")), None).unwrap();
        assert!(win.join(" ").contains("--id Python.Python.3.14") && win.iter().any(|w| w.contains("PrependPath=1")));
        assert_eq!(command("node", "macos", Some(brew), None).unwrap(), ["/opt/homebrew/bin/brew", "install", "node"]);
        assert_eq!(command("git", "linux", None, Some("pacman")).unwrap()[3], "pacman -S --noconfirm git");
        // bez Homebrew i na Linuksie: oficjalna paczka, bez hasła
        assert_eq!(command("gh", "macos", None, None).unwrap()[3], "gh");
        assert_eq!(command("glab", "linux", None, Some("apt-get")).unwrap()[3], "glab");
        assert!(command("node", "linux", None, None).is_some() && command("gh", "windows", None, None).is_none());
        assert_eq!(command("node", "linux", None, Some("apt-get")).unwrap()[3], "apt-get update && apt-get install -y nodejs npm");
        // Roblox Studio jest tylko na Windowsa i macOS
        assert!(command("roblox", "windows", Some(Path::new("winget.exe")), None).unwrap().contains(&"Roblox.RobloxStudio".to_string()));
        assert_eq!(command("roblox", "macos", Some(brew), None).unwrap()[1..], ["install", "--cask", "robloxstudio"]);
        assert!(command("roblox", "macos", None, None).is_none() && command("roblox", "linux", None, Some("apt-get")).is_none());
        let blender = command("blender", "windows", Some(Path::new("winget.exe")), None).unwrap();
        assert!(blender.contains(&"BlenderFoundation.Blender".to_string()) && !blender.contains(&"--no-upgrade".to_string()));
        assert_eq!(command("blender", "macos", Some(brew), None).unwrap()[1..], ["install", "--cask", "blender"]);
        assert!(command("comfyui", "windows", Some(Path::new("winget.exe")), None).unwrap().contains(&"Comfy.ComfyUI-Desktop".to_string()));
        assert!(command("comfyui", "macos", Some(brew), None).is_none() && command("comfyui", "linux", None, Some("apt-get")).is_none());
        // paczki dystrybucji mają za starego Blendera, więc zostaje jego strona
        assert!(command("blender", "linux", None, Some("apt-get")).is_none());
        // agentów instalują ich własne skrypty, także bez menedżera pakietów; OpenCode na Windowsie własną paczką
        assert!(command("agy", "windows", None, None).unwrap()[5].contains("antigravity.google/cli/install.ps1"));
        assert!(command("claude", "macos", None, None).unwrap()[2].contains("https://claude.ai/install.sh"));
        assert!(command("opencode", "linux", None, None).is_some() && command("opencode", "windows", None, None).unwrap()[5].contains("@opencode/cli-windows-"));
        // bez menedżera pakietów zostaje strona programu
        assert!(command("git", "windows", None, None).is_none() && command("git", "linux", None, None).is_none());
    }
}
