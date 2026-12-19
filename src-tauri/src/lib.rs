//! Tooly – Rust-Motor für ContextDeck Studio.
//!
//! Läuft als Tauri-2-App auf KDE Plasma 6 unter Wayland. Die Oberfläche (WebView) kann
//! die Zwischenablage nicht im Hintergrund beobachten. Diese Aufgabe übernimmt der Motor:
//!
//! * `clipboard`  – Überwachung und Schreiben der Zwischenablage (ext-data-control-v1)
//! * `shortcut`   – globaler Kurzbefehl über das XDG-Portal
//! * `rules`      – Ausschlussregeln (Passwortmanager-Hinweis, Text-Muster)
//! * `history`    – Verlauf mit Deduplizierung und atomarer Persistenz
//! * `settings`   – validierte Einstellungen
//! * `commands`   – Schnittstelle für das Frontend

mod clipboard;
mod commands;
mod history;
mod rules;
mod settings;
mod shortcut;
mod state;

use std::sync::Arc;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{Manager, WindowEvent};

pub fn run() {
    tauri::Builder::default()
        // `tooly --toggle` aus einem KDE-Kurzbefehl wird an die laufende Instanz weitergereicht.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if args.iter().any(|a| a == "--toggle") {
                shortcut::toggle_window(app);
            } else {
                shortcut::show_window(app);
            }
        }))
        .setup(|app| {
            let paths = state::Paths::resolve()?;
            let shared = Arc::new(state::AppState::load(paths));
            app.manage(shared.clone());

            let handle = app.handle().clone();
            tauri::async_runtime::spawn(clipboard::run_watcher(handle.clone(), shared.clone()));
            shortcut::restart(handle, shared);

            build_tray(app)?;
            Ok(())
        })
        // Schließen versteckt das Fenster nur. Der Watcher muss weiterlaufen.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_snapshot,
            commands::list_entries,
            commands::get_status,
            commands::copy_entry,
            commands::copy_text,
            commands::delete_entry,
            commands::set_pinned,
            commands::clear_history,
            commands::update_settings,
        ])
        .run(tauri::generate_context!())
        .expect("Tooly konnte nicht gestartet werden");
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Öffnen", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Beenden", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;

    let mut tray = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("Tooly")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => shortcut::show_window(app),
            "quit" => app.exit(0),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}
