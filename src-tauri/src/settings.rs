//! Persistente Einstellungen. Werte werden beim Laden und Speichern begrenzt und geprüft,
//! damit eine fehlerhafte Datei den Motor nicht lahmlegt.

use std::fs;
use std::io;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::rules::{Rule, RuleSet};

pub const POLL_MS_RANGE: (u64, u64) = (150, 5_000);
pub const MAX_ENTRIES_RANGE: (usize, usize) = (10, 5_000);
pub const ENTRY_BYTES_RANGE: (usize, usize) = (1_024, 8 * 1024 * 1024);

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// Zwischenablage-Überwachung aktiv (Pause-Schalter).
    pub watching_enabled: bool,
    /// Abfrageintervall in Millisekunden.
    pub poll_interval_ms: u64,
    /// Obergrenze für gespeicherte Einträge (angeheftete zählen mit, werden aber nie verdrängt).
    pub max_entries: usize,
    /// Größere Clips werden nicht gespeichert.
    pub max_entry_bytes: usize,
    /// Globaler Kurzbefehl im XDG-Format, z. B. `CTRL+ALT+V`.
    pub shortcut_trigger: String,
    pub rules: Vec<Rule>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            watching_enabled: true,
            poll_interval_ms: 400,
            max_entries: 200,
            max_entry_bytes: 1024 * 1024,
            shortcut_trigger: "CTRL+ALT+V".to_string(),
            rules: Vec::new(),
        }
    }
}

impl Settings {
    pub fn validate(&self) -> Result<(), String> {
        let (min, max) = POLL_MS_RANGE;
        if !(min..=max).contains(&self.poll_interval_ms) {
            return Err(format!("Abfrageintervall muss zwischen {min} und {max} ms liegen"));
        }
        let (min, max) = MAX_ENTRIES_RANGE;
        if !(min..=max).contains(&self.max_entries) {
            return Err(format!("Verlaufsgröße muss zwischen {min} und {max} liegen"));
        }
        let (min, max) = ENTRY_BYTES_RANGE;
        if !(min..=max).contains(&self.max_entry_bytes) {
            return Err(format!("Maximale Eintragsgröße muss zwischen {min} und {max} Byte liegen"));
        }
        let trigger = self.shortcut_trigger.trim();
        if trigger.is_empty() || !trigger.is_ascii() || trigger.contains(char::is_whitespace) {
            return Err("Kurzbefehl ist leer oder ungültig (Beispiel: CTRL+ALT+V)".to_string());
        }
        RuleSet::compile(&self.rules)?;
        Ok(())
    }
}

/// Lädt die Einstellungen. Fehlt die Datei oder ist sie ungültig, gelten die Standardwerte.
pub fn load(path: &Path) -> Settings {
    let Ok(bytes) = fs::read(path) else {
        return Settings::default();
    };
    match serde_json::from_slice::<Settings>(&bytes) {
        Ok(settings) => match settings.validate() {
            Ok(()) => settings,
            Err(msg) => {
                eprintln!("tooly: Einstellungen ungültig ({msg}), verwende Standardwerte");
                Settings::default()
            }
        },
        Err(err) => {
            eprintln!("tooly: settings.json unlesbar ({err}), verwende Standardwerte");
            Settings::default()
        }
    }
}

pub fn save(path: &Path, settings: &Settings) -> io::Result<()> {
    let json = serde_json::to_vec_pretty(settings).map_err(io::Error::other)?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json)?;
    fs::rename(tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_are_valid() {
        assert!(Settings::default().validate().is_ok());
    }

    #[test]
    fn out_of_range_values_are_rejected() {
        let too_fast = Settings { poll_interval_ms: 10, ..Settings::default() };
        assert!(too_fast.validate().is_err());

        let too_many = Settings { max_entries: 1_000_000, ..Settings::default() };
        assert!(too_many.validate().is_err());
    }

    #[test]
    fn empty_or_whitespace_trigger_is_rejected() {
        let blank = Settings { shortcut_trigger: "   ".into(), ..Settings::default() };
        assert!(blank.validate().is_err());
        let spaced = Settings { shortcut_trigger: "CTRL ALT V".into(), ..Settings::default() };
        assert!(spaced.validate().is_err());
    }

    #[test]
    fn invalid_rule_pattern_fails_validation() {
        let mut s = Settings::default();
        s.rules.push(Rule {
            id: "x".into(),
            name: "kaputt".into(),
            enabled: true,
            pattern: "(".into(),
        });
        let err = s.validate().unwrap_err();
        assert!(err.contains("kaputt"));
    }
}
