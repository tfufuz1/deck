/**
 * @fileoverview Typisierte Brücke zum Tauri-Backend (`src-tauri/`, Tooly-Motor).
 *
 * Spiegelt die Rust-Typen in `src-tauri/src/` 1:1 (camelCase im JSON).
 * Läuft nur in der Tauri-App. Im Browser liefert `isToolyAvailable()` false, und die
 * Aufrufe schlagen mit einer klaren Meldung fehl, statt still ins Leere zu laufen.
 *
 * @module core/toolyBridge
 */

import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

export interface ToolyRule {
  id: string;
  name: string;
  enabled: boolean;
  /** Regulärer Ausdruck. Trifft er zu, wird der Clip nicht gespeichert. */
  pattern: string;
}

export interface ToolySettings {
  /** Pause-Schalter für die Überwachung. */
  watchingEnabled: boolean;
  /** Abfrageintervall in Millisekunden (150 bis 5000). */
  pollIntervalMs: number;
  /** Verlaufsgröße (10 bis 5000). Angeheftete Einträge werden nie verdrängt. */
  maxEntries: number;
  /** Größere Clips werden nicht gespeichert. */
  maxEntryBytes: number;
  /** Kurzbefehl im XDG-Format, z. B. `CTRL+ALT+V`. */
  shortcutTrigger: string;
  rules: ToolyRule[];
}

export interface ToolyEntry {
  id: number;
  text: string;
  hash: string;
  /** Unix-Zeit in Millisekunden. */
  createdAt: number;
  pinned: boolean;
}

export interface ToolyStatus {
  watching: boolean;
  backend: string;
  lastError: string | null;
  shortcutBound: boolean;
  shortcutTriggerDescription: string | null;
  shortcutError: string | null;
}

export interface ToolySnapshot {
  settings: ToolySettings;
  entries: ToolyEntry[];
  status: ToolyStatus;
}

/** Grund, warum ein Clip nicht im Verlauf landet. Enthält keinen Inhalt. */
export type ToolySkipReason =
  | { kind: 'passwordManagerHint' }
  | { kind: 'textRule'; ruleId: string; ruleName: string }
  | { kind: 'tooLarge' }
  | { kind: 'empty' };

export const TOOLY_EVENTS = {
  historyChanged: 'tooly://history-changed',
  status: 'tooly://status',
  skipped: 'tooly://skipped',
} as const;

/** `true` nur innerhalb der Tauri-App, nicht im Browser. */
export function isToolyAvailable(): boolean {
  return isTauri();
}

export const tooly = {
  snapshot: () => invoke<ToolySnapshot>('get_snapshot'),
  listEntries: () => invoke<ToolyEntry[]>('list_entries'),
  status: () => invoke<ToolyStatus>('get_status'),
  copyEntry: (id: number) => invoke<void>('copy_entry', { id }),
  /** Setzt beliebigen Text in die Zwischenablage. Der Verlauf bleibt unverändert. */
  copyText: (text: string) => invoke<void>('copy_text', { text }),
  deleteEntry: (id: number) => invoke<void>('delete_entry', { id }),
  setPinned: (id: number, pinned: boolean) => invoke<void>('set_pinned', { id, pinned }),
  clearHistory: () => invoke<void>('clear_history'),
  /** Validiert im Backend und gibt die gespeicherten Einstellungen zurück. */
  updateSettings: (settings: ToolySettings) => invoke<ToolySettings>('update_settings', { settings }),
};

/** Abonniert Änderungen am Verlauf. Die Callback-Funktion lädt danach die Liste neu. */
export function onToolyHistoryChanged(callback: () => void): Promise<UnlistenFn> {
  return listen(TOOLY_EVENTS.historyChanged, () => callback());
}

export function onToolyStatus(callback: (status: ToolyStatus) => void): Promise<UnlistenFn> {
  return listen<ToolyStatus>(TOOLY_EVENTS.status, (event) => callback(event.payload));
}

export function onToolySkipped(callback: (reason: ToolySkipReason) => void): Promise<UnlistenFn> {
  return listen<ToolySkipReason>(TOOLY_EVENTS.skipped, (event) => callback(event.payload));
}
