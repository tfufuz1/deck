/**
 * @fileoverview Overlay Modals and Drawers for ContextDeck Studio:
 * 1. **CommandPaletteModal** (`Ctrl+K` / `Ctrl+Shift+P`): Fuzzy document jump,
 *    `>` command execution, `@` outline symbol navigation, and `:` go-to-line.
 * 2. **PromptPackerDrawer** (Repomix-style): Multi-document tree with live token metrics,
 *    XML/Markdown/JSON/Plain output styles, compression transforms, mandatory secret redaction,
 *    and Copy/Download.
 * 3. **DiffConfirmModal**: Unified Myers Line Diff used both for the Zone B
 *    **Schreibschutz-Gate** (explicit security save confirmation) and 2-way comparison.
 * 4. **MergeDocsModal**: CopyQ multi-item merge (Plain, Markdown Sections, Anthropic XML, JSON Array).
 *
 * @module components/Modals
 */

import {
  Check,
  Combine,
  Command,
  Copy,
  Download,
  FileCode2,
  Hash,
  Keyboard,
  Package,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { estimateTokensO200k, packDocumentsForPrompt } from '../core/aiAnalyzers.ts';
import { extractOutlineSymbols, FORMAT_META } from '../core/formatEngine.ts';
import type {
  DocId,
  DocumentRecord,
  MergeMode,
  PromptPackRequest,
  PromptPackStyle,
} from '../core/types.ts';
import { computeLineDiff, mergeDocuments } from '../core/workspaceTools.ts';
import { StudioTooltip } from './StudioPrimitives.tsx';

/* -------------------------------------------------------------------------- */
/* 1. Keyboard-Navigable Command Palette Modal                                */
/* -------------------------------------------------------------------------- */

export interface PaletteCommand {
  id: string;
  label: string;
  shortcut?: string;
  category: string;
  run: () => void;
}

interface CommandPaletteModalProps {
  open: boolean;
  onClose: () => void;
  documents: DocumentRecord[];
  activeDoc: DocumentRecord | null;
  commands: PaletteCommand[];
  onSelectDoc: (id: DocId) => void;
  onJumpToLine?: (lineNumber: number) => void;
}

type PaletteEntry =
  | { kind: 'command'; id: string; cmd: PaletteCommand }
  | { kind: 'doc'; id: string; doc: DocumentRecord }
  | { kind: 'symbol'; id: string; label: string; line: number };

export function CommandPaletteModal({
  open,
  onClose,
  documents,
  activeDoc,
  commands,
  onSelectDoc,
  onJumpToLine,
}: CommandPaletteModalProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);

  const mode = query.startsWith('>')
    ? 'commands'
    : query.startsWith('@')
      ? 'symbols'
      : 'all';
  const cleanQuery = query.replace(/^[>@]\s*/, '').toLowerCase();

  const symbols = useMemo(
    () => (activeDoc ? extractOutlineSymbols(activeDoc.content, activeDoc.format) : []),
    [activeDoc],
  );

  const filteredCommands = useMemo(
    () =>
      mode === 'symbols'
        ? []
        : commands
            .filter(
              (c) =>
                !cleanQuery ||
                c.label.toLowerCase().includes(cleanQuery) ||
                c.category.toLowerCase().includes(cleanQuery),
            )
            .slice(0, 10),
    [mode, commands, cleanQuery],
  );

  const filteredDocs = useMemo(
    () =>
      mode === 'commands' || mode === 'symbols'
        ? []
        : documents
            .filter(
              (d) =>
                !cleanQuery ||
                d.title.toLowerCase().includes(cleanQuery) ||
                d.path.toLowerCase().includes(cleanQuery) ||
                d.format.toLowerCase().includes(cleanQuery),
            )
            .slice(0, 10),
    [mode, documents, cleanQuery],
  );

  const filteredSymbols = useMemo(
    () =>
      mode === 'symbols'
        ? symbols.filter((s) => !cleanQuery || s.label.toLowerCase().includes(cleanQuery))
        : [],
    [mode, symbols, cleanQuery],
  );

  const entries: PaletteEntry[] = useMemo(
    () => [
      ...filteredCommands.map((cmd) => ({ kind: 'command' as const, id: cmd.id, cmd })),
      ...filteredDocs.map((doc) => ({ kind: 'doc' as const, id: doc.id, doc })),
      ...filteredSymbols.map((sym) => ({
        kind: 'symbol' as const,
        id: sym.id,
        label: sym.label,
        line: sym.line,
      })),
    ],
    [filteredCommands, filteredDocs, filteredSymbols],
  );

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, open]);

  if (!open) return null;

  const executeEntry = (entry: PaletteEntry | undefined) => {
    if (!entry) return;
    if (entry.kind === 'command') {
      entry.cmd.run();
    } else if (entry.kind === 'doc') {
      onSelectDoc(entry.doc.id);
    } else if (entry.kind === 'symbol') {
      onJumpToLine?.(entry.line);
    }
    setQuery('');
    onClose();
  };

  let runningIdx = -1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 p-4 pt-16"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Befehlspalette"
    >
      <div
        className="studio-popover w-full max-w-xl overflow-hidden rounded-xl border"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center gap-2 border-b px-3.5 py-2.5"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <Command className="h-4 w-4 shrink-0" style={{ color: 'var(--zone-a-accent-strong)' }} />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (entries.length > 0) {
                  setSelectedIndex((i) => (i + 1) % entries.length);
                }
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (entries.length > 0) {
                  setSelectedIndex((i) => (i - 1 + entries.length) % entries.length);
                }
              } else if (e.key === 'Enter') {
                e.preventDefault();
                executeEntry(entries[selectedIndex] ?? entries[0]);
              }
            }}
            placeholder="Dokumente suchen, '>' für Befehle, '@' für Symbole..."
            aria-label="Befehlspalette Suche"
            className="w-full bg-transparent text-sm outline-none"
            style={{ color: 'var(--text-primary)' }}
          />
          <StudioTooltip title="Schließen" shortcut="Esc" side="bottom">
            <button
              type="button"
              onClick={onClose}
              aria-label="Schließen"
              className="rounded p-1 hover:bg-black/5 dark:hover:bg-white/10"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="h-4 w-4" />
            </button>
          </StudioTooltip>
        </div>

        {/* Fast Mode Switcher Chips */}
        <div
          className="flex items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px]"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-hairline)',
          }}
        >
          <div className="flex items-center gap-1">
            {(
              [
                { id: 'all', label: 'Alles', prefix: '', hint: 'Dokumente & Befehle gemeinsam durchsuchen' },
                { id: 'commands', label: '> Befehle', prefix: '> ', hint: 'Nur Aktionen & Kurzbefehle anzeigen' },
                { id: 'symbols', label: '@ Symbole', prefix: '@ ', hint: 'Zu Überschriften, XML-Tags & Tabellen im aktuellen Dokument springen' },
              ] as const
            ).map((tab) => {
              const active = mode === tab.id;
              return (
                <StudioTooltip key={tab.id} title={tab.label} hint={tab.hint} side="bottom">
                  <button
                    type="button"
                    onClick={() => setQuery(tab.prefix)}
                    className="rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-semibold transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--zone-a-tint)' : 'var(--bg-surface)',
                      borderColor: active ? 'var(--zone-a-accent)' : 'var(--border-hairline)',
                      color: active ? 'var(--zone-a-accent-strong)' : 'var(--text-secondary)',
                    }}
                  >
                    {tab.label}
                  </button>
                </StudioTooltip>
              );
            })}
          </div>
          <span className="hidden font-mono text-[10px] sm:inline" style={{ color: 'var(--text-muted)' }}>
            ↑↓ wählen · Enter ausführen · Esc schließen
          </span>
        </div>

        <div className="max-h-96 overflow-y-auto p-2 space-y-2">
          {filteredCommands.length > 0 && (
            <div>
              <div className="px-2 py-1 text-[10px] font-semibold tracking-wide" style={{ color: 'var(--text-muted)' }}>
                Befehle ({filteredCommands.length})
              </div>
              {filteredCommands.map((cmd) => {
                runningIdx += 1;
                const idx = runningIdx;
                const isSelected = idx === selectedIndex;
                return (
                  <button
                    key={cmd.id}
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => executeEntry({ kind: 'command', id: cmd.id, cmd })}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors"
                    style={{
                      backgroundColor: isSelected ? 'var(--zone-a-tint)' : undefined,
                    }}
                  >
                    <span style={{ color: 'var(--text-primary)' }}>
                      <span className="mr-1.5 opacity-60">{cmd.category}:</span>
                      <span className={isSelected ? 'font-semibold' : ''}>{cmd.label}</span>
                    </span>
                    {cmd.shortcut && (
                      <kbd
                        className="rounded border px-1 py-0.5 font-mono text-[10px]"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          borderColor: 'var(--border-hairline)',
                          color: 'var(--text-muted)',
                        }}
                      >
                        {cmd.shortcut}
                      </kbd>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {filteredDocs.length > 0 && (
            <div>
              <div className="px-2 py-1 text-[10px] font-semibold tracking-wide" style={{ color: 'var(--text-muted)' }}>
                Dokumente ({filteredDocs.length})
              </div>
              {filteredDocs.map((doc) => {
                runningIdx += 1;
                const idx = runningIdx;
                const isSelected = idx === selectedIndex;
                return (
                  <button
                    key={doc.id}
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => executeEntry({ kind: 'doc', id: doc.id, doc })}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors"
                    style={{
                      backgroundColor: isSelected ? 'var(--zone-a-tint)' : undefined,
                    }}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <FileCode2
                        className="h-3.5 w-3.5 shrink-0"
                        style={{
                          color:
                            doc.zone === 'governance'
                              ? 'var(--zone-b-accent-strong)'
                              : 'var(--zone-a-accent-strong)',
                        }}
                      />
                      <span className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                        {doc.title}
                      </span>
                      <span className="truncate font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {doc.path}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      {doc.zone === 'governance' ? 'Tresor' : 'Clip'} · {FORMAT_META[doc.format].short}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {filteredSymbols.length > 0 && (
            <div>
              <div className="px-2 py-1 text-[10px] font-semibold tracking-wide" style={{ color: 'var(--text-muted)' }}>
                Symbole in {activeDoc?.title}
              </div>
              {filteredSymbols.map((sym) => {
                runningIdx += 1;
                const idx = runningIdx;
                const isSelected = idx === selectedIndex;
                return (
                  <button
                    key={sym.id}
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() =>
                      executeEntry({
                        kind: 'symbol',
                        id: sym.id,
                        label: sym.label,
                        line: sym.line,
                      })
                    }
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors"
                    style={{
                      backgroundColor: isSelected ? 'var(--zone-a-tint)' : undefined,
                      color: 'var(--text-primary)',
                    }}
                  >
                    <span className="flex items-center gap-2 font-mono">
                      <Hash className="h-3 w-3 opacity-60" />
                      {sym.label}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      Zeile {sym.line}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {entries.length === 0 && (
            <div className="py-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              <Search className="mx-auto mb-1.5 h-4 w-4 opacity-50" />
              Keine Treffer für „{query}“
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 1b. Keyboard Shortcuts & Fast-Editing Cheat-Sheet Modal                    */
/* -------------------------------------------------------------------------- */

interface KeyboardShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: Array<{
  title: string;
  items: Array<{ keys: string; desc: string }>;
}> = [
  {
    title: 'Zwischenablage-Navigation (CopyQ / Ditto)',
    items: [
      { keys: '↑ / ↓  oder  k / j', desc: 'Zum vorherigen / nächsten Element springen' },
      { keys: 'Strg+↑ / Strg+↓', desc: 'Auch aus dem Editor zum nächsten / vorigen Element' },
      { keys: 'Pos1 / Ende · Bild↑/↓', desc: 'Anfang, Ende oder 5 Einträge weiter springen' },
      { keys: 'Enter  (⇧+Enter)', desc: 'Aktives Element sofort kopieren (oder als Klartext)' },
      { keys: 'Strg+⇧+C', desc: 'Aktives Element direkt aus dem Editor kopieren' },
      { keys: 'Strg+⇧+G', desc: 'Kopier-Gruppe gesammelt kopieren (oder Clip hinzufügen)' },
      { keys: 'Alt+Q', desc: 'Nächstes Element sequenziell (1→N / Stapel) kopieren' },
      { keys: 'Alt+1 … Alt+9', desc: 'Schnell-Slot #1–#9 sofort kopieren' },
    ],
  },
  {
    title: 'Schnellaktionen & Bearbeitung',
    items: [
      { keys: 'e  /  F2', desc: 'Direkt im Editor (e) oder inline in der Liste (F2) bearbeiten' },
      { keys: 'Esc', desc: 'Editor/Suche verlassen & zurück zur ↑/↓-Navigation' },
      { keys: 'p  (oder Alt+P)', desc: 'Aktives Element anheften oder lösen' },
      { keys: 'd  /  Entf', desc: 'Aktives Element duplizieren oder löschen (mit Rückgängig)' },
      { keys: 'Alt+N  /  Alt+V', desc: 'Neuen Clip anlegen / aus Zwischenablage erfassen' },
      { keys: '/', desc: 'Suche fokussieren (↑/↓ wählt, Enter kopiert Treffer)' },
    ],
  },
  {
    title: 'Schnelle Textbearbeitung im Editor',
    items: [
      { keys: 'Strg+Z / Strg+Y', desc: 'Änderung rückgängig machen / wiederherstellen' },
      { keys: 'Strg+H', desc: 'Suchen & Ersetzen im aktiven Dokument öffnen' },
      { keys: 'Tab / ⇧+Tab', desc: 'Zeile oder Auswahl um 2 Leerzeichen ein- / ausrücken' },
      { keys: 'Strg+D', desc: 'Aktuelle Zeile sofort duplizieren' },
      { keys: 'Alt+↑ / Alt+↓', desc: 'Aktuelle Zeile nach oben / unten verschieben' },
      { keys: 'Strg+E', desc: 'Zwischen Vorschau, Split und Quelltext wechseln' },
    ],
  },
  {
    title: 'Bereiche, Ansicht & Werkzeuge',
    items: [
      { keys: 'Strg+K', desc: 'Befehlspalette, Dokumente & Symbole (@) öffnen' },
      { keys: 'Alt+⇧+1 / 2 / 3', desc: 'Zwischenablage / Dokumente / Bibliothek öffnen' },
      { keys: 'Strg+Alt+A  /  Strg+,', desc: 'LLM & Coding wechseln / Einstellungen öffnen' },
      { keys: 'Strg+B  /  Strg+I', desc: 'Verlaufsliste / Werkzeug-Panel ein- oder ausblenden' },
      { keys: 'F3  /  Strg+⇧+X', desc: 'Split-Vergleich (A ↔ B) / Prompt-Packer öffnen' },
      { keys: '?  /  F1', desc: 'Diese Tastaturkürzel-Übersicht anzeigen' },
    ],
  },
];

export function KeyboardShortcutsModal({ open, onClose }: KeyboardShortcutsModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Tastaturkürzel und Schnellbedienung"
    >
      <div
        className="studio-popover flex max-h-[84vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div className="flex items-center gap-2">
            <Keyboard className="h-4 w-4" style={{ color: 'var(--zone-a-accent-strong)' }} />
            <div>
              <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                Tastaturkürzel &amp; Schnellbedienung
              </h2>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Alle Werkzeuge und Bearbeitungsfunktionen sind per Maus-Tooltip und Tastatur erreichbar.
              </p>
            </div>
          </div>
          <StudioTooltip title="Schließen" shortcut="Esc" side="bottom">
            <button
              type="button"
              onClick={onClose}
              aria-label="Tastaturkürzel schließen"
              className="rounded p-1 hover:bg-black/5 dark:hover:bg-white/10"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="h-4 w-4" />
            </button>
          </StudioTooltip>
        </div>

        <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-5 md:grid-cols-2">
          {SHORTCUT_GROUPS.map((group) => (
            <section
              key={group.title}
              className="rounded-lg border p-3.5 space-y-2.5"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
              }}
            >
              <h3
                className="text-xs font-bold tracking-tight"
                style={{ color: 'var(--zone-a-accent-strong)' }}
              >
                {group.title}
              </h3>
              <div className="divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
                {group.items.map((item) => (
                  <div
                    key={item.keys}
                    className="flex items-center justify-between gap-3 py-1.5 text-xs"
                  >
                    <span style={{ color: 'var(--text-secondary)' }}>{item.desc}</span>
                    <kbd
                      className="shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold whitespace-nowrap"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {item.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        <div
          className="flex items-center justify-between border-t px-5 py-2.5 text-[11px]"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-hairline)',
            color: 'var(--text-muted)',
          }}
        >
          <span>Tipp: Doppelklick auf einen Vorschau-Absatz wechselt direkt in die Bearbeitung.</span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border px-3 py-1 text-xs font-semibold"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          >
            Schließen
          </button>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Repomix-Inspired Interactive Prompt Packer Drawer                       */
/* -------------------------------------------------------------------------- */

interface PromptPackerDrawerProps {
  open: boolean;
  onClose: () => void;
  documents: DocumentRecord[];
  initialSelectedIds: DocId[];
  onCopyResult: (text: string, label: string) => void;
}

export function PromptPackerDrawer({
  open,
  onClose,
  documents,
  initialSelectedIds,
  onCopyResult,
}: PromptPackerDrawerProps) {
  const [pickedIds, setPickedIds] = useState<Set<DocId>>(
    () => new Set(initialSelectedIds.length > 0 ? initialSelectedIds : documents.slice(0, 3).map((d) => d.id)),
  );
  const [req, setReq] = useState<PromptPackRequest>({
    style: 'xml',
    includeDirectoryTree: true,
    includeLineNumbers: false,
    stripComments: false,
    removeEmptyLines: false,
    truncateBase64: true,
    redactSecrets: true,
    parsableEscape: false,
    maxTokensPerPart: 120000,
  });
  const [copied, setCopied] = useState(false);

  const selectedDocs = useMemo(
    () => documents.filter((d) => pickedIds.has(d.id)),
    [documents, pickedIds],
  );

  const packed = useMemo(() => packDocumentsForPrompt(selectedDocs, req), [selectedDocs, req]);

  if (!open) return null;

  const toggleDoc = (id: DocId) => {
    setPickedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const fullOutput = packed.parts.join('\n\n<!-- === TEIL-TRENNER === -->\n\n');

  const handleDownload = () => {
    const ext = req.style === 'xml' ? 'xml' : req.style === 'markdown' ? 'md' : req.style === 'json' ? 'json' : 'txt';
    const blob = new Blob([fullOutput], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `contextdeck-prompt-pack.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/55"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Interaktiver Prompt-Packer"
    >
      <div
        className="flex h-full w-full max-w-4xl flex-col border-l shadow-2xl"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-5 py-3"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4" style={{ color: 'var(--zone-a-accent-strong)' }} />
            <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
              Interaktiver Prompt-Packer (Repomix-Engine)
            </h2>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-mono text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              {selectedDocs.length} Dateien · {packed.totalTokens.toLocaleString('de-DE')} Tokens
              {packed.totalRedactions > 0 ? ` · ${packed.totalRedactions} Secrets geschwärzt` : ''}
            </span>
            <button type="button" onClick={onClose} aria-label="Packer schließen" style={{ color: 'var(--text-muted)' }}>
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-12">
          {/* Left: Token-Count-Tree & Options */}
          <div
            className="flex flex-col overflow-y-auto border-r p-4 space-y-4 md:col-span-5"
            style={{ borderColor: 'var(--border-hairline)' }}
          >
            <div>
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                Token-Count-Tree (Auswahl)
              </div>
              <div className="space-y-1">
                {documents.map((doc) => {
                  const checked = pickedIds.has(doc.id);
                  const tok = estimateTokensO200k(doc.content);
                  return (
                    <label
                      key={doc.id}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-xs"
                      style={{
                        backgroundColor: checked ? 'var(--zone-a-tint)' : 'var(--bg-canvas)',
                        borderColor: checked ? 'var(--zone-a-border)' : 'var(--border-hairline)',
                      }}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleDoc(doc.id)}
                          className="accent-blue-500"
                        />
                        <span className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                          {doc.title}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {tok} Tok
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="border-t pt-3 space-y-2.5" style={{ borderColor: 'var(--border-hairline)' }}>
              <label className="block space-y-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                <span className="font-semibold">Ausgabeformat</span>
                <select
                  value={req.style}
                  onChange={(e) => setReq((r) => ({ ...r, style: e.target.value as PromptPackStyle }))}
                  className="w-full rounded border px-2 py-1.5 text-xs"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <option value="xml">XML (&lt;prompt_pack&gt; · Anthropic-optimiert)</option>
                  <option value="markdown">Markdown (Überschriften &amp; Code-Fences)</option>
                  <option value="json">JSON (Strukturiertes Objekt)</option>
                  <option value="plain">Plain-Text (Trennlinien)</option>
                </select>
              </label>

              {(
                [
                  ['redactSecrets', 'Secrets automatisch schwärzen (empfohlen)'],
                  ['includeDirectoryTree', 'Verzeichnisstruktur voranstellen'],
                  ['includeLineNumbers', 'Zeilennummern einfügen'],
                  ['stripComments', 'Kommentare entfernen (Token sparen)'],
                  ['removeEmptyLines', 'Leerzeilen komprimieren'],
                  ['parsableEscape', 'XML-Zeichen strikt escapen'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex cursor-pointer items-center gap-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
                  <input
                    type="checkbox"
                    checked={req[key]}
                    onChange={() => setReq((r) => ({ ...r, [key]: !r[key] }))}
                    className="accent-blue-500"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Right: Live Output Preview */}
          <div className="flex min-h-0 flex-col p-4 md:col-span-7" style={{ backgroundColor: 'var(--bg-canvas)' }}>
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                Live-Vorschau ({packed.parts.length} Paket-Teil{packed.parts.length > 1 ? 'e' : ''})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onCopyResult(fullOutput, 'Prompt-Paket');
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                  className="flex items-center gap-1 rounded px-3 py-1 text-xs font-semibold text-white"
                  style={{ backgroundColor: 'var(--zone-a-accent)' }}
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copied ? 'Kopiert!' : 'Paket kopieren'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-medium"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export</span>
                </button>
              </div>
            </div>

            <pre
              className="flex-1 overflow-auto whitespace-pre-wrap break-words rounded-md border p-3 font-mono text-[11px] leading-relaxed"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-primary)',
              }}
            >
              {fullOutput}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Schreibschutz-Gate / Myers Diff Confirmation Modal                      */
/* -------------------------------------------------------------------------- */

interface DiffConfirmModalProps {
  open: boolean;
  title: string;
  subtitle: string;
  reasons: string[];
  oldText: string;
  newText: string;
  confirmLabel?: string;
  onCancel: () => void;
  onConfirm?: () => void;
}

export function DiffConfirmModal({
  open,
  title,
  subtitle,
  reasons,
  oldText,
  newText,
  confirmLabel = 'Änderungen bestätigen & speichern',
  onCancel,
  onConfirm,
}: DiffConfirmModalProps) {
  const diffLines = useMemo(() => computeLineDiff(oldText, newText), [oldText, newText]);
  if (!open) return null;

  const added = diffLines.filter((d) => d.type === 'add').length;
  const removed = diffLines.filter((d) => d.type === 'remove').length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onCancel}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border shadow-2xl"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--zone-b-border)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-start justify-between border-b px-5 py-3.5"
          style={{
            backgroundColor: 'var(--zone-b-tint)',
            borderColor: 'var(--zone-b-border)',
          }}
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" style={{ color: 'var(--zone-b-accent-strong)' }} />
            <div>
              <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                {title}
              </h2>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                {subtitle}
              </p>
            </div>
          </div>
          <button type="button" onClick={onCancel} aria-label="Schließen" style={{ color: 'var(--text-muted)' }}>
            <X className="h-4 w-4" />
          </button>
        </div>

        {reasons.length > 0 && (
          <div className="border-b px-5 py-2.5 text-xs space-y-1" style={{ borderColor: 'var(--border-hairline)' }}>
            <div className="font-semibold" style={{ color: 'var(--zone-b-accent-strong)' }}>
              Sicherheitsrelevante Änderungen erkannt:
            </div>
            <ul className="list-disc pl-4" style={{ color: 'var(--text-secondary)' }}>
              {reasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex-1 overflow-auto p-4 font-mono text-xs leading-5" style={{ backgroundColor: 'var(--bg-canvas)' }}>
          {diffLines.map((line, idx) => {
            const bg =
              line.type === 'add'
                ? 'oklch(0.32 0.08 148 / 0.35)'
                : line.type === 'remove'
                  ? 'oklch(0.32 0.10 25 / 0.35)'
                  : 'transparent';
            const prefix = line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' ';
            return (
              <div key={idx} className="flex gap-3 px-2" style={{ backgroundColor: bg }}>
                <span className="w-8 shrink-0 text-right opacity-50 tabular-nums">
                  {line.oldLineNo ?? ''}
                </span>
                <span className="w-8 shrink-0 text-right opacity-50 tabular-nums">
                  {line.newLineNo ?? ''}
                </span>
                <span className="w-3 shrink-0 font-bold">{prefix}</span>
                <span className="whitespace-pre-wrap break-all">{line.text}</span>
              </div>
            );
          })}
        </div>

        <div
          className="flex items-center justify-between border-t px-5 py-3"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <span className="font-mono text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
            <span style={{ color: 'var(--status-ok)' }}>+{added}</span> /{' '}
            <span style={{ color: 'var(--status-err)' }}>-{removed}</span> Zeilen
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded border px-3 py-1.5 text-xs font-medium"
              style={{
                backgroundColor: 'var(--bg-surface-muted)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-primary)',
              }}
            >
              {onConfirm ? 'Abbrechen' : 'Schließen'}
            </button>
            {onConfirm && (
              <button
                type="button"
                onClick={onConfirm}
                className="rounded px-3.5 py-1.5 text-xs font-semibold text-white"
                style={{ backgroundColor: 'var(--zone-b-accent)' }}
              >
                {confirmLabel}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. CopyQ Multi-Document Merge Modal                                        */
/* -------------------------------------------------------------------------- */

interface MergeDocsModalProps {
  open: boolean;
  docs: DocumentRecord[];
  onClose: () => void;
  onConfirmMerge: (title: string, format: DocumentRecord['format'], content: string) => void;
}

export function MergeDocsModal({ open, docs, onClose, onConfirmMerge }: MergeDocsModalProps) {
  const [mode, setMode] = useState<MergeMode>('anthropic-xml');
  const merged = useMemo(() => mergeDocuments(docs, mode), [docs, mode]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Einträge zusammenführen"
    >
      <div
        className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border shadow-2xl"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div className="flex items-center gap-2">
            <Combine className="h-4 w-4" style={{ color: 'var(--zone-a-accent-strong)' }} />
            <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
              {docs.length} Einträge zusammenführen (CopyQ Merge)
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Schließen" style={{ color: 'var(--text-muted)' }}>
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto flex-1">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(
              [
                ['anthropic-xml', 'Anthropic XML'],
                ['markdown-sections', 'Markdown'],
                ['json-array', 'JSON-Array'],
                ['plain', 'Plain-Text'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setMode(id)}
                className="rounded border px-2.5 py-1.5 text-xs font-semibold"
                style={{
                  backgroundColor: mode === id ? 'var(--zone-a-tint)' : 'var(--bg-canvas)',
                  borderColor: mode === id ? 'var(--zone-a-accent)' : 'var(--border-hairline)',
                  color: mode === id ? 'var(--zone-a-accent-strong)' : 'var(--text-secondary)',
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <pre
            className="max-h-72 overflow-auto rounded-md border p-3 font-mono text-[11px]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)',
            }}
          >
            {merged.content}
          </pre>
        </div>

        <div
          className="flex justify-end gap-2 border-t px-5 py-3"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="rounded border px-3 py-1.5 text-xs font-medium"
            style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-secondary)' }}
          >
            Abbrechen
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirmMerge(merged.title, merged.format, merged.content);
              onClose();
            }}
            className="rounded px-3.5 py-1.5 text-xs font-semibold text-white"
            style={{ backgroundColor: 'var(--zone-a-accent)' }}
          >
            Als neues Dokument erstellen
          </button>
        </div>
      </div>
    </div>
  );
}
