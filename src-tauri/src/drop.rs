//! Folder przeciągnięty na pasek projektów albo na czat (wtedy jego ścieżka ląduje w wiadomości). Strona nie zna ścieżek upuszczonych plików, więc odczytuje je Rust.
//! Natywne przeciąganie Tauri dałoby to samo, ale wyłącza przeciąganie w oknie (kolejność projektów, obrazki na czat).
//! Windows: ścieżki podaje WebView2. macOS i Linux: strona po upuszczeniu woła `dropped`, a ścieżki są w schowku przeciągania (macOS) albo zapamiętane z GTK (Linux).

use tauri::Emitter;
#[cfg(windows)]
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs2};
#[cfg(windows)]
use webview2_com::{take_pwstr, WebMessageReceivedEventHandler};
#[cfg(windows)]
use windows_core::{Interface, PWSTR};

/// To, co ostatnio przeciągnięto nad okno; GTK podaje to przed upuszczeniem.
#[cfg(target_os = "linux")]
static OVER: std::sync::Mutex<Vec<std::path::PathBuf>> = std::sync::Mutex::new(Vec::new());

#[cfg(target_os = "linux")]
pub fn watch(window: &tauri::WebviewWindow) {
    use gtk::prelude::*;
    let _ = window.with_webview(|view| {
        view.inner().connect_drag_data_received(|_, _, _, _, data, _, _| {
            // WebKit pyta o kilka formatów; adresy plików są tylko w jednym
            let paths: Vec<_> = data.uris().iter().filter_map(|uri| gtk::glib::filename_from_uri(uri).ok()).map(|(path, _)| path).collect();
            if let (false, Ok(mut over)) = (paths.is_empty(), OVER.lock()) {
                *over = paths;
            }
        });
    });
}

#[cfg(target_os = "linux")]
fn paths() -> Vec<std::path::PathBuf> {
    OVER.lock().map(|mut over| std::mem::take(&mut *over)).unwrap_or_default()
}

#[cfg(target_os = "macos")]
fn paths() -> Vec<std::path::PathBuf> {
    use objc2_app_kit::{NSPasteboard, NSPasteboardNameDrag, NSPasteboardTypeFileURL};
    use objc2_foundation::NSURL;
    // SAFETY: stałe AppKit, zawsze ustawione po załadowaniu biblioteki
    let (board, kind) = unsafe { (NSPasteboard::pasteboardWithName(NSPasteboardNameDrag), NSPasteboardTypeFileURL) };
    let items = board.pasteboardItems().map(|items| items.to_vec()).unwrap_or_default();
    // Finder podaje adres z numerem pliku (file:///.file/id=…), więc prosimy o zwykłą ścieżkę
    items.iter().filter_map(|item| Some(NSURL::URLWithString(&*item.stringForType(kind)?)?.filePathURL()?.path()?.to_string().into())).collect()
}

#[cfg(windows)]
fn paths() -> Vec<std::path::PathBuf> {
    vec![]
}

/// Strona zgłasza upuszczenie (macOS i Linux). Na Linuksie nie dostaje samych plików, więc do czatu idą też ich ścieżki, np. obrazka. Bez `async`, bo schowek i GTK są w głównym wątku.
#[tauri::command]
pub fn dropped(window: tauri::WebviewWindow, chat: bool) {
    let paths = paths();
    #[cfg(feature = "ui-test")]
    println!("UI dropped {paths:?}");
    for path in paths.iter().filter(|path| path.is_dir() || (chat && cfg!(target_os = "linux") && path.is_file())) {
        let _ = window.emit(if chat { "path-dropped" } else { "folder-dropped" }, path);
    }
}

#[cfg(windows)]
/// Strona wysyła upuszczone pliki przez `postMessageWithAdditionalObjects`; dla każdego folderu leci zdarzenie `folder-dropped` (pasek) albo `path-dropped` (czat).
pub fn watch(window: &tauri::WebviewWindow) {
    let out = window.clone();
    let _ = window.with_webview(move |view| unsafe {
        let Ok(core) = view.controller().CoreWebView2() else { return };
        let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args.and_then(|a| a.cast::<ICoreWebView2WebMessageReceivedEventArgs2>().ok()) else { return Ok(()) };
            let Ok(files) = args.AdditionalObjects() else { return Ok(()) };
            let mut message = PWSTR::null();
            args.WebMessageAsJson(&mut message)?;
            let event = if take_pwstr(message).contains("chat") { "path-dropped" } else { "folder-dropped" };
            let mut count = 0;
            files.Count(&mut count)?;
            for i in 0..count {
                let Ok(file) = files.GetValueAtIndex(i).and_then(|o| o.cast::<ICoreWebView2File>()) else { continue };
                let mut path = PWSTR::null();
                file.Path(&mut path)?;
                let path = take_pwstr(path);
                if std::path::Path::new(&path).is_dir() {
                    let _ = out.emit(event, path);
                }
            }
            Ok(())
        }));
        let mut token = 0;
        let _ = core.add_WebMessageReceived(&handler, &mut token);
    });
}
