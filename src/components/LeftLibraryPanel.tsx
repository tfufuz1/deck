/**
 * @fileoverview Compact Reusable Library Panel hosted directly inside the Permanent Left Sidebar.
 *
 * Keeps Textbausteine, Code-Snippets, and Dokument-Vorlagen always one click away right beside
 * the open editor without leaving the current document:
 * - Segmented filter tabs (`Alle`, `Text`, `Code`, `Vorl.`) + instant search
 * - 1-click Copy (with TextMate expansion), 1-click Insert into active editor, 1-click New Clip
 * - Inline quick-create / quick-edit form + Save Active Clip to Library
 * - Button to open the full-canvas Library Catalog (`Vollansicht`) when needed
 *
 * @module components/LeftLibraryPanel
 */

import {
  BookPlus,
  Check,
  Code2,
  Copy,
  CornerDownLeft,
  FilePlus2,
  FileText,
  Maximize2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { FORMAT_META } from '../core/formatEngine.ts';
import { DOCUMENT_TEMPLATES, type DocumentTemplate } from '../core/seedData.ts';
import { resolveSnippetKind } from '../core/suiteHierarchy.ts';
import type {
  DocumentFormat,
  DocumentRecord,
  SnippetDefinition,
  SnippetId,
  SnippetKind,
  WorkspaceSettings,
} from '../core/types.ts';
import { expandTextMateSnippet } from '../core/workspaceTools.ts';
import { StudioTooltip } from './StudioPrimitives.tsx';

export interface LeftLibraryPanelProps {
  settings: WorkspaceSettings;
  snippets: SnippetDefinition[];
  activeDoc: DocumentRecord | null;
  activeDraftContent: string;
  libraryFullViewOpen: boolean;
  onToggleLibraryFullView: () => void;
  onAddSnippet: (snippet: Omit<SnippetDefinition, 'id'>) => void;
  onUpdateSnippet: (id: SnippetId, patch: Omit<SnippetDefinition, 'id'>) => void;
  onDeleteSnippet: (id: SnippetId) => void;
  onCopyText: (text: string, label: string) => void;
  onInsertSnippetIntoActive: (expanded: string) => void;
  onCreateClipFromSnippet: (snippet: SnippetDefinition, expanded: string) => void;
  onCreateFromTemplate: (tpl: DocumentTemplate) => void;
  onCloseMobile?: () => void;
}

type LeftLibFilter = 'all' | 'textblock' | 'code-snippet' | 'templates';

const QUICK_LANGUAGES = ['TypeScript', 'Bash', 'SQL', 'JSON', 'YAML', 'TOML', 'Python', 'Markdown'];

export function LeftLibraryPanel({
  settings,
  snippets,
  activeDoc,
  activeDraftContent,
  libraryFullViewOpen,
  onToggleLibraryFullView,
  onAddSnippet,
  onUpdateSnippet,
  onDeleteSnippet,
  onCopyText,
  onInsertSnippetIntoActive,
  onCreateClipFromSnippet,
  onCreateFromTemplate,
  onCloseMobile,
}: LeftLibraryPanelProps) {
  const [filter, setFilter] = useState<LeftLibFilter>('all');
  const [query, setQuery] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Compact inline create/edit form right inside the left rail
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<SnippetId | null>(null);
  const [formKind, setFormKind] = useState<SnippetKind>('textblock');
  const [formLanguage, setFormLanguage] = useState('TypeScript');
  const [formTitle, setFormTitle] = useState('');
  const [formPrefix, setFormPrefix] = useState('');
  const [formRepo, setFormRepo] = useState('Eigene Bausteine');
  const [formFormat, setFormFormat] = useState<DocumentFormat>('markdown');
  const [formBody, setFormBody] = useState('');

  const visibleTemplates = useMemo(() => {
    return DOCUMENT_TEMPLATES.filter((tpl) => {
      if (tpl.zone === 'governance') {
        if (!settings.enableLlmCodingModule) return false;
        if (
          settings.showAllAgentConfigs ||
          !tpl.targetAgents ||
          settings.enabledAgents.length === 0
        ) {
          return true;
        }
        return tpl.targetAgents.some((a) => settings.enabledAgents.includes(a));
      }
      if (tpl.format === 'xml' && !settings.enableXmlPromptTools) return false;
      return true;
    });
  }, [settings]);

  const textBlocks = useMemo(
    () => snippets.filter((s) => resolveSnippetKind(s) === 'textblock'),
    [snippets],
  );
  const codeSnippets = useMemo(
    () => snippets.filter((s) => resolveSnippetKind(s) === 'code-snippet'),
    [snippets],
  );

  const q = query.trim().toLowerCase();

  const matchesQuery = (s: SnippetDefinition) => {
    if (!q) return true;
    return (
      s.title.toLowerCase().includes(q) ||
      s.prefix.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q) ||
      (s.language ?? '').toLowerCase().includes(q) ||
      s.body.toLowerCase().includes(q)
    );
  };

  const filteredSnippets = useMemo(() => {
    const pool =
      filter === 'textblock'
        ? textBlocks
        : filter === 'code-snippet'
          ? codeSnippets
          : filter === 'all'
            ? snippets
            : [];
    return pool.filter(matchesQuery);
  }, [filter, textBlocks, codeSnippets, snippets, q]);

  const filteredTemplates = useMemo(() => {
    if (filter !== 'all' && filter !== 'templates') return [];
    return visibleTemplates.filter((t) => {
      if (!q) return true;
      return (
        t.label.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.defaultFilename.toLowerCase().includes(q)
      );
    });
  }, [filter, visibleTemplates, q]);

  const markCopied = (key: string, text: string, label: string) => {
    onCopyText(text, label);
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((cur) => (cur === key ? null : cur));
    }, 1200);
  };

  const openQuickCreate = (kind: SnippetKind) => {
    setEditingId(null);
    setFormKind(kind);
    setFormLanguage(kind === 'code-snippet' ? 'TypeScript' : '');
    setFormTitle('');
    setFormPrefix('');
    setFormRepo(kind === 'code-snippet' ? 'Eigene Code-Snippets' : 'Eigene Bausteine');
    setFormFormat(kind === 'code-snippet' ? 'plaintext' : 'markdown');
    setFormBody('');
    setFormOpen(true);
  };

  const openQuickEdit = (snip: SnippetDefinition) => {
    const kind = resolveSnippetKind(snip);
    setEditingId(snip.id);
    setFormKind(kind);
    setFormLanguage(snip.language || (kind === 'code-snippet' ? 'TypeScript' : ''));
    setFormTitle(snip.title);
    setFormPrefix(snip.prefix);
    setFormRepo(snip.repository);
    setFormFormat(snip.format);
    setFormBody(snip.body);
    setFormOpen(true);
  };

  const saveFromActiveDoc = () => {
    if (!activeDoc) return;
    const isCodeLike =
      activeDoc.format === 'json' ||
      activeDoc.format === 'jsonc' ||
      activeDoc.format === 'yaml' ||
      activeDoc.format === 'toml';
    setEditingId(null);
    setFormKind(isCodeLike ? 'code-snippet' : 'textblock');
    setFormLanguage(isCodeLike ? FORMAT_META[activeDoc.format].short : '');
    setFormTitle(activeDoc.title);
    setFormPrefix(
      activeDoc.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '')
        .slice(0, 12) || 'clip',
    );
    setFormRepo(isCodeLike ? 'Eigene Code-Snippets' : 'Eigene Bausteine');
    setFormFormat(activeDoc.format);
    setFormBody(activeDraftContent || activeDoc.content);
    setFormOpen(true);
  };

  const handleSubmit = () => {
    if (!formTitle.trim() || !formBody.trim()) return;
    const payload: Omit<SnippetDefinition, 'id'> = {
      kind: formKind,
      language: formKind === 'code-snippet' ? formLanguage.trim() || 'Code' : undefined,
      title: formTitle.trim(),
      repository: formRepo.trim() || 'Eigene Bausteine',
      prefix:
        formPrefix
          .trim()
          .replace(/^\/+/, '')
          .replace(/\s+/g, '') || 'snippet',
      description:
        formKind === 'code-snippet'
          ? `Code-Snippet (${formLanguage || 'Code'})`
          : 'Wiederverwendbarer Textbaustein',
      format: formFormat,
      body: formBody,
    };
    if (editingId) {
      onUpdateSnippet(editingId, payload);
    } else {
      onAddSnippet(payload);
    }
    setFormOpen(false);
    setEditingId(null);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Compact Header Toolbar */}
      <div
        className="flex h-9 shrink-0 items-center justify-between gap-1 border-b px-2.5"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-hairline)',
        }}
      >
        <span
          className="truncate text-[11.5px] font-bold tracking-tight"
          style={{ color: 'var(--text-primary)' }}
        >
          Bibliothek
        </span>

        <div className="flex shrink-0 items-center gap-0.5">
          <StudioTooltip
            title="Neuer Textbaustein oder Code-Snippet"
            hint="Erstellt direkt hier in der Seitenleiste einen neuen wiederverwendbaren Baustein"
            side="bottom"
          >
            <button
              type="button"
              onClick={() => openQuickCreate(filter === 'code-snippet' ? 'code-snippet' : 'textblock')}
              aria-label="Neuen Bibliotheks-Eintrag anlegen"
              className="flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)]"
              style={{ color: 'var(--zone-a-accent-strong)' }}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </StudioTooltip>

          {activeDoc && (
            <StudioTooltip
              title="Aktiven Eintrag sichern"
              hint={`Übernimmt „${activeDoc.title}“ direkt in die Bibliothek`}
              side="bottom"
            >
              <button
                type="button"
                onClick={saveFromActiveDoc}
                aria-label="Aktiven Eintrag als Baustein sichern"
                className="flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)]"
                style={{ color: 'var(--text-secondary)' }}
              >
                <BookPlus className="h-3.5 w-3.5" />
              </button>
            </StudioTooltip>
          )}

          <StudioTooltip
            title={libraryFullViewOpen ? 'Vollansicht schließen' : 'Bibliothek als Vollansicht öffnen'}
            hint="Zeigt alle Textbausteine, Code-Snippets und Vorlagen im großen 2-Spalten-Katalog"
            side="bottom"
          >
            <button
              type="button"
              onClick={onToggleLibraryFullView}
              aria-label="Bibliothek Vollansicht umschalten"
              aria-pressed={libraryFullViewOpen}
              className="flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)]"
              style={{
                backgroundColor: libraryFullViewOpen ? 'var(--zone-a-tint)' : 'transparent',
                color: libraryFullViewOpen ? 'var(--zone-a-accent-strong)' : 'var(--text-secondary)',
              }}
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </StudioTooltip>
        </div>
      </div>

      {/* Pillar Filter Tabs & Search */}
      <div
        className="shrink-0 space-y-1.5 border-b px-2 py-2"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-hairline)',
        }}
      >
        <div
          role="tablist"
          aria-label="Bibliothek-Kategorien"
          className="grid grid-cols-4 gap-0.5 rounded-md border p-0.5"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-hairline)',
          }}
        >
          {(
            [
              { id: 'all' as const, label: 'Alle', count: snippets.length + visibleTemplates.length },
              { id: 'textblock' as const, label: 'Text', count: textBlocks.length },
              { id: 'code-snippet' as const, label: 'Code', count: codeSnippets.length },
              { id: 'templates' as const, label: 'Vorl.', count: visibleTemplates.length },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(tab.id)}
                className="flex items-center justify-center gap-0.5 rounded px-1 py-1 text-[10.5px] font-semibold transition-colors whitespace-nowrap"
                style={{
                  backgroundColor: active ? 'var(--zone-a-accent)' : 'transparent',
                  color: active ? '#ffffff' : 'var(--text-secondary)',
                }}
              >
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2"
            style={{ color: 'var(--text-muted)' }}
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Suchen (/Kürzel, Sprache, Text)..."
            aria-label="Bibliothek durchsuchen"
            className="h-7 w-full rounded-md border pl-6 pr-6 text-[11.5px] outline-none"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)',
            }}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Suche leeren"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Inline Quick Create / Edit Form */}
      {formOpen && (
        <div
          className="shrink-0 space-y-2 border-b p-2.5"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold" style={{ color: 'var(--text-primary)' }}>
              {editingId ? 'Eintrag bearbeiten' : 'Neuer Bibliotheks-Eintrag'}
            </span>
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingId(null);
              }}
              aria-label="Formular schließen"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => setFormKind('textblock')}
              className="rounded border px-2 py-1 text-[10.5px] font-semibold"
              style={{
                backgroundColor: formKind === 'textblock' ? 'var(--zone-a-tint)' : 'var(--bg-canvas)',
                borderColor: formKind === 'textblock' ? 'var(--zone-a-accent)' : 'var(--border-hairline)',
                color: formKind === 'textblock' ? 'var(--zone-a-accent-strong)' : 'var(--text-secondary)',
              }}
            >
              Textbaustein
            </button>
            <button
              type="button"
              onClick={() => setFormKind('code-snippet')}
              className="rounded border px-2 py-1 text-[10.5px] font-semibold"
              style={{
                backgroundColor: formKind === 'code-snippet' ? 'var(--zone-a-tint)' : 'var(--bg-canvas)',
                borderColor: formKind === 'code-snippet' ? 'var(--zone-a-accent)' : 'var(--border-hairline)',
                color: formKind === 'code-snippet' ? 'var(--zone-a-accent-strong)' : 'var(--text-secondary)',
              }}
            >
              Code-Snippet
            </button>
          </div>

          <input
            type="text"
            value={formTitle}
            onChange={(e) => setFormTitle(e.target.value)}
            placeholder="Titel (z. B. Meeting-Protokoll)"
            aria-label="Titel des Bausteins"
            className="h-7 w-full rounded border px-2 text-[11.5px] outline-none"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)',
            }}
          />

          <div className="flex gap-1.5">
            <input
              type="text"
              value={formPrefix}
              onChange={(e) => setFormPrefix(e.target.value)}
              placeholder="/kürzel"
              aria-label="Kürzel"
              className="h-7 w-24 shrink-0 rounded border px-2 font-mono text-[11px] outline-none"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-primary)',
              }}
            />
            {formKind === 'code-snippet' ? (
              <select
                value={formLanguage}
                onChange={(e) => setFormLanguage(e.target.value)}
                aria-label="Programmiersprache"
                className="h-7 min-w-0 flex-1 rounded border px-1.5 text-[11px] outline-none"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-primary)',
                }}
              >
                {QUICK_LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            ) : (
              <select
                value={formFormat}
                onChange={(e) => setFormFormat(e.target.value as DocumentFormat)}
                aria-label="Format"
                className="h-7 min-w-0 flex-1 rounded border px-1.5 text-[11px] outline-none"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="markdown">Markdown</option>
                <option value="plaintext">Plain-Text</option>
                <option value="xml">XML</option>
                <option value="json">JSON</option>
                <option value="yaml">YAML</option>
              </select>
            )}
          </div>

          <textarea
            value={formBody}
            onChange={(e) => setFormBody(e.target.value)}
            rows={4}
            placeholder="Inhalt (unterstützt ${1:Platzhalter} & $CURRENT_YEAR)..."
            aria-label="Inhalt des Bausteins"
            className="w-full resize-none rounded border p-2 font-mono text-[11px] outline-none"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)',
            }}
          />

          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingId(null);
              }}
              className="rounded border px-2 py-1 text-[11px] font-medium"
              style={{
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-secondary)',
              }}
            >
              Abbrechen
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={!formTitle.trim() || !formBody.trim()}
              className="rounded px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-40"
              style={{ backgroundColor: 'var(--zone-a-accent)' }}
            >
              Speichern
            </button>
          </div>
        </div>
      )}

      {/* Scrollable Library Items List */}
      <div className="flex-1 overflow-y-auto px-1.5 py-2 space-y-1.5">
        {filteredSnippets.map((snip) => {
          const isCode = resolveSnippetKind(snip) === 'code-snippet';
          const expanded = expandTextMateSnippet(snip.body);
          const isCopied = copiedKey === snip.id;

          return (
            <div
              key={snip.id}
              className="group rounded-md border p-2 transition-colors hover:border-[var(--border-strong)]"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-hairline)',
              }}
            >
              <div className="flex items-start justify-between gap-1.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {isCode ? (
                      <Code2 className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--zone-a-accent-strong)' }} />
                    ) : (
                      <FileText className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-secondary)' }} />
                    )}
                    <span
                      className="truncate text-[11.5px] font-semibold"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {snip.title}
                    </span>
                  </div>
                  <div
                    className="mt-0.5 flex items-center gap-1.5 truncate font-mono text-[10px]"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <span>{isCode ? snip.language || FORMAT_META[snip.format].short : 'Baustein'}</span>
                    <span aria-hidden="true">·</span>
                    <span style={{ color: 'var(--zone-a-accent-strong)' }}>/{snip.prefix}</span>
                  </div>
                </div>

                {/* Hover Edit & Delete */}
                <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                  <StudioTooltip title="Bearbeiten" side="top">
                    <button
                      type="button"
                      onClick={() => openQuickEdit(snip)}
                      aria-label={`${snip.title} bearbeiten`}
                      className="flex h-5 w-5 items-center justify-center rounded hover:bg-[var(--bg-surface-hover)]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  </StudioTooltip>
                  <StudioTooltip title="Löschen" side="top">
                    <button
                      type="button"
                      onClick={() => onDeleteSnippet(snip.id)}
                      aria-label={`${snip.title} löschen`}
                      className="flex h-5 w-5 items-center justify-center rounded hover:bg-[var(--bg-surface-hover)]"
                      style={{ color: 'var(--status-err)' }}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </StudioTooltip>
                </div>
              </div>

              <pre
                className="mt-1.5 line-clamp-2 overflow-hidden rounded px-1.5 py-1 font-mono text-[10px] leading-snug"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  color: 'var(--text-secondary)',
                }}
              >
                {snip.body.trim()}
              </pre>

              {/* Direct Action Row: Copy | Insert into Editor | New Clip */}
              <div className="mt-1.5 flex items-center gap-1">
                <StudioTooltip
                  title="In Zwischenablage kopieren"
                  hint="Kopiert den aufgelösten Baustein sofort"
                  side="bottom"
                >
                  <button
                    type="button"
                    onClick={() => markCopied(snip.id, expanded, snip.title)}
                    aria-label={`${snip.title} kopieren`}
                    className="inline-flex h-6 flex-1 items-center justify-center gap-1 rounded px-1.5 text-[10.5px] font-semibold text-white transition-opacity hover:opacity-90"
                    style={{
                      backgroundColor: isCopied ? 'var(--status-ok)' : 'var(--zone-a-accent)',
                    }}
                  >
                    {isCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{isCopied ? 'Kopiert' : 'Kopieren'}</span>
                  </button>
                </StudioTooltip>

                {activeDoc && (
                  <StudioTooltip
                    title="In offenen Editor einfügen"
                    hint={`Hängt den Baustein direkt an „${activeDoc.title}“ an`}
                    side="bottom"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onInsertSnippetIntoActive(expanded);
                        onCloseMobile?.();
                      }}
                      aria-label={`${snip.title} in Editor einfügen`}
                      className="inline-flex h-6 items-center justify-center gap-1 rounded border px-2 text-[10.5px] font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
                      style={{
                        borderColor: 'var(--border-hairline)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <CornerDownLeft className="h-3 w-3" />
                      <span>Einfügen</span>
                    </button>
                  </StudioTooltip>
                )}

                <StudioTooltip title="Als neuen Clip anlegen" side="bottom">
                  <button
                    type="button"
                    onClick={() => {
                      onCreateClipFromSnippet(snip, expanded);
                      onCloseMobile?.();
                    }}
                    aria-label={`Neuen Clip aus ${snip.title} erstellen`}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded border transition-colors hover:bg-[var(--bg-surface-hover)]"
                    style={{
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <FilePlus2 className="h-3 w-3" />
                  </button>
                </StudioTooltip>
              </div>
            </div>
          );
        })}

        {filteredTemplates.length > 0 && (
          <div className="pt-1 space-y-1.5">
            {filter === 'all' && (
              <div
                className="px-1.5 pt-1 text-[10.5px] font-semibold"
                style={{ color: 'var(--text-muted)' }}
              >
                Dokument-Vorlagen ({filteredTemplates.length})
              </div>
            )}
            {filteredTemplates.map((tpl) => {
              const isCopied = copiedKey === tpl.id;
              return (
                <div
                  key={tpl.id}
                  className="rounded-md border p-2 transition-colors hover:border-[var(--border-strong)]"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                  }}
                >
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--zone-a-accent-strong)' }} />
                    <span
                      className="truncate text-[11.5px] font-semibold"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {tpl.label}
                    </span>
                  </div>
                  <div
                    className="mt-0.5 truncate font-mono text-[10px]"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {FORMAT_META[tpl.format].short} · {tpl.defaultFilename}
                  </div>
                  <div className="mt-1.5 flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        onCreateFromTemplate(tpl);
                        onCloseMobile?.();
                      }}
                      className="inline-flex h-6 flex-1 items-center justify-center gap-1 rounded px-2 text-[10.5px] font-semibold text-white"
                      style={{ backgroundColor: 'var(--zone-a-accent)' }}
                    >
                      <FilePlus2 className="h-3 w-3" />
                      <span>Verwenden</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => markCopied(tpl.id, tpl.content, tpl.label)}
                      aria-label={`Vorlage ${tpl.label} kopieren`}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded border transition-colors hover:bg-[var(--bg-surface-hover)]"
                      style={{
                        borderColor: 'var(--border-hairline)',
                        color: isCopied ? 'var(--status-ok)' : 'var(--text-secondary)',
                      }}
                    >
                      {isCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {filteredSnippets.length === 0 && filteredTemplates.length === 0 && (
          <div className="px-3 py-6 text-center text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
            Keine passenden Bausteine oder Snippets gefunden.
          </div>
        )}
      </div>

      {/* Quick Footer */}
      <div
        className="flex h-8 shrink-0 items-center justify-between gap-1 border-t px-2"
        style={{
          borderColor: 'var(--border-hairline)',
          backgroundColor: 'var(--bg-surface)',
        }}
      >
        <button
          type="button"
          onClick={() => openQuickCreate('textblock')}
          className="flex-1 rounded px-1.5 py-1 text-[10.5px] font-semibold text-white"
          style={{ backgroundColor: 'var(--zone-a-accent)' }}
        >
          + Baustein
        </button>
        <button
          type="button"
          onClick={() => openQuickCreate('code-snippet')}
          className="flex-1 rounded border px-1.5 py-1 text-[10.5px] font-semibold transition-colors hover:bg-[var(--bg-surface-hover)]"
          style={{
            borderColor: 'var(--border-hairline)',
            color: 'var(--text-primary)',
          }}
        >
          &lt;/&gt; Snippet
        </button>
      </div>
    </div>
  );
}
