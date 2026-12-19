/**
 * @fileoverview Reine Modelllogik für die Anbindung an den Tooly-Motor.
 *
 * Der Motor (Rust, `src-tauri/`) besitzt den Zwischenablage-Verlauf. Die Oberfläche spiegelt
 * die Einträge als Dokumente mit der Kennung `doc-tooly-<id>` in den bestehenden Zustand,
 * damit Suche, Ordner, Anheften und Kopieren ohne Umbau funktionieren.
 *
 * Diese Datei hat keine Seiteneffekte und keine Tauri-Abhängigkeit. Dadurch ist sie mit
 * `bun test` prüfbar.
 *
 * @module core/toolyModel
 */

import { detectDocumentFormat } from './formatEngine.ts';
import type { DocId, DocumentRecord, FolderId } from './types.ts';
import type {
  ToolyEntry,
  ToolyRule,
  ToolySettings,
  ToolySkipReason,
} from './toolyBridge.ts';

/** Kennung-Präfix aller gespiegelten Verlaufseinträge. */
export const TOOLY_DOC_PREFIX = 'doc-tooly-';
/** Ordner, in dem Verlaufseinträge erscheinen (bestehender Zwischenablage-Ordner). */
export const TOOLY_FOLDER_ID = 'folder-inbox' as FolderId;
/** Markierung für gespiegelte Einträge. */
export const TOOLY_TAG = 'tooly';

/** Grenzen wie im Backend (`src-tauri/src/settings.rs`). Die Prüfung dort bleibt maßgeblich. */
export const TOOLY_LIMITS = {
  pollIntervalMs: { min: 150, max: 5_000 },
  maxEntries: { min: 10, max: 5_000 },
  maxEntryBytes: { min: 1_024, max: 8 * 1024 * 1024 },
} as const;

export function toolyDocId(entryId: number): DocId {
  return `${TOOLY_DOC_PREFIX}${entryId}` as DocId;
}

export function isToolyDocId(id: string): boolean {
  return id.startsWith(TOOLY_DOC_PREFIX);
}

/**
 * Kennung der bearbeitbaren Kopie eines Verlaufseintrags. Feste ID pro Eintrag, damit
 * wiederholte Änderungen immer dieselbe Kopie treffen.
 */
export function toolyCopyDocId(entryId: number): DocId {
  return `doc-copy-${entryId}` as DocId;
}

/** Kopie eines gespiegelten Dokuments als lokales, bearbeitbares Dokument. */
export function copyOfMirroredDoc(doc: DocumentRecord, copyId: DocId): DocumentRecord {
  const entryId = toolyEntryIdOf(doc.id);
  return {
    ...doc,
    id: copyId,
    path: entryId === null ? doc.path : `Zwischenablage/kopie-${entryId}.txt`,
    tags: doc.tags.filter((t) => t !== TOOLY_TAG),
    pinned: false,
    sourceApp: 'Tooly (Kopie)',
  };
}

/**
 * `true`, wenn ein Update Nutzerinhalt ändert (Text, Titel, Notiz, Tags).
 * Reines Anheften oder Format-Sperren gilt nicht als Inhaltsänderung.
 */
export function editsUserContent(before: DocumentRecord, after: DocumentRecord): boolean {
  return (
    before.content !== after.content ||
    before.title !== after.title ||
    (before.note ?? '') !== (after.note ?? '') ||
    before.tags.join('\u0000') !== after.tags.join('\u0000')
  );
}

/** Liefert die Verlaufs-ID eines gespiegelten Dokuments oder `null`. */
export function toolyEntryIdOf(id: string): number | null {
  if (!isToolyDocId(id)) return null;
  const raw = Number(id.slice(TOOLY_DOC_PREFIX.length));
  return Number.isInteger(raw) && raw > 0 ? raw : null;
}

/** Erste nicht-leere Zeile, gekürzt. Leere Einträge bekommen einen Ersatztitel. */
export function titleForEntry(entry: ToolyEntry): string {
  const firstLine = entry.text.split('\n').map((l) => l.trim()).find((l) => l.length > 0);
  if (!firstLine) return `Zwischenablage #${entry.id}`;
  return firstLine.length > 60 ? `${firstLine.slice(0, 57)}…` : firstLine;
}

/** Bildet einen Verlaufseintrag als Dokument ab. */
export function entryToDocument(entry: ToolyEntry): DocumentRecord {
  const iso = new Date(entry.createdAt).toISOString();
  return {
    id: toolyDocId(entry.id),
    title: titleForEntry(entry),
    path: `Zwischenablage/tooly-${entry.id}.txt`,
    folderId: TOOLY_FOLDER_ID,
    zone: 'workspace',
    format: detectDocumentFormat(entry.text).format,
    formatLocked: false,
    agentKind: 'none',
    targetAgents: [],
    content: entry.text,
    tags: [TOOLY_TAG],
    pinned: entry.pinned,
    sourceApp: 'Tooly',
    bookmarks: [],
    createdAt: iso,
    updatedAt: iso,
  };
}

/**
 * Gleicht die gespiegelten Dokumente mit dem Verlauf des Motors ab.
 *
 * - Einträge, die im Motor fehlen, verschwinden aus der Oberfläche.
 * - Neue Einträge kommen dazu.
 * - Geänderte Einträge (Inhalt, Anheften) werden aktualisiert.
 * - Nicht gespiegelte Dokumente bleiben unverändert und in ihrer Reihenfolge.
 *
 * Gibt dieselbe Referenz zurück, wenn sich nichts geändert hat. So rendert React nicht unnötig neu.
 */
export function reconcileToolyDocs(
  docs: readonly DocumentRecord[],
  entries: readonly ToolyEntry[],
): DocumentRecord[] {
  const currentMirrored = docs.filter((d) => isToolyDocId(d.id));
  const currentById = new Map(currentMirrored.map((d) => [d.id as string, d]));
  const others = docs.filter((d) => !isToolyDocId(d.id));

  const mirrored = entries.map((entry) => {
    const fresh = entryToDocument(entry);
    const previous = currentById.get(fresh.id);
    if (!previous) return fresh;
    if (
      previous.content === fresh.content &&
      previous.pinned === fresh.pinned &&
      previous.updatedAt === fresh.updatedAt &&
      previous.title === fresh.title
    ) {
      return previous;
    }
    return {
      ...previous,
      title: fresh.title,
      content: fresh.content,
      pinned: fresh.pinned,
      updatedAt: fresh.updatedAt,
      // Ein vom Nutzer gesperrtes Format bleibt erhalten.
      format: previous.formatLocked ? previous.format : fresh.format,
    };
  });

  const unchanged =
    mirrored.length === currentMirrored.length &&
    mirrored.every((doc, i) => doc === currentMirrored[i]);
  if (unchanged) return docs as DocumentRecord[];

  return [...mirrored, ...others];
}

/** Toast-Text für einen ausgeschlossenen Clip. `null` heißt: nichts anzeigen. */
export function skipMessage(reason: ToolySkipReason): string | null {
  switch (reason.kind) {
    case 'passwordManagerHint':
      return 'Passwort erkannt: Eintrag wurde nicht gespeichert.';
    case 'textRule':
      return `Regel „${reason.ruleName}“: Eintrag wurde nicht gespeichert.`;
    case 'tooLarge':
      return 'Eintrag ist zu groß: nicht gespeichert.';
    case 'empty':
      return null;
  }
}

/** Entwurf einer Ausschlussregel aus dem Formular. */
export interface RuleDraft {
  name: string;
  pattern: string;
}

/** Prüft ein Regel-Formular. Gibt eine Meldung zurück oder `null`. Das Muster prüft das Backend. */
export function validateRuleDraft(draft: RuleDraft): string | null {
  if (draft.name.trim().length === 0) return 'Bitte einen Namen für die Regel angeben.';
  if (draft.pattern.trim().length === 0) return 'Bitte ein Muster angeben.';
  return null;
}

/** Erzeugt eine neue Regel. Die ID ist eindeutig gegenüber den vorhandenen Regeln. */
export function createRule(
  draft: RuleDraft,
  existing: readonly ToolyRule[],
  now: number = Date.now(),
): ToolyRule {
  let n = 0;
  let id = `rule-${now.toString(36)}`;
  while (existing.some((r) => r.id === id)) {
    n += 1;
    id = `rule-${now.toString(36)}-${n}`;
  }
  return { id, name: draft.name.trim(), pattern: draft.pattern.trim(), enabled: true };
}

/** Prüft Einstellungen gegen die Grenzen des Motors. Gibt die erste Meldung zurück oder `null`. */
export function validateSettingsDraft(settings: ToolySettings): string | null {
  const { pollIntervalMs, maxEntries, maxEntryBytes } = TOOLY_LIMITS;
  if (
    !Number.isInteger(settings.pollIntervalMs) ||
    settings.pollIntervalMs < pollIntervalMs.min ||
    settings.pollIntervalMs > pollIntervalMs.max
  ) {
    return `Abfrageintervall: ${pollIntervalMs.min} bis ${pollIntervalMs.max} ms.`;
  }
  if (
    !Number.isInteger(settings.maxEntries) ||
    settings.maxEntries < maxEntries.min ||
    settings.maxEntries > maxEntries.max
  ) {
    return `Verlaufsgröße: ${maxEntries.min} bis ${maxEntries.max} Einträge.`;
  }
  if (
    !Number.isInteger(settings.maxEntryBytes) ||
    settings.maxEntryBytes < maxEntryBytes.min ||
    settings.maxEntryBytes > maxEntryBytes.max
  ) {
    return 'Maximale Eintragsgröße liegt außerhalb der Grenzen.';
  }
  if (settings.shortcutTrigger.trim().length === 0) {
    return 'Bitte einen Kurzbefehl angeben (Beispiel: CTRL+ALT+V).';
  }
  return null;
}
