//! Clipboard-Verlauf: Deduplizierung über Hash, Anheften, Obergrenze, atomare Persistenz.
//!
//! Der Verlauf enthält Klartext aus der Zwischenablage. Die Datei wird deshalb
//! mit Modus 0600 geschrieben und nur atomar ersetzt (tmp + rename).

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: u64,
    pub text: String,
    pub hash: String,
    /// Unix-Zeit in Millisekunden. Wird bei jeder erneuten Verwendung aktualisiert.
    pub created_at: u64,
    pub pinned: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredOwned {
    next_id: u64,
    entries: Vec<Entry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StoredRef<'a> {
    next_id: u64,
    entries: &'a [Entry],
}

/// SHA-256 eines Textes. Dient als Fingerabdruck für Deduplizierung und Selbst-Erkennung.
pub fn digest(text: &str) -> [u8; 32] {
    Sha256::digest(text.as_bytes()).into()
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub struct History {
    /// Neueste zuerst.
    entries: Vec<Entry>,
    next_id: u64,
    max_entries: usize,
}

impl History {
    pub fn empty(max_entries: usize) -> Self {
        Self {
            entries: Vec::new(),
            next_id: 1,
            max_entries,
        }
    }

    /// Lädt den Verlauf. Fehlt die Datei, startet ein leerer Verlauf.
    /// Ist sie beschädigt, wird sie als `.corrupt` gesichert und der Verlauf startet leer.
    pub fn load(path: &Path, max_entries: usize) -> Self {
        let bytes = match fs::read(path) {
            Ok(b) => b,
            Err(_) => return Self::empty(max_entries),
        };
        match serde_json::from_slice::<StoredOwned>(&bytes) {
            Ok(stored) => {
                let mut history = Self {
                    entries: stored.entries,
                    next_id: stored.next_id.max(1),
                    max_entries,
                };
                history.enforce_limit();
                history
            }
            Err(err) => {
                let backup = path.with_extension("json.corrupt");
                let _ = fs::rename(path, &backup);
                eprintln!(
                    "tooly: history.json unlesbar ({err}), gesichert nach {}",
                    backup.display()
                );
                Self::empty(max_entries)
            }
        }
    }

    /// Schreibt den Verlauf atomar mit Modus 0600.
    pub fn save(&self, path: &Path) -> io::Result<()> {
        let json = serde_json::to_vec(&StoredRef {
            next_id: self.next_id,
            entries: &self.entries,
        })
        .map_err(io::Error::other)?;

        let tmp = path.with_extension("json.tmp");
        {
            let mut file = OpenOptions::new()
                .write(true)
                .create(true)
                .truncate(true)
                .mode(0o600)
                .open(&tmp)?;
            file.write_all(&json)?;
            file.sync_all()?;
        }
        fs::rename(&tmp, path)
    }

    /// Speichert einen neuen Text. Existiert er bereits, wandert der Eintrag nach oben.
    /// Gibt die ID des (neuen oder verschobenen) Eintrags zurück.
    pub fn record(&mut self, text: &str, now: u64) -> u64 {
        let hash = to_hex(&digest(text));
        if let Some(pos) = self.entries.iter().position(|e| e.hash == hash) {
            let mut entry = self.entries.remove(pos);
            entry.created_at = now;
            let id = entry.id;
            self.entries.insert(0, entry);
            return id;
        }

        let id = self.next_id;
        self.next_id += 1;
        self.entries.insert(
            0,
            Entry {
                id,
                text: text.to_owned(),
                hash,
                created_at: now,
                pinned: false,
            },
        );
        self.enforce_limit();
        id
    }

    /// Bewegt einen vorhandenen Eintrag nach oben (z. B. nach erneutem Kopieren).
    pub fn touch(&mut self, id: u64, now: u64) -> bool {
        match self.entries.iter().position(|e| e.id == id) {
            Some(pos) => {
                let mut entry = self.entries.remove(pos);
                entry.created_at = now;
                self.entries.insert(0, entry);
                true
            }
            None => false,
        }
    }

    pub fn get(&self, id: u64) -> Option<&Entry> {
        self.entries.iter().find(|e| e.id == id)
    }

    pub fn list(&self) -> &[Entry] {
        &self.entries
    }

    pub fn delete(&mut self, id: u64) -> bool {
        let before = self.entries.len();
        self.entries.retain(|e| e.id != id);
        self.entries.len() != before
    }

    pub fn set_pinned(&mut self, id: u64, pinned: bool) -> bool {
        match self.entries.iter_mut().find(|e| e.id == id) {
            Some(entry) => {
                entry.pinned = pinned;
                true
            }
            None => false,
        }
    }

    /// Entfernt alle nicht angehefteten Einträge.
    pub fn clear_unpinned(&mut self) {
        self.entries.retain(|e| e.pinned);
    }

    pub fn set_max_entries(&mut self, max_entries: usize) {
        self.max_entries = max_entries;
        self.enforce_limit();
    }

    /// Wirft die ältesten nicht angehefteten Einträge hinaus, bis das Limit eingehalten wird.
    fn enforce_limit(&mut self) {
        while self.entries.len() > self.max_entries {
            match self.entries.iter().rposition(|e| !e.pinned) {
                Some(idx) => {
                    self.entries.remove(idx);
                }
                None => break,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn duplicate_moves_to_top_without_new_entry() {
        let mut h = History::empty(10);
        let a = h.record("alpha", 1);
        let _b = h.record("beta", 2);
        let a_again = h.record("alpha", 3);

        assert_eq!(a, a_again);
        assert_eq!(h.list().len(), 2);
        assert_eq!(h.list()[0].text, "alpha");
        assert_eq!(h.list()[0].created_at, 3);
    }

    #[test]
    fn limit_drops_oldest_unpinned_and_keeps_pinned() {
        let mut h = History::empty(2);
        let pinned = h.record("keep", 1);
        h.set_pinned(pinned, true);
        h.record("one", 2);
        h.record("two", 3);

        let texts: Vec<&str> = h.list().iter().map(|e| e.text.as_str()).collect();
        assert_eq!(texts.len(), 2);
        assert!(texts.contains(&"keep"));
        assert!(texts.contains(&"two"));
        assert!(!texts.contains(&"one"));
    }

    #[test]
    fn touch_and_delete_and_clear() {
        let mut h = History::empty(10);
        let a = h.record("a", 1);
        let b = h.record("b", 2);
        assert!(h.touch(a, 5));
        assert_eq!(h.list()[0].id, a);

        assert!(h.delete(b));
        assert!(!h.delete(b));

        let p = h.record("p", 6);
        h.set_pinned(p, true);
        h.clear_unpinned();
        assert_eq!(h.list().len(), 1);
        assert_eq!(h.list()[0].id, p);
    }

    #[test]
    fn save_and_load_roundtrip_with_private_mode() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!("tooly-test-{}", now_ms()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("history.json");

        let mut h = History::empty(10);
        h.record("persist me", 1);
        h.save(&path).unwrap();

        let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);

        let loaded = History::load(&path, 10);
        assert_eq!(loaded.list().len(), 1);
        assert_eq!(loaded.list()[0].text, "persist me");

        let _ = fs::remove_dir_all(&dir);
    }
}
