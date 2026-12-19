//! Globaler Kurzbefehl über das XDG-Desktop-Portal (`org.freedesktop.portal.GlobalShortcuts`).
//!
//! KDE Plasma 6 besitzt die Tastenbelegung. Beim ersten Start erscheint ein Bestätigungsdialog.
//! Kombinationen mit Modifikator (z. B. CTRL+ALT+V) sind zuverlässiger als einzelne Tasten.
//!
//! Rückfallebene ohne Portal: In den KDE-Systemeinstellungen (Tastenkombinationen →
//! Eigener Kurzbefehl) einen Befehl `tooly --toggle` hinterlegen. Die laufende Instanz
//! erhält das Argument über das Single-Instance-Plugin.

use std::sync::Arc;
use std::time::Duration;

use ashpd::desktop::global_shortcuts::{GlobalShortcuts, NewShortcut};
use futures_util::StreamExt;
use tauri::{AppHandle, Manager};

use crate::state::{lock, update_status, AppState};

pub const SHORTCUT_ID: &str = "toggle-panel";
const MAIN_WINDOW: &str = "main";

/// Blendet das Hauptfenster ein oder aus (Umschalten).
pub fn toggle_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    let visible_and_focused =
        window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false);
    if visible_and_focused {
        let _ = window.hide();
    } else {
        show_window(app);
    }
}

pub fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.show();
        let _ = window.unminimize();
        // Unter Wayland kann der Compositor Fokusanforderungen ablehnen. Das ist beim
        // ersten Test auf dem Zielsystem zu prüfen.
        let _ = window.set_focus();
    }
}

/// Startet (oder ersetzt) die Portal-Bindung mit dem aktuell konfigurierten Kürzel.
pub fn restart(app: AppHandle, state: Arc<AppState>) {
    let trigger = state.settings_read().shortcut_trigger.trim().to_string();

    let mut slot = lock(&state.shortcut_task);
    if let Some(previous) = slot.take() {
        previous.abort();
    }

    let task_app = app.clone();
    let task_state = state.clone();
    *slot = Some(tauri::async_runtime::spawn(async move {
        if let Err(msg) = bind_and_listen(&task_app, &task_state, &trigger).await {
            eprintln!("tooly: globaler Kurzbefehl inaktiv: {msg}");
            update_status(&task_app, &task_state, |st| {
                st.shortcut_bound = false;
                st.shortcut_trigger_description = None;
                st.shortcut_error = Some(msg);
            });
        }
    }));
}

/// Wartet höchstens `limit` auf einen Portal-Schritt. Ohne Grenze würde ein Portal ohne
/// GlobalShortcuts-Unterstützung die App stillschweigend blockieren.
async fn bounded<T, E: std::fmt::Display>(
    step: &str,
    limit: Duration,
    fut: impl std::future::Future<Output = Result<T, E>>,
) -> Result<T, String> {
    match tokio::time::timeout(limit, fut).await {
        Ok(Ok(value)) => Ok(value),
        Ok(Err(e)) => Err(format!("{step}: {e}")),
        Err(_) => Err(format!(
            "{step}: keine Antwort vom Portal innerhalb von {} s",
            limit.as_secs()
        )),
    }
}

/// Die Bestätigung durch den Nutzer (KDE-Dialog beim ersten Mal) darf deutlich länger dauern.
const PORTAL_STEP: Duration = Duration::from_secs(15);
const PORTAL_CONFIRM: Duration = Duration::from_secs(120);

async fn bind_and_listen(app: &AppHandle, state: &AppState, trigger: &str) -> Result<(), String> {
    let portal = bounded(
        "GlobalShortcuts-Portal nicht verfügbar",
        PORTAL_STEP,
        GlobalShortcuts::new(),
    )
    .await?;

    let session = bounded(
        "Portal-Sitzung konnte nicht erstellt werden",
        PORTAL_STEP,
        portal.create_session(Default::default()),
    )
    .await?;

    let shortcuts = [NewShortcut::new(SHORTCUT_ID, "Tooly-Panel ein- und ausblenden")
        .preferred_trigger(trigger)];

    // `bind_shortcuts` wartet selbst auf die Antwort des Portals (inklusive Nutzerbestätigung).
    // `response()` liefert danach nur das bereits empfangene Ergebnis.
    let request = bounded(
        "Kurzbefehl konnte nicht registriert oder nicht bestätigt werden",
        PORTAL_CONFIRM,
        portal.bind_shortcuts(&session, &shortcuts, None, Default::default()),
    )
    .await?;

    let bound = request
        .response()
        .map_err(|e| format!("Kurzbefehl wurde abgelehnt: {e}"))?;

    let description = bound
        .shortcuts()
        .iter()
        .map(|s| s.trigger_description().to_string())
        .find(|d| !d.is_empty());

    update_status(app, state, |st| {
        st.shortcut_bound = true;
        st.shortcut_trigger_description = description;
        st.shortcut_error = None;
    });

    let mut activations = portal
        .receive_activated()
        .await
        .map_err(|e| format!("Signal für Kurzbefehl nicht abonniert: {e}"))?;

    while let Some(event) = activations.next().await {
        if event.shortcut_id() == SHORTCUT_ID {
            toggle_window(app);
        }
    }

    // Die Session bleibt bis hierher gültig. Das Ende des Streams bedeutet Verlust der Bindung.
    drop(session);
    Err("Portal-Signale wurden unerwartet beendet".to_string())
}
