/**
 * @fileoverview React-Hook für den Tooly-Motor. Lädt Einstellungen und Verlauf, hält den Status
 * aktuell und meldet Änderungen an die Oberfläche weiter. Außerhalb der Tauri-App ist der Hook inaktiv.
 *
 * @module core/useToolyEngine
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { UnlistenFn } from '@tauri-apps/api/event';

import {
  isToolyAvailable,
  onToolyHistoryChanged,
  onToolySkipped,
  onToolyStatus,
  tooly,
  type ToolyEntry,
  type ToolySettings,
  type ToolySkipReason,
  type ToolyStatus,
} from './toolyBridge.ts';

export interface ToolyEngineOptions {
  /** Wird mit dem vollständigen Verlauf aufgerufen, nach dem Laden und bei jeder Änderung. */
  onEntries: (entries: ToolyEntry[]) => void;
  /** Wird aufgerufen, wenn ein Clip ausgeschlossen wurde. */
  onSkipped: (reason: ToolySkipReason) => void;
}

export interface ToolyEngine {
  /** `true` nur innerhalb der Tauri-App. */
  available: boolean;
  /** Einstellungen, sobald der Motor geantwortet hat. */
  settings: ToolySettings | null;
  /** Laufzeitstatus (Überwachung, Kurzbefehl). */
  status: ToolyStatus | null;
  /** Fehler beim Laden des Motors, z. B. wenn er nicht erreichbar ist. */
  loadError: string | null;
  /**
   * Speichert Einstellungen. Gibt `null` bei Erfolg zurück, sonst die Meldung des Motors.
   */
  saveSettings: (next: ToolySettings) => Promise<string | null>;
  /** Setzt Text in die Zwischenablage. `false`, wenn der Motor nicht verfügbar ist. */
  copyText: (text: string) => Promise<boolean>;
}

function errorText(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message;
  return 'Unbekannter Fehler';
}

export function useToolyEngine(options: ToolyEngineOptions): ToolyEngine {
  const [available] = useState(() => isToolyAvailable());
  const [settings, setSettings] = useState<ToolySettings | null>(null);
  const [status, setStatus] = useState<ToolyStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Callbacks über Refs, damit die Ereignis-Abos nicht bei jedem Render neu entstehen.
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    if (!available) return;
    let disposed = false;
    const unlisteners: Promise<UnlistenFn>[] = [];

    tooly
      .snapshot()
      .then((snapshot) => {
        if (disposed) return;
        setSettings(snapshot.settings);
        setStatus(snapshot.status);
        setLoadError(null);
        optionsRef.current.onEntries(snapshot.entries);
      })
      .catch((err: unknown) => {
        if (!disposed) setLoadError(errorText(err));
      });

    unlisteners.push(
      onToolyHistoryChanged(() => {
        tooly
          .listEntries()
          .then((entries) => {
            if (!disposed) optionsRef.current.onEntries(entries);
          })
          .catch(() => {
            // Ein fehlgeschlagenes Nachladen ist unkritisch: der nächste Ereignis-Aufruf holt den Stand nach.
          });
      }),
    );
    unlisteners.push(
      onToolyStatus((next) => {
        if (!disposed) setStatus(next);
      }),
    );
    unlisteners.push(
      onToolySkipped((reason) => {
        if (!disposed) optionsRef.current.onSkipped(reason);
      }),
    );

    return () => {
      disposed = true;
      for (const unlisten of unlisteners) {
        void unlisten.then((fn) => fn());
      }
    };
  }, [available]);

  const saveSettings = useCallback(async (next: ToolySettings): Promise<string | null> => {
    try {
      const saved = await tooly.updateSettings(next);
      setSettings(saved);
      return null;
    } catch (err) {
      return errorText(err);
    }
  }, []);

  const copyText = useCallback(
    async (text: string): Promise<boolean> => {
      if (!available) return false;
      try {
        await tooly.copyText(text);
        return true;
      } catch {
        return false;
      }
    },
    [available],
  );

  return useMemo(
    () => ({ available, settings, status, loadError, saveSettings, copyText }),
    [available, settings, status, loadError, saveSettings, copyText],
  );
}
