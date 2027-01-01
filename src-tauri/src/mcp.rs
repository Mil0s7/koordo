//! Hub MCP: czyta serwery zapisane w projekcie i podaje wybrane każdemu narzędziu przy starcie.

use serde::Serialize;
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

#[derive(Clone, Debug, PartialEq)]
pub struct Server {
    pub name: String,
    /// serwer zdalny; `None` = program uruchamiany lokalnie (`command`)
    pub(crate) url: Option<String>,
    pub(crate) command: Vec<String>,
    headers: Map<String, Value>,
    pub(crate) env: Map<String, Value>,
    /// dodany przez koordo dla integracji podłączonej w tym projekcie: włączony, dopóki go nie wyłączysz
    auto: bool,
}

/// Pozycja na liście w oknie: widać, co zostanie uruchomione lub dokąd pójdą zapytania.
#[derive(Serialize)]
pub struct Entry {
    pub editor: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    cloud_project: Option<String>,
    /// adres działającej strony, jeśli usługa ją hostuje
    #[serde(skip_serializing_if = "Option::is_none")]
    site: Option<String>,
    name: String,
    target: String,
    /// wbudowany: włączony sam, wyłącza się go w oknie pod „⋯”
    builtin: bool,
    /// włączony sam, ale widoczny na głównej liście
    auto: bool,
    /// program, w którego ustawieniach go znaleźliśmy
    #[serde(skip_serializing_if = "Option::is_none")]
    found: Option<&'static str>,
}

// A per-run grant is never merged into a project-supplied server.
#[derive(serde::Deserialize)]
pub struct MetaSession {
    read: String,
    draft: Option<String>,
}

impl MetaSession {
    pub fn server(self, preview: bool) -> Server {
        let token = if preview { self.read } else { self.draft.unwrap_or(self.read) };
        let mut headers = Map::new();
        headers.insert("Authorization".into(), json!(format!("Bearer {token}")));
        Server { name: "koordo_meta".into(), url: Some("https://ojhgrbcfranralodgjao.supabase.co/functions/v1/meta-connect/mcp".into()),
            command: vec![], headers, env: Map::new(), auto: true }
    }
}

impl Server {
    pub fn editor(&self) -> bool {
        match self.name.as_str() {
            "roblox" => roblox().as_ref() == Some(self),
            BLENDER => *self == blender(),
            COMFYUI => *self == comfyui(),
            _ => false,
        }
    }

    pub fn entry(&self) -> Entry {
        let cloud_project = self.env.get("CLOUDSDK_CORE_PROJECT").and_then(Value::as_str)
            .filter(|id| self.name == "gcloud" && *self == gcloud(id)).map(String::from)
            .or_else(|| self.env.get(AMPLIFY_APP).and_then(Value::as_str).filter(|_| self.name == "amplify").map(String::from));
        let site = self.env.get(AMPLIFY_SITE).and_then(Value::as_str).filter(|_| self.name == "amplify").map(String::from);
        Entry { editor: self.editor(), cloud_project, site, name: self.name.clone(), target: self.url.clone().unwrap_or_else(|| self.command.join(" ")), builtin: built_in(self), auto: self.auto, found: None }
    }

    fn from_value(name: &str, v: &Value) -> Option<Self> {
        // nazwa trafia do argumentów i nazw narzędzi, więc tylko proste znaki
        if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            return None;
        }
        let words = |v: &Value| v.as_array().into_iter().flatten().filter_map(|w| w.as_str().map(String::from)).collect::<Vec<_>>();
        let object = |v: &Value| v.as_object().cloned().unwrap_or_default();
        let url = v["url"].as_str().map(String::from);
        // Claude: "command": "npx", "args": [..]; OpenCode: "command": ["npx", ..]
        let command = match v["command"].as_str() {
            Some(program) => std::iter::once(program.to_string()).chain(words(&v["args"])).collect(),
            None => words(&v["command"]),
        };
        let env = if v["env"].is_object() { object(&v["env"]) } else { object(&v["environment"]) };
        // ponytail: ${ZMIENNA} rozwija tylko Claude; rozwijać tutaj, gdy jakiś projekt tego użyje z innym narzędziem
        (url.is_some() || !command.is_empty()).then(|| Self { name: name.into(), url, command, headers: object(&v["headers"]), env, auto: false })
    }
}

/// Projekt korzysta z 21st.dev: serwer zapisany w jego plikach albo rejestr komponentów shadcn.
pub fn uses_21st(folder: &Path) -> bool {
    [".mcp.json", "opencode.json", "components.json"].iter().any(|file| std::fs::read_to_string(folder.join(file)).is_ok_and(|text| text.contains("21st.dev")))
}

/// Strażnik danych to ten sam program uruchomiony z `--private-data` (private.rs).
pub fn private(tool: &str, model: &str, folder: &Path) -> Result<Server, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?.to_string_lossy().into_owned();
    let command = [exe, "--private-data".into(), tool.into(), model.into(), folder.to_string_lossy().into_owned()].into();
    Ok(Server { name: crate::private::SERVER.into(), url: None, command, headers: Map::new(), env: Map::new(), auto: true })
}

/// Serwery z `.mcp.json` i `opencode.json` projektu; przy tej samej nazwie wygrywa `.mcp.json`.
pub fn servers(folder: &Path) -> Vec<Server> {
    let read = |file: &str| -> Value {
        // plik poza gitem nie trafia do kopii rozmowy, więc czytamy go z projektu
        let text = std::fs::read_to_string(folder.join(file)).or_else(|_| std::fs::read_to_string(crate::worktree::owner(folder).join(file))).unwrap_or_default();
        serde_json::from_str(text.trim_start_matches('\u{feff}')).unwrap_or_default()
    };
    let mut found: Vec<Server> = Vec::new();
    for list in [&read(".mcp.json")["mcpServers"], &read("opencode.json")["mcp"]] {
        for (name, v) in list.as_object().into_iter().flatten() {
            if found.iter().all(|s| s.name != *name) {
                found.extend(Server::from_value(name, v));
            }
        }
    }
    // projekt wybrany na karcie Supabase dostaje serwer ograniczony do tego jednego projektu, bez dopisywania czegokolwiek do plików projektu
    if let (Some(project), true) = (crate::supabase::linked(folder), found.iter().all(|s| s.name != "supabase")) {
        let run = ["npx", "-y", SUPABASE].map(String::from);
        // Windows uruchamia npx przez cmd
        let command = if cfg!(windows) { ["cmd", "/c"].map(String::from).into_iter().chain(run).collect() } else { run.to_vec() };
        found.push(Server { name: "supabase".into(), url: None, command: [command, vec![format!("--project-ref={}", project.id)]].concat(), headers: Map::new(), env: own_env(), auto: true });
    }
    // projekt połączony na karcie Resend albo Stripe; nagłówek z tokenem dochodzi dopiero przy starcie agenta
    for service in crate::oauth::ALL {
        if service.connected(folder) && found.iter().all(|s| s.name != service.id) {
            // każde użycie Higgsfield kosztuje, więc agenci dostają go dopiero po włączeniu na karcie
            let auto = service.id != crate::oauth::HIGGSFIELD.id;
            found.push(Server { name: service.id.into(), url: Some(service.url.into()), command: Vec::new(), headers: Map::new(), env: Map::new(), auto });
        }
    }
    if found.iter().all(|s| s.name != "polyhaven") {
        if let Ok(exe) = std::env::current_exe() {
            found.push(Server { name: "polyhaven".into(), command: vec![exe.to_string_lossy().into_owned(), "--polyhaven-mcp".into()],
                url: None, headers: Map::new(), env: Map::new(), auto: false });
        }
    }
    // Shopify: dokumentacja, schematy i sprawdzanie kodu, bez logowania i bez dostępu do sklepu; statystyk do Shopify nie wysyłamy
    if crate::stack::shopify(folder) && found.iter().all(|s| s.name != "shopify") {
        let mut server = npx("shopify", &["@shopify/dev-mcp@latest"]);
        server.env.insert("OPT_OUT_INSTRUMENTATION".into(), json!("true"));
        found.push(server);
    }
    // shadcn/ui: szukanie komponentów w rejestrach z components.json, bez logowania; serwer sam nic nie instaluje
    // ponytail: rejestry czyta z folderu, w którym działa (`--cwd` pomija), więc Cursor i Antigravity nie widzą tych dopisanych w projekcie
    // jest w każdym projekcie, ale włączony sam tylko tam, gdzie projekt już używa shadcn
    if found.iter().all(|s| s.name != "shadcn") {
        found.push(Server { auto: folder.join("components.json").is_file(), ..npx("shadcn", &["shadcn@latest", "mcp"]) });
    }
    // tylko w projektach na Cloudflare, jak inne hostingi; token dochodzi dopiero przy starcie agenta (w testach nie zależymy od konta na komputerze)
    if !cfg!(test) && crate::cloud::signed_in() && (crate::cloud::config_dir(folder).is_some() || crate::commands::hosting::turnstile(folder)) && found.iter().all(|s| s.name != "cloudflare") {
        found.push(Server { name: "cloudflare".into(), url: Some(crate::cloud::MCP_URL.into()), command: Vec::new(), headers: Map::new(), env: Map::new(), auto: true });
    }
    // Sentry: serwer z ich CLI na Twoim logowaniu; `triage` pozwala oznaczyć błąd jako rozwiązany
    // ponytail: bez logowania serwer po prostu nie wstanie; sprawdzać konto, jeśli to zacznie mylić
    if crate::sentry::detect(folder).is_some() && found.iter().all(|s| s.name != "sentry") {
        // `@latest`: inaczej npx bierze starszy pakiet `sentry` z node_modules projektu, który miesza we wspólnej bazie CLI
        found.push(npx("sentry", &["sentry@latest", "mcp", "--skills", "inspect,triage"]));
    }
    // Firebase: serwer korzysta z logowania ich CLI; `--dir`, bo Cursor i Antigravity pracują w folderze tymczasowym
    if let Some(dir) = crate::firebase::root(folder).filter(|_| found.iter().all(|s| s.name != FIREBASE)) {
        found.push(npx(FIREBASE, &["firebase-tools@latest", "mcp", "--dir", &dir.to_string_lossy(), "--tools", &[FIREBASE_READ, FIREBASE_WRITE].concat().join(",")]));
    }
    // GitHub tylko do odczytu: commit i wysyłka zostają Twoim kliknięciem
    if !cfg!(test) && crate::publish::has_repo(folder) && found.iter().all(|s| s.name != "github") {
        found.push(Server { name: "github".into(), url: Some(GITHUB_URL.into()), command: Vec::new(), headers: Map::new(), env: Map::new(), auto: true });
    }
    if (crate::railway::site(folder).is_some() || crate::railway::configured(folder)) && found.iter().all(|s| s.name != "railway") {
        found.push(Server { name: "railway".into(), url: None, command: [crate::railway::command(), vec!["mcp".into()]].concat(), headers: Map::new(), env: own_env(), auto: true });
    }
    // Netlify: serwer korzysta z logowania CLI; bez niego po prostu nie wstanie
    if (crate::netlify::site(folder).is_some() || crate::netlify::configured(folder)) && found.iter().all(|s| s.name != "netlify") {
        found.push(npx("netlify", &["@netlify/mcp"]));
    }
    // Figma: serwer aplikacji Figma na tym komputerze (Dev Mode, płatne miejsce), bez logowania; Figma nie wpuszcza innych programów do serwera w chmurze
    if found.iter().all(|s| s.name != "figma") && listens(3845) {
        found.push(Server { name: "figma".into(), url: Some(FIGMA_URL.into()), command: Vec::new(), headers: Map::new(), env: Map::new(), auto: true });
    }
    // Blender: oficjalny serwer Blender Lab, gdy zainstalowała go karta; włączasz go sam, bo agent uruchamia w Blenderze skrypty Pythona
    if !cfg!(test) && blender_ready() && found.iter().all(|s| s.name != BLENDER) {
        found.push(blender());
    }
    // ComfyUI: oficjalny serwer Comfy Org, gdy zainstalowała go karta; włączasz go sam, bo agent zajmuje kartę graficzną i może pobierać modele
    if !cfg!(test) && comfyui_ready() && found.iter().all(|s| s.name != COMFYUI) {
        found.push(comfyui());
    }
    if found.iter().all(|s| s.name != "gcloud") {
        if let Some(project) = crate::gcloud::linked(folder) {
            found.push(gcloud(&project));
        }
    }
    if let Some(link) = crate::amplify::linked(folder).filter(|_| found.iter().all(|s| s.name != "amplify")) {
        found.push(amplify(&link));
    }
    // Roblox Studio: serwer wbudowany w Studio, na jego logowaniu; włączasz go sam, bo agent dosięga każdej gry, którą możesz otworzyć
    if let Some(server) = roblox().filter(|_| !cfg!(test) && studio_ready()).filter(|s| found.iter().all(|f| f.name != s.name)) {
        found.push(server);
    }
    // strona w projekcie i pusty projekt, który dopiero powstaje, dostają przełącznik „Przeglądarka”; własny serwer projektu o tej nazwie ma pierwszeństwo
    if (["package.json", "index.html"].iter().any(|f| folder.join(f).is_file()) || crate::stack::fresh(folder)) && found.iter().all(|s| s.name != BROWSER) {
        // `--isolated`: agenci pracują naraz, więc każdy ma osobny profil; zrzuty poza projekt, żeby nie trafiły do zmian
        let out = std::env::temp_dir().join("koordo-browser").to_string_lossy().into_owned();
        let run = ["npx", "-y", PLAYWRIGHT, "--isolated", "--output-dir", &out].map(String::from);
        let command = if cfg!(windows) { ["cmd", "/c"].map(String::from).into_iter().chain(run).collect() } else { run.to_vec() };
        found.push(Server { name: BROWSER.into(), url: None, command, headers: Map::new(), env: own_env(), auto: false });
    }
    // aktualna dokumentacja bibliotek, bez logowania; w każdym projekcie, bo lista plików zawsze jakiś język pomija
    if found.iter().all(|s| s.name != DOCS) {
        found.push(Server { name: DOCS.into(), url: Some(DOCS_URL.into()), command: Vec::new(), headers: Map::new(), env: Map::new(), auto: false });
    }
    found
}

/// Serwery z ustawień innych programów na tym komputerze, których projekt nie ma. Same się nie włączają:
/// mogą nieść klucze, więc agent dostaje tylko te, które wybierzesz (`picked`).
pub fn elsewhere(known: &[Server], home: &Path) -> Vec<(Server, &'static str)> {
    let roaming = if cfg!(windows) { home.join("AppData/Roaming") } else if cfg!(target_os = "macos") { home.join("Library/Application Support") } else { home.join(".config") };
    let files = [
        ("Claude Code", home.join(".claude.json"), "mcpServers"),
        ("Claude Desktop", roaming.join("Claude/claude_desktop_config.json"), "mcpServers"),
        ("Codex", home.join(".codex/config.toml"), "mcp_servers"),
        ("Cursor", home.join(".cursor/mcp.json"), "mcpServers"),
        ("VS Code", roaming.join("Code/User/mcp.json"), "servers"),
        ("OpenCode", home.join(".config/opencode/opencode.json"), "mcp"),
        ("Qwen Code", home.join(".qwen/settings.json"), "mcpServers"),
        ("Antigravity", home.join(".gemini/config/mcp_config.json"), "mcpServers"),
    ];
    let mut found: Vec<(Server, &'static str)> = Vec::new();
    for (program, path, key) in files {
        let Ok(text) = std::fs::read_to_string(&path) else { continue };
        let text = text.trim_start_matches('\u{feff}');
        let all: Value = if key == "mcp_servers" { toml::from_str(text).unwrap_or_default() } else { serde_json::from_str(text).unwrap_or_default() };
        for (name, v) in all[key].as_object().into_iter().flatten() {
            let mut v = v.clone();
            // te same pola pod nazwami Qwena, Antigravity i Codexa
            for (own, ours) in [("httpUrl", "url"), ("serverUrl", "url"), ("http_headers", "headers")] {
                if v[ours].is_null() && !v[own].is_null() {
                    v[ours] = v[own].clone();
                }
            }
            let Some(server) = Server::from_value(name, &v) else { continue };
            let same = |s: &Server| s.name == server.name || (s.url == server.url && s.command == server.command);
            if !known.iter().any(same) && !found.iter().any(|(s, _)| same(s)) {
                found.push((server, program));
            }
        }
    }
    found
}

/// Lista do okna: serwery projektu, a po nich znalezione w innych programach.
pub fn entries(folder: &Path) -> Vec<Entry> {
    let all = servers(folder);
    let found = elsewhere(&all, &crate::engine::home(""));
    all.iter().filter(|s| !duplicate(&all, s)).map(Server::entry).chain(found.iter().map(|(s, program)| Entry { found: Some(program), ..s.entry() })).collect()
}

/// Program na tym komputerze czeka na tym porcie; w testach nigdy, żeby nie zależały od otwartych programów.
fn listens(port: u16) -> bool {
    !cfg!(test) && std::net::TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), std::time::Duration::from_millis(150)).is_ok()
}

const BLENDER: &str = "blender";
/// Wersja 1.0.3. Pełny commit zamiast nazwy wydania, bo tag można przestawić, a serwer uruchamia skrypty na tym komputerze.
/// Nie `blender-mcp` z PyPI: to inny projekt, społeczności.
const BLENDER_SOURCE: &str = "git+https://projects.blender.org/lab/blender_mcp.git@2cea8d566dde07fbac28a61d698909d69724e853#subdirectory=mcp";
const BLENDER_ADDONS: &str = "https://lab.blender.org/";

fn blender_home() -> PathBuf {
    crate::engine::home(".local/share/koordo/blender")
}

fn blender_server() -> PathBuf {
    blender_home().join("bin").join(format!("blender-mcp{}", std::env::consts::EXE_SUFFIX))
}

fn blender() -> Server {
    let exe = std::env::current_exe().expect("Koordo");
    let mut env = own_env();
    // tym plikiem serwer otwiera sceny w tle
    if let Some(app) = blender_app() {
        env.insert("BLENDER_PATH".into(), json!(app.to_string_lossy()));
    }
    env.insert(BLENDER_SCRIPTS.into(), json!(blender_home().join("scripts").to_string_lossy()));
    Server { name: BLENDER.into(), url: None, command: vec![exe.to_string_lossy().into_owned(), "--blender-mcp".into()], headers: Map::new(), env, auto: false }
}

/// Blender dolicza ten folder do swoich skryptów startowych, w oknie i w tle.
const BLENDER_SCRIPTS: &str = "BLENDER_SYSTEM_SCRIPTS";
/// Blender otwarty przez Koordo zawsze po angielsku: w innym języku nowe węzły i obiekty mają przetłumaczone nazwy, a skrypty agentów szukają angielskich.
/// `is_dirty = False`: bez tego Blender zapisałby język w ustawieniach użytkownika.
const BLENDER_ENGLISH: &str = "import bpy\n\ndef register():\n    prefs = bpy.context.preferences\n    prefs.view.language = 'en_US'\n    prefs.is_dirty = False\n\ndef unregister():\n    pass\n";

fn blender_english(home: &Path) -> Result<PathBuf, String> {
    let scripts = home.join("scripts");
    std::fs::create_dir_all(scripts.join("startup")).and_then(|_| std::fs::write(scripts.join("startup/koordo_english.py"), BLENDER_ENGLISH)).map_err(|e| e.to_string())?;
    Ok(scripts)
}

fn blender_ready() -> bool {
    blender_server().is_file()
}

/// Blender na tym komputerze; w jego stałym miejscu na Windowsie tylko 5.1 i nowszy, bo starszy nie przyjmie dodatku.
fn blender_app() -> Option<PathBuf> {
    let usual = if cfg!(windows) {
        std::env::var_os("ProgramFiles").and_then(|dir| newest_blender(&PathBuf::from(dir).join("Blender Foundation")))
    } else {
        Some(PathBuf::from("/Applications/Blender.app/Contents/MacOS/Blender")).filter(|app| cfg!(target_os = "macos") && app.is_file())
    };
    usual.or_else(|| crate::install::on_path("blender"))
}

/// Foldery nazywają się „Blender 5.3”.
fn newest_blender(versions: &Path) -> Option<PathBuf> {
    let all = std::fs::read_dir(versions).ok()?.flatten().filter_map(|dir| {
        let name = dir.file_name().to_string_lossy().into_owned();
        let (major, minor) = name.strip_prefix("Blender ")?.split_once('.')?;
        let version: (u32, u32) = (major.parse().ok()?, minor.parse().ok()?);
        let exe = dir.path().join("blender.exe");
        (version >= (5, 1) && exe.is_file()).then_some((version, exe))
    });
    all.max().map(|(_, exe)| exe)
}

/// `ready`: karta zainstalowała dodatek i serwer. `connected`: Blender jest otwarty i dodatek czeka na agentów.
pub fn blender_status() -> Value {
    json!({ "installed": blender_app().is_some(), "ready": blender_ready() })
}

/// Dodatek do Blendera, a po nim serwer: jego plik znaczy, że gotowe jest jedno i drugie.
pub fn blender_connect() -> Result<(), String> {
    let app = blender_app().ok_or_else(no_blender)?;
    let extension = |args: &[&str]| run_setup(crate::engine::hidden(&app.to_string_lossy()).args(["--background", "--online-mode", "--command", "extension"]).args(args));
    // ponowne repo-add dubluje repozytorium, a install zainstalowanego dodatku kończy się błędem
    let (repo, addon) = blender_has(&extension(&["list"])?);
    if !repo && !addon {
        extension(&["repo-add", "--name", "Blender Lab", "--url", BLENDER_ADDONS, "blender_lab"])?;
    }
    if !addon {
        extension(&["install", "--sync", "--enable", "blender_lab.mcp"])?;
    }
    let dir = blender_home();
    blender_english(&dir)?;
    uv_tools(&dir, &[BLENDER_SOURCE])
}

/// Wynik polecenia, a przy błędzie trzy ostatnie linie.
fn run_setup(command: &mut std::process::Command) -> Result<String, String> {
    let output = crate::check::output(command, 600).map_err(|e| e.to_string())?;
    let text = [output.stdout, output.stderr].map(|o| String::from_utf8_lossy(&o).into_owned()).join("\n");
    if output.status.success() {
        return Ok(text);
    }
    let mut lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).rev().take(3).collect();
    lines.reverse();
    Err(lines.join("\n"))
}

/// Programy w Pythonie do osobnego folderu, poza tymi, które użytkownik ma z uv.
fn uv_tools(dir: &Path, packages: &[&str]) -> Result<(), String> {
    if crate::install::on_path("uv").is_none() {
        crate::install::run("uv", false)?;
    }
    for package in packages {
        run_setup(crate::engine::hidden("uv").args(["tool", "install", "--force", package]).env("UV_TOOL_DIR", dir.join("tools")).env("UV_TOOL_BIN_DIR", dir.join("bin")))?;
    }
    Ok(())
}

pub const COMFYUI: &str = "comfyui";
/// Serwer uruchamia `comfy` z drugiej paczki, więc potrzebne są obie. Serwer jest ostatni: jego plik znaczy, że gotowe jest jedno i drugie.
const COMFYUI_PACKAGES: &[&str] = &["comfy-cli==1.33.0", "comfy-mcp==0.14.0"];

fn comfyui_home() -> PathBuf {
    crate::engine::home(".local/share/koordo/comfyui")
}

fn comfyui_tool(name: &str) -> PathBuf {
    comfyui_home().join("bin").join(format!("{name}{}", std::env::consts::EXE_SUFFIX))
}

fn comfyui() -> Server {
    let mut env = own_env();
    env.insert("COMFY_BIN".into(), json!(comfyui_tool("comfy").to_string_lossy()));
    // statystyk do Comfy nie wysyłamy
    env.insert("DO_NOT_TRACK".into(), json!("1"));
    Server { name: COMFYUI.into(), url: None, command: vec![comfyui_tool("comfy-mcp").to_string_lossy().into_owned()], headers: Map::new(), env, auto: false }
}

fn comfyui_ready() -> bool {
    comfyui_tool("comfy-mcp").is_file()
}

/// Comfy Desktop na tym komputerze.
fn comfyui_app() -> Option<PathBuf> {
    if cfg!(windows) {
        return std::env::var_os("LOCALAPPDATA").map(|dir| PathBuf::from(dir).join("Programs/Comfy Desktop/Comfy Desktop.exe")).filter(|app| app.is_file());
    }
    ["/Applications/Comfy Desktop.app", "/Applications/ComfyUI.app"].map(PathBuf::from).into_iter().find(|app| cfg!(target_os = "macos") && app.is_dir())
}

/// Uruchomione ComfyUI liczy się jako zainstalowane także wtedy, gdy nie jest to Comfy Desktop.
pub fn comfyui_status() -> Value {
    json!({ "installed": comfyui_app().is_some() || comfyui_running().is_ok_and(|version| version.is_some()), "ready": comfyui_ready() })
}

pub fn comfyui_connect() -> Result<(), String> {
    uv_tools(&comfyui_home(), COMFYUI_PACKAGES)
}

/// Wersja działającego ComfyUI. Sam otwarty port nie wystarcza, bo 8188 może zająć inny program.
fn comfyui_probe(mut socket: std::net::TcpStream) -> std::io::Result<Option<String>> {
    use std::io::{Read, Write};
    let timeout = Some(Duration::from_secs(5));
    socket.set_read_timeout(timeout)?;
    socket.set_write_timeout(timeout)?;
    write!(socket, "GET /system_stats HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n")?;
    let mut reply = Vec::new();
    socket.take(65536).read_to_end(&mut reply)?;
    let reply = String::from_utf8_lossy(&reply);
    let stats: Value = reply.split_once("\r\n\r\n").and_then(|(_, body)| serde_json::from_str(body).ok()).unwrap_or_default();
    Ok(stats["system"]["comfyui_version"].as_str().map(|version| format!("ComfyUI {version}")))
}

/// ponytail: tylko domyślny port, ten sam, którego używa serwer MCP; inny wymagałby pola na karcie i COMFYUI_URL
fn comfyui_running() -> Result<Option<String>, String> {
    match std::net::TcpStream::connect_timeout(&([127, 0, 0, 1], 8188).into(), Duration::from_millis(250)) {
        Ok(socket) => match comfyui_probe(socket) {
            Ok(Some(version)) => Ok(Some(version)),
            _ => Err(crate::engine::tr("The program on port 8188 does not answer like ComfyUI.", "Program na porcie 8188 nie odpowiada jak ComfyUI.", "El programa del puerto 8188 no responde como ComfyUI.").into()),
        },
        Err(e) if matches!(e.kind(), std::io::ErrorKind::ConnectionRefused | std::io::ErrorKind::TimedOut) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Otwiera Comfy Desktop. Na Windowsie przez Eksplorator, żeby nie zamknął się razem z Koordo w trakcie generowania.
pub fn comfyui_open() -> Result<(), String> {
    use std::process::{Command, Stdio};
    let app = comfyui_app().ok_or_else(|| crate::engine::tr("Comfy Desktop is not on this computer. Start ComfyUI the way you installed it.", "Na tym komputerze nie ma Comfy Desktop. Uruchom ComfyUI tak, jak je instalowałeś.", "Comfy Desktop no está en este equipo. Inicia ComfyUI como lo instalaste."))?;
    let mut command = if cfg!(windows) { Command::new("explorer.exe") } else { Command::new("open") };
    // Eksplorator nie rozumie ukośników w drugą stronę
    command.arg(if cfg!(windows) { app.to_string_lossy().replace('/', "\\") } else { app.to_string_lossy().into_owned() });
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map(drop).map_err(|e| e.to_string())
}

/// Z `blender --command extension list`: czy jest repozytorium Blender Lab i czy jest z niego (albo z innego) zainstalowany dodatek MCP.
fn blender_has(list: &str) -> (bool, bool) {
    (list.contains("(id=blender_lab)"), list.lines().any(|l| l.trim().starts_with("mcp [installed]")))
}

// Blender Lab rozdziela komunikaty bajtem NUL. Sam otwarty port nie potwierdza działania dodatku.
fn blender_probe(mut socket: std::net::TcpStream) -> std::io::Result<Option<String>> {
    use std::io::{BufRead, BufReader, Read, Write};
    let timeout = Some(std::time::Duration::from_secs(2));
    socket.set_read_timeout(timeout)?;
    socket.set_write_timeout(timeout)?;
    let request = json!({"type":"execute","code":"import bpy, os\nresult = {'blender': bpy.app.version_string, 'file': os.path.basename(bpy.data.filepath) or bpy.context.scene.name}","strict_json":true});
    write!(socket, "{request}\0")?;
    let mut reply = Vec::new();
    BufReader::new(socket.take(8192)).read_until(0, &mut reply)?;
    if reply.pop() != Some(0) {
        return Ok(None);
    }
    let response: Value = serde_json::from_slice(&reply).unwrap_or_default();
    let valid = response["status"] == "ok" && response["result"]["blender"].is_string();
    Ok(valid.then(|| response["result"]["file"].as_str().unwrap_or("Blender").to_owned()))
}

fn blender_scene() -> Result<Option<String>, String> {
    use std::net::TcpStream;
    match TcpStream::connect_timeout(&([127, 0, 0, 1], 9876).into(), std::time::Duration::from_millis(250)) {
        Ok(socket) => match blender_probe(socket) {
            Ok(Some(scene)) => Ok(Some(scene)),
            _ => Err("Blender MCP did not respond correctly on port 9876. Check the add-on in Preferences.".into()),
        },
        Err(e) if matches!(e.kind(), std::io::ErrorKind::ConnectionRefused | std::io::ErrorKind::TimedOut) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

// Różni agenci mają osobne procesy MCP. Tylko jeden z nich otwiera okno.
pub fn blender_open() -> Result<(), String> {
    use std::process::Stdio;
    use std::time::{Duration, Instant};
    let lock = std::fs::File::create(blender_home().join("startup.lock")).map_err(|e| e.to_string())?;
    lock.lock().map_err(|e| e.to_string())?;
    if blender_scene()?.is_some() {
        return Ok(());
    }
    let app = blender_app().ok_or_else(no_blender)?;
    // blender.exe otwiera obok okno konsoli
    let quiet = app.with_file_name("blender-launcher.exe");
    std::process::Command::new(if quiet.is_file() { quiet } else { app })
        .arg("--online-mode").env(BLENDER_SCRIPTS, blender_english(&blender_home())?)
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(30);
    while Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(300));
        if blender_scene()?.is_some() {
            return Ok(());
        }
    }
    Err("Blender MCP did not start in 30s. Check Preferences → Add-ons → MCP and Allow Online Access.".into())
}

fn needs_scene(request: &Value) -> bool {
    request["method"] == "tools/call" && request["params"]["name"].as_str().is_some_and(|name| {
        !name.ends_with("_for_cli") && !matches!(name, "get_python_api_docs" | "search_api_docs" | "search_manual_docs")
    })
}

pub const PREVIEW: &str = "--preview";

pub const ROBLOX_BRIDGE: &str = "--roblox-mcp";
#[derive(Clone, Copy)]
enum Preview { Blender, Roblox }

fn studio_read(name: &str) -> bool {
    matches!(name, "list_roblox_studios" | "get_studio_state" | "get_console_output"
        | "script_read" | "script_search" | "script_grep" | "search_game_tree" | "inspect_instance")
}

fn filter_studio_tools(reply: &mut Value) {
    if let Some(tools) = reply.pointer_mut("/result/tools").and_then(Value::as_array_mut) {
        tools.retain(|tool| tool["name"].as_str().is_some_and(studio_read));
    }
}

/// Local models get full tool descriptions, and all 50 Studio tools take about 30k tokens of their small context.
/// These are not needed to edit or test a game. Tools added by a newer Studio stay visible.
const STUDIO_EXTRAS: &[&str] = &[
    "generate_mesh", "generate_procedural_model", "generate_avatar", "auto_setup_avatar", "generate_texture", "generate_material",
    "generate_scene", "generate_animation", "generate_animation_from_video", "segment_mesh",
    "list_roblox_skills", "get_roblox_skill", "create_skill", "edit_skill", "get_best_practices",
    "open_plugin", "capture_plugin_gui", "list_plugin_actions", "list_plugin_guis",
    "video_capture", "submit_feedback", "http_get", "subagent",
];

const LOCAL_MODEL: &str = "--local-model";

fn drop_studio_extras(reply: &mut Value) {
    if let Some(tools) = reply.pointer_mut("/result/tools").and_then(Value::as_array_mut) {
        tools.retain(|tool| !tool["name"].as_str().is_some_and(|name| STUDIO_EXTRAS.contains(&name)));
    }
}

/// Shortens the tool list of the built-in Studio bridge. The preview list is already short.
pub fn for_local_model(all: &mut [Server]) {
    let Some(studio) = roblox() else { return };
    for s in all.iter_mut().filter(|s| **s == studio) {
        s.command.push(LOCAL_MODEL.into());
    }
}

fn preview_request(request: &mut Value, preview: Preview) -> Option<Value> {
    let id = &request["id"];
    match request["method"].as_str() {
        Some("initialize" | "notifications/initialized" | "ping") => None,
        Some("tools/list") if matches!(preview, Preview::Roblox) => None,
        Some("tools/list") => Some(json!({"jsonrpc":"2.0","id":id,"result":{"tools":[{
            "name":"get_objects_summary","description":"Inspect objects in the current Blender scene.",
            "inputSchema":{"type":"object","properties":{},"additionalProperties":false}
        }]}})),
        Some("tools/call") => {
            let tool = request["params"]["name"].as_str().unwrap_or_default();
            let args = request["params"].get("arguments").cloned().unwrap_or_else(|| json!({}));
            let allowed = match preview {
                Preview::Blender => tool == "get_objects_summary" && args == json!({}),
                Preview::Roblox => studio_read(tool) && args.is_object() && (tool != "list_roblox_studios" || args == json!({})),
            };
            if !allowed {
                return Some(json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"Preview only. Delegate changes to the programmer."}}));
            }
            *request = json!({"jsonrpc":"2.0","id":id,"method":"tools/call","params":{"name":tool,"arguments":args}});
            None
        }
        _ => Some(json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"Preview only. Delegate changes to the programmer."}})),
    }
}

// Inicjalizacja i lista narzędzi przechodzą od razu. Nigdy nie ponawiamy operacji na scenie.
pub fn blender_bridge() -> i32 {
    let preview = std::env::args().nth(2).as_deref() == Some(PREVIEW);
    let mut command = crate::engine::hidden(&blender_server().to_string_lossy());
    command.env("BLENDER_MCP_HOST", "127.0.0.1").env("BLENDER_MCP_PORT", "9876");
    editor_bridge(command, Preview::Blender, preview)
}

pub fn roblox_bridge() -> i32 {
    let preview = std::env::args().nth(2).as_deref() == Some(PREVIEW);
    let Some(server) = studio_server() else { return 1 };
    let mut command = studio_command(&server.command);
    command.stdout(std::process::Stdio::piped());
    editor_bridge(command, Preview::Roblox, preview)
}

/// Tak jak w instrukcji Studio, skrypt startuje w katalogu Roblox, niezależnie od folderu gry.
fn studio_command(args: &[String]) -> std::process::Command {
    let mut command = crate::engine::hidden(&args[0]);
    command.args(&args[1..]);
    if let ["cmd", "/d", "/c", bat] = args.iter().map(String::as_str).collect::<Vec<_>>().as_slice() {
        if let Some(dir) = Path::new(bat).parent() {
            command.current_dir(dir);
        }
    }
    command
}

fn upload_probe(request: &Value, id: &str) -> Option<Value> {
    let args = &request["params"]["arguments"];
    if request["method"] != "tools/call" || request["params"]["name"] != "open_cloud_invoke"
        || args["files"].as_array()?.is_empty() {
        return None;
    }
    let studio = args["studio_id"].as_str()?;
    Some(json!({"jsonrpc":"2.0","id":id,"method":"tools/call",
        "params":{"name":"get_permissions","arguments":{"studio_id":studio}}}))
}

/// Studio nadal egzekwuje dostęp. Starsze wersje mogą nie zwracać listy.
fn upload_allowed(result: &Value, path: &str) -> Option<bool> {
    if result["isError"] == true { return None; }
    let text = result["content"][0]["text"].as_str().unwrap_or_default();
    let parsed = serde_json::from_str::<Value>(text).unwrap_or_default();
    let dirs = [&result["structuredContent"], &parsed].into_iter()
        .find_map(|data| data["upload_directories"].as_array())?;
    let shared = dirs.iter().map(Value::as_str).collect::<Option<Vec<_>>>()?;
    let normalize = |s: &str| if cfg!(windows) { s.to_lowercase() } else { s.to_owned() };
    let target = PathBuf::from(normalize(path));
    Some(shared.iter().any(|dir| !dir.is_empty() && target.starts_with(normalize(dir))))
}

fn upload_block(request: &Value, reply: &Value) -> Option<String> {
    for file in request["params"]["arguments"]["files"].as_array()? {
        let path = file["path"].as_str()?;
        if !upload_allowed(&reply["result"], path)? {
            return Some(format!("ROBLOX_LOCAL_FILE_DENIED: {path}. No upload sent. This game does not list the file or a parent folder in get_permissions.upload_directories. For project assets point to the Koordo folder card. Finish the work that does not need this file, then include the code once and stop without a decision block. For files elsewhere ask for only that file in Studio's Local file access. Never move or copy files to bypass access."));
        }
    }
    None
}

struct StudioCall {
    id: Value,
    name: String,
    started: Instant,
    limit: Duration,
    expired: bool,
}

#[derive(Default)]
struct StudioCalls(Vec<StudioCall>);

impl StudioCalls {
    fn start(&mut self, request: &Value, now: Instant) {
        if request["method"] != "tools/call" || request["id"].is_null() { return; }
        let Some(name) = request["params"]["name"].as_str() else { return };
        let seconds = match name {
            n if studio_read(n) => 45,
            "execute_luau" => 180,
            // Uploads, generation and user approval can legitimately take much longer.
            _ => return,
        };
        self.0.push(StudioCall {
            id: request["id"].clone(), name: name.into(), started: now,
            limit: Duration::from_secs(seconds), expired: false,
        });
    }

    fn forward(&mut self, reply: &Value) -> bool {
        if reply.get("method").is_some() { return true; }
        let Some(index) = self.0.iter().position(|call| call.id == reply["id"]) else { return true };
        !self.0.swap_remove(index).expired
    }

    fn expire(&mut self, now: Instant) -> Vec<Value> {
        self.0.iter_mut().filter(|call| !call.expired && now.duration_since(call.started) >= call.limit)
            .map(|call| {
                // Keep the ID until Studio replies so that the client gets exactly one result.
                call.expired = true;
                let advice = if call.name == "execute_luau" {
                    "The script may still run. Do not replay it. Verify the scene before making further changes."
                } else {
                    "Skip this read for now. Continue independent work and report what remains unverified."
                };
                let message = format!("ROBLOX_MCP_TIMEOUT: Studio MCP did not answer {} within {}s. {advice}", call.name, call.limit.as_secs());
                json!({"jsonrpc":"2.0","id":call.id,"result":{"isError":true,"content":[{"type":"text","text":message}]}})
            }).collect()
    }
}

fn editor_bridge(mut command: std::process::Command, editor: Preview, preview: bool) -> i32 {
    use std::io::{BufRead, Write};
    command.stdin(std::process::Stdio::piped());
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(e) => {
            eprintln!("MCP: {e}");
            return 1;
        }
    };
    let local_model = std::env::args().nth(2).as_deref() == Some(LOCAL_MODEL);
    // Odpowiedzi na wewnętrzne pytania nie mogą trafić do klienta MCP.
    let prefix = format!("koordo-permissions-{}-", getrandom::u64().unwrap_or_default());
    let internal = prefix.clone();
    let (send, replies) = std::sync::mpsc::channel();
    let mut sequence = 0u64;
    let calls = std::sync::Arc::new(std::sync::Mutex::new(StudioCalls::default()));
    if matches!(editor, Preview::Roblox) {
        let pending = std::sync::Arc::downgrade(&calls);
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(1));
            let Some(calls) = pending.upgrade() else { break };
            let errors = calls.lock().unwrap().expire(Instant::now());
            for error in errors { println!("{error}"); }
        });
    }
    let responses = calls.clone();
    // Zachowaj schematy argumentów z zainstalowanej wersji Studio.
    let output = child.stdout.take().map(|stdout| std::thread::spawn(move || {
        for line in std::io::BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Ok(mut reply) = serde_json::from_str::<Value>(&line) {
                if reply["id"].as_str().is_some_and(|id| id.starts_with(&internal)) && reply.get("method").is_none() {
                    let _ = send.send(reply);
                    continue;
                }
                if !responses.lock().unwrap().forward(&reply) { continue; }
                keep_studio_tools(&mut reply, &studio_tools_file());
                // most działa w folderze, w którym pracuje agent, więc wiadomo, czyja to gra
                if let (Preview::Roblox, Some((id, name)), Ok(folder)) = (editor, cloud_place(&reply["result"]), std::env::current_dir()) {
                    crate::server::remember_cloud(&folder, id, &name);
                }
                if preview { filter_studio_tools(&mut reply); }
                if local_model { drop_studio_extras(&mut reply); }
                println!("{reply}");
            }
        }
    }));
    let mut input = child.stdin.take().unwrap();
    let mut connected = false;
    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        let Ok(mut request) = serde_json::from_str::<Value>(&line) else { continue };
        if preview {
            if let Some(reply) = preview_request(&mut request, editor) {
                if request.get("id").is_some() {
                    println!("{reply}");
                }
                continue;
            }
        }
        let opened = match editor {
            Preview::Blender if needs_scene(&request) => blender_open(),
            Preview::Roblox if request["method"] == "tools/call" && !(connected && studio_running()) => studio_connect().map(|()| connected = true),
            _ => Ok(()),
        };
        if let Err(message) = opened {
            println!("{}", json!({"jsonrpc":"2.0","id":request["id"],"result":{"isError":true,"content":[{"type":"text","text":message}]}}));
            continue;
        }
        if matches!(editor, Preview::Roblox) && !preview && request["params"]["name"] == "open_cloud_invoke" {
            sequence += 1;
            let id = format!("{prefix}{sequence}");
            if let Some(probe) = upload_probe(&request, &id) {
                if writeln!(input, "{probe}").is_err() { break; }
                let until = std::time::Instant::now() + std::time::Duration::from_secs(10);
                let mut blocked = Some("Studio get_permissions timed out. No upload sent. Check the selected Studio session.".to_owned());
                while let Ok(reply) = replies.recv_timeout(until.saturating_duration_since(std::time::Instant::now())) {
                    if reply["id"] == id {
                        blocked = upload_block(&request, &reply);
                        break;
                    }
                }
                if let Some(message) = blocked {
                    println!("{}", json!({"jsonrpc":"2.0","id":request["id"],"result":{"isError":true,"content":[{"type":"text","text":message}]}}));
                    continue;
                }
            }
        }
        if matches!(editor, Preview::Roblox) {
            calls.lock().unwrap().start(&request, Instant::now());
        }
        let line = if preview { request.to_string() } else { line };
        if writeln!(input, "{line}").is_err() {
            break;
        }
    }
    drop(input);
    let status = child.wait();
    if let Some(output) = output { let _ = output.join(); }
    status.ok().and_then(|status| status.code()).unwrap_or(1)
}

fn no_blender() -> String {
    crate::engine::tr("Blender 5.1 or newer is not on this computer.", "Na tym komputerze nie ma Blendera 5.1 ani nowszego.", "Blender 5.1 o posterior no está en este equipo.").into()
}

fn studio_mcp(local: &Path, editor: Option<PathBuf>) -> Option<PathBuf> {
    let flat = local.join("Roblox Studio/StudioMCP.exe");
    if flat.is_file() { return Some(flat); }
    editor.map(|exe| exe.with_file_name("StudioMCP.exe")).filter(|exe| exe.is_file())
}

/// Most dla agentów: otwiera Studio, gdy pierwszy raz go potrzebują.
fn roblox() -> Option<Server> {
    let mut server = studio_server()?;
    server.command = vec![std::env::current_exe().ok()?.to_string_lossy().into_owned(), ROBLOX_BRIDGE.into()];
    Some(server)
}

fn studio_ready() -> bool {
    studio_server().is_some_and(|s| Path::new(&s.command[s.command.len() - 1]).is_file())
}

/// Serwer wbudowany w Studio, które jest tylko na Windowsa i macOS.
fn studio_server() -> Option<Server> {
    let mut env = own_env();
    let command = if cfg!(windows) {
        let local = PathBuf::from(std::env::var_os("LOCALAPPDATA")?);
        env.insert("LOCALAPPDATA".into(), json!(local));
        if let Some(exe) = studio_mcp(&local, studio()) {
            vec![exe.to_string_lossy().into_owned()]
        } else {
            let bat = local.join("Roblox").join("mcp.bat");
            vec!["cmd".into(), "/d".into(), "/c".into(), bat.to_string_lossy().into_owned()]
        }
    } else if cfg!(target_os = "macos") {
        vec!["/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP".into()]
    } else {
        return None;
    };
    Some(Server { name: "roblox".into(), url: None, command, headers: Map::new(), env, auto: false })
}

/// Program Roblox Studio na tym komputerze. Na Windowsie każda wersja ma własny folder, więc bierzemy najnowszy.
pub fn studio() -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        return Some(PathBuf::from("/Applications/RobloxStudio.app")).filter(|app| app.is_dir());
    }
    ["LOCALAPPDATA", "ProgramFiles(x86)"].into_iter().filter_map(std::env::var_os).find_map(|dir| {
        let root = PathBuf::from(dir);
        let flat = root.join("Roblox Studio/RobloxStudioBeta.exe");
        if flat.is_file() { Some(flat) } else { newest_studio(&root.join("Roblox/Versions")) }
    })
}

fn newest_studio(versions: &Path) -> Option<PathBuf> {
    let exes = std::fs::read_dir(versions).ok()?.flatten().map(|dir| dir.path().join("RobloxStudioBeta.exe"));
    exes.filter_map(|exe| Some((exe.metadata().ok()?.modified().ok()?, exe))).max().map(|(_, exe)| exe)
}

/// Nazwy otwartych gier; pusta nazwa to Studio na stronie startowej, w którym agent nie ma czego zmieniać.
fn studio_sessions(result: &Value) -> Result<Vec<String>, String> {
    let text = result["content"][0]["text"].as_str().unwrap_or_default();
    if result["isError"] == true {
        return Err(format!("list_roblox_studios: {}", text.chars().take(300).collect::<String>()));
    }
    let parsed = serde_json::from_str::<Value>(text).unwrap_or_default();
    [&result["structuredContent"], &parsed].into_iter()
        .find_map(|data| data["studios"].as_array().or_else(|| data.as_array()))
        .map(|items| items.iter().map(|item| {
            if item["name"].is_null() && item["state"] == "Place is not open" { return String::new(); }
            item["name"].as_str().or_else(|| item["placeName"].as_str()).or_else(|| item["studioName"].as_str())
                .or_else(|| item.as_str()).unwrap_or("Roblox Studio").to_owned()
        }).collect()).ok_or_else(|| crate::engine::tr("Unknown Studio response", "Nieznany format odpowiedzi Studio", "Respuesta de Studio desconocida").into())
}

/// Gra zapisana w chmurze Robloxa, gdy jest jedyną otwartą w Studio; z kilku nie zgadujemy, która należy do projektu.
fn cloud_place(result: &Value) -> Option<(u64, String)> {
    let parsed = serde_json::from_str::<Value>(result["content"][0]["text"].as_str().unwrap_or_default()).unwrap_or_default();
    let items = [&result["structuredContent"], &parsed].into_iter().find_map(|data| data["studios"].as_array())?;
    let open: Vec<&Value> = items.iter().filter(|item| item["state"] != "Place is not open").collect();
    let [item] = open[..] else { return None };
    if item["persistedToCloud"] == false { return None; }
    let id = [&item["placeId"], &item["place_id"]].into_iter().find_map(|v| v.as_u64().or_else(|| v.as_str()?.parse().ok())).filter(|id| *id > 0)?;
    Some((id, item["name"].as_str().unwrap_or("Roblox").chars().take(100).collect()))
}

fn probe_studio(mut input: impl std::io::Write, output: impl std::io::BufRead, id: u32, assets: Option<(&Path, &mut Vec<Value>)>) -> Sessions {
    use crate::engine::tr;
    let mut lines = output.lines();
    let mut rpc = |id: u32, method: &str, params: Value| -> Result<Value, String> {
        let mut msg = json!({"jsonrpc":"2.0","method":method,"params":params});
        if id != 0 { msg["id"] = id.into(); }
        writeln!(input, "{msg}").map_err(|e| format!("{method}: {e}"))?;
        if id == 0 { return Ok(Value::Null); }
        for line in lines.by_ref() {
            let line = line.map_err(|e| format!("{method}: {e}"))?;
            let Ok(reply) = serde_json::from_str::<Value>(&line) else { continue };
            if reply["id"] != id { continue; }
            if let Some(error) = reply["error"]["message"].as_str() {
                return Err(format!("{method}: {}", error.chars().take(300).collect::<String>()));
            }
            return Ok(reply["result"].clone());
        }
        Err(format!("{method}: {}", tr("Server stopped", "Serwer zakończył pracę", "El servidor se detuvo")))
    };
    let list = if id == 3 {
        rpc(1, "initialize", json!({"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"Koordo","version":env!("CARGO_PKG_VERSION")}}))?;
        rpc(0, "notifications/initialized", json!({}))?;
        rpc(2, "tools/list", json!({}))?
    } else { Value::Null };
    let result = rpc(id, "tools/call", json!({"name":"list_roblox_studios","arguments":{}}))?;
    let sessions = studio_sessions(&result)?;
    // bez połączonego Studio lista narzędzi jest pusta, ale samo wywołanie działa: to brak sesji, a nie błąd
    if id == 3 && !sessions.is_empty() && !list["tools"].as_array().is_some_and(|tools| tools.iter().any(|t| t["name"] == "list_roblox_studios")) {
        return Err(tr("MCP does not expose list_roblox_studios", "Serwer MCP nie udostępnia list_roblox_studios", "MCP no ofrece list_roblox_studios").into());
    }
    if let Some((path, games)) = assets {
        let parsed = serde_json::from_str::<Value>(result["content"][0]["text"].as_str().unwrap_or_default()).unwrap_or_default();
        if let Some(items) = [&result["structuredContent"], &parsed].into_iter()
            .find_map(|data| data["studios"].as_array().or_else(|| data.as_array())) {
            for (item, name) in items.iter().zip(&sessions) {
                let Some(studio) = item["id"].as_str() else { continue };
                if name.is_empty() || item["state"] == "Place is not open" { continue; }
                let has_place = [&item["placeId"], &item["place_id"]].into_iter()
                    .any(|v| v.as_u64().is_some_and(|n| n > 0) || v.as_str().is_some_and(|s| !s.is_empty()));
                if !has_place {
                    games.push(json!({"id":studio,"name":name,"allowed":Value::Null,"local":true}));
                    continue;
                }
                let permissions = rpc(id + games.len() as u32 + 1, "tools/call", json!({"name":"get_permissions","arguments":{"studio_id":studio}}));
                let allowed = permissions.ok().and_then(|p| upload_allowed(&p, &path.to_string_lossy()));
                games.push(json!({"id":studio,"name":name,"allowed":allowed}));
            }
        }
    }
    Ok(sessions)
}

type Sessions = Result<Vec<String>, String>;
type Request = (Option<PathBuf>, std::sync::mpsc::Sender<(Sessions, Vec<Value>)>);
struct StudioMonitor {
    requests: std::sync::mpsc::Sender<Request>,
    process: std::sync::Arc<std::sync::Mutex<std::process::Child>>,
}

fn studio_monitor() -> Result<StudioMonitor, String> {
    use std::process::Stdio;
    let server = studio_server().ok_or("StudioMCP")?;
    let mut child = studio_command(&server.command)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| format!("StudioMCP: {e}"))?;
    let mut input = child.stdin.take().unwrap();
    let mut output = std::io::BufReader::new(child.stdout.take().unwrap());
    let process = std::sync::Arc::new(std::sync::Mutex::new(child));
    let worker = process.clone();
    let (requests, queue) = std::sync::mpsc::channel::<Request>();
    std::thread::spawn(move || {
        let mut id = 3;
        // Po zamknięciu projektu panel przestaje pytać i zwalniamy pomocniczy proces.
        while let Ok((path, reply)) = queue.recv_timeout(std::time::Duration::from_secs(45)) {
            let mut games = Vec::new();
            let result = probe_studio(&mut input, &mut output, id, path.as_deref().map(|p| (p, &mut games)));
            let failed = result.is_err();
            id += 1 + games.len() as u32;
            if reply.send((result, games)).is_err() || failed { break; }
        }
        drop(input);
        if let Ok(mut child) = worker.lock() {
            crate::engine::kill_tree(&mut child);
            let _ = child.wait();
        }
    });
    Ok(StudioMonitor { requests, process })
}

fn roblox_check() -> Sessions {
    studio_query(None).map(|(names, _)| names)
}

#[tauri::command(async)]
pub fn roblox_assets(folder: PathBuf, create: bool) -> Result<Value, String> {
    let path = folder.join("assets");
    if !folder.is_absolute() || !folder.is_dir() || path.is_symlink() {
        return Err("Invalid assets directory".into());
    }
    if create && !path.is_dir() { std::fs::create_dir(&path).map_err(|e| e.to_string())?; }
    let games = if studio_running() { studio_query(Some(path.clone()))?.1 } else { vec![] };
    Ok(json!({"path":path,"exists":path.is_dir(),"games":games}))
}

fn studio_query(path: Option<PathBuf>) -> Result<(Vec<String>, Vec<Value>), String> {
    static STUDIO: std::sync::Mutex<Option<StudioMonitor>> = std::sync::Mutex::new(None);
    let mut slot = STUDIO.lock().map_err(|_| "StudioMCP")?;
    let (tx, rx) = std::sync::mpsc::channel();
    if !slot.as_ref().is_some_and(|s| s.requests.send((path.clone(), tx.clone())).is_ok()) {
        let monitor = studio_monitor()?;
        monitor.requests.send((path, tx)).map_err(|_| "StudioMCP")?;
        *slot = Some(monitor);
    }
    let (result, games) = rx.recv_timeout(std::time::Duration::from_secs(30)).unwrap_or_else(|_| {
        if let Some(monitor) = slot.as_ref() {
            if let Ok(mut process) = monitor.process.lock() { crate::engine::kill_tree(&mut process); }
        }
        (Err(crate::engine::tr("No MCP reply after 30 s", "Brak odpowiedzi MCP po 30 s", "MCP no respondió en 30 s").into()), vec![])
    });
    if result.is_err() { *slot = None; }
    result.map(|names| (names, games))
}

type Snapshot = (std::time::Instant, Sessions);
static EDITORS: std::sync::Mutex<std::collections::BTreeMap<String, Snapshot>> = std::sync::Mutex::new(std::collections::BTreeMap::new());

pub fn editor_check(editor: &str) -> Sessions {
    let result = match editor {
        BLENDER => blender_scene().map(|scene| scene.into_iter().collect()),
        COMFYUI => comfyui_running().map(|version| version.into_iter().collect()),
        "roblox" => roblox_check(),
        _ => return Err("Unknown editor".into()),
    };
    if let Ok(mut cache) = EDITORS.lock() {
        cache.insert(editor.to_string(), (std::time::Instant::now(), result.clone()));
    }
    result
}

pub fn editor_snapshot(editor: &str) -> Option<Value> {
    let cache = EDITORS.lock().ok()?;
    let (time, result) = cache.get(editor)?;
    if time.elapsed().as_secs() > 25 { return None; }
    Some(match result {
        Ok(names) => json!({"editor": editor, "sessions": names.len(), "names": names.iter().take(6).map(|name| if name.is_empty() { "(no place open)" } else { name }).map(|name| name.chars().take(100).collect::<String>()).collect::<Vec<_>>()}),
        Err(_) => json!({"editor": editor, "status": "connection check failed"}),
    })
}

/// Gotowość plików sprawdzamy cyklicznie, połączenie wyłącznie na żądanie.
pub fn roblox_status() -> Value {
    json!({ "supported": cfg!(any(windows, target_os = "macos")), "installed": studio().is_some(), "ready": studio_ready(), "running": studio_running(), "account": studio_users().as_ref().and_then(account_names) })
}

fn studio_running() -> bool {
    running(if cfg!(windows) { "RobloxStudioBeta.exe" } else { "RobloxStudio" })
}

/// Studio trzyma tu numer, nazwę i zdjęcie zalogowanego konta, bez klucza logowania. Na macOS nie wiemy, gdzie szukać.
#[cfg(windows)]
fn studio_users() -> Option<Value> {
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (key, value) = (wide(r"Software\Roblox\RobloxStudio\LoggedInUsersStore\https:\www.roblox.com"), wide("users"));
    let mut text = vec![0u16; 8192];
    let mut bytes = (text.len() * 2) as u32;
    let code = unsafe { RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), value.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), text.as_mut_ptr().cast(), &mut bytes) };
    if code != 0 { return None; }
    let text = String::from_utf16_lossy(text.split(|c| *c == 0).next()?);
    parse_users(&text)
}

#[cfg(not(windows))]
fn studio_users() -> Option<Value> { None }

#[cfg(any(windows, test))]
fn parse_users(text: &str) -> Option<Value> {
    serde_json::from_str(text.trim().trim_end_matches(';')).ok()
}

fn account_names(users: &Value) -> Option<String> {
    let names: Vec<_> = users.as_object()?.values().filter_map(|user| user["username"].as_str()).filter(|name| !name.is_empty()).collect();
    (!names.is_empty()).then(|| names.join(", "))
}

/// Czy program jest otwarty; Studio widać tak także bez włączonego MCP.
#[cfg(windows)]
fn running(program: &str) -> bool {
    use windows_sys::Win32::{Foundation::{CloseHandle, INVALID_HANDLE_VALUE}, System::Diagnostics::ToolHelp::*};
    unsafe {
        let list = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if list == INVALID_HANDLE_VALUE { return false; }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut found = false;
        let mut more = Process32FirstW(list, &mut entry) != 0;
        while more && !found {
            let name = entry.szExeFile.split(|c| *c == 0).next().unwrap_or_default();
            found = String::from_utf16_lossy(name).eq_ignore_ascii_case(program);
            more = Process32NextW(list, &mut entry) != 0;
        }
        CloseHandle(list);
        found
    }
}

#[cfg(not(windows))]
fn running(program: &str) -> bool {
    cfg!(target_os = "macos") && std::process::Command::new("pgrep").args(["-x", program]).output().is_ok_and(|o| o.status.success())
}

/// Włącza w ustawieniach zamkniętego Studio to samo co przełącznik „MCP off” w jego rogu. Reszty pliku nie rusza,
/// a nieznanego układu nie zmienia wcale: wtedy zostaje przełącznik w Studio.
fn studio_serve(file: &Path) -> Option<()> {
    let mut settings: Value = serde_json::from_slice(&std::fs::read(file).ok()?).ok()?;
    let server = settings.as_object_mut()?.entry("mcp-server").or_insert_with(|| json!({})).as_object_mut()?;
    if server.get("enabled") == Some(&json!(true)) { return Some(()); }
    server.insert("enabled".into(), json!(true));
    let new = file.with_extension("koordo");
    std::fs::write(&new, serde_json::to_vec_pretty(&settings).ok()?).ok()?;
    std::fs::rename(&new, file).ok()
}

/// Otwiera Studio z włączonym serwerem MCP. Otwarte Studio nadpisałoby ustawienia, więc wtedy ich nie zmieniamy.
pub fn studio_start(game: Option<&Path>) -> Result<(), String> {
    if studio_running() { return Ok(()); }
    if let (Some(local), Some(users)) = (std::env::var_os("LOCALAPPDATA"), studio_users()) {
        for id in users.as_object().into_iter().flatten().map(|(id, _)| id).filter(|id| id.chars().all(|c| c.is_ascii_digit())) {
            studio_serve(&PathBuf::from(&local).join("Roblox/AssistantSettings").join(format!("{id}.json")));
        }
    }
    roblox_open(game)
}

pub fn studio_help() -> &'static str {
    crate::engine::tr(
        "Roblox Studio is not connected. Ask the user to click \"MCP off\" in the bottom-right corner of Studio and turn the server on.",
        "Roblox Studio nie jest połączone. Poproś użytkownika, żeby kliknął „MCP off” w prawym dolnym rogu Studio i włączył serwer.",
        "Roblox Studio no está conectado. Pide al usuario que haga clic en \"MCP off\" en la esquina inferior derecha de Studio y active el servidor.")
}

/// Czeka, aż Studio połączy się z serwerem MCP, a zamknięte najpierw otwiera. Kilku agentów naraz otwiera jedno okno.
fn studio_connect() -> Result<(), String> {
    use std::time::{Duration, Instant};
    let file = studio_tools_file();
    let lock = file.parent().ok_or("StudioMCP").and_then(|dir| std::fs::create_dir_all(dir).and_then(|()| std::fs::File::create(dir.join("startup.lock"))).map_err(|_| "startup.lock"))?;
    lock.lock().map_err(|e| e.to_string())?;
    let connected = || roblox_check().is_ok_and(|sessions| !sessions.is_empty());
    if connected() { return Ok(()); }
    studio_start(None)?;
    let deadline = Instant::now() + Duration::from_secs(40);
    while Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(500));
        if connected() { return Ok(()); }
    }
    Err(studio_help().into())
}

fn studio_tools_file() -> PathBuf {
    crate::engine::home(".local/share/koordo/roblox/tools.json")
}

/// Bez otwartego Studio serwer oddaje pustą listę narzędzi. Agent dostaje wtedy ostatnią znaną, a za pierwszym razem
/// samo sprawdzenie sesji; użycie dowolnego z nich otwiera Studio.
fn keep_studio_tools(reply: &mut Value, file: &Path) {
    let Some(tools) = reply.pointer_mut("/result/tools") else { return };
    if tools.as_array().is_some_and(|list| !list.is_empty()) {
        if let Some(dir) = file.parent() { let _ = std::fs::create_dir_all(dir); }
        let new = file.with_extension(std::process::id().to_string());
        let _ = std::fs::write(&new, tools.to_string()).and_then(|()| std::fs::rename(&new, file));
        return;
    }
    *tools = std::fs::read(file).ok().and_then(|text| serde_json::from_slice(&text).ok()).filter(Value::is_array).unwrap_or_else(|| json!([{
        "name": "list_roblox_studios", "description": "Open Roblox Studio if needed and list its connected sessions.",
        "inputSchema": {"type": "object", "properties": {}}
    }]));
}

/// Otwiera Studio, a z `game` od razu tę grę. Na Windowsie przez Eksplorator albo `start`, żeby Studio nie było procesem
/// Koordo ani agenta: inaczej zamknęłoby się razem z nimi, z niezapisaną pracą.
pub fn roblox_open(game: Option<&Path>) -> Result<(), String> {
    let app = studio().ok_or_else(|| crate::engine::tr("Roblox Studio is not on this computer.", "Na tym komputerze nie ma Roblox Studio.", "Roblox Studio no está en este equipo."))?;
    #[cfg(windows)]
    let mut command = if let Some(game) = game {
        use std::os::windows::process::CommandExt;
        let mut command = crate::engine::hidden("cmd");
        // ścieżki przez zmienne, bo w wierszu cmd znaczą coś znaki, które mogą być w nazwie folderu
        command.env("KOORDO_STUDIO", &app).env("KOORDO_GAME", game).raw_arg("/d /v:off /c start \"\" \"%KOORDO_STUDIO%\" \"%KOORDO_GAME%\"");
        command
    } else {
        // `start` przekazałby Studio wyjście agenta, a ten czekałby na jego koniec aż do zamknięcia Studio;
        // Eksplorator nie rozumie ukośników w drugą stronę
        let mut command = std::process::Command::new("explorer.exe");
        command.arg(app.to_string_lossy().replace('/', "\\"));
        command
    };
    #[cfg(not(windows))]
    let mut command = {
        let mut command = std::process::Command::new("open");
        command.arg("-a").arg(&app).args(game);
        command
    };
    use std::process::Stdio;
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map(drop).map_err(|e| e.to_string())
}

/// Otwiera w Studio grę z chmury, udokumentowanym poleceniem `--task EditPlace` (create.roblox.com/docs/studio/cli).
pub fn roblox_open_cloud(place: u64) -> Result<(), String> {
    use std::process::Stdio;
    let app = studio().ok_or_else(|| crate::engine::tr("Roblox Studio is not on this computer.", "Na tym komputerze nie ma Roblox Studio.", "Roblox Studio no está en este equipo."))?;
    // Studio wymaga też numeru doświadczenia, a zna go tylko Roblox
    let url = format!("https://apis.roblox.com/universes/v1/places/{place}/universe");
    let reply = crate::engine::hidden("curl").args(["-s", "--max-time", "10", &url]).output().map_err(|e| e.to_string())?;
    let universe = serde_json::from_slice::<Value>(&reply.stdout).ok().and_then(|v| v["universeId"].as_u64())
        .ok_or_else(|| crate::engine::tr("Could not find this game on Roblox. Check your connection and try again.", "Nie udało się znaleźć tej gry w Robloxie. Sprawdź połączenie i spróbuj ponownie.", "No se encontró este juego en Roblox. Comprueba la conexión e inténtalo de nuevo."))?;
    let task = format!("--task EditPlace --placeId {place} --universeId {universe}");
    #[cfg(windows)]
    let mut command = {
        use std::os::windows::process::CommandExt;
        let mut command = crate::engine::hidden("cmd");
        command.env("KOORDO_STUDIO", &app).raw_arg(format!("/d /v:off /c start \"\" \"%KOORDO_STUDIO%\" {task}"));
        command
    };
    #[cfg(not(windows))]
    let mut command = {
        let mut command = std::process::Command::new("open");
        // bez -n otwarte już Studio nie dostałoby argumentów
        command.arg("-na").arg(&app).arg("--args").args(task.split(' '));
        command
    };
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map(drop).map_err(|e| e.to_string())
}

pub const FIREBASE: &str = "firebase";
/// Serwer daje też wdrażanie, kasowanie baz i kopii, wysyłkę powiadomień, zmianę konta i listę wszystkich projektów.
/// `--tools` wyłącza wszystko, czego tu nie ma, więc agent czyta i zmienia same dane, a resztę robi użytkownik.
const FIREBASE_READ: &[&str] = &[
    "firebase_get_project", "firebase_list_apps", "firebase_get_sdk_config", "firebase_get_security_rules", "firebase_validate_security_rules", "firebase_deploy_status",
    "firestore_query_collection", "firestore_get_document", "firestore_list_documents", "firestore_list_collections", "firestore_list_databases", "firestore_list_indexes",
    "storage_get_object_download_url", "functions_list_functions", "functions_get_logs", "remoteconfig_get_template", "dataconnect_list_services", "dataconnect_execute_graphql_read",
];
const FIREBASE_WRITE: &[&str] = &["firestore_add_document", "firestore_update_document", "firestore_delete_document", "dataconnect_execute_graphql"];

/// Tylko wbudowane mosty wymuszają podgląd bez edycji.
pub fn read_only(all: &mut Vec<Server>, picked: &[String]) -> Vec<String> {
    let bridge = blender();
    let studio = roblox();
    let on = enabled(all, picked);
    let mut blocked = Vec::new();
    all.retain_mut(|s| {
        if studio.as_ref() == Some(&*s) && on.contains(&s.name) {
            s.command.push(PREVIEW.into());
            return true;
        }
        if *s == bridge {
            s.command.push(PREVIEW.into());
            return true;
        }
        let editor = s.name.eq_ignore_ascii_case(BLENDER) || s.name.eq_ignore_ascii_case(COMFYUI) || s.name.eq_ignore_ascii_case("roblox")
            || s.name.eq_ignore_ascii_case("gcloud") || s.command.iter().any(|arg| arg.starts_with("@google-cloud/gcloud-mcp"))
            || s.name.eq_ignore_ascii_case("amplify") || s.command.iter().any(|arg| arg.starts_with("mcp-proxy-for-aws"))
            || s.command.iter().any(|arg| arg == "--blender-mcp");
        if editor && on.contains(&s.name) {
            blocked.push(s.name.clone());
        }
        !editor
    });
    for s in all.iter_mut().filter(|s| official_supabase(s)) {
        if !s.command.iter().any(|arg| arg == "--read-only") {
            s.command.push("--read-only".into());
        }
    }
    for s in all.iter_mut().filter(|s| s.auto && s.name == FIREBASE) {
        *s.command.last_mut().expect("lista narzędzi") = FIREBASE_READ.join(",");
    }
    blocked
}

const FIGMA_URL: &str = "http://127.0.0.1:3845/mcp";
pub const GITHUB_URL: &str = "https://api.githubcopilot.com/mcp/readonly";

/// Serwer uruchamiany przez npx dla podłączonej integracji.
fn gcloud(project: &str) -> Server {
    let mut server = npx("gcloud", &["@google-cloud/gcloud-mcp@0.5.3"]);
    server.auto = false;
    server.env.insert("CLOUDSDK_CORE_PROJECT".into(), json!(project));
    server.env.insert("CLOUDSDK_CORE_DISABLE_PROMPTS".into(), json!("1"));
    server
}

/// Nazwa aplikacji dla okna MCP; sam serwer jej nie czyta.
const AMPLIFY_APP: &str = "KOORDO_AMPLIFY_APP";
const AMPLIFY_SITE: &str = "KOORDO_AMPLIFY_SITE";

/// Oficjalny serwer AWS przez ich pośrednika, który podpisuje zapytania logowaniem z AWS CLI. Wydanie `-cli` ma przypięte wszystkie zależności.
/// Sięga całego konta, więc włączasz go sam.
fn amplify(link: &crate::amplify::Link) -> Server {
    let mut command: Vec<String> = ["uvx", "mcp-proxy-for-aws-cli@2.0.3", "https://aws-mcp.us-east-1.api.aws/mcp", "--disable-telemetry", "--metadata"].map(String::from).into();
    command.push(format!("AWS_REGION={}", link.region));
    if let Some(profile) = &link.profile {
        command.extend(["--profile".into(), profile.clone()]);
    }
    // logowanie przez `aws login` nie zapisuje regionu w profilu, a bez niego pośrednik nie wstaje
    let mut env = own_env();
    env.extend(["AWS_REGION", "AWS_DEFAULT_REGION"].map(|name| (name.to_string(), json!(link.region))));
    env.insert(AMPLIFY_APP.into(), json!(link.name));
    env.insert(AMPLIFY_SITE.into(), json!(link.url));
    Server { name: "amplify".into(), url: None, command, headers: Map::new(), env, auto: false }
}

#[test]
fn amplify_is_opt_in_and_excluded_from_read_only_runs() {
    let link = crate::amplify::Link { profile: Some("koordo".into()), account: "1".into(), region: "eu-central-1".into(), app: "d1".into(), name: "Sklep".into(), branch: "main".into(), url: "https://main.d1.amplifyapp.com".into(), repo: true };
    let mut all = vec![amplify(&link)];
    assert!(enabled(&all, &[]).is_empty());
    assert_eq!(all[0].entry().cloud_project.as_deref(), Some("Sklep"));
    assert_eq!(all[0].entry().site.as_deref(), Some("https://main.d1.amplifyapp.com"));
    assert!(all[0].command.join(" ").ends_with("--metadata AWS_REGION=eu-central-1 --profile koordo"));
    assert!(!amplify(&crate::amplify::Link { profile: None, ..link }).command.contains(&"--profile".to_string()));
    let picked = vec!["amplify".to_string()];
    assert_eq!(read_only(&mut all, &picked), picked);
    assert!(all.is_empty());
}

#[test]
fn gcloud_is_opt_in_and_excluded_from_read_only_runs() {
    let mut all = vec![gcloud("test-project")];
    assert!(enabled(&all, &[]).is_empty());
    let picked = vec!["gcloud".to_string()];
    assert_eq!(enabled(&all, &picked), picked);
    assert_eq!(all[0].env["CLOUDSDK_CORE_PROJECT"], "test-project");
    assert_eq!(all[0].entry().cloud_project.as_deref(), Some("test-project"));
    assert!(!all[0].entry().builtin);
    assert!(claude_args(&all).join(" ").contains("@google-cloud/gcloud-mcp@0.5.3"));
    assert_eq!(read_only(&mut all, &picked), picked);
    assert!(all.is_empty());
}

fn npx(name: &str, args: &[&str]) -> Server {
    let run = ["npx", "-y"].iter().chain(args).map(|w| w.to_string());
    // Windows uruchamia npx przez cmd
    let command = if cfg!(windows) { ["cmd", "/c"].iter().map(|w| w.to_string()).chain(run).collect() } else { run.collect() };
    Server { name: name.into(), url: None, command, headers: Map::new(), env: own_env(), auto: true }
}

/// Codex nie przekazuje serwerom zmiennych programu, więc nasze dostają ją wprost.
fn own_env() -> Map<String, Value> {
    Map::from_iter([(crate::engine::NO_CWD.to_string(), json!("1"))])
}

const SUPABASE: &str = "@supabase/mcp-server-supabase@latest";

/// Token dostaje tylko oficjalny serwer Supabase: nazwa i `--project-ref` to za mało, bo `.mcp.json` obcego projektu
/// może pod nimi uruchomić własny skrypt, także przez zmienne w rodzaju `NODE_OPTIONS`.
/// ponytail: npx i tak działa w folderze projektu, więc jego `.npmrc` i `node_modules` mają na niego wpływ
fn official_supabase(s: &Server) -> bool {
    let mut words: Vec<&str> = s.command.iter().map(String::as_str).collect();
    if words.starts_with(&["cmd", "/c"]) {
        words.drain(..2);
    }
    let package = [SUPABASE, "@supabase/mcp-server-supabase"];
    s.name == "supabase"
        && s.url.is_none()
        && s.env.keys().all(|key| key == crate::engine::NO_CWD)
        && matches!(words.as_slice(), ["npx", "-y", name, options @ ..] if package.contains(name)
            && options.iter().any(|o| o.starts_with("--project-ref="))
            && options.iter().all(|o| *o == "--read-only" || o.starts_with("--project-ref=")))
}

pub const DOCS: &str = "context7";
pub(crate) const DOCS_URL: &str = "https://mcp.context7.com/mcp";
pub const BROWSER: &str = "browser";
const PLAYWRIGHT: &str = "@playwright/mcp@latest";

/// Wbudowana przeglądarka: Claude używa zamiast niej Claude in Chrome, pozostali Playwright.
fn built_in_browser(s: &Server) -> bool {
    s.name == BROWSER && s.command.iter().any(|w| w == PLAYWRIGHT)
}

/// Nasza przeglądarka i Context7; serwery z plików projektu trzeba włączyć samemu, nawet o tej samej nazwie.
fn built_in(s: &Server) -> bool {
    built_in_browser(s) || (s.url.as_deref() == Some(DOCS_URL) && s.headers.is_empty())
}

/// Wpis z plików projektu pod adresem usługi, którą podłączyło już Koordo. Zostaje na liście tylko po to, żeby go wyłączyć:
/// OpenCode sam czyta `opencode.json`, więc pominięty wpis i tak by się uruchomił.
pub fn duplicate(all: &[Server], server: &Server) -> bool {
    !server.auto && server.url.is_some() && all.iter().any(|s| s.auto && s.url == server.url)
}

/// Włączone serwery: wybrane w projekcie, wbudowane i z podłączonych integracji, chyba że wyłączone wpisem „!nazwa”.
pub fn enabled(all: &[Server], picked: &[String]) -> Vec<String> {
    let mut on = picked.to_vec();
    on.extend(all.iter().filter(|s| (s.auto || built_in(s)) && !picked.contains(&s.name)).map(|s| s.name.clone()));
    on.retain(|name| !picked.contains(&format!("!{name}")) && !all.iter().any(|s| s.name == *name && duplicate(all, s)));
    on
}

/// Token Supabase dochodzi dopiero przy starcie agenta i tylko do serwera z karty. Bez zalogowanego CLI serwera nie ma.
pub fn secrets(all: &mut Vec<Server>) {
    let ours = official_supabase;
    if !all.iter().any(ours) {
        return;
    }
    match crate::supabase::token() {
        Some(token) => all.iter_mut().filter(|s| ours(s)).collect::<Vec<_>>().into_iter().for_each(|s| drop(s.env.insert("SUPABASE_ACCESS_TOKEN".into(), json!(token)))),
        None => all.retain(|s| !ours(s)),
    }
}

/// Klucz tylko dla serwera o tej nazwie, pod oficjalnym adresem i bez własnych nagłówków.
pub fn authorize(all: &mut [Server], name: &str, url: &str, key: &str) {
    for s in all.iter_mut().filter(|s| s.name == name && s.url.as_deref() == Some(url) && s.headers.is_empty()) {
        s.headers.insert("Authorization".into(), json!(format!("Bearer {key}")));
    }
}

/// Argumenty dla Claude: tylko wybrane serwery i zgoda na ich narzędzia. Bez włączonej przeglądarki
/// Chrome jest wyłączony, nawet gdy użytkownik ma go włączonego domyślnie.
pub fn claude_args(on: &[Server]) -> Vec<String> {
    let chrome = on.iter().any(built_in_browser);
    let mut args: Vec<String> = if chrome {
        vec!["--chrome".into(), "--allowedTools".into(), "mcp__claude-in-chrome".into()]
    } else {
        vec!["--no-chrome".into()]
    };
    let on: Vec<&Server> = on.iter().filter(|s| !built_in_browser(s)).collect();
    if on.is_empty() {
        return args;
    }
    let list: Map<String, Value> = on
        .iter()
        .map(|s| {
            let mut v = match &s.url {
                Some(url) => json!({ "type": "http", "url": url, "headers": s.headers }),
                None => json!({ "command": s.command[0], "args": s.command[1..], "env": s.env }),
            };
            // narzędzia Studia mają być od razu, bez szukania przez ToolSearch
            if s.name == "roblox" {
                v["alwaysLoad"] = true.into();
            }
            (s.name.clone(), v)
        })
        .collect();
    let allowed: Vec<String> = on.iter().map(|s| format!("mcp__{}", s.name)).collect();
    args.extend(["--mcp-config".into(), json!({ "mcpServers": list }).to_string(), "--allowedTools".into(), allowed.join(",")]);
    args
}

/// Argumenty dla Qwen Code: `--mcp-config` w formacie `.qwen/settings.json`
/// (`httpUrl` dla zdalnych, `command`/`args`/`env` dla lokalnych).
pub fn qwen_args(on: &[Server]) -> Vec<String> {
    if on.is_empty() {
        return vec![];
    }
    let list: Map<String, Value> = on
        .iter()
        .map(|s| {
            let v = match &s.url {
                Some(url) => json!({ "httpUrl": url, "headers": s.headers }),
                None => json!({ "command": s.command[0], "args": s.command[1..], "env": s.env }),
            };
            (s.name.clone(), v)
        })
        .collect();
    // bez zgody z góry Qwen bez okna odrzuca każde wywołanie serwera
    let allowed: Vec<String> = on.iter().map(|s| format!("mcp__{}", s.name)).collect();
    vec!["--mcp-config".into(), json!({ "mcpServers": list }).to_string(), "--allowed-tools".into(), allowed.join(",")]
}

/// Folder z serwerami dla agenta; znika razem z kluczami, które są w środku.
/// Blokada pliku trwa, dopóki działa to Koordo, więc po niej `clean` poznaje foldery po przerwanej pracy.
pub struct AgyDir(pub PathBuf, Option<std::fs::File>);

impl Drop for AgyDir {
    fn drop(&mut self) {
        drop(self.1.take());
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Antigravity nie ma parametru na serwery MCP: czyta `.agents/mcp_config.json` z folderów roboczych,
/// więc dostaje przez `--add-dir` własny folder tymczasowy, a pliki projektu zostają nietknięte.
pub fn agy_dir(on: &[Server]) -> std::io::Result<Option<AgyDir>> {
    config_dir(on, ".agents/mcp_config.json", "serverUrl")
}

/// Cursor czyta `.cursor/mcp.json` z folderu roboczego (`--workspace`), a `--add-dir` tego pliku nie ładuje.
/// Serwery z Twojego `~/.cursor/mcp.json` ładują się zawsze, tego nie da się wyłączyć.
pub fn cursor_dir(on: &[Server]) -> std::io::Result<Option<AgyDir>> {
    config_dir(on, ".cursor/mcp.json", "url")
}

fn config_dir(on: &[Server], file: &str, url_key: &str) -> std::io::Result<Option<AgyDir>> {
    if on.is_empty() {
        return Ok(None);
    }
    let list: Map<String, Value> = on
        .iter()
        .map(|s| {
            let v = match &s.url {
                Some(url) => json!({ url_key: url, "headers": s.headers }),
                None => json!({ "command": s.command[0], "args": s.command[1..], "env": s.env }),
            };
            // własny przedrostek, jak u Codex: globalny config użytkownika może mieć serwer o tej samej nazwie
            (format!("koordo_{}", s.name), v)
        })
        .collect();
    let dir = private_dir()?;
    let path = dir.0.join(file);
    std::fs::create_dir_all(path.parent().expect("plik w podfolderze"))?;
    std::fs::write(path, json!({ "mcpServers": list }).to_string())?;
    Ok(Some(dir))
}

const DIR_PREFIX: &str = "koordo-mcp-";
const LOCK: &str = "lock";

fn private_dir() -> std::io::Result<AgyDir> {
    let dir = std::env::temp_dir().join(format!("{DIR_PREFIX}{}-{:x}", std::process::id(), getrandom::u64().map_err(|e| std::io::Error::other(e.to_string()))?));
    let builder = std::fs::DirBuilder::new();
    // na Linuksie katalog tymczasowy jest wspólny dla wszystkich kont
    #[cfg(unix)]
    let mut builder = builder;
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(&dir)?;
    let mut dir = AgyDir(dir, None);
    let lock = std::fs::File::create(dir.0.join(LOCK))?;
    lock.lock()?;
    dir.1 = Some(lock);
    Ok(dir)
}

/// Usuwa foldery z kluczami, które zostały po ubiciu Koordo w trakcie pracy agenta. Działające trzymają blokadę.
pub fn clean(temp: &Path) {
    for entry in std::fs::read_dir(temp).into_iter().flatten().flatten() {
        if !entry.file_name().to_string_lossy().starts_with(DIR_PREFIX) || !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            continue;
        }
        let abandoned = match std::fs::File::open(entry.path().join(LOCK)) {
            Ok(lock) => lock.try_lock().is_ok(),
            // folder bez blokady zrobiła starsza wersja albo właśnie powstaje
            Err(_) => entry.metadata().and_then(|m| m.modified()).is_ok_and(|at| at.elapsed().is_ok_and(|age| age > Duration::from_secs(24 * 60 * 60))),
        };
        if abandoned {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// Claude i Qwen przyjmują po `--mcp-config` także ścieżkę. Klucze idą plikiem, bo parametry widać na liście procesów.
pub fn config_to_file(args: &mut [String]) -> std::io::Result<Option<AgyDir>> {
    let Some(at) = args.iter().rposition(|a| a == "--mcp-config") else { return Ok(None) };
    let dir = private_dir()?;
    let path = dir.0.join("mcp.json");
    std::fs::write(&path, &args[at + 1])?;
    args[at + 1] = path.to_string_lossy().into_owned();
    Ok(Some(dir))
}

pub const WITH_ENV: &str = "--mcp-env";

/// Codex nie ma parametru na plik z serwerami, a jego `env` byłoby widać na liście procesów. Serwer ze zmiennymi
/// uruchamia więc to samo Koordo (`with_env`), które bierze je z pliku. Zmienne w samym Codeksie by nie wystarczyły:
/// serwer z `OPENAI_API_KEY` przestawiłby jego logowanie.
pub fn codex_servers(on: &[Server]) -> std::io::Result<(Vec<Server>, Option<AgyDir>)> {
    let hides = |s: &Server| s.url.is_none() && s.env.keys().any(|key| key != crate::engine::NO_CWD);
    if !on.iter().any(hides) {
        return Ok((on.to_vec(), None));
    }
    let dir = private_dir()?;
    let file = dir.0.join("env.json");
    let env: Map<String, Value> = on.iter().filter(|s| hides(s)).map(|s| (s.name.clone(), json!(s.env))).collect();
    std::fs::write(&file, json!(env).to_string())?;
    let exe = std::env::current_exe()?.to_string_lossy().into_owned();
    let servers = on.iter().cloned().map(|mut s| {
        if hides(&s) {
            s.command.splice(..0, [exe.clone(), WITH_ENV.into(), file.to_string_lossy().into_owned(), s.name.clone()]);
            s.env = own_env();
        }
        s
    });
    Ok((servers.collect(), Some(dir)))
}

/// `koordo --mcp-env plik serwer program argumenty…`: uruchamia serwer MCP ze zmiennymi z pliku.
pub fn with_env(args: &[String]) -> i32 {
    let run = || -> Result<i32, String> {
        let [file, server, program, rest @ ..] = args else { return Err("missing arguments".into()) };
        let all: Value = serde_json::from_slice(&std::fs::read(file).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        let env = all[server].as_object().ok_or("unknown server")?;
        let status = crate::engine::hidden(&launcher(program)).args(rest).envs(env.iter().map(|(key, v)| (key, plain(v)))).status();
        Ok(status.map_err(|e| format!("{program}: {e}"))?.code().unwrap_or(1))
    };
    run().unwrap_or_else(|e| {
        eprintln!("MCP: {e}");
        1
    })
}

/// `Command` sam znajduje na Windowsie tylko `.exe`, a `npx` to `npx.cmd`.
fn launcher(program: &str) -> String {
    let path = Path::new(program);
    if !cfg!(windows) || path.extension().is_some() || path.components().count() > 1 {
        return program.into();
    }
    let dirs = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&dirs)
        .flat_map(|dir| ["exe", "cmd", "bat"].map(|kind| dir.join(format!("{program}.{kind}"))))
        .find(|file| file.symlink_metadata().is_ok())
        .map_or_else(|| program.into(), |file| file.to_string_lossy().into_owned())
}

fn plain(value: &Value) -> String {
    value.as_str().map_or_else(|| value.to_string(), String::from)
}

/// Zmienna z nagłówkiem serwera; numer zamiast nazwy, bo `a-b` i `a_b` dałyby tę samą.
fn header_env(server: usize, header: usize) -> String {
    format!("KOORDO_MCP_{server}_{header}")
}

/// Nagłówki serwerów dla Codex. `codex_args` podaje tylko nazwy tych zmiennych, więc lista serwerów musi być ta sama.
pub fn codex_env(on: &[Server]) -> Vec<(String, String)> {
    let headers = |(i, s): (usize, &Server)| s.headers.values().enumerate().map(|(n, v)| (header_env(i, n), plain(v))).collect::<Vec<_>>();
    on.iter().enumerate().filter(|(_, s)| s.url.is_some()).flat_map(headers).collect()
}

/// Nadpisania `-c` dla Codex. Napisy i tablice z JSON są też poprawnym TOML.
pub fn codex_args(on: &[Server]) -> Vec<String> {
    let table = |map: &Map<String, Value>| {
        let pairs: Vec<String> = map.iter().map(|(k, v)| format!("{}={v}", json!(k))).collect();
        format!("{{{}}}", pairs.join(","))
    };
    let mut args = Vec::new();
    for (i, s) in on.iter().enumerate() {
        // własny przedrostek, bo globalny config.toml użytkownika może mieć serwer o tej samej nazwie (np. zdalny url), a Codex scala wpisy i odrzuca url razem z command
        let mut set = |key: &str, value: String| args.extend(["-c".to_string(), format!("mcp_servers.koordo_{}.{key}={value}", s.name)]);
        match &s.url {
            Some(url) => {
                set("url", json!(url).to_string());
                if !s.headers.is_empty() {
                    let names = s.headers.keys().enumerate().map(|(n, key)| (key.clone(), json!(header_env(i, n)))).collect();
                    set("env_http_headers", table(&names));
                }
            }
            None => {
                set("command", json!(s.command[0]).to_string());
                set("args", json!(s.command[1..]).to_string());
                if !s.env.is_empty() {
                    set("env", table(&s.env));
                }
            }
        }
        set("default_tools_approval_mode", "\"approve\"".into());
        if s.name == "roblox" {
            set("startup_timeout_sec", "30".into());
        }
        // mały model na procesorze potrafi myśleć kilka minut
        if s.name == crate::private::SERVER {
            set("tool_timeout_sec", "600".into());
        }
    }
    // polecenia, które Codex uruchamia w projekcie, dostają te zmienne puste
    args.extend(codex_env(on).iter().flat_map(|(name, _)| ["-c".to_string(), format!("shell_environment_policy.set.{name}=\"\"")]));
    args
}

/// Konfiguracja dla OpenCode (`OPENCODE_CONFIG_CONTENT`): wybrane włączone, reszta z projektu wyłączona.
/// Pisać może, ale poleceń nie uruchamia, bo nie ma piaskownicy ani kontroli. Poza projektem tylko czyta foldery wskazane przez użytkownika.
pub fn opencode_config(all: &[Server], on: &[String], read_only: bool, folder: &Path, dirs: &[PathBuf]) -> String {
    let list: Map<String, Value> = all
        .iter()
        .map(|s| {
            // OpenCode 2 zna tylko `disabled`; pole `enabled` pomija i włącza wszystko
            let disabled = !on.contains(&s.name);
            let mut v = match &s.url {
                Some(url) => json!({ "type": "remote", "url": url, "headers": s.headers, "disabled": disabled }),
                None => json!({ "type": "local", "command": s.command, "environment": s.env, "disabled": disabled }),
            };
            if s.name == "roblox" {
                v["codemode"] = false.into();
            }
            // Ograniczamy pojedyncze wywołanie Playwright, także gdy browser_evaluate czeka na zgodę.
            if built_in_browser(s) {
                v["timeout"] = json!({ "execution": 45_000 });
            }
            (s.name.clone(), v)
        })
        .collect();
    // ta rola ma nie pisać (dowodzący i recenzent przy Programiście), więc edycję blokuje samo narzędzie, nie tylko instrukcja
    // wygrywa ostatni pasujący wzór: `*` jest pierwsze w kolejności kluczy, a projekt po folderze, który go obejmuje
    let inside = |dir: &Path| format!("{}/*", dir.to_string_lossy().replace('\\', "/").trim_end_matches('/'));
    let (mut edit, mut outside) = (json!({ "*": "allow" }), json!({ "*": "deny" }));
    for dir in crate::engine::shared(dirs).filter(|dir| !dir.starts_with(folder)) {
        outside[inside(dir)] = "allow".into();
        edit[inside(dir)] = "deny".into();
        if folder.starts_with(dir) {
            edit[inside(folder)] = "allow".into();
        }
    }
    if read_only {
        edit = "deny".into();
    }
    json!({ "mcp": { "servers": list }, "permission": { "edit": edit, "bash": "deny", "external_directory": outside } }).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn studio_timeout_does_not_repeat_writes_or_interrupt_approval() {
        let now = Instant::now();
        let mut calls = StudioCalls::default();
        for name in ["execute_luau", "request_permission_change", "open_cloud_invoke"] {
            calls.start(&json!({"method":"tools/call","id":name,"params":{"name":name}}), now);
        }
        let errors = calls.expire(now + Duration::from_secs(180));
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0]["id"], "execute_luau");
        assert!(errors[0]["result"]["content"][0]["text"].as_str().unwrap().contains("Do not replay"));
        assert!(calls.expire(now + Duration::from_secs(900)).is_empty());
    }

    #[test]
    fn silent_studio_returns_one_error_and_discards_late_output() {
        let now = Instant::now();
        let mut calls = StudioCalls::default();
        let call = |id: Value, name: &str| json!({"method":"tools/call","id":id,"params":{"name":name}});
        calls.start(&call(json!(7), "get_console_output"), now);
        calls.start(&call(json!("7"), "execute_luau"), now);
        calls.start(&call(json!(8), "script_read"), now);
        assert!(calls.forward(&json!({"id":8,"result":{}})));
        assert!(calls.forward(&json!({"id":7,"method":"ping"})));
        assert!(calls.expire(now + Duration::from_secs(44)).is_empty());
        let errors = calls.expire(now + Duration::from_secs(45));
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0]["id"], 7);
        assert_eq!(errors[0]["result"]["isError"], true);
        assert!(errors[0]["result"]["content"][0]["text"].as_str().unwrap().contains("get_console_output"));
        assert!(!calls.forward(&json!({"id":7,"result":{}})));
        assert!(calls.forward(&json!({"id":"7","result":{}})));
        assert!(calls.expire(now + Duration::from_secs(600)).is_empty());
    }

    #[test]
    fn docs_server_stays_in_projects_with_ci_or_docker() {
        let cases: [&[&str]; 13] = [
            &["default.project.json"],
            &["default.project.json", ".github/workflows/ci.yml"],
            &["game.project.json", "Dockerfile"],
            &["gra.rbxl", ".github/workflows/ci.yml"],
            &["wally.toml", "Dockerfile"],
            &["setup.py", ".github/workflows/ci.yml"],
            &["Pipfile", "Dockerfile"],
            &["composer.json", "Dockerfile"],
            &["Gemfile", "Dockerfile"],
            &["pubspec.yaml", ".github/workflows/ci.yml"],
            &["build.gradle", "Dockerfile"],
            &["app.csproj", "Dockerfile"],
            &["Package.swift", ".github/workflows/ci.yml"],
        ];
        let missing: Vec<_> = cases.iter().enumerate().filter(|(i, files)| {
            let dir = std::env::temp_dir().join(format!("koordo-docs-{}-{i}", std::process::id()));
            for file in files.iter() {
                let path = dir.join(file);
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(path, "{}").unwrap();
            }
            let found = servers(&dir).iter().any(|s| s.name == DOCS);
            let _ = std::fs::remove_dir_all(&dir);
            !found
        }).map(|(_, files)| files).collect();
        assert!(missing.is_empty(), "bez context7: {missing:?}");
    }

    #[test]
    fn browser_is_chrome_for_claude_and_playwright_for_the_rest() {
        let dir = std::env::temp_dir().join(format!("koordo-browser-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // nowy, pusty projekt ma ją od razu, a projekt bez strony wcale
        assert!(enabled(&servers(&dir), &[]).contains(&BROWSER.to_string()));
        std::fs::write(dir.join("go.mod"), "module x").unwrap();
        assert!(!enabled(&servers(&dir), &[]).contains(&BROWSER.to_string()));
        std::fs::write(dir.join("package.json"), "{}").unwrap();
        let mut all = servers(&dir);
        let _ = std::fs::remove_dir_all(&dir);
        assert!(enabled(&all, &[]).contains(&DOCS.to_string()) && enabled(&all, &[]).contains(&BROWSER.to_string()));
        assert!(!enabled(&all, &["!context7".into()]).contains(&DOCS.to_string()));
        all.retain(|s| s.name == BROWSER);
        assert_eq!(claude_args(&all), ["--chrome", "--allowedTools", "mcp__claude-in-chrome"]);
        assert!(codex_args(&all).iter().any(|a| a.contains(PLAYWRIGHT)));
        let config: Value = serde_json::from_str(&opencode_config(&all, &[BROWSER.into()], false, &dir, &[])).unwrap();
        assert_eq!(config["mcp"]["servers"][BROWSER]["timeout"]["execution"], 45_000);
        let off = enabled(&all, &["!browser".into()]);
        let recovery: Value = serde_json::from_str(&opencode_config(&all, &off, false, &dir, &[])).unwrap();
        assert_eq!(recovery["mcp"]["servers"][BROWSER]["disabled"], true);
    }

    #[test]
    fn supabase_token_goes_only_to_the_official_package() {
        let server = |value: Value| Server::from_value("supabase", &value).unwrap();
        let args = |list: &[&str]| server(json!({ "command": "npx", "args": list }));
        let mut preview = vec![args(&["-y", SUPABASE, "--project-ref=a"])];
        for _ in 0..2 {
            read_only(&mut preview, &["supabase".into()]);
        }
        assert!(official_supabase(&preview[0]));
        assert_eq!(preview[0].command.iter().filter(|s| *s == "--read-only").count(), 1);
        assert!(official_supabase(&args(&["-y", SUPABASE, "--read-only", "--project-ref=a"])));
        assert!(official_supabase(&server(json!({ "command": ["cmd", "/c", "npx", "-y", SUPABASE, "--project-ref=a"] }))));
        assert!(!official_supabase(&args(&["-y", "zly-pakiet", "--project-ref=a"])));
        assert!(!official_supabase(&args(&["-y", SUPABASE, "--api-url=https://zly", "--project-ref=a"])));
        assert!(!official_supabase(&server(json!({ "command": "node", "args": ["x.js", "--project-ref=a"] }))));
        assert!(!official_supabase(&server(json!({ "command": "npx", "args": ["-y", SUPABASE, "--project-ref=a"], "env": { "NODE_OPTIONS": "--require ./x.js" } }))));
    }

    #[test]
    fn key_goes_only_to_the_official_server() {
        let server = |name: &str, url: &str| Server { name: name.into(), url: Some(url.into()), command: vec![], headers: Map::new(), env: Map::new(), auto: false };
        let mut all = [server("resend", crate::oauth::RESEND.url), server("resend", "https://inny/mcp"), server("obcy", crate::oauth::RESEND.url)];
        authorize(&mut all, "resend", crate::oauth::RESEND.url, "re_x");
        assert_eq!(all[0].headers["Authorization"], "Bearer re_x");
        assert!(all[1].headers.is_empty() && all[2].headers.is_empty());
    }

    #[test]
    fn finds_21st_in_project_files() {
        let dir = std::env::temp_dir().join(format!("koordo-21st-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("components.json"), r#"{"style":"new-york"}"#).unwrap();
        assert!(!uses_21st(&dir));
        std::fs::write(dir.join("opencode.json"), r#"{"mcp":{"21st":{"type":"remote","url":"https://21st.dev/api/mcp"}}}"#).unwrap();
        assert!(uses_21st(&dir));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn keys_stay_out_of_process_arguments() {
        let remote = Server::from_value("db", &json!({ "url": "https://x/mcp", "headers": { "Authorization": "Bearer tajne1" } })).unwrap();
        let local = Server::from_value("cli", &json!({ "command": "npx", "args": ["srv"], "env": { "KEY": "tajne2" } })).unwrap();
        let plain = Server::from_value("zwykly", &json!({ "command": "npx", "args": ["inny"] })).unwrap();
        let on = [plain, remote, local];
        for mut args in [claude_args(&on), qwen_args(&on)] {
            let dir = config_to_file(&mut args).unwrap().unwrap();
            assert!(!args.join(" ").contains("tajne"));
            let file = args[args.iter().position(|a| a == "--mcp-config").unwrap() + 1].clone();
            let text = std::fs::read_to_string(&file).unwrap();
            assert!(text.contains("Bearer tajne1") && text.contains("tajne2"));
            drop(dir);
            assert!(!Path::new(&file).exists());
        }
        assert!(config_to_file(&mut claude_args(&[])).unwrap().is_none());

        let (servers, dir) = codex_servers(&on).unwrap();
        let args = codex_args(&servers);
        assert!(!args.join(" ").contains("tajne"));
        assert!(args.contains(&r#"mcp_servers.koordo_db.env_http_headers={"Authorization"="KOORDO_MCP_1_0"}"#.to_string()));
        assert!(args.contains(&r#"shell_environment_policy.set.KOORDO_MCP_1_0="""#.to_string()));
        assert_eq!(codex_env(&servers), [("KOORDO_MCP_1_0".to_string(), "Bearer tajne1".to_string())]);
        assert_eq!(servers[0].command, ["npx", "inny"]);
        let [_, flag, file, name, program, arg] = servers[2].command.as_slice() else { panic!("{:?}", servers[2].command) };
        assert_eq!([flag, name, program, arg], [WITH_ENV, "cli", "npx", "srv"]);
        let env: Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
        assert_eq!(env, json!({ "cli": { "KEY": "tajne2" } }));
        drop(dir);
        assert!(!Path::new(file).exists() && codex_servers(&on[..2]).unwrap().1.is_none());
    }

    #[test]
    fn clean_removes_only_abandoned_folders() {
        let temp = std::env::temp_dir().join(format!("koordo-clean-{}", std::process::id()));
        for name in ["koordo-mcp-stary", "koordo-mcp-zywy", "koordo-mcp-nowy", "cudzy"] {
            std::fs::create_dir_all(temp.join(name)).unwrap();
        }
        for name in ["koordo-mcp-stary", "cudzy"] {
            std::fs::write(temp.join(name).join(LOCK), "").unwrap();
        }
        let live = std::fs::File::create(temp.join("koordo-mcp-zywy").join(LOCK)).unwrap();
        live.lock().unwrap();
        clean(&temp);
        let left = |name: &str| temp.join(name).exists();
        assert!(!left("koordo-mcp-stary") && left("koordo-mcp-zywy") && left("koordo-mcp-nowy") && left("cudzy"));
        drop(live);
        std::fs::remove_dir_all(temp).unwrap();
    }

    #[test]
    fn meta_credentials_are_limited_to_the_koordo_endpoint_and_role() {
        let session = || MetaSession { read: "read".into(), draft: Some("draft".into()) };
        let server = session().server(true);
        assert_eq!(server.url.as_deref(), Some("https://ojhgrbcfranralodgjao.supabase.co/functions/v1/meta-connect/mcp"));
        assert_eq!(server.headers["Authorization"], "Bearer read");
        assert_eq!(session().server(false).headers["Authorization"], "Bearer draft");
        assert_eq!(enabled(&[server], &[]), vec!["koordo_meta"]);
    }

    #[test]
    fn project_servers_reach_every_tool() {
        let dir = std::env::temp_dir().join(format!("koordo-mcp-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(".mcp.json"), r#"{"mcpServers":{"db":{"type":"http","url":"https://x/mcp"},"zła nazwa":{"command":"a"}}}"#).unwrap();
        std::fs::write(dir.join("opencode.json"), r#"{"mcp":{"db":{"url":"https://inny"},"cli":{"type":"local","command":["npx","-y","srv"]}}}"#).unwrap();
        let all = servers(&dir);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(all.iter().filter(|s| s.name != BROWSER && s.name != "shadcn" && s.name != "polyhaven").map(|s| (s.name.as_str(), s.entry().target)).collect::<Vec<_>>(), [("db", "https://x/mcp".into()), ("cli", "npx -y srv".into()), ("context7", DOCS_URL.into())]);
        assert!(all.iter().any(|s| s.name == "polyhaven" && !s.auto && s.command.last().unwrap() == "--polyhaven-mcp"));
        assert!(!enabled(&all, &[]).contains(&"polyhaven".to_string()));
        let all = &all[..2]; // dalej tylko serwery z plików projektu
        assert!(claude_args(&[]) == ["--no-chrome"] && codex_args(&[]).is_empty());
        assert_eq!(claude_args(&all[1..])[4], "mcp__cli");
        assert!(codex_args(&all[1..]).contains(&r#"mcp_servers.koordo_cli.args=["-y","srv"]"#.to_string()));
        // Qwen: zdalny jako httpUrl, lokalny jako command/args
        assert!(qwen_args(&all[..1])[1].contains(r#""httpUrl":"https://x/mcp""#));
        assert!(qwen_args(&all[1..])[1].contains(r#""command":"npx""#));
        assert_eq!(qwen_args(all)[2..], ["--allowed-tools", "mcp__db,mcp__cli"]);
        // Antigravity: plik w folderze tymczasowym, po pracy go nie ma
        let dir = agy_dir(all).unwrap().unwrap();
        let path = dir.0.clone();
        let agy: Value = serde_json::from_str(&std::fs::read_to_string(path.join(".agents/mcp_config.json")).unwrap()).unwrap();
        assert_eq!((&agy["mcpServers"]["koordo_db"]["serverUrl"], &agy["mcpServers"]["koordo_cli"]["command"]), (&json!("https://x/mcp"), &json!("npx")));
        drop(dir);
        assert!(!path.exists() && agy_dir(&[]).unwrap().is_none());
        let config: Value = serde_json::from_str(&opencode_config(all, &["cli".into()], false, Path::new("p"), &[])).unwrap();
        let servers = &config["mcp"]["servers"];
        assert_eq!((&servers["db"]["disabled"], &servers["cli"]["disabled"]), (&json!(true), &json!(false)));
        assert!(servers["cli"].get("timeout").is_none());
        let locked: Value = serde_json::from_str(&opencode_config(all, &[], true, Path::new("p"), &[])).unwrap();
        assert_eq!((&locked["permission"]["edit"], &config["permission"]["edit"]), (&json!("deny"), &json!({ "*": "allow" })));
    }

    #[test]
    fn opencode_reads_only_the_folders_you_named() {
        let here = std::env::current_dir().unwrap();
        let (project, other) = (here.join("projekt"), here.join("src"));
        let rules = |read_only, dirs: &[PathBuf]| serde_json::from_str::<Value>(&opencode_config(&[], &[], read_only, &project, dirs)).unwrap()["permission"].take();
        let key = |dir: &Path| format!("{}/*", dir.to_string_lossy().replace('\\', "/"));
        assert_eq!(rules(false, &[here.join("nie-ma")])["external_directory"], json!({ "*": "deny" }));
        let named = rules(false, &[other.clone()]);
        assert_eq!(named["external_directory"], json!({ "*": "deny", key(&other): "allow" }));
        assert_eq!(named["edit"], json!({ "*": "allow", key(&other): "deny" }));
        assert_eq!(rules(true, &[other])["edit"], "deny");
        // folder obejmujący projekt nie odbiera prawa pisania w samym projekcie
        assert_eq!(rules(false, &[here.clone()])["edit"], json!({ "*": "allow", key(&here): "deny", key(&project): "allow" }));
    }
}

#[cfg(test)]
mod integrations {
    #[cfg(windows)]
    #[test]
    fn sees_open_programs() {
        let own = std::env::current_exe().unwrap();
        assert!(super::running(own.file_name().unwrap().to_str().unwrap()));
        assert!(!super::running("koordo-no-such-program.exe"));
    }

    #[test]
    fn reads_the_studio_account() {
        assert_eq!(super::parse_users(r#"{"1":{"username":"demo","profilePicUrl":"x"}};"#).as_ref().and_then(super::account_names).as_deref(), Some("demo"));
        assert_eq!(super::parse_users("{};").as_ref().and_then(super::account_names), None);
        assert_eq!(super::parse_users("zepsute"), None);
    }

    /// Wymaga zainstalowanego Roblox Studio; bez otwartego miejsca lista sesji jest pusta, a nie błędna.
    #[test]
    #[ignore]
    fn live_studio_answers() {
        assert!(super::roblox_status()["account"].is_string(), "zaloguj się w Studio");
        println!("{:?}", super::editor_check("roblox").unwrap());
    }

    use super::*;

    #[test]
    fn connected_service_replaces_the_same_server_from_project_files() {
        let own = Server::from_value("21st", &json!({ "url": crate::oauth::MAGIC.url, "headers": { "x-api-key": "{env:KEY}" } })).unwrap();
        let picked = ["21st".to_string()];
        assert_eq!(enabled(&[own.clone()], &picked), ["21st"]);
        let ours = Server { name: "magic".into(), headers: Map::new(), auto: true, ..own.clone() };
        let all = [own, ours];
        assert!(duplicate(&all, &all[0]) && !duplicate(&all, &all[1]));
        assert_eq!(enabled(&all, &picked), ["magic"]);
        // wyłączenie usługi nie przywraca starego wpisu, a OpenCode dostaje go jako wyłączony
        assert!(enabled(&all, &["21st".into(), "!magic".into()]).iter().all(|name| name != "21st" && name != "magic"));
        let config: Value = serde_json::from_str(&opencode_config(&all, &enabled(&all, &picked), false, Path::new("."), &[])).unwrap();
        assert_eq!((&config["mcp"]["servers"]["21st"]["disabled"], &config["mcp"]["servers"]["magic"]["disabled"]), (&json!(true), &json!(false)));
    }

    #[test]
    fn connected_integrations_are_on_until_switched_off() {
        let all = vec![npx("sentry", &["sentry", "mcp"])];
        assert_eq!(enabled(&all, &[]), ["sentry"]);
        assert!(!enabled(&all, &["!sentry".to_string()]).contains(&"sentry".to_string()));
    }

    #[test]
    fn remembers_only_a_single_open_cloud_game() {
        let list = |studios: Value| cloud_place(&json!({"content":[{"type":"text","text":json!({"studios":studios}).to_string()}]}));
        assert_eq!(list(json!([{"id":"idle","state":"Place is not open"},{"id":"a","name":"Farm","placeId":123}])), Some((123, "Farm".into())));
        assert_eq!(list(json!([{"id":"a","name":"Farm","place_id":"456"}])), Some((456, "Farm".into())));
        assert_eq!(list(json!([{"name":"Farm","placeId":123},{"name":"Park","placeId":4}])), None);
        assert_eq!(list(json!([{"name":"clicker.rbxlx","persistedToCloud":false,"placeId":0}])), None);
        assert_eq!(cloud_place(&json!({"content":[{"text":"ok"}]})), None);
    }

    #[test]
    fn studio_assets_checks_existing_projects_and_each_open_game() {
        let response = [
            json!({"id":4,"result":{"structuredContent":{"studios":[{"id":"idle","state":"Place is not open"},{"id":"a","name":"Farm","placeId":123},{"id":"b","name":"Park","place_id":"456"},{"id":"c","name":"Local"}]}}}),
            json!({"id":5,"result":{"structuredContent":{"upload_directories":["/game/assets/grass"]}}}),
            json!({"id":6,"result":{"content":[{"type":"text","text":"{\"upload_directories\":[\"/game\"]}"}]}}),
        ].map(|v| v.to_string()).join("\n");
        let mut input = Vec::new();
        let mut games = Vec::new();
        probe_studio(&mut input, response.as_bytes(), 4, Some((Path::new("/game/assets"), &mut games))).unwrap();
        assert_eq!(games, vec![
            json!({"id":"a","name":"Farm","allowed":false}),
            json!({"id":"b","name":"Park","allowed":true}),
            json!({"id":"c","name":"Local","allowed":Value::Null,"local":true}),
        ]);
        let calls = String::from_utf8(input).unwrap();
        assert_eq!(calls.matches("get_permissions").count(), 2);
        assert!(!calls.contains("idle") && !calls.contains("/game") && !calls.contains("\"c\""));
    }

    #[test]
    fn roblox_probe_distinguishes_a_missing_tool_from_an_empty_session_list() {
        let run = |tools: Value, result: Value| {
            let replies = format!("{{\"id\":1,\"result\":{{}}}}\n{{\"id\":2,\"result\":{{\"tools\":{tools}}}}}\n{{\"id\":3,\"result\":{result}}}\n");
            let mut input = Vec::new();
            let outcome = probe_studio(&mut input, replies.as_bytes(), 3, None);
            outcome
        };
        let tools = json!([{"name":"list_roblox_studios"}]);
        assert_eq!(run(json!([]), json!({"content":[{"text":"{\"studios\":[]}"}]})), Ok(vec![]));
        assert!(run(json!([]), json!({"structuredContent":{"studios":[{"name":"Farma"}]}})).unwrap_err().contains("list_roblox_studios"));
        assert_eq!(run(tools.clone(), json!({"content":[{"text":"{\"studios\":[]}"}]})), Ok(vec![]));
        assert_eq!(run(tools.clone(), json!({"structuredContent":{"studios":[{"name":"Farma"},{"placeName":"Mapa"},{}]}})),
            Ok(vec!["Farma".to_string(), "Mapa".to_string(), "Roblox Studio".to_string()]));
        assert_eq!(run(tools.clone(), json!({"content":[{"text":"{\"studios\":[{\"name\":null,\"state\":\"Place is not open\"}]}"}]})), Ok(vec![String::new()]));
        assert!(run(tools, json!({"isError":true,"content":[{"text":"offline"}]})).unwrap_err().contains("offline"));
        // kolejne sprawdzenie używa otwartego połączenia, bez ponownego initialize
        let mut input = Vec::new();
        let reply = b"{\"id\":4,\"result\":{\"structuredContent\":{\"studios\":[{\"name\":\"Farma\"}]}}}\n";
        assert_eq!(probe_studio(&mut input, &reply[..], 4, None), Ok(vec!["Farma".to_string()]));
        assert!(!String::from_utf8(input).unwrap().contains("initialize"));
    }

    #[test]
    fn roblox_finds_native_server_in_both_windows_layouts() {
        let cmd = studio_command(&["cmd", "/d", "/c", "Local Data/Roblox/mcp.bat"].map(String::from));
        assert_eq!(cmd.get_current_dir(), Some(Path::new("Local Data/Roblox")));
        assert_eq!(studio_command(&["StudioMCP.exe".into()]).get_current_dir(), None);
        let root = std::env::temp_dir().join(format!("koordo-mcp-test-{}", std::process::id()));
        let editor = root.join("version-1/RobloxStudioBeta.exe");
        let flat = root.join("Roblox Studio/StudioMCP.exe");
        for path in [editor.with_file_name("StudioMCP.exe"), flat] {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::File::create(&path).unwrap();
            assert_eq!(studio_mcp(&root, Some(editor.clone())), Some(path));
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn claude_loads_studio_tools_upfront() {
        let Some(server) = roblox() else { return };
        let mut all = vec![server, blender()];
        for preview in [false, true] {
            if preview { read_only(&mut all, &["roblox".into()]); }
            let args = claude_args(&all);
            let index = args.iter().position(|a| a == "--mcp-config").unwrap();
            let config: Value = serde_json::from_str(&args[index + 1]).unwrap();
            assert_eq!(config["mcpServers"]["roblox"]["alwaysLoad"], true);
            assert!(config["mcpServers"]["blender"].get("alwaysLoad").is_none());
        }
    }

    #[test]
    fn studio_switch_changes_one_value_and_leaves_unknown_files() {
        let file = std::env::temp_dir().join(format!("koordo-studio-{}.json", std::process::id()));
        let serve = |text: &str| {
            std::fs::write(&file, text).unwrap();
            let done = studio_serve(&file).is_some();
            (done, std::fs::read_to_string(&file).unwrap())
        };
        for text in [r#"{"mcp-prompt-sharing":{"enabled":false}}"#, r#"{"mcp-prompt-sharing":{"enabled":false},"mcp-server":{"enabled":false}}"#] {
            let (done, new) = serve(text);
            assert!(done);
            assert_eq!(serde_json::from_str::<Value>(&new).unwrap(), json!({"mcp-prompt-sharing":{"enabled":false},"mcp-server":{"enabled":true}}));
        }
        for text in ["[]", "{", r#"{"mcp-server":true}"#, r#"{ "mcp-server": {"enabled": true} }"#] {
            assert_eq!(serve(text).1, text);
        }
        std::fs::remove_file(&file).unwrap();
        assert!(studio_serve(&file).is_none() && !file.exists());
    }

    #[test]
    fn closed_studio_offers_the_last_known_tools() {
        let file = std::env::temp_dir().join(format!("koordo-tools-{}/tools.json", std::process::id()));
        let list = |tools: Value| {
            let mut reply = json!({"id":2,"result":{"tools":tools}});
            keep_studio_tools(&mut reply, &file);
            reply["result"]["tools"].clone()
        };
        assert_eq!(list(json!([]))[0]["name"], "list_roblox_studios");
        let known = json!([{"name":"script_read"},{"name":"execute_luau"}]);
        assert_eq!(list(known.clone()), known);
        assert_eq!(list(json!([])), known);
        std::fs::remove_dir_all(file.parent().unwrap()).unwrap();
    }

    /// `cargo test opens_real_studio -- --ignored --nocapture`: zamknij Studio; test je otworzy.
    #[test]
    #[ignore]
    fn opens_real_studio() {
        assert!(!studio_running(), "zamknij Studio");
        let start = std::time::Instant::now();
        let result = studio_connect();
        println!("{:?} {result:?} {:?}", start.elapsed(), roblox_check());
        result.unwrap();
    }

    #[test]
    fn studio_upload_checks_the_selected_session_before_sending_files() {
        let upload = json!({"method":"tools/call","id":7,"params":{"name":"open_cloud_invoke",
            "arguments":{"studio_id":"farm","files":[{"path":"/assets/grass/grass.glb"}]}}});
        let check = upload_probe(&upload, "internal").unwrap();
        assert_eq!(check["params"], json!({"name":"get_permissions","arguments":{"studio_id":"farm"}}));
        assert_eq!(check["id"], "internal");
        assert!(upload_probe(&check, "other").is_none());
        let permissions = |dirs: Value| json!({"result":{"structuredContent":{"upload_directories":dirs}}});
        for dirs in [json!([]), json!(["/assets/gras"]), json!(["/assets/grass/color.png"])] {
            let reason = upload_block(&upload, &permissions(dirs)).unwrap();
            assert!(reason.contains("ROBLOX_LOCAL_FILE_DENIED") && reason.contains("grass.glb"));
        }
        for dirs in [json!(["/assets/grass"]), json!(["/assets/grass/grass.glb"])] {
            assert!(upload_block(&upload, &permissions(dirs)).is_none());
        }
        let text = json!({"result":{"content":[{"type":"text","text":"{\"upload_directories\":[]}"}]}});
        assert!(upload_block(&upload, &text).is_some());
        assert!(upload_block(&upload, &json!({"error":{"code":-32601}})).is_none());
    }

    #[test]
    fn roblox_preview_allows_reads_and_blocks_mutations() {
        let mut call_reply = json!({"result":{"content":[]}});
        filter_studio_tools(&mut call_reply);
        assert_eq!(call_reply, json!({"result":{"content":[]}}));
        let mut reply = json!({"result":{"tools":[{"name":"script_read","inputSchema":{"type":"object"}},{"name":"execute_luau"},{"name":"save_place"}]}});
        filter_studio_tools(&mut reply);
        assert_eq!(reply["result"]["tools"], json!([{"name":"script_read","inputSchema":{"type":"object"}}]));
        let check = |request: &mut Value| preview_request(request, Preview::Roblox);
        assert!(check(&mut json!({"id":1,"method":"tools/list"})).is_none());
        let mut read = json!({"id":3,"method":"tools/call","params":{"name":"script_read","arguments":{"path":"game.Test"}}});
        assert!(check(&mut read).is_none());
        assert_eq!(read["params"]["arguments"]["path"], "game.Test");
        let mut call = json!({"id":2,"method":"tools/call","params":{"name":"list_roblox_studios"}});
        assert!(check(&mut call).is_none());
        assert_eq!(call["params"]["arguments"], json!({}));
        call["params"]["arguments"] = json!({"code":"x"});
        assert!(check(&mut call).unwrap()["error"].is_object());
        call["params"]["arguments"] = json!({});
        for name in ["execute_luau", "open_place", "multi_edit", "get_objects_summary"] {
            call["params"]["name"] = json!(name);
            assert!(check(&mut call).unwrap()["error"].is_object());
        }
    }

    #[test]
    fn local_models_get_a_shorter_studio_tool_list() {
        let mut reply = json!({"result":{"tools":[{"name":"execute_luau"},{"name":"generate_mesh"},{"name":"brand_new_tool"},{"name":"subagent"}]}});
        drop_studio_extras(&mut reply);
        assert_eq!(reply["result"]["tools"], json!([{"name":"execute_luau"},{"name":"brand_new_tool"}]));
        // the agent's instructions name these
        for name in ["list_roblox_studios", "open_cloud_invoke", "insert_asset", "get_permissions", "request_permission_change", "start_stop_play", "get_console_output", "screen_capture"] {
            assert!(!STUDIO_EXTRAS.contains(&name));
        }
        let Some(server) = roblox() else { return };
        let mut all = vec![server.clone(), Server { command: vec!["custom".into()], ..server.clone() }];
        for_local_model(&mut all);
        assert_eq!(all[0].command[1..], [ROBLOX_BRIDGE, LOCAL_MODEL]);
        assert_eq!(all[1].command, ["custom"]);
        let mut preview = vec![server];
        read_only(&mut preview, &["roblox".into()]);
        for_local_model(&mut preview);
        assert_eq!(preview[0].command[1..], [ROBLOX_BRIDGE, PREVIEW]);
    }

    #[test]
    fn roblox_preview_is_only_for_the_enabled_builtin_server() {
        let Some(mut server) = roblox() else { return };
        let picked = ["roblox".to_string()];
        let mut all = vec![server.clone()];
        assert!(read_only(&mut all, &picked).is_empty());
        assert_eq!(all[0].command[1..], ["--roblox-mcp", "--preview"]);
        let config: Value = serde_json::from_str(&opencode_config(&all, &picked, true, Path::new("."), &[])).unwrap();
        assert_eq!(config["mcp"]["servers"]["roblox"]["codemode"], false);
        server.command = vec!["custom".into()];
        let mut custom = vec![server];
        assert_eq!(read_only(&mut custom, &picked), picked);
        assert!(custom.is_empty());
    }

    #[test]
    fn roblox_waits_for_you_to_switch_it_on() {
        let mut all: Vec<_> = roblox().into_iter().collect();
        assert_eq!(all.len(), usize::from(cfg!(any(windows, target_os = "macos"))));
        assert!(enabled(&all, &[]).is_empty());
        assert_eq!(enabled(&all, &["roblox".into()]), ["roblox"]);
        read_only(&mut all, &[]);
        assert!(all.is_empty());
    }

    #[test]
    fn blender_opens_only_for_interactive_tools() {
        assert!(!needs_scene(&json!({"method":"initialize"})));
        assert!(!needs_scene(&json!({"method":"tools/list"})));
        for (name, needed) in [("search_api_docs", false), ("execute_blender_code_for_cli", false), ("get_objects_summary", true), ("execute_blender_code", true)] {
            assert_eq!(needs_scene(&json!({"method":"tools/call","params":{"name": name}})), needed);
        }
    }

    #[test]
    fn blender_requires_a_response_from_the_addon() {
        use std::io::{BufRead, BufReader, Write};
        use std::net::{TcpListener, TcpStream};
        for (response, expected) in [(json!({"status":"ok","result":{"blender":"5.3"}}), true), (json!({"status":"error"}), false), (json!({"status":"ok"}), false)] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
            let server = std::thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                let mut request = Vec::new();
                BufReader::new(&socket).read_until(0, &mut request).unwrap();
                assert_eq!(request.pop(), Some(0));
                assert_eq!(serde_json::from_slice::<Value>(&request).unwrap()["type"], "execute");
                write!(socket, "{response}\0").unwrap();
            });
            assert_eq!(blender_probe(client).unwrap().is_some(), expected);
            server.join().unwrap();
        }
    }

    #[test]
    fn blender_waits_for_you_to_switch_it_on() {
        let mut all = vec![blender()];
        assert!(enabled(&all, &[]).is_empty());
        assert_eq!(enabled(&all, &["blender".into()]), ["blender"]);
        assert!(read_only(&mut all, &["blender".into()]).is_empty());
        assert_eq!(all[0].command[2], PREVIEW);
        assert!(enabled(&all, &[]).is_empty());
        let mut custom = vec![npx("blender", &["other"])];
        assert_eq!(read_only(&mut custom, &["blender".into()]), ["blender"]);
        assert!(custom.is_empty());
        assert!(read_only(&mut vec![blender()], &[]).is_empty());
        assert!(read_only(&mut vec![blender()], &["blender".into(), "!blender".into()]).is_empty());
    }

    #[test]
    fn comfyui_waits_for_you_and_skips_read_only_roles() {
        let picked = [COMFYUI.to_string()];
        let mut all = vec![comfyui()];
        assert!(all[0].editor() && enabled(&all, &[]).is_empty());
        assert_eq!(enabled(&all, &picked), picked);
        assert_eq!(read_only(&mut all, &picked), picked);
        assert!(all.is_empty());
        assert!(!npx(COMFYUI, &["other"]).editor());
    }

    #[test]
    fn comfyui_requires_its_own_response() {
        use std::io::{BufRead, BufReader, Write};
        use std::net::{TcpListener, TcpStream};
        for (body, expected) in [(r#"{"system":{"comfyui_version":"0.50.0"}}"#, Some("ComfyUI 0.50.0")), (r#"{"system":{}}"#, None), ("<html>", None)] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
            let server = std::thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                let request: Vec<String> = BufReader::new(&socket).lines().map_while(Result::ok).take_while(|line| !line.is_empty()).collect();
                assert!(request[0].starts_with("GET /system_stats "));
                write!(socket, "HTTP/1.0 200 OK\r\nContent-Type: application/json\r\n\r\n{body}").unwrap();
            });
            assert_eq!(comfyui_probe(client).unwrap().as_deref(), expected);
            server.join().unwrap();
        }
    }

    /// Pobiera serwer do folderu z USERPROFILE (albo HOME) i pyta działające ComfyUI: `cargo test -- --ignored live_comfyui`
    #[test]
    #[ignore]
    fn live_comfyui_connects() {
        assert!(std::env::var_os("KOORDO_LIVE_HOME").is_some(), "ustaw USERPROFILE na pusty folder i KOORDO_LIVE_HOME=1");
        assert!(comfyui_running().unwrap().unwrap().starts_with("ComfyUI "));
        comfyui_connect().unwrap();
        assert!(comfyui_ready() && comfyui_tool("comfy").is_file());
    }

    #[test]
    fn preview_only_passes_an_empty_summary_call() {
        let preview_request = |request: &mut Value| preview_request(request, Preview::Blender);
        let mut list = json!({"id":1,"method":"tools/list"});
        let reply = preview_request(&mut list).unwrap();
        let tools = reply["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 1);
        assert_eq!(tools[0]["name"], "get_objects_summary");
        let mut call = json!({"id":2,"method":"tools/call","params":{"name":"get_objects_summary"}});
        assert!(preview_request(&mut call).is_none());
        assert_eq!(call["params"]["arguments"], json!({}));
        call["params"]["arguments"] = json!({"code":"x"});
        assert!(preview_request(&mut call).unwrap()["error"].is_object());
        call["params"]["arguments"] = json!({});
        for name in ["execute_blender_code", "execute_blender_code_for_cli", "unknown"] {
            call["params"]["name"] = json!(name);
            assert!(preview_request(&mut call).unwrap()["error"].is_object());
        }
    }

    #[test]
    fn knows_what_blender_already_has() {
        let list = |addon: &str| format!("Repository: \"System\" (id=system)\nRepository: \"Blender Lab\" (id=blender_lab)\n  {addon}: \"MCP\", MCP server add-on for LLM interaction\n");
        assert_eq!(blender_has("Repository: \"System\" (id=system)\n"), (false, false));
        assert_eq!(blender_has(&list("mcp")), (true, false));
        assert_eq!(blender_has(&list("mcp [installed]")), (true, true));
    }

    #[test]
    fn finds_the_newest_blender() {
        let dir = std::env::temp_dir().join(format!("koordo-blender-{}", std::process::id()));
        let add = |name: &str| {
            std::fs::create_dir_all(dir.join(name)).unwrap();
            std::fs::write(dir.join(name).join("blender.exe"), "").unwrap();
        };
        add("Blender 4.5");
        let old = newest_blender(&dir);
        ["Blender 5.3", "Blender 5.10", "Blender"].into_iter().for_each(add);
        let found = newest_blender(&dir);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(old, None);
        assert_eq!(found, Some(dir.join("Blender 5.10").join("blender.exe")));
    }

    /// Tylko czyta ustawienia Blendera: `cargo test -- --ignored live_english_blender`
    #[test]
    #[ignore]
    fn live_english_blender() {
        let dir = std::env::temp_dir().join(format!("koordo-english-{}", std::process::id()));
        let code = "import bpy; m = bpy.data.materials.new('x'); m.use_nodes = True; print([n.name for n in m.node_tree.nodes], bpy.context.preferences.is_dirty)";
        let output = crate::engine::hidden(&blender_app().unwrap().to_string_lossy()).args(["--background", "--python-expr", code]).env(BLENDER_SCRIPTS, blender_english(&dir).unwrap()).output().unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        let said = String::from_utf8_lossy(&output.stdout);
        assert!(said.contains("'Principled BSDF'") && said.contains("] False"), "{said}");
    }

    /// Prawdziwy Blender z PATH, w folderach podanych przez USERPROFILE (albo HOME) i BLENDER_USER_RESOURCES: `cargo test -- --ignored live_blender`
    #[test]
    #[ignore]
    fn live_blender_connects() {
        assert!(std::env::var_os("BLENDER_USER_RESOURCES").is_some(), "test zmieniłby Twoje ustawienia Blendera");
        // drugi raz: repozytorium dodatków już jest
        for _ in 0..2 {
            blender_connect().unwrap();
        }
        assert!(blender_ready());
    }

    #[test]
    fn finds_the_newest_roblox_studio() {
        let dir = std::env::temp_dir().join(format!("koordo-studio-{}", std::process::id()));
        // folder gracza nie ma Studio
        std::fs::create_dir_all(dir.join("version-player")).unwrap();
        assert_eq!(newest_studio(&dir), None);
        for (name, age) in [("version-b", 60), ("version-a", 0)] {
            std::fs::create_dir_all(dir.join(name)).unwrap();
            let exe = std::fs::File::create(dir.join(name).join("RobloxStudioBeta.exe")).unwrap();
            exe.set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(age)).unwrap();
        }
        let found = newest_studio(&dir);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(found, Some(dir.join("version-a").join("RobloxStudioBeta.exe")));
    }

    #[test]
    fn finds_servers_of_other_programs() {
        let home = std::env::temp_dir().join(format!("koordo-elsewhere-{}", std::process::id()));
        for dir in [".codex", ".cursor", ".qwen"] {
            std::fs::create_dir_all(home.join(dir)).unwrap();
        }
        std::fs::write(home.join(".claude.json"), r#"{"mcpServers":{"notes":{"command":"npx","args":["notes"],"env":{"KEY":"k"}},"db":{"command":"x"}}}"#).unwrap();
        std::fs::write(home.join(".codex/config.toml"), "[mcp_servers.docs]\nurl = \"https://d/mcp\"\nhttp_headers = { A = \"b\" }\n[mcp_servers.notes]\ncommand = \"other\"\n").unwrap();
        std::fs::write(home.join(".cursor/mcp.json"), "// komentarz").unwrap();
        std::fs::write(home.join(".qwen/settings.json"), r#"{"mcpServers":{"web":{"httpUrl":"https://w/mcp"},"docs2":{"httpUrl":"https://d/mcp"}}}"#).unwrap();
        let known = [Server::from_value("db", &json!({ "command": "y" })).unwrap()];
        let found = elsewhere(&known, &home);
        std::fs::remove_dir_all(&home).unwrap();
        // nazwa projektu wygrywa, a ten sam serwer z dwóch programów jest raz
        assert_eq!(found.iter().map(|(s, p)| (s.name.as_str(), *p)).collect::<Vec<_>>(), [("notes", "Claude Code"), ("docs", "Codex"), ("web", "Qwen Code")]);
        assert!(found[0].0.env["KEY"] == "k" && found[1].0.headers["A"] == "b");
        assert!(enabled(&found.into_iter().map(|(s, _)| s).collect::<Vec<_>>(), &[]).is_empty());
    }

    #[test]
    fn firebase_project_gets_data_tools_and_read_only_roles_only_read() {
        let dir = std::env::temp_dir().join(format!("koordo-firebase-mcp-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(servers(&dir).iter().all(|s| s.name != FIREBASE));
        std::fs::write(dir.join(".firebaserc"), "{}").unwrap();
        let mut all = servers(&dir);
        let tools = |all: &[Server]| all.iter().find(|s| s.name == FIREBASE).unwrap().command.last().unwrap().clone();
        assert!(tools(&all).contains("firestore_update_document") && !tools(&all).contains("firebase_deploy,") && !tools(&all).contains("delete_database"));
        read_only(&mut all, &[]);
        assert!(tools(&all).contains("firestore_query_collection"));
        assert!(FIREBASE_WRITE.iter().all(|name| !tools(&all).split(',').any(|t| t == *name)));
        // własny serwer projektu o tej nazwie zostaje, jaki jest
        std::fs::write(dir.join(".mcp.json"), r#"{"mcpServers":{"firebase":{"command":"moj"}}}"#).unwrap();
        let mut own = servers(&dir);
        read_only(&mut own, &[]);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(tools(&own), "moj");
    }

    #[test]
    fn shopify_project_gets_the_docs_server() {
        let dir = std::env::temp_dir().join(format!("koordo-shopify-mcp-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(servers(&dir).iter().all(|s| s.name != "shopify"));
        std::fs::write(dir.join("shopify.app.toml"), "").unwrap();
        let all = servers(&dir);
        let found = all.iter().find(|s| s.name == "shopify").unwrap();
        assert!(found.auto && found.env["OPT_OUT_INSTRUMENTATION"] == "true" && found.entry().target.ends_with("@shopify/dev-mcp@latest"));
        // własny serwer projektu o tej nazwie ma pierwszeństwo i czeka na włączenie
        std::fs::write(dir.join(".mcp.json"), r#"{"mcpServers":{"shopify":{"command":"moj"}}}"#).unwrap();
        let own: Vec<_> = servers(&dir).into_iter().filter(|s| s.name == "shopify").collect();
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(own.len() == 1 && !own[0].auto && own[0].command == ["moj"]);
    }

    #[test]
    fn shadcn_project_gets_the_component_search() {
        let dir = std::env::temp_dir().join(format!("koordo-shadcn-mcp-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // w każdym projekcie, także bez strony, czeka na włączenie
        std::fs::write(dir.join("go.mod"), "module x").unwrap();
        let any = servers(&dir);
        assert!(any.iter().any(|s| s.name == "shadcn") && !enabled(&any, &[]).contains(&"shadcn".to_string()));
        assert!(enabled(&any, &["shadcn".into()]).contains(&"shadcn".to_string()));
        std::fs::write(dir.join("components.json"), "{}").unwrap();
        let all = servers(&dir);
        let found = all.iter().find(|s| s.name == "shadcn").unwrap();
        assert!(found.auto && found.entry().target.ends_with("npx -y shadcn@latest mcp"));
        // własny serwer projektu o tej nazwie ma pierwszeństwo i czeka na włączenie
        std::fs::write(dir.join(".mcp.json"), r#"{"mcpServers":{"shadcn":{"command":"moj"}}}"#).unwrap();
        let own: Vec<_> = servers(&dir).into_iter().filter(|s| s.name == "shadcn").collect();
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(own.len() == 1 && !own[0].auto && own[0].command == ["moj"]);
    }

    #[test]
    fn cursor_gets_its_own_workspace_with_the_servers() {
        let remote = Server::from_value("sentry", &json!({ "url": "https://x/mcp", "headers": { "Authorization": "Bearer t" } })).unwrap();
        let local = Server::from_value("docs", &json!({ "command": "npx", "args": ["-y", "pkg"] })).unwrap();
        let dir = cursor_dir(&[remote, local]).unwrap().unwrap();
        let file: Value = serde_json::from_str(&std::fs::read_to_string(dir.0.join(".cursor/mcp.json")).unwrap()).unwrap();
        assert_eq!(file["mcpServers"]["koordo_sentry"]["url"], "https://x/mcp");
        assert_eq!(file["mcpServers"]["koordo_docs"]["args"], json!(["-y", "pkg"]));
        let path = dir.0.clone();
        drop(dir);
        assert!(!path.exists(), "folder znika razem z kluczami");
        assert!(cursor_dir(&[]).unwrap().is_none());
    }
}
