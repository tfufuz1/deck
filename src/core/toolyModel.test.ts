import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  createRule,
  entryToDocument,
  isToolyDocId,
  reconcileToolyDocs,
  skipMessage,
  titleForEntry,
  toolyDocId,
  toolyEntryIdOf,
  validateRuleDraft,
  validateSettingsDraft,
  copyOfMirroredDoc,
  editsUserContent,
  toolyCopyDocId,
  TOOLY_FOLDER_ID,
} from './toolyModel.ts';
import type { ToolyEntry, ToolySettings } from './toolyBridge.ts';
import type { DocumentRecord } from './types.ts';

function entry(id: number, text: string, pinned = false, createdAt = 1_700_000_000_000): ToolyEntry {
  return { id, text, hash: `h${id}`, createdAt, pinned };
}

/** Minimales Nutzer-Dokument, nur mit den Feldern, die die Abgleich-Logik liest. */
function localDoc(id: string, content = 'lokal'): DocumentRecord {
  return {
    id,
    title: id,
    path: `Zwischenablage/${id}.md`,
    folderId: TOOLY_FOLDER_ID,
    zone: 'workspace',
    format: 'markdown',
    formatLocked: false,
    agentKind: 'none',
    targetAgents: [],
    content,
    tags: [],
    pinned: false,
    bookmarks: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  } as unknown as DocumentRecord;
}

const baseSettings: ToolySettings = {
  watchingEnabled: true,
  pollIntervalMs: 400,
  maxEntries: 200,
  maxEntryBytes: 1_048_576,
  shortcutTrigger: 'CTRL+ALT+V',
  rules: [],
};

describe('Verlaufs-Kennungen', () => {
  it('bildet IDs hin und her und lehnt Fremdes ab', () => {
    assert.equal(toolyDocId(42), 'doc-tooly-42');
    assert.equal(toolyEntryIdOf('doc-tooly-42'), 42);
    assert.equal(isToolyDocId('doc-tooly-7'), true);
    assert.equal(isToolyDocId('doc-local-1'), false);
    assert.equal(toolyEntryIdOf('doc-local-1'), null);
    assert.equal(toolyEntryIdOf('doc-tooly-abc'), null);
    assert.equal(toolyEntryIdOf('doc-tooly-0'), null);
  });
});

describe('Titel und Abbildung', () => {
  it('nimmt die erste nicht-leere Zeile und kürzt lange Titel', () => {
    assert.equal(titleForEntry(entry(1, '\n  \nHallo Welt\nzweite Zeile')), 'Hallo Welt');
    const long = 'x'.repeat(100);
    const title = titleForEntry(entry(1, long));
    assert.equal(title.length, 58);
    assert.ok(title.endsWith('…'));
  });

  it('gibt leeren Einträgen einen Ersatztitel', () => {
    assert.equal(titleForEntry(entry(9, '   \n  ')), 'Zwischenablage #9');
  });

  it('bildet einen Eintrag als Dokument im Zwischenablage-Ordner ab', () => {
    const doc = entryToDocument(entry(5, '{"a": 1}', true));
    assert.equal(doc.id, 'doc-tooly-5');
    assert.equal(doc.folderId, TOOLY_FOLDER_ID);
    assert.equal(doc.zone, 'workspace');
    assert.equal(doc.pinned, true);
    assert.deepEqual(doc.tags, ['tooly']);
    assert.equal(doc.createdAt, new Date(1_700_000_000_000).toISOString());
    assert.equal(doc.content, '{"a": 1}');
  });
});

describe('Abgleich mit dem Verlauf des Motors', () => {
  it('fügt neue Einträge vorne ein und lässt lokale Dokumente unberührt', () => {
    const docs = [localDoc('doc-notiz-1'), localDoc('doc-notiz-2')];
    const next = reconcileToolyDocs(docs, [entry(2, 'neu'), entry(1, 'alt')]);
    assert.deepEqual(
      next.map((d) => d.id),
      ['doc-tooly-2', 'doc-tooly-1', 'doc-notiz-1', 'doc-notiz-2'],
    );
    assert.equal(next[2], docs[0]);
  });

  it('entfernt gespiegelte Dokumente, die der Motor nicht mehr kennt', () => {
    const docs = [...reconcileToolyDocs([], [entry(1, 'a'), entry(2, 'b')])];
    const next = reconcileToolyDocs(docs, [entry(2, 'b')]);
    assert.deepEqual(next.map((d) => d.id), ['doc-tooly-2']);
  });

  it('aktualisiert Anheften und Inhalt, behält aber gesperrtes Format', () => {
    const first = reconcileToolyDocs([], [entry(3, '{"x":1}')]);
    const locked = { ...first[0], format: 'markdown' as const, formatLocked: true };
    const next = reconcileToolyDocs([locked], [entry(3, '{"x":2}', true, 1_800_000_000_000)]);
    assert.equal(next[0].pinned, true);
    assert.equal(next[0].content, '{"x":2}');
    assert.equal(next[0].format, 'markdown');
  });

  it('gibt bei unveränderter Lage dieselbe Referenz zurück', () => {
    const docs = reconcileToolyDocs([localDoc('doc-a')], [entry(1, 'a')]);
    const again = reconcileToolyDocs(docs, [entry(1, 'a')]);
    assert.equal(again, docs);
  });
});

describe('Meldungen und Formulare', () => {
  it('formuliert Meldungen für ausgeschlossene Clips', () => {
    assert.match(skipMessage({ kind: 'passwordManagerHint' }) ?? '', /Passwort/);
    assert.match(
      skipMessage({ kind: 'textRule', ruleId: 'r', ruleName: 'API-Token' }) ?? '',
      /API-Token/,
    );
    assert.match(skipMessage({ kind: 'tooLarge' }) ?? '', /zu groß/);
    assert.equal(skipMessage({ kind: 'empty' }), null);
  });

  it('verlangt Name und Muster für Regeln', () => {
    assert.ok(validateRuleDraft({ name: '  ', pattern: 'x' }));
    assert.ok(validateRuleDraft({ name: 'n', pattern: '' }));
    assert.equal(validateRuleDraft({ name: 'n', pattern: 'x' }), null);
  });

  it('erzeugt eindeutige Regel-IDs', () => {
    const now = 1_700_000_000_000;
    const first = createRule({ name: ' Token ', pattern: ' ^sk- ' }, [], now);
    assert.equal(first.name, 'Token');
    assert.equal(first.pattern, '^sk-');
    assert.equal(first.enabled, true);
    const second = createRule({ name: 'b', pattern: 'b' }, [first], now);
    assert.notEqual(second.id, first.id);
  });

  it('prüft Einstellungen gegen die Grenzen des Motors', () => {
    assert.equal(validateSettingsDraft(baseSettings), null);
    assert.ok(validateSettingsDraft({ ...baseSettings, pollIntervalMs: 10 }));
    assert.ok(validateSettingsDraft({ ...baseSettings, maxEntries: 1_000_000 }));
    assert.ok(validateSettingsDraft({ ...baseSettings, maxEntryBytes: 10 }));
    assert.ok(validateSettingsDraft({ ...baseSettings, shortcutTrigger: '  ' }));
    assert.ok(validateSettingsDraft({ ...baseSettings, pollIntervalMs: 400.5 }));
  });
});

describe('Bearbeitbare Kopien', () => {
  it('erzeugt eine feste Kopien-ID pro Eintrag', () => {
    assert.equal(toolyCopyDocId(5), 'doc-copy-5');
    assert.equal(toolyCopyDocId(5), toolyCopyDocId(5));
  });

  it('macht aus einem gespiegelten Dokument ein lokales ohne Verlaufs-Markierung', () => {
    const mirrored = entryToDocument(entry(8, 'Text', true));
    const copy = copyOfMirroredDoc(mirrored, toolyCopyDocId(8));
    assert.equal(copy.id, 'doc-copy-8');
    assert.deepEqual(copy.tags, []);
    assert.equal(copy.pinned, false);
    assert.equal(copy.content, 'Text');
    assert.equal(copy.path, 'Zwischenablage/kopie-8.txt');
    assert.equal(isToolyDocId(copy.id), false);
  });

  it('unterscheidet Inhaltsänderungen von Anheften', () => {
    const doc = entryToDocument(entry(1, 'a'));
    assert.equal(editsUserContent(doc, { ...doc, content: 'b' }), true);
    assert.equal(editsUserContent(doc, { ...doc, title: 'Neu' }), true);
    assert.equal(editsUserContent(doc, { ...doc, tags: [] }), true);
    assert.equal(editsUserContent(doc, { ...doc, pinned: true }), false);
    assert.equal(editsUserContent(doc, { ...doc, format: 'json' }), false);
  });
});
