// Verhindert ein zusätzliches Konsolenfenster unter Windows (hier nur Linux, aber Standard für Tauri-Apps).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tooly_lib::run()
}
