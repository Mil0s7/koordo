//! Cienka warstwa między oknem (React) a silnikiem agentów.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod amplify;
mod accounts;
mod check;
mod install;
mod cloud;
mod commands;
mod drop;
mod engine;
mod cargo_cache;
mod firebase;
mod lan;
#[cfg(test)]
mod live;
mod memory;
mod private;
mod polyhaven;
mod publish;
mod railway;
mod sentry;
mod resend;
mod oauth;
mod opencode;
mod remove;
mod reports;
mod update;
mod mcp;
mod gcloud;
mod hostenv;
mod netlify;
mod rojo;
mod server;
mod signin;
mod skills;
mod spending;
mod stack;
mod subagents;
mod smtp;
mod social;
mod supabase;
mod trace;
mod vercel;
#[cfg_attr(not(windows), path = "keyring.rs")]
mod vault;
mod worktree;

use commands::projects::CONFIG;
use commands::remote::Asked;
use commands::run::{Held, Runs, Verifications};
use commands::window::card_close;
use server::Servers;
use tauri::Manager;

fn main() {
    if std::env::args().nth(1).as_deref() == Some("--polyhaven-mcp") {
        return polyhaven::serve();
    }
    if std::env::args().nth(1).as_deref() == Some(mcp::ROBLOX_BRIDGE) {
        std::process::exit(mcp::roblox_bridge());
    }
    if std::env::args().nth(1).as_deref() == Some("--blender-mcp") {
        std::process::exit(mcp::blender_bridge());
    }
    if std::env::args().nth(1).as_deref() == Some(mcp::WITH_ENV) {
        std::process::exit(mcp::with_env(&std::env::args().skip(2).collect::<Vec<_>>()));
    }
    // ten sam program służy agentom jako strażnik poleceń
    if std::env::args().nth(1).as_deref() == Some("--guard") {
        engine::set_lang(std::env::args().nth(2).as_deref().unwrap_or_default());
        std::process::exit(engine::guard());
    }
    // ten sam program jest też serwerem MCP strażnika danych
    let cli: Vec<String> = std::env::args().skip(1).collect();
    if let [flag, tool, model, folder] = cli.as_slice() {
        if flag == "--private-data" {
            private::serve(tool, model, std::path::Path::new(folder));
            return;
        }
    }
    reports::watch_panics();
    std::thread::spawn(|| mcp::clean(&std::env::temp_dir()));
    // cmd szuka programów najpierw w bieżącym folderze, więc `npx.bat` albo `node.exe` z obcego projektu zastąpiłby
    // prawdziwe. Ta zmienna to wyłącza, a dziedziczą ją wszyscy uruchamiani stąd agenci i ich serwery MCP.
    // bezpieczne: to pierwsze linie programu, przed jakimkolwiek wątkiem
    unsafe { std::env::set_var(engine::NO_CWD, "1") };
    // uruchomione przez `npm run` (dev.bat) dostaje ustawienia npm jako zmienne; `npm install` w projekcie użytkownika
    // bierze je za opcje z wiersza poleceń i np. przy `allow-scripts` odmawia instalacji
    if std::env::var_os("npm_execpath").is_some() {
        for (name, _) in std::env::vars_os().filter(|(name, _)| name.to_string_lossy().to_lowercase().starts_with("npm_")) {
            unsafe { std::env::remove_var(name) };
        }
    }
    if cfg!(windows) {
        install::real_node();
    } else {
        install::refresh_path();
    }
    // `tauri dev` startuje w src-tauri, a koordo.json leży w folderze projektu
    if std::env::current_dir().is_ok_and(|dir| dir.ends_with("src-tauri")) {
        let _ = std::env::set_current_dir("..");
    }
    // aplikacja z Findera startuje w „/”, gdzie nie da się zapisać ustawień; trzymamy je u użytkownika
    #[cfg(target_os = "macos")]
    if std::env::current_exe().is_ok_and(|exe| exe.to_string_lossy().contains(".app/Contents/")) {
        let data = std::path::Path::new(&std::env::var_os("HOME").unwrap_or_default()).join("Library/Application Support/Koordo");
        if std::fs::create_dir_all(&data).is_ok() {
            let _ = std::env::set_current_dir(data);
        }
    }
    // z AppImage albo z paczki w /usr (ikona w menu) nie ma gdzie zapisywać w bieżącym folderze; trzymamy ustawienia u użytkownika
    #[cfg(target_os = "linux")]
    if std::env::var_os("APPIMAGE").is_some() || std::env::current_exe().is_ok_and(|exe| exe.starts_with("/usr")) {
        let base = std::env::var_os("XDG_DATA_HOME").map(std::path::PathBuf::from).or_else(|| std::env::var_os("HOME").map(|h| std::path::Path::new(&h).join(".local/share"))).unwrap_or_default();
        let data = base.join("koordo");
        if std::fs::create_dir_all(&data).is_ok() {
            let _ = std::env::set_current_dir(data);
        }
    }
    // program nazywał się „keld”; jego ustawienia przechodzą pod nową nazwę
    if !std::path::Path::new(CONFIG).exists() {
        let _ = std::fs::rename("keld.json", CONFIG);
    }
    tauri::Builder::default()
        .manage(Runs::default())
        .manage(Verifications::default())
        .manage(Held::default())
        .manage(rojo::Rojo::default())
        .manage(Servers::default())
        .manage(lan::Lan::default())
        .manage(Asked::default())
        .manage(oauth::Account::default())
        .invoke_handler(tauri::generate_handler![#[cfg(feature = "ui-test")] commands::window::ui_report, commands::projects::commits, commands::projects::chat_open, commands::projects::chat_remove, drop::dropped, memory::project_memory, commands::repo::gitlab, commands::projects::load, commands::projects::first_team, commands::projects::default_roles, commands::projects::save, commands::projects::load_history, commands::projects::save_history, commands::agents::account, commands::agents::cli_versions, commands::agents::missing_programs, commands::agents::install_plan, commands::agents::install_program, commands::agents::outdated_programs, commands::agents::agent_login, commands::agents::agent_accounts, commands::agents::agent_account_add, commands::agents::agent_account_use, commands::agents::agent_account_remove, commands::agents::opencode_providers, commands::agents::opencode_key, commands::agents::opencode_oauth, commands::agents::opencode_oauth_code, commands::agents::opencode_oauth_wait, commands::agents::opencode_oauth_cancel, commands::agents::opencode_close, commands::agents::cli_update, commands::agents::usage, commands::agents::spending, commands::agents::mcp_servers, gcloud::gcloud_status, gcloud::gcloud_select, amplify::amplify_status, amplify::amplify_login, amplify::amplify_apps, amplify::amplify_branches, amplify::amplify_select, amplify::amplify_create, amplify::amplify_job, amplify::amplify_deploy, firebase::firebase_status, firebase::firebase_login, firebase::firebase_projects, firebase::firebase_select, firebase::firebase_create, firebase::firebase_setup, firebase::firebase_prepare, commands::agents::blender_status, commands::agents::blender_connect, commands::agents::blender_open, commands::agents::comfyui_status, commands::agents::comfyui_connect, commands::agents::comfyui_open, rojo::rojo, rojo::rojo_install, mcp::roblox_assets, commands::agents::roblox_status, commands::agents::editor_check, commands::agents::roblox_open, commands::repo::github, commands::hosting::vercel, commands::hosting::cloudflare, commands::projects::project_icon, commands::projects::project_skills, commands::projects::shared_folders, commands::run::send, commands::run::trace, commands::run::work_log, commands::run::stop, commands::files::pick_files, commands::projects::pick_folder, commands::projects::project_create, commands::starters::starter_create, commands::run::server_status, commands::run::server_start, commands::run::server_stop, commands::files::open_url, commands::projects::open_folder, commands::files::save_image, commands::files::read_image, commands::files::project_image, commands::run::verify, commands::run::stop_verification, commands::window::update_check, commands::window::update_apply, commands::window::release_notes, commands::hosting::cloud_status, commands::hosting::cloud_fetching, commands::hosting::cloud_mcp, commands::hosting::cloud_login, commands::hosting::cloud_deploy, commands::hosting::vercel_site, commands::hosting::vercel_refresh, commands::projects::npm_allow, commands::services::sentry, commands::services::sentry_status, commands::services::sentry_projects, commands::services::sentry_domains, commands::services::sentry_allow, commands::services::sentry_choose, commands::services::sentry_login, commands::services::sentry_create, commands::services::sentry_wired, commands::hosting::cloud_env_names, commands::hosting::cloud_secret_names, commands::hosting::cloud_send_secrets, commands::hosting::host_secret_names, commands::hosting::host_send_secrets, commands::hosting::cloud_wait_build, commands::services::sentry_issues, commands::services::sentry_trace, commands::hosting::vercel_login, commands::hosting::sign_in_reopen, commands::hosting::vercel_deploy, commands::hosting::vercel_connect, commands::hosting::vercel_logged_in, commands::projects::git_prepare, commands::projects::task_start, commands::projects::task_branch, commands::projects::chat_branch, commands::projects::merge_preview, commands::projects::task_finish, commands::hosting::account_name, commands::hosting::account_switch, commands::hosting::railway, commands::hosting::railway_status, commands::hosting::railway_install, commands::hosting::railway_login, commands::hosting::railway_deploy, commands::hosting::netlify, commands::hosting::netlify_status, commands::hosting::netlify_login, commands::hosting::netlify_deploy, commands::hosting::netlify_auto, commands::hosting::netlify_connect, commands::projects::project_stack, commands::projects::project_updates, commands::projects::project_update, commands::projects::project_checks, commands::remote::remote_config, commands::remote::remote_session, commands::remote::account_start, commands::remote::account_wait, commands::remote::account_cancel, commands::window::process_resources, commands::window::reports_ready, commands::window::reports_allow, commands::window::report_window, commands::remote::list_dirs, commands::remote::lan_start, commands::remote::lan_reply, commands::remote::lan_current, commands::remote::lan_open, commands::remote::lan_publish, commands::remote::lan_stop, commands::services::supabase_status, commands::services::supabase_linked, commands::services::supabase_login_cancel, commands::services::supabase_login_start, commands::services::supabase_login_code, commands::services::supabase_connect, commands::services::supabase_create, commands::services::smtp_status, commands::services::smtp_domains, commands::services::smtp_domain, commands::services::smtp_domain_add, commands::services::smtp_domain_verify, commands::services::smtp_enable, commands::services::social_status, commands::services::social_enable, commands::services::social_github, commands::services::social_google, commands::services::social_cancel, commands::services::resend_status, commands::services::stripe_status, commands::services::magic_status, commands::services::magic_email, commands::services::neon_status, commands::services::meshy_status, commands::services::meshy_balance, commands::services::forgegui_status, commands::services::higgsfield_status, commands::services::forgegui_key, commands::services::oauth_migrate, commands::services::oauth_connect, commands::services::oauth_disconnect, commands::services::key_revoke, commands::services::key_gone, commands::services::oauth_login_start, commands::services::oauth_login_wait, commands::services::oauth_login_cancel, commands::services::oauth_status, commands::repo::repo_status, commands::repo::repo_login, commands::repo::repo_publish, commands::repo::github_ci, commands::repo::github_issues, commands::repo::github_runs, commands::window::card_show, commands::window::card_open, commands::window::card_close, commands::window::set_theme])
        // karta w rogu nie może sama trzymać programu przy życiu po zamknięciu okna
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                card_close(window.app_handle().clone());
            }
        })
        .setup(|app| {
            std::thread::spawn(cargo_cache::sweep);
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                // ten sam kolor co pasek projektów (--bar w styles.css)
                commands::window::paint_title_bar(&window, [0x22, 0x23, 0x27]);
                drop::watch(&window);
            }
            #[cfg(target_os = "linux")]
            if let Some(window) = app.get_webview_window("main") {
                drop::watch(&window);
            }
            #[cfg(feature = "ui-test")]
            if let Some(window) = app.get_webview_window("main") {
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(3));
                    let _ = window.eval(include_str!("../../ui-test/page.js"));
                });
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("nie udało się uruchomić okna")
        .run(|app, event| {
            // agenci nie mogą przeżyć zamknięcia okna
            if let tauri::RunEvent::Exit = event {
                app.state::<Servers>().clear();
                app.state::<rojo::Rojo>().clear();
                opencode::close();
                if let Ok(mut running) = app.state::<Runs>().0.lock() {
                    running.clear();
                }
            }
        });
}
