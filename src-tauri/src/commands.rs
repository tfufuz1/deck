//! Tauri-Befehle, die das Frontend aufruft. Alle Eingaben werden validiert,
//! alle Fehler gehen als lesbarer deutscher Text zurück.

use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::clipboard::{self, EVT_HISTORY};
use crate::history::{now_ms, Entry};
use crate::rules::RuleSet;
use crate::settings::{self, Settings};
use crate::shortcut;
use crate::state::{lock, AppState, WatchStatus};

type Shared<'a> = State<'a, Arc<AppState>>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub settings: Settings,
    pub entries: Vec<Entry>,
    pub status: WatchStatus,
}

#[tauri::command]
pub fn get_snapshot(state: Shared<'_>) -> Snapshot {
    Snapshot {
        settings: state.settings_read().clone(),
        entries: lock(&state.history).list().to_vec(),
        status: lock(&state.status).clone(),
    }
}

#[tauri::command]
pub fn list_entries(state: Shared<'_>) -> Vec<Entry> {
    lock(&state.history).list().to_vec()
}

#[tauri::command]
pub fn get_status(state: Shared<'_>) -> WatchStatus {
    lock(&state.status).clone()
}

/// Setzt beliebigen Text (z. B. aus dem Editor) als Zwischenablage. Der Verlauf bleibt unverändert,
/// der Watcher ignoriert diesen Schreibvorgang.
#[tauri::command]
pub fn copy_text(state: Shared<'_>, text: String) -> Result<(), String> {
    lock(&state.tracker).mark_written(&text);
    if let Err(msg) = clipboard::write_text(&text) {
        lock(&state.tracker).reset();
        return Err(msg);
    }
    Ok(())
}

/// Legt einen gespeicherten Eintrag wieder in die Zwischenablage und zieht ihn nach oben.
#[tauri::command]
pub fn copy_entry(app: AppHandle, state: Shared<'_>, id: u64) -> Result<(), String> {
    let text = lock(&state.history)
        .get(id)
        .map(|e| e.text.clone())
        .ok_or_else(|| "Eintrag nicht gefunden".to_string())?;

    // Vor dem Schreiben merken, damit der Watcher diesen Clip nicht als neu erkennt.
    lock(&state.tracker).mark_written(&text);
    if let Err(msg) = clipboard::write_text(&text) {
        lock(&state.tracker).reset();
        return Err(msg);
    }

    {
        let mut history = lock(&state.history);
        history.touch(id, now_ms());
        history
            .save(&state.paths.history)
            .map_err(|e| format!("Verlauf konnte nicht gespeichert werden: {e}"))?;
    }
    let _ = app.emit(EVT_HISTORY, ());
    Ok(())
}

#[tauri::command]
pub fn delete_entry(app: AppHandle, state: Shared<'_>, id: u64) -> Result<(), String> {
    let mut history = lock(&state.history);
    if !history.delete(id) {
        return Err("Eintrag nicht gefunden".to_string());
    }
    history
        .save(&state.paths.history)
        .map_err(|e| format!("Verlauf konnte nicht gespeichert werden: {e}"))?;
    drop(history);
    let _ = app.emit(EVT_HISTORY, ());
    Ok(())
}

#[tauri::command]
pub fn set_pinned(app: AppHandle, state: Shared<'_>, id: u64, pinned: bool) -> Result<(), String> {
    let mut history = lock(&state.history);
    if !history.set_pinned(id, pinned) {
        return Err("Eintrag nicht gefunden".to_string());
    }
    history
        .save(&state.paths.history)
        .map_err(|e| format!("Verlauf konnte nicht gespeichert werden: {e}"))?;
    drop(history);
    let _ = app.emit(EVT_HISTORY, ());
    Ok(())
}

/// Entfernt alle nicht angehefteten Einträge.
#[tauri::command]
pub fn clear_history(app: AppHandle, state: Shared<'_>) -> Result<(), String> {
    let mut history = lock(&state.history);
    history.clear_unpinned();
    history
        .save(&state.paths.history)
        .map_err(|e| format!("Verlauf konnte nicht gespeichert werden: {e}"))?;
    drop(history);
    let _ = app.emit(EVT_HISTORY, ());
    Ok(())
}

/// Prüft und speichert die Einstellungen. Regeln, Verlaufsgröße und Kurzbefehl werden sofort übernommen.
#[tauri::command]
pub fn update_settings(
    app: AppHandle,
    state: Shared<'_>,
    settings: Settings,
) -> Result<Settings, String> {
    settings.validate()?;
    let compiled = RuleSet::compile(&settings.rules)?;

    settings::save(&state.paths.settings, &settings)
        .map_err(|e| format!("Einstellungen konnten nicht gespeichert werden: {e}"))?;

    let trigger_changed = {
        let mut current = state.settings_write();
        let changed = current.shortcut_trigger.trim() != settings.shortcut_trigger.trim();
        *current = settings.clone();
        changed
    };
    state.set_rules(compiled);
    {
        let mut history = lock(&state.history);
        history.set_max_entries(settings.max_entries);
        history
            .save(&state.paths.history)
            .map_err(|e| format!("Verlauf konnte nicht gespeichert werden: {e}"))?;
    }

    if trigger_changed {
        shortcut::restart(app.clone(), state.inner().clone());
    }
    let _ = app.emit(EVT_HISTORY, ());
    Ok(settings)
}
