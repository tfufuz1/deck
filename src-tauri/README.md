# Tooly – Rust-Motor (Tauri 2)

Der Motor hinter dem Fenster. Er übernimmt, was die WebView unter Wayland nicht kann:

| Modul | Aufgabe | Technik |
| --- | --- | --- |
| `clipboard.rs` | Zwischenablage lesen, überwachen, schreiben | `wl-clipboard-rs` → `ext-data-control-v1` (KWin), Fallback `wlr-data-control`; `Tracker` trifft die Entscheidungen |
| `shortcut.rs` | globaler Kurzbefehl | XDG-Portal `GlobalShortcuts` (`ashpd`) |
| `rules.rs` | Ausschlussregeln | MIME-Hinweis für Passwortmanager (fest), Regex-Muster (frei) |
| `history.rs` | Verlauf | Deduplizierung per SHA-256, Anheften, atomare Speicherung (0600) |
| `settings.rs` | Einstellungen | validiert, mit festen Grenzen |
| `commands.rs` | Schnittstelle zum Frontend | Tauri-Befehle und Ereignisse |

## Zielsystem: MX Linux, KDE Plasma 6, Wayland

Benötigte Pakete (Debian-Basis, wie MX Linux):

```bash
sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev \
  libayatana-appindicator3-dev libssl-dev build-essential pkg-config \
  xdg-desktop-portal-kde
```

`xdg-desktop-portal-kde` ist für den globalen Kurzbefehl wichtig. Ohne diese Schnittstelle
meldet der Motor `No such interface org.freedesktop.portal.GlobalShortcuts` und läuft ohne Kurzbefehl weiter.

Rust (stable, ≥ 1.85) über rustup, Node/Bun für das Frontend.

### Entwicklung starten

```bash
bun install
bun run tauri dev        # startet Vite (Port 3000) und die Tauri-App
```

### Desktop-Eintrag (Portal-Identität)

Damit KDE den Kurzbefehl dem Programm zuordnet, den Eintrag installieren:

```bash
install -Dm644 packaging/de.tfufuz.tooly.desktop ~/.local/share/applications/de.tfufuz.tooly.desktop
```

## Globaler Kurzbefehl

Standard: `CTRL+ALT+V`. Beim ersten Start fragt KDE nach der Bestätigung.

Kombinationen mit Modifikator sind zuverlässig. Einzelne Tasten wie Pause können unter KDE-Wayland
lautlos ausfallen. Die Änderung des Kürzels erfolgt über die Einstellungen (`update_settings`).

**Rückfallebene** ohne Portal: In den KDE-Systemeinstellungen unter *Tastenkombinationen → Eigener Kurzbefehl*
einen Befehl `tooly --toggle` hinterlegen. Die laufende Instanz erhält das Argument über das
Single-Instance-Plugin (Weiterleitung über den Sitzungsbus).

## Einstellungen und Dateien

- Einstellungen: `~/.config/tooly/settings.json`
- Verlauf: `~/.local/share/tooly/history.json` (Modus 0600, enthält Klartext)

Regeln werden über das Feld `rules` gepflegt. Jede Regel ist ein Regex, der bei einem Treffer den Clip verwirft.
Ungültige Muster werden beim Speichern abgelehnt und benannt.

### Ausschluss von Passwörtern

Passwortmanager (z. B. KeePassXC) setzen beim Kopieren den MIME-Typ `x-kde-passwordManagerHint`.
Tooly erkennt diesen Hinweis, **liest den Inhalt dann gar nicht** und speichert nichts.
Dieser Schutz ist fest eingebaut und lässt sich nicht abschalten.

Regeln nach Fensternamen gibt es bewusst nicht. Unter Wayland kann ein Programm den aktiven Fensternamen nicht abfragen.

### Release-Paket

```bash
bun run tauri build --bundles deb   # erzeugt src-tauri/target/release/bundle/deb/Tooly_*.deb
sudo apt install ./src-tauri/target/release/bundle/deb/Tooly_*.deb
```

## Frontend-Brücke

`src/core/toolyBridge.ts` ist die typisierte Schnittstelle zum Backend: Befehle (`tooly.snapshot()`,
`tooly.copyEntry(id)`, `tooly.updateSettings(...)` …) und Ereignisse (`onToolyHistoryChanged`, `onToolyStatus`,
`onToolySkipped`). `isToolyAvailable()` ist im Browser `false`. Die Oberfläche bindet die Brücke noch nicht ein.

## Tests

```bash
cd src-tauri
cargo test                                   # Unit-Tests (Regeln, Verlauf, Einstellungen)
cargo clippy --all-targets                   # Lint
```

Die Entscheidungslogik (`Tracker`: neu, bekannt, Passwort-Hinweis, Regel, Leerzeichen, Übergröße, eigener Schreibvorgang)
ist vollständig durch Unit-Tests abgedeckt.

Die Wayland-Integrationstests brauchen einen laufenden Compositor und `wl-clipboard`:

```bash
TOOLY_WAYLAND_TESTS=1 cargo test -- --ignored
```

Sie prüfen Schreiben und Lesen, den Passwortmanager-Hinweis und die Größenbegrenzung.
Geprüft wurden sie gegen einen headless Sway (wlr-data-control). Auf KWin (ext-data-control-v1) sind sie
noch nicht gelaufen. Das ist der erste Test auf dem Zielrechner.

## Bekannte Grenzen (Stand dieses Commits)

- **Abfragebasierte Überwachung:** Die Zwischenablage wird alle `pollIntervalMs` (Standard 400 ms) gelesen.
  Ein Lesevorgang hat ein Zeitlimit von 2 s. Antwortet die Quell-App nicht, bleibt genau ein Lesevorgang offen,
  und der Status meldet das. Ein ereignisgesteuerter Betrieb direkt über `ext-data-control-v1` ist nicht umgesetzt.
  Er ließe sich auf dem Test-Compositor (Sway, nur wlr) nicht prüfen.
- **Nur Text:** Bilder und andere Formate werden ignoriert.
- **Automatisches Einfügen** ist nicht enthalten. Standard: Tooly setzt den Eintrag in die Zwischenablage, Strg+V
  macht der Nutzer. Eine Variante über das RemoteDesktop-Portal (libei) ist als Zusatz vorgesehen.
- **Fokus:** Ob das Fenster nach dem Kurzbefehl den Fokus erhält, hängt vom Compositor ab. Auf dem Zielsystem prüfen.
- **arboard** wird nicht verwendet. Die Bibliothek liest und schreibt nur, liefert aber keine Änderungsereignisse
  und keine MIME-Typen. Beides braucht die Passwort-Regel. Die Protokollunterstützung (ext-data-control via
  wl-clipboard-rs) ist identisch.
- **Content-Security-Policy:** In `tauri.conf.json` ist `csp: null`, solange das Frontend die Tauri-Schnittstelle
  noch nicht nutzt. Vor dem Ausliefern setzen.
