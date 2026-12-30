//! Rojo is independent of Studio MCP. Only stop servers started by this app.
use crate::engine::{hidden, home, kill_tree};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::{self, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Stdio},
    sync::Mutex,
    time::Duration,
};

const PROJECT: &str = "default.project.json";
const VERSION: &str = "7.8.1";

fn local() -> PathBuf {
    home(&format!(
        ".koordo/tools/rojo/{VERSION}/rojo{}",
        std::env::consts::EXE_SUFFIX
    ))
}

fn binary() -> Option<PathBuf> {
    let name = format!("rojo{}", std::env::consts::EXE_SUFFIX);
    crate::install::on_path("rojo")
        .filter(|p| p.is_absolute() && p.is_file())
        .or_else(|| {
            [
                local(),
                home(".rokit/bin").join(&name),
                home(".aftman/bin").join(&name),
                home(".cargo/bin").join(&name),
                PathBuf::from("/opt/homebrew/bin/rojo"),
                PathBuf::from("/usr/local/bin/rojo"),
            ]
            .into_iter()
            .find(|p| p.is_absolute() && p.is_file())
        })
}

static INSTALL: Mutex<()> = Mutex::new(());

#[tauri::command(async)]
pub fn rojo_install() -> Result<(), String> {
    let _guard = INSTALL.lock().unwrap();
    if binary().is_some() {
        return Ok(());
    }
    install(&local()).map_err(|e| e.to_string())
}

fn install(dest: &Path) -> io::Result<()> {
    let os = std::env::consts::OS;
    let arch = std::env::consts::ARCH;
    let hash = match (os, arch) {
        ("windows", "x86_64") => "24e97b03021afe7a24f32823098bb32b050f79b861d2eeb7247c1e491f146ee4",
        ("windows", "aarch64") => {
            "fcc2e79f135b2e959dac39658195956c23c15e21e8b9d2ef22fdacf50248d76e"
        }
        ("macos", "x86_64") => "e367ce108144d92ecf6bc00e7194c23bf80066aa0728126984b06160ac75cdcc",
        ("macos", "aarch64") => "e593e4745960116d0d869ffd2362d7bda5c2d6ff89ad890867da0f409eac922b",
        _ => return Err(io::Error::other("Unsupported Rojo platform")),
    };
    let url = format!(
        "https://github.com/rojo-rbx/rojo/releases/download/v{VERSION}/rojo-{VERSION}-{os}-{arch}.zip"
    );
    let bytes = hidden("curl")
        .args(["-fsSL", "--max-time", "90", "--proto", "=https", &url])
        .output()?;
    if !bytes.status.success() {
        return Err(io::Error::other(
            String::from_utf8_lossy(&bytes.stderr).to_string(),
        ));
    }
    let actual: String = Sha256::digest(&bytes.stdout)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if actual != hash {
        return Err(io::Error::other("Rojo SHA-256 mismatch"));
    }
    let dir = dest.parent().unwrap();
    fs::create_dir_all(dir)?;
    let zip = dir.join(format!("{}.zip", std::process::id()));
    fs::File::create_new(&zip)?.write_all(&bytes.stdout)?;
    let out = hidden("tar")
        .arg("-xOf")
        .arg(&zip)
        .arg(dest.file_name().unwrap())
        .output();
    let _ = fs::remove_file(zip);
    let out = out?;
    if !out.status.success() || out.stdout.is_empty() {
        return Err(io::Error::other("Rojo ZIP"));
    }
    let tmp = dest.with_extension(format!("{}.part", std::process::id()));
    fs::File::create_new(&tmp)?.write_all(&out.stdout)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&tmp, fs::Permissions::from_mode(0o755))?;
    }
    fs::rename(tmp, dest)
}

const STORE_PLUGIN: &str = "13916111004";

/// The Studio data folder that holds local plugins and, per account, the ones from the Creator Store.
fn studio_data() -> PathBuf {
    home(if cfg!(windows) { "AppData/Local/Roblox" } else { "Documents/Roblox" })
}

fn store_plugin(data: &Path) -> bool {
    fs::read_dir(data).is_ok_and(|accounts| {
        accounts.flatten().any(|account| account.path().join("InstalledPlugins").join(STORE_PLUGIN).is_dir())
    })
}

fn has_plugin(data: &Path) -> bool {
    data.join("Plugins/RojoManagedPlugin.rbxm").is_file() || store_plugin(data)
}

/// Rojo carries the plugin that matches its own version, so every start refreshes it.
/// A copy from the store stays the only one: two would both try to sync. The server works without it, so failure only leaves the store button.
fn install_plugin(exe: &Path, data: &Path) {
    if !store_plugin(data) {
        let _ = hidden(&exe.to_string_lossy()).args(["plugin", "install"]).stdin(Stdio::null()).output();
    }
}

fn projects(folder: &Path) -> io::Result<Vec<String>> {
    let mut files = Vec::new();
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name.ends_with(".project.json") && entry.path().is_file() {
            files.push(name)
        }
    }
    files.sort_by_key(|n| (n != PROJECT, n.clone()));
    Ok(files)
}

pub fn has_project(folder: &Path) -> bool {
    projects(folder).is_ok_and(|files| !files.is_empty())
}

fn init(folder: &Path) -> io::Result<()> {
    if !projects(folder)?.is_empty() {
        return Err(io::Error::other("*.project.json"));
    }
    let dir = folder.join("rojo-src");
    fs::create_dir(&dir)?;
    for part in ["server", "client", "shared"] {
        let path = dir.join(part);
        fs::create_dir(&path)?;
        fs::File::create_new(path.join(".gitkeep"))?;
    }
    let tree = serde_json::json!({
        "name":"Koordo",
        "tree":{"$className":"DataModel","$ignoreUnknownInstances":true,
            "ServerScriptService":{"$ignoreUnknownInstances":true,"KoordoServer":{"$path":"rojo-src/server"}},
            "ReplicatedStorage":{"$ignoreUnknownInstances":true,"KoordoShared":{"$path":"rojo-src/shared"}},
            "StarterPlayer":{"$ignoreUnknownInstances":true,"StarterPlayerScripts":{
                "$ignoreUnknownInstances":true,"KoordoClient":{"$path":"rojo-src/client"}}}
        }
    });
    fs::File::create_new(folder.join(PROJECT))?
        .write_all(serde_json::to_string_pretty(&tree)?.as_bytes())
}

struct Server {
    child: Child,
    port: u16,
    project: String,
}
impl Drop for Server {
    fn drop(&mut self) {
        kill_tree(&mut self.child);
        let _ = self.child.wait();
    }
}
#[derive(Default)]
pub struct Rojo(Mutex<HashMap<PathBuf, Server>>);
impl Rojo {
    pub fn clear(&self) {
        self.0.lock().unwrap().clear()
    }
}
#[derive(Serialize)]
pub struct Status {
    installed: bool,
    projects: Vec<String>,
    project: Option<String>,
    port: Option<u16>,
    ready: bool,
    conflict: bool,
    plugin: bool,
}

#[tauri::command(async)]
pub fn rojo(
    state: tauri::State<'_, Rojo>,
    folder: PathBuf,
    action: String,
    project: Option<String>,
) -> Result<Status, String> {
    let exe = binary();
    if let ("start", Some(exe)) = (action.as_str(), &exe) {
        install_plugin(exe, &studio_data());
    }
    control(&state, &folder, &action, project, exe).map_err(|e| e.to_string())
}

fn control(
    state: &Rojo,
    folder: &Path,
    action: &str,
    project: Option<String>,
    exe: Option<PathBuf>,
) -> io::Result<Status> {
    let mut servers = state.0.lock().unwrap();
    if action == "stop" {
        servers.remove(folder);
    }
    if let Some(server) = servers.get_mut(folder) {
        if let Some(exit) = server.child.try_wait()? {
            servers.remove(folder);
            return Err(io::Error::other(format!("Rojo {exit}")));
        }
    }
    if action == "init" {
        init(folder)?
    }
    let files = projects(folder)?;
    if action == "start" && !servers.contains_key(folder) {
        let file = project
            .filter(|p| files.contains(p))
            .ok_or_else(|| io::Error::other("*.project.json"))?;
        let config: serde_json::Value = serde_json::from_slice(&fs::read(folder.join(&file))?)?;
        let port = config
            .get("servePort")
            .and_then(|v| v.as_u64())
            .and_then(|n| u16::try_from(n).ok())
            .filter(|n| *n > 0)
            .unwrap_or(34872);
        drop(TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, port))?);
        let path = exe
            .as_ref()
            .and_then(|p| p.to_str())
            .ok_or_else(|| io::Error::other("Rojo CLI"))?;
        let child = hidden(path)
            .current_dir(folder)
            .args([
                "serve",
                "--address",
                "127.0.0.1",
                "--port",
                &port.to_string(),
            ])
            .arg(Path::new(".").join(&file))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
        servers.insert(
            folder.into(),
            Server {
                child,
                port,
                project: file,
            },
        );
    }
    let running = servers.get(folder);
    let port = running.map(|s| s.port);
    let ready = port.is_some_and(|p| {
        TcpStream::connect_timeout(&([127, 0, 0, 1], p).into(), Duration::from_millis(100)).is_ok()
    });
    Ok(Status {
        installed: exe.is_some(),
        projects: files,
        project: running.map(|s| s.project.clone()),
        port,
        ready,
        conflict: folder.join("rojo-src").symlink_metadata().is_ok(),
        plugin: has_plugin(&studio_data()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "koordo-rojo-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&path).unwrap();
        path
    }

    #[test]
    fn protects_existing_sources_and_configs() {
        let dir = fixture("existing");
        fs::write(dir.join("world.rbxl"), "original").unwrap();
        fs::create_dir(dir.join("rojo-src")).unwrap();
        assert!(init(&dir).is_err());
        assert!(!dir.join(PROJECT).exists());
        fs::write(dir.join("test.project.json"), "original").unwrap();
        assert!(init(&dir).is_err());
        assert!(
            control(
                &Rojo::default(),
                &dir,
                "start",
                Some("../test.project.json".into()),
                Some("dummy".into())
            )
            .is_err()
        );
        assert_eq!(
            fs::read_to_string(dir.join("world.rbxl")).unwrap(),
            "original"
        );
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn creates_new_project_once() {
        let dir = fixture("new");
        init(&dir).unwrap();
        assert_eq!(projects(&dir).unwrap(), [PROJECT]);
        assert!(dir.join("rojo-src/client").is_dir());
        assert!(init(&dir).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn finds_the_plugin_from_either_source() {
        let dir = fixture("plugin");
        assert!(!has_plugin(&dir));
        fs::create_dir_all(dir.join("Plugins")).unwrap();
        fs::write(dir.join("Plugins/RojoManagedPlugin.rbxm"), "").unwrap();
        assert!(has_plugin(&dir) && !store_plugin(&dir));
        fs::remove_file(dir.join("Plugins/RojoManagedPlugin.rbxm")).unwrap();
        fs::create_dir_all(dir.join("123/InstalledPlugins").join(STORE_PLUGIN)).unwrap();
        assert!(has_plugin(&dir) && store_plugin(&dir));
        install_plugin(Path::new("missing-rojo"), &dir);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    #[ignore = "installs the plugin in the real Studio"]
    fn live_plugin() {
        install_plugin(&binary().unwrap(), &studio_data());
        assert!(has_plugin(&studio_data()));
    }
    #[test]
    #[ignore = "requires Rojo and localhost"]
    fn live_rojo() {
        let dir = fixture("live");
        let state = Rojo::default();
        let exe = if std::env::var_os("ROJO_TEST_INSTALL").is_some() {
            let dest = dir.join(local().file_name().unwrap());
            install(&dest).unwrap();
            dest
        } else {
            binary().unwrap()
        };
        let run = |action| {
            control(
                &state,
                &dir,
                action,
                Some(PROJECT.into()),
                Some(exe.clone()),
            )
            .unwrap()
        };
        run("init");
        let port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let mut cfg: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.join(PROJECT)).unwrap()).unwrap();
        cfg["servePort"] = port.into();
        fs::write(dir.join(PROJECT), cfg.to_string()).unwrap();
        assert_eq!(run("start").port, Some(port));
        for _ in 0..50 {
            if run("status").ready {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        assert!(run("status").ready);
        let get = |api: &str| {
            let out = hidden("curl")
                .args([
                    "--noproxy",
                    "*",
                    "-fsS",
                    "--max-time",
                    "3",
                    &format!("http://127.0.0.1:{port}/api/{api}"),
                ])
                .output()
                .unwrap();
            String::from_utf8_lossy(&out.stdout).into_owned()
        };
        // Rojo 7.8 uses MessagePack. Read just the 32 hex digits after the key.
        let info = get("rojo");
        let read = format!("read/{}", &info.split_once("rootInstanceId").unwrap().1.trim_start_matches(|c:char| !c.is_ascii_hexdigit())[..32]);
        fs::write(
            dir.join("rojo-src/server/Game.server.luau"),
            "print('KoordoLive')",
        )
        .unwrap();
        for _ in 0..30 {
            if get(&read).contains("KoordoLive") {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        assert!(get(&read).contains("KoordoLive"));
        assert!(run("stop").port.is_none());
        assert!(TcpStream::connect(("127.0.0.1", port)).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
}
