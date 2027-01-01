//! Okno programu: aktualizacja, zgłoszenia błędów, karta w rogu ekranu i motyw.

use super::files::open_url;
use crate::{reports, update};
use tauri::{Emitter, Manager};

/// Only this backend process. Never enumerate other programs or their windows.
#[tauri::command]
pub(crate) fn process_resources() -> Option<serde_json::Value> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::{Foundation::FILETIME, System::{
            ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
            Threading::{GetCurrentProcess, GetProcessTimes},
        }};
        let (mut created, mut exit, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
        let mut memory = PROCESS_MEMORY_COUNTERS::default();
        let size = std::mem::size_of_val(&memory) as u32;
        // SAFETY: the pseudo handle is valid for this process and each output points to a live, writable struct.
        unsafe {
            let process = GetCurrentProcess();
            if GetProcessTimes(process, &mut created, &mut exit, &mut kernel, &mut user) == 0
                || K32GetProcessMemoryInfo(process, &mut memory, size) == 0 { return None; }
        }
        let ticks = |t: FILETIME| ((t.dwHighDateTime as u64) << 32) | t.dwLowDateTime as u64;
        Some(serde_json::json!({ "cpu_ms": (ticks(kernel) + ticks(user)) / 10000, "rss_mb": memory.WorkingSetSize / 1048576 }))
    }
    #[cfg(not(windows))]
    None
}

// folderem programu jest bieżący folder: tam leżą ustawienia i start.bat
#[tauri::command(async)]
pub(crate) fn release_notes(version: Option<String>) -> Result<String, String> {
    update::notes(version.as_deref())
}

#[tauri::command(async)]
pub(crate) fn update_check(app: tauri::AppHandle) -> Result<update::Update, String> {
    update::check(".".as_ref(), &app.package_info().version.to_string())
}

#[tauri::command]
pub(crate) fn reports_ready() -> bool {
    reports::ready()
}

#[tauri::command]
pub(crate) fn reports_allow(on: bool, version: String) {
    reports::allow(on, version);
}

/// Błąd okna: nazwa i miejsca w plikach Koordo.
#[tauri::command]
pub(crate) fn report_window(name: String, frames: Vec<String>) {
    let words: Vec<&str> = std::iter::once(&name).chain(frames.iter().take(3)).map(String::as_str).collect();
    reports::send("window", &words);
}

#[tauri::command(async)]
pub(crate) fn update_apply(app: tauri::AppHandle) -> Result<(), String> {
    apply_update(app).inspect_err(|_| reports::send("update", &[]))
}

pub(crate) fn apply_update(app: tauri::AppHandle) -> Result<(), String> {
    // zainstalowany z instalatora: pobieramy nowy instalator i zamykamy program
    if !update::installed_from_git(".".as_ref()) {
        // zbudowany samemu na Linuksie: nie ma czego podmienić, więc otwieramy stronę z wydaniem
        if !update::in_place() {
            return open_url("https://github.com/Mil0s7/koordo/releases/latest".into());
        }
        update::install(&app.package_info().version.to_string())?;
        app.exit(0);
        return Ok(());
    }
    update::apply(".".as_ref())?;
    // w trybie dev narzędzia same przebudują zmienione pliki
    if !cfg!(debug_assertions) {
        update::rebuild(".".as_ref())?;
        app.exit(0);
    }
    Ok(())
}

/// Karta „czeka na Ciebie” w prawym dolnym rogu ekranu. To nasze okienko, a nie dymek systemu,
/// więc „Nie przeszkadzać” go nie połyka. Nie zabiera klawiatury i pojawia się tylko, gdy Koordo nie jest na wierzchu.
/// `async`, bo tworzenie okna z komendy synchronicznej zawiesza Windows.
#[tauri::command]
pub(crate) async fn card_show(app: tauri::AppHandle, card: serde_json::Value) -> Result<(), String> {
    const SIZE: (f64, f64) = (340.0, 72.0);
    let Some(main) = app.get_webview_window("main") else { return Ok(()) };
    if main.is_focused().unwrap_or(false) {
        return Ok(());
    }
    let _ = main.request_user_attention(Some(tauri::UserAttentionType::Informational));
    card_close(app.clone());
    // osobna etykieta dla każdej karty: przy wspólnej dwa powiadomienia naraz zostawiały okno, którego nic nie zamykało
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let label = format!("card-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    let monitor = main.primary_monitor().map_err(|e| e.to_string())?.ok_or("no monitor")?;
    let (area, scale) = (monitor.work_area(), monitor.scale_factor());
    let x = f64::from(area.position.x + area.size.width as i32) / scale - SIZE.0 - 12.0;
    let y = f64::from(area.position.y + area.size.height as i32) / scale - SIZE.1 - 12.0;
    tauri::WebviewWindowBuilder::new(&app, label, tauri::WebviewUrl::App("index.html".into()))
        .initialization_script(format!("window.__CARD__ = {card};"))
        .title("Koordo")
        .inner_size(SIZE.0, SIZE.1)
        .position(x, y)
        .theme(Some(tauri::Theme::Dark))
        .decorations(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub(crate) fn card_close(app: tauri::AppHandle) {
    for (label, card) in app.webview_windows() {
        if label.starts_with("card-") {
            let _ = card.destroy();
        }
    }
}

#[tauri::command]
pub(crate) fn card_open(app: tauri::AppHandle, folder: String, channel: String) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
        let _ = main.emit_to("main", "card-open", (folder, channel));
    }
    card_close(app);
}

/// Motyw wybiera okno; tu dostają go rzeczy rysowane przez system: ramka, menu i pasek tytułu.
#[tauri::command]
pub(crate) fn set_theme(app: tauri::AppHandle, theme: String) {
    let Some(main) = app.get_webview_window("main") else { return };
    let light = theme == "light";
    let _ = main.set_theme(Some(if light { tauri::Theme::Light } else { tauri::Theme::Dark }));
    // te same kolory co --bar w styles.css
    #[cfg(windows)]
    paint_title_bar(&main, match theme.as_str() {
        "light" => [0xe4, 0xe4, 0xe7],
        "plum" => [0x1a, 0x0e, 0x1e],
        "gray" => [0x2b, 0x2b, 0x2b],
        _ => [0x22, 0x23, 0x27],
    });
}

/// Windows sam przyciemnia pasek tytułu nieaktywnego okna, więc ustawiamy mu stały kolor (Windows 11).
#[cfg(windows)]
pub(crate) fn paint_title_bar(window: &impl raw_window_handle::HasWindowHandle, [r, g, b]: [u8; 3]) {
    use raw_window_handle::RawWindowHandle;
    #[link(name = "dwmapi")]
    unsafe extern "system" {
        fn DwmSetWindowAttribute(hwnd: isize, attribute: u32, value: *const u32, size: u32) -> i32;
    }
    const CAPTION_COLOR: u32 = 35;
    let Ok(handle) = window.window_handle() else { return };
    let RawWindowHandle::Win32(handle) = handle.as_raw() else { return };
    let bgr = u32::from_le_bytes([r, g, b, 0]);
    // starszy Windows zwraca błąd i zostawia swój kolor, co jest w porządku
    // SAFETY: uchwyt pochodzi z żywego okna, a wskaźnik pokazuje na 4 bajty
    unsafe { DwmSetWindowAttribute(handle.hwnd.get(), CAPTION_COLOR, &bgr, 4) };
}

/// Wynik kroku testu klikającego po oknie (ui-test/run.mjs); ostatni kończy program.
#[cfg(feature = "ui-test")]
#[tauri::command]
pub(crate) fn ui_report(app: tauri::AppHandle, text: String) {
    // Test czeka na tę odpowiedź przed wysłaniem drop. Schowek ustawiony przed startem okna bywa już wtedy pusty.
    #[cfg(target_os = "macos")]
    if text == "DROP" {
        use objc2_app_kit::{NSPasteboard, NSPasteboardNameDrag, NSPasteboardTypeFileURL};
        use objc2_foundation::NSString;
        let url = NSString::from_str(&std::env::var("KOORDO_UI_DROP_URL").expect("UI test folder URL"));
        // SAFETY: obie stałe AppKit są dostępne po otwarciu okna.
        let (board, kind) = unsafe { (NSPasteboard::pasteboardWithName(NSPasteboardNameDrag), NSPasteboardTypeFileURL) };
        board.clearContents();
        assert!(board.setString_forType(&url, kind), "Could not prepare the drag pasteboard");
    }
    println!("UI {text}");
    if text.starts_with("DONE") || text.starts_with("FAIL") {
        app.exit(i32::from(text.starts_with("FAIL")));
    }
}
