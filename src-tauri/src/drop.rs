//! Folder przeciągnięty na pasek projektów albo na czat (wtedy jego ścieżka ląduje w wiadomości). Strona nie zna ścieżek upuszczonych plików, więc odczytuje je WebView2.
//! Natywne przeciąganie Tauri dałoby to samo, ale wyłącza przeciąganie w oknie (kolejność projektów, obrazki na czat).
//! ponytail: tylko Windows; na macOS i Linuksie projekt dodaje się przyciskiem „+”

use tauri::Emitter;
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs2};
use webview2_com::{take_pwstr, WebMessageReceivedEventHandler};
use windows_core::{Interface, PWSTR};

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
