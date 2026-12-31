//! Programy agentów: konta, instalacja, aktualizacje, zużycie i serwery MCP.

use crate::engine::{Account, Tool};
use crate::{accounts, engine, install, mcp, opencode, reports, signin, spending};
use serde_json::Value;
use std::path::PathBuf;

/// `async`, bo uruchamia narzędzie i trwa kilka sekund.
#[tauri::command(async)]
pub(crate) fn account(tool: Tool) -> Account {
    engine::account(tool)
}

/// Zainstalowani agenci z informacją o nowszych wersjach; każdy sprawdzany osobnym wątkiem.
#[tauri::command(async)]
pub(crate) fn cli_versions() -> Vec<engine::Cli> {
    std::thread::scope(|scope| {
        let checks: Vec<_> = Tool::ALL.into_iter().map(|tool| scope.spawn(move || engine::cli(tool))).collect();
        checks.into_iter().filter_map(|check| check.join().ok().flatten()).collect()
    })
}

#[tauri::command(async)]
pub(crate) fn missing_programs(folder: Option<PathBuf>) -> Vec<Value> {
    engine::missing(folder.as_deref())
}

/// Polecenie, którym karta zainstaluje program; bez niego zostaje przycisk ze stroną.
#[tauri::command]
pub(crate) fn install_plan(program: String) -> Option<String> {
    install::plan(&program).map(|plan| plan.join(" ").replace(install::GET, "get.sh").replace(install::GET_OPENCODE, "https://registry.npmjs.org/@opencode/cli"))
}

#[tauri::command(async)]
pub(crate) fn install_program(program: String, update: Option<bool>) -> Result<(), String> {
    install::run(&program, update.unwrap_or(false)).inspect_err(|_| reports::send(if update == Some(true) { "program-update" } else { "install" }, &[&program]))
}

/// Node albo Python w wersji, której ten projekt nie przyjmie.
#[tauri::command(async)]
pub(crate) fn outdated_programs(folder: PathBuf) -> Vec<Value> {
    install::outdated(&folder)
}

/// Logowanie do agenta z przycisku; `true`, gdy już się udało.
#[tauri::command(async)]
pub(crate) fn agent_login(tool: Tool) -> Result<bool, String> {
    signin::run(tool, None)
}

/// Konta agenta z e-mailami, tylko dla okna ustawień.
#[tauri::command(async)]
pub(crate) fn agent_accounts(tool: Tool) -> accounts::Logins {
    accounts::list(tool)
}

#[tauri::command(async)]
pub(crate) fn agent_account_add(tool: Tool) -> Result<bool, String> {
    accounts::add(tool)
}

#[tauri::command(async)]
pub(crate) fn agent_account_use(tool: Tool, slot: usize) -> Result<(), String> {
    accounts::choose(tool, slot)
}

#[tauri::command(async)]
pub(crate) fn agent_account_remove(tool: Tool, slot: usize) -> Result<(), String> {
    accounts::remove(tool, slot)
}

/// Logowanie OpenCode w oknie (opencode.rs); poświadczenia zapisuje samo OpenCode.
#[tauri::command(async)]
pub(crate) fn opencode_providers() -> Result<Vec<Value>, String> {
    opencode::providers()
}

#[tauri::command(async)]
pub(crate) fn opencode_key(provider: String, key: String, form: Value) -> Result<(), String> {
    opencode::key(&provider, &key, form)
}

#[tauri::command(async)]
pub(crate) fn opencode_oauth(provider: String, method: String, form: Value) -> Result<Value, String> {
    opencode::oauth(&provider, &method, form)
}

#[tauri::command(async)]
pub(crate) fn opencode_oauth_code(provider: String, attempt: String, code: String) -> Result<(), String> {
    opencode::code(&provider, &attempt, &code)
}

#[tauri::command(async)]
pub(crate) fn opencode_oauth_wait(provider: String, attempt: String) -> Result<(), String> {
    opencode::wait(&provider, &attempt)
}

#[tauri::command(async)]
pub(crate) fn opencode_oauth_cancel(provider: String, attempt: String) -> Result<(), String> {
    opencode::cancel(&provider, &attempt)
}

#[tauri::command(async)]
pub(crate) fn opencode_close() {
    opencode::close();
}

#[tauri::command(async)]
pub(crate) fn cli_update(tool: Tool) -> Result<engine::Cli, String> {
    engine::cli_update(tool)
}

#[tauri::command(async)]
pub(crate) fn usage() -> (String, String, String, String) {
    engine::usage()
}

#[tauri::command(async)]
pub(crate) fn spending() -> spending::Spending {
    spending::read()
}

#[tauri::command(async)]
pub(crate) fn mcp_servers(folder: PathBuf) -> Vec<mcp::Entry> {
    mcp::entries(&folder)
}

#[tauri::command(async)]
pub(crate) fn blender_status() -> Value {
    mcp::blender_status()
}

#[tauri::command(async)]
pub(crate) fn blender_connect() -> Result<(), String> {
    mcp::blender_connect()
}

#[tauri::command(async)]
pub(crate) fn blender_open() -> Result<(), String> {
    mcp::blender_open()
}

#[tauri::command(async)]
pub(crate) fn comfyui_status() -> Value {
    mcp::comfyui_status()
}

#[tauri::command(async)]
pub(crate) fn comfyui_connect() -> Result<(), String> {
    mcp::comfyui_connect()
}

#[tauri::command(async)]
pub(crate) fn comfyui_open() -> Result<(), String> {
    mcp::comfyui_open()
}

#[tauri::command]
pub(crate) fn roblox_status() -> Value {
    mcp::roblox_status()
}

#[tauri::command(async)]
pub(crate) fn editor_check(editor: String) -> Result<Vec<String>, String> {
    mcp::editor_check(&editor)
}

#[tauri::command]
pub(crate) fn roblox_open(folder: PathBuf, mcp: bool) -> Result<(), String> {
    let game = crate::server::place(&folder);
    if mcp { mcp::studio_start(game.as_deref()) } else { mcp::roblox_open(game.as_deref()) }
}
