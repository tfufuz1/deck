//! Zwischenablage unter Wayland (KWin / Plasma 6).
//!
//! * **Lesen/Überwachen:** `wl-clipboard-rs` spricht `ext-data-control-v1` (KWin) und
//!   fällt auf `wlr-data-control` zurück. Die Überwachung ist abfragebasiert: MIME-Typen
//!   und Textinhalt werden in kurzen Abständen gelesen. Gelesen wird nur, was nach den
//!   Regeln überhaupt gespeichert werden darf. Passwortmanager-Inhalte werden nie gelesen.
//! * **Schreiben:** Ein Thread hält das Auswahlrecht, bis eine andere Anwendung kopiert.
//! * **Selbst-Erkennung:** Was Tooly selbst schreibt, wird nicht erneut als neuer Clip gespeichert.

use std::io::Read;
use std::sync::{mpsc, Arc};
use std::time::Duration;

use tauri::{AppHandle, Emitter};
use wl_clipboard_rs::copy::{MimeType as CopyMime, Options as CopyOptions, Source};
use wl_clipboard_rs::paste::{self, ClipboardType, MimeType as PasteMime, Seat};

use crate::history::{digest, now_ms};
use crate::rules::{password_hint_present, SkipReason};
use crate::state::{lock, update_status, AppState};

pub const EVT_HISTORY: &str = "tooly://history-changed";
pub const EVT_SKIPPED: &str = "tooly://skipped";
pub const BACKEND_NAME: &str = "wayland (ext-data-control-v1, Fallback wlr-data-control)";

/// Ergebnis einer einzelnen Abfrage der Zwischenablage.
#[derive(Debug)]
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

/// Hintergrundschleife: fragt die Zwischenablage ab und speichert neue Einträge.
pub async fn run_watcher(app: AppHandle, state: Arc<AppState>) {
    // Lokal: wurde für den aktuellen Hinweis bereits gemeldet?
    let mut hidden_reported = false;

    loop {
        let (enabled, interval_ms, max_bytes) = {
            let s = state.settings_read();
            (s.watching_enabled, s.poll_interval_ms, s.max_entry_bytes)
        };
        tokio::time::sleep(Duration::from_millis(interval_ms)).await;

        if !enabled {
            *lock(&state.last_hash) = None;
            hidden_reported = false;
            update_status(&app, &state, |st| st.watching = false);
            continue;
        }

        let read = tauri::async_runtime::spawn_blocking(move || read_once(max_bytes)).await;
        let reading = match read {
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

        match reading {
            Reading::Empty | Reading::NonText => {
                *lock(&state.last_hash) = None;
                hidden_reported = false;
            }
            Reading::Hidden => {
                // Gleicher Inhalt bleibt unbeachtet, bis der Hinweis verschwindet.
                *lock(&state.last_hash) = None;
                if !hidden_reported {
                    hidden_reported = true;
                    let _ = app.emit(EVT_SKIPPED, SkipReason::PasswordManagerHint);
                }
            }
            Reading::Text { text, truncated } => {
                hidden_reported = false;
                let fingerprint = digest(&text);
                {
                    let mut last = lock(&state.last_hash);
                    if *last == Some(fingerprint) {
                        continue;
                    }
                    *last = Some(fingerprint);
                }

                let reason = if text.trim().is_empty() {
                    Some(SkipReason::Empty)
                } else if truncated {
                    Some(SkipReason::TooLarge)
                } else {
                    state.rules_snapshot().first_match(&text)
                };

                if let Some(reason) = reason {
                    let _ = app.emit(EVT_SKIPPED, reason);
                    continue;
                }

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
        }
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
