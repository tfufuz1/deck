//! Gemeinsamer Zustand des Motors. Wird als `Arc<AppState>` über Tauri verwaltet.

use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, RwLock, RwLockReadGuard, RwLockWriteGuard};

use serde::Serialize;
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter};

use crate::clipboard::Tracker;
use crate::history::History;
use crate::rules::RuleSet;
use crate::settings::{self, Settings};

pub const EVT_STATUS: &str = "tooly://status";

pub struct Paths {
    pub settings: PathBuf,
    pub history: PathBuf,
}

impl Paths {
    /// `~/.config/tooly/settings.json` und `~/.local/share/tooly/history.json`
    pub fn resolve() -> Result<Self, String> {
        let config = dirs::config_dir()
            .ok_or("Kein Konfigurationsverzeichnis gefunden")?
            .join("tooly");
        let data = dirs::data_dir()
            .ok_or("Kein Datenverzeichnis gefunden")?
            .join("tooly");
        fs::create_dir_all(&config).map_err(|e| format!("{}: {e}", config.display()))?;
        fs::create_dir_all(&data).map_err(|e| format!("{}: {e}", data.display()))?;
        Ok(Self {
            settings: config.join("settings.json"),
            history: data.join("history.json"),
        })
    }
}

/// Laufzeitstatus, wird an das Frontend gemeldet.
#[derive(Serialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WatchStatus {
    /// Überwachung läuft tatsächlich (Protokoll verfügbar und nicht pausiert).
    pub watching: bool,
    pub backend: String,
    pub last_error: Option<String>,
    pub shortcut_bound: bool,
    pub shortcut_trigger_description: Option<String>,
    pub shortcut_error: Option<String>,
}

pub struct AppState {
    pub paths: Paths,
    pub settings: RwLock<Settings>,
    pub rules: RwLock<Arc<RuleSet>>,
    pub history: Mutex<History>,
    pub status: Mutex<WatchStatus>,
    /// Entscheidungszustand des Watchers (zuletzt gesehener Clip, Passwort-Hinweis).
    pub tracker: Mutex<Tracker>,
    pub shortcut_task: Mutex<Option<JoinHandle<()>>>,
}

impl AppState {
    pub fn load(paths: Paths) -> Self {
        let settings = settings::load(&paths.settings);
        let rules = RuleSet::compile(&settings.rules)
            .unwrap_or_else(|_| RuleSet::compile(&[]).expect("leere Regelmenge"));
        let history = History::load(&paths.history, settings.max_entries);
        Self {
            paths,
            rules: RwLock::new(Arc::new(rules)),
            settings: RwLock::new(settings),
            history: Mutex::new(history),
            status: Mutex::new(WatchStatus::default()),
            tracker: Mutex::new(Tracker::default()),
            shortcut_task: Mutex::new(None),
        }
    }

    pub fn settings_read(&self) -> RwLockReadGuard<'_, Settings> {
        self.settings.read().unwrap_or_else(|p| p.into_inner())
    }

    pub fn settings_write(&self) -> RwLockWriteGuard<'_, Settings> {
        self.settings.write().unwrap_or_else(|p| p.into_inner())
    }

    pub fn rules_snapshot(&self) -> Arc<RuleSet> {
        self.rules
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
    }

    pub fn set_rules(&self, rules: RuleSet) {
        *self.rules.write().unwrap_or_else(|p| p.into_inner()) = Arc::new(rules);
    }
}

/// Sperrt einen Mutex; eine vergiftete Sperre wird übernommen statt abzustürzen.
pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

/// Ändert den Status und meldet nur tatsächliche Änderungen an das Frontend.
pub fn update_status(app: &AppHandle, state: &AppState, change: impl FnOnce(&mut WatchStatus)) {
    let changed = {
        let mut status = lock(&state.status);
        let before = status.clone();
        change(&mut status);
        (*status != before).then(|| status.clone())
    };
    if let Some(snapshot) = changed {
        let _ = app.emit(EVT_STATUS, snapshot);
    }
}
