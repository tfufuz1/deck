//! Zwischenablage unter Wayland (KWin / Plasma 6).
//!
//! * **Lesen/Überwachen:** `wl-clipboard-rs` spricht `ext-data-control-v1` (KWin) und
//!   fällt auf `wlr-data-control` zurück. Die Überwachung ist abfragebasiert. Gelesen wird
//!   nur, was nach den Regeln überhaupt gespeichert werden darf. Passwortmanager-Inhalte
//!   werden nie gelesen.
//! * **Entscheidung:** `Tracker` entscheidet rein über Daten (neu / bekannt / ausgeschlossen),
//!   ohne Seiteneffekte. Dadurch ist die gesamte Logik ohne Compositor testbar.
//! * **Schreiben:** Ein Thread hält das Auswahlrecht, bis eine andere Anwendung kopiert.
//! * **Selbst-Erkennung:** Was Tooly selbst schreibt, wird nicht erneut als neuer Clip gespeichert.

use std::io::Read;
use std::sync::{mpsc, Arc};
use std::time::Duration;

use tauri::{AppHandle, Emitter};
use wl_clipboard_rs::copy::{MimeType as CopyMime, Options as CopyOptions, Source};
use wl_clipboard_rs::paste::{self, ClipboardType, MimeType as PasteMime, Seat};

use crate::history::{digest, now_ms};
use crate::rules::{password_hint_present, RuleSet, SkipReason};
use crate::state::{lock, update_status, AppState};

pub const EVT_HISTORY: &str = "tooly://history-changed";
pub const EVT_SKIPPED: &str = "tooly://skipped";
pub const BACKEND_NAME: &str = "wayland (ext-data-control-v1, Fallback wlr-data-control)";

/// Maximale Wartezeit auf einen einzelnen Lesevorgang. Eine Quell-App, die nie in die
/// Pipe schreibt, darf den Watcher nicht blockieren.
const READ_TIMEOUT: Duration = Duration::from_secs(2);

/// Ergebnis einer einzelnen Abfrage der Zwischenablage.
#[derive(Debug, PartialEq, Eq)]
pub enum Reading {
    /// Zwischenablage ist leer.
    Empty,
    /// Passwortmanager-Hinweis vorhanden. Der Inhalt wurde absichtlich nicht gelesen.
    Hidden,
    /// Kein Text (z. B. Bild). Nicht unterstützt, daher ignoriert.
    NonText,
    /// Text, höchstens `max_bytes` lang. `truncated` zeigt an, dass er länger war.
    Text { text: String, truncated: bool },
}

/// Entscheidung über eine Abfrage. Enthält keine Seiteneffekte.
#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    /// Kein neuer Inhalt gegenüber der letzten Abfrage.
    Unchanged,
    /// Neuer Text, nach den Regeln erlaubt. Soll gespeichert werden.
    Store(String),
    /// Neuer Inhalt, aber ausgeschlossen. Der Grund wird dem Frontend gemeldet.
    Skip(SkipReason),
    /// Passwortmanager-Hinweis. `first` ist true, wenn er seit dem letzten Clip erstmals auftritt.
    Hidden { first: bool },
}

/// Hält den Zustand zwischen zwei Abfragen. Vergleicht über SHA-256, nicht über den Text.
#[derive(Default)]
pub struct Tracker {
    last: Option<[u8; 32]>,
    hidden_reported: bool,
}

impl Tracker {
    /// Merkt sich Inhalt, den Tooly selbst gesetzt hat, damit er nicht als neu gilt.
    pub fn mark_written(&mut self, text: &str) {
        self.last = Some(digest(text));
        self.hidden_reported = false;
    }

    /// Vergisst den letzten Inhalt. Danach gilt jeder nächste Text wieder als neu.
    pub fn reset(&mut self) {
        self.last = None;
        self.hidden_reported = false;
    }

    /// Bewertet eine Abfrage und aktualisiert den internen Zustand.
    pub fn observe(&mut self, reading: Reading, rules: &RuleSet) -> Decision {
        match reading {
            Reading::Empty | Reading::NonText => {
                // Geleert oder kein Text: Derselbe Text kommt später wieder als neu zählen.
                self.reset();
                Decision::Unchanged
            }
            Reading::Hidden => {
                // Gleicher Inhalt bleibt unbeachtet, bis der Hinweis verschwindet.
                self.last = None;
                let first = !self.hidden_reported;
                self.hidden_reported = true;
                Decision::Hidden { first }
            }
            Reading::Text { text, truncated } => {
                self.hidden_reported = false;
                let fingerprint = digest(&text);
                if self.last == Some(fingerprint) {
                    return Decision::Unchanged;
                }
                self.last = Some(fingerprint);

                if text.trim().is_empty() {
                    Decision::Skip(SkipReason::Empty)
                } else if truncated {
                    Decision::Skip(SkipReason::TooLarge)
                } else if let Some(reason) = rules.first_match(&text) {
                    Decision::Skip(reason)
                } else {
                    Decision::Store(text)
                }
            }
        }
    }
}

fn is_text_mime(mime: &str) -> bool {
    mime.starts_with("text/") || matches!(mime, "UTF8_STRING" | "STRING" | "TEXT")
}

/// Liest den aktuellen Inhalt der regulären Zwischenablage, einmal.
/// Läuft blockierend; Aufrufer müssen es in einem Blocking-Thread ausführen.
pub fn read_once(max_bytes: usize) -> Result<Reading, String> {
    let mimes = match paste::get_mime_types(ClipboardType::Regular, Seat::Unspecified) {
        Ok(m) => m,
        Err(paste::Error::ClipboardEmpty) => return Ok(Reading::Empty),
        Err(e) => return Err(format!("Zwischenablage nicht lesbar: {e}")),
    };

    if password_hint_present(&mimes) {
        return Ok(Reading::Hidden);
    }
    if !mimes.iter().any(|m| is_text_mime(m)) {
        return Ok(Reading::NonText);
    }

    let (mut reader, _mime) = match paste::get_contents(
        ClipboardType::Regular,
        Seat::Unspecified,
        PasteMime::Text,
    ) {
        Ok(pair) => pair,
        Err(paste::Error::ClipboardEmpty) | Err(paste::Error::NoMimeType) => {
            return Ok(Reading::Empty)
        }
        Err(e) => return Err(format!("Zwischenablage-Inhalt nicht lesbar: {e}")),
    };

    // Ein Byte mehr lesen als erlaubt, um Übergrößen zu erkennen, ohne alles einzulesen.
    let mut buf = Vec::new();
    reader
        .by_ref()
        .take(max_bytes as u64 + 1)
        .read_to_end(&mut buf)
        .map_err(|e| format!("Lesefehler: {e}"))?;

    let truncated = buf.len() > max_bytes;
    if truncated {
        buf.truncate(max_bytes);
    }
    let text = String::from_utf8_lossy(&buf).into_owned();
    Ok(Reading::Text { text, truncated })
}

/// Setzt den Text als Zwischenablage. Der Rückgabewert kommt erst, wenn die Anfrage
/// beim Compositor angenommen wurde. Der Serving-Thread läuft danach weiter, bis
/// eine andere Anwendung die Auswahl übernimmt.
pub fn write_text(text: &str) -> Result<(), String> {
    let payload: Box<[u8]> = text.as_bytes().into();
    let (tx, rx) = mpsc::channel::<Result<(), String>>();

    std::thread::Builder::new()
        .name("tooly-clipboard-serve".into())
        .spawn(move || {
            let mut options = CopyOptions::new();
            options.foreground(true);
            let prepared = match options.prepare_copy(Source::Bytes(payload), CopyMime::Text) {
                Ok(p) => {
                    let _ = tx.send(Ok(()));
                    p
                }
                Err(e) => {
                    let _ = tx.send(Err(format!("Zwischenablage konnte nicht gesetzt werden: {e}")));
                    return;
                }
            };
            if let Err(e) = prepared.serve() {
                eprintln!("tooly: Clipboard-Serving beendet: {e}");
            }
        })
        .map_err(|e| format!("Thread konnte nicht gestartet werden: {e}"))?;

    rx.recv_timeout(Duration::from_secs(5))
        .map_err(|_| "Zeitüberschreitung beim Setzen der Zwischenablage".to_string())?
}

/// Wendet eine Entscheidung auf Verlauf und Frontend an.
fn apply(app: &AppHandle, state: &AppState, decision: Decision) {
    match decision {
        Decision::Unchanged => {}
        Decision::Store(text) => {
            let saved = {
                let mut history = lock(&state.history);
                history.record(&text, now_ms());
                history.save(&state.paths.history)
            };
            if let Err(e) = saved {
                eprintln!("tooly: Verlauf konnte nicht gespeichert werden: {e}");
            }
            let _ = app.emit(EVT_HISTORY, ());
        }
        Decision::Skip(reason) => {
            let _ = app.emit(EVT_SKIPPED, reason);
        }
        Decision::Hidden { first } => {
            if first {
                let _ = app.emit(EVT_SKIPPED, SkipReason::PasswordManagerHint);
            }
        }
    }
}

/// Hintergrundschleife: fragt die Zwischenablage ab und speichert neue Einträge.
///
/// Es gibt höchstens einen laufenden Lesevorgang. Antwortet die Quelle nicht, wartet der
/// Watcher beim nächsten Tick auf denselben Vorgang, statt weitere Threads zu starten.
pub async fn run_watcher(app: AppHandle, state: Arc<AppState>) {
    let mut pending: Option<tauri::async_runtime::JoinHandle<Result<Reading, String>>> = None;

    loop {
        let (enabled, interval_ms, max_bytes) = {
            let s = state.settings_read();
            (s.watching_enabled, s.poll_interval_ms, s.max_entry_bytes)
        };
        tokio::time::sleep(Duration::from_millis(interval_ms)).await;

        if !enabled {
            pending = None;
            lock(&state.tracker).reset();
            update_status(&app, &state, |st| st.watching = false);
            continue;
        }

        let mut task = match pending.take() {
            Some(task) => task,
            None => tauri::async_runtime::spawn_blocking(move || read_once(max_bytes)),
        };

        let finished = tokio::time::timeout(READ_TIMEOUT, &mut task).await;
        let result = match finished {
            Ok(joined) => joined,
            Err(_) => {
                pending = Some(task);
                update_status(&app, &state, |st| {
                    st.watching = false;
                    st.last_error = Some(
                        "Zwischenablage antwortet nicht (Quell-Anwendung blockiert)".to_string(),
                    );
                });
                continue;
            }
        };

        let reading = match result {
            Ok(Ok(reading)) => reading,
            Ok(Err(msg)) => {
                update_status(&app, &state, |st| {
                    st.watching = false;
                    st.backend = BACKEND_NAME.to_string();
                    st.last_error = Some(msg);
                });
                continue;
            }
            Err(join_err) => {
                eprintln!("tooly: Leseaufgabe abgebrochen: {join_err}");
                continue;
            }
        };

        update_status(&app, &state, |st| {
            st.watching = true;
            st.backend = BACKEND_NAME.to_string();
            st.last_error = None;
        });

        let decision = {
            let rules = state.rules_snapshot();
            lock(&state.tracker).observe(reading, &rules)
        };
        apply(&app, &state, decision);
    }
}

/// Tests der Entscheidungslogik. Laufen ohne Compositor.
#[cfg(test)]
mod tracker_tests {
    use super::*;
    use crate::rules::Rule;

    fn text(s: &str) -> Reading {
        Reading::Text {
            text: s.to_string(),
            truncated: false,
        }
    }

    fn empty_rules() -> RuleSet {
        RuleSet::compile(&[]).unwrap()
    }

    #[test]
    fn new_text_is_stored_once_then_unchanged() {
        let mut t = Tracker::default();
        let rules = empty_rules();
        assert_eq!(t.observe(text("a"), &rules), Decision::Store("a".into()));
        assert_eq!(t.observe(text("a"), &rules), Decision::Unchanged);
    }

    #[test]
    fn returning_to_an_earlier_text_counts_as_new() {
        let mut t = Tracker::default();
        let rules = empty_rules();
        t.observe(text("a"), &rules);
        t.observe(text("b"), &rules);
        assert_eq!(t.observe(text("a"), &rules), Decision::Store("a".into()));
    }

    #[test]
    fn clearing_the_clipboard_resets_so_same_text_is_stored_again() {
        let mut t = Tracker::default();
        let rules = empty_rules();
        t.observe(text("a"), &rules);
        assert_eq!(t.observe(Reading::Empty, &rules), Decision::Unchanged);
        assert_eq!(t.observe(text("a"), &rules), Decision::Store("a".into()));
    }

    #[test]
    fn password_hint_is_reported_once_and_resets_last_text() {
        let mut t = Tracker::default();
        let rules = empty_rules();
        t.observe(text("a"), &rules);

        assert_eq!(t.observe(Reading::Hidden, &rules), Decision::Hidden { first: true });
        assert_eq!(t.observe(Reading::Hidden, &rules), Decision::Hidden { first: false });
        // Nach dem Hinweis gilt derselbe Text wieder als neu.
        assert_eq!(t.observe(text("a"), &rules), Decision::Store("a".into()));
    }

    #[test]
    fn text_rule_skips_and_still_counts_as_seen() {
        let rules = RuleSet::compile(&[Rule {
            id: "tok".into(),
            name: "Token".into(),
            enabled: true,
            pattern: "^sk-".into(),
        }])
        .unwrap();
        let mut t = Tracker::default();
        let d = t.observe(text("sk-abc123"), &rules);
        assert!(matches!(d, Decision::Skip(SkipReason::TextRule { .. })));
        // Derselbe ausgeschlossene Text wird nicht erneut gemeldet.
        assert_eq!(t.observe(text("sk-abc123"), &rules), Decision::Unchanged);
    }

    #[test]
    fn whitespace_only_and_truncated_are_skipped() {
        let mut t = Tracker::default();
        let rules = empty_rules();
        assert_eq!(t.observe(text("   \n "), &rules), Decision::Skip(SkipReason::Empty));
        let big = Reading::Text {
            text: "x".repeat(10),
            truncated: true,
        };
        assert_eq!(t.observe(big, &rules), Decision::Skip(SkipReason::TooLarge));
    }

    #[test]
    fn self_written_text_is_not_stored_again() {
        let mut t = Tracker::default();
        let rules = empty_rules();
        t.mark_written("aus dem Verlauf kopiert");
        assert_eq!(
            t.observe(text("aus dem Verlauf kopiert"), &rules),
            Decision::Unchanged
        );
        // Ein anderer Text wird danach normal gespeichert.
        assert_eq!(t.observe(text("neu"), &rules), Decision::Store("neu".into()));
    }

    #[test]
    fn non_text_resets_and_is_ignored() {
        let mut t = Tracker::default();
        let rules = empty_rules();
        t.observe(text("a"), &rules);
        assert_eq!(t.observe(Reading::NonText, &rules), Decision::Unchanged);
        assert_eq!(t.observe(text("a"), &rules), Decision::Store("a".into()));
    }
}

/// Integrationstests gegen einen laufenden Wayland-Compositor.
///
/// Ausführen mit:  `TOOLY_WAYLAND_TESTS=1 cargo test -- --ignored`
/// Sie sind ignoriert, damit die Standard-Testsuite auch ohne Compositor läuft.
#[cfg(test)]
mod wayland_tests {
    use super::*;
    use std::io::Write;
    use std::process::{Command, Stdio};

    fn enabled() -> bool {
        std::env::var_os("TOOLY_WAYLAND_TESTS").is_some()
    }

    /// Setzt die Zwischenablage über das externe Werkzeug `wl-copy` (mit optionalem MIME-Typ).
    fn wl_copy(payload: &[u8], mime: Option<&str>) {
        let mut cmd = Command::new("wl-copy");
        if let Some(mime) = mime {
            cmd.args(["--type", mime]);
        }
        let mut child = cmd.stdin(Stdio::piped()).spawn().expect("wl-copy vorhanden?");
        child.stdin.take().unwrap().write_all(payload).unwrap();
        assert!(child.wait().unwrap().success());
        std::thread::sleep(Duration::from_millis(300));
    }

    #[test]
    #[ignore]
    fn write_then_read_roundtrip() {
        if !enabled() {
            return;
        }
        write_text("tooly-roundtrip").expect("write_text");
        std::thread::sleep(Duration::from_millis(300));
        match read_once(1024).expect("read_once") {
            Reading::Text { text, truncated } => {
                assert_eq!(text, "tooly-roundtrip");
                assert!(!truncated);
            }
            other => panic!("erwartete Text, erhielt {other:?}"),
        }
    }

    #[test]
    #[ignore]
    fn password_hint_hides_content() {
        if !enabled() {
            return;
        }
        wl_copy(b"s3cret-passwort", Some("x-kde-passwordManagerHint"));
        match read_once(1024).expect("read_once") {
            Reading::Hidden => {}
            other => panic!("erwartete Hidden, erhielt {other:?}"),
        }
    }

    #[test]
    #[ignore]
    fn oversized_text_is_truncated_and_flagged() {
        if !enabled() {
            return;
        }
        let big = "x".repeat(5_000);
        wl_copy(big.as_bytes(), None);
        match read_once(1_024).expect("read_once") {
            Reading::Text { text, truncated } => {
                assert!(truncated);
                assert_eq!(text.len(), 1_024);
            }
            other => panic!("erwartete Text, erhielt {other:?}"),
        }
    }
}
