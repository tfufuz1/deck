/**
 * @fileoverview Dedicated Reusable Library Suite (`Bibliothek`):
 * Clearly structured into 3 unmistakable pillars:
 * 1. **Textbausteine** — Reusable prose, meeting notes, status updates & XML prompt blocks with dynamic placeholders
 * 2. **Code-Snippets** — Reusable TypeScript, Bash, SQL, JSON, YAML & MCP code blocks with language tags & /prefix
 * 3. **Dokument-Vorlagen** — Complete starter document & config templates
 *
 * Supports full CRUD (Create, Edit, Duplicate, Delete), live TextMate placeholder expansion,
 * 1-click Copy, 1-click Insert into active clip/document, and 1-click Save active clip to library.
 *
 * @module components/LibraryView
 */

import {
  BookMarked,
  BookPlus,
  Check,
  Code2,
  Copy,
  CopyPlus,
  FilePlus2,
  FileText,
  FolderOpen,
  Layers,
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
import { FormatGlyphSvg, StudioTooltip } from './StudioPrimitives.tsx';

interface LibraryViewProps {
  settings: WorkspaceSettings;
  snippets: SnippetDefinition[];
  activeDoc: DocumentRecord | null;
  activeDraftContent: string;
  onAddSnippet: (snippet: Omit<SnippetDefinition, 'id'>) => void;
  onUpdateSnippet: (id: SnippetId, patch: Omit<SnippetDefinition, 'id'>) => void;
  onDeleteSnippet: (id: SnippetId) => void;
  onCopyText: (text: string, label: string) => void;
  onInsertSnippetIntoActive: (expanded: string) => void;
  onCreateClipFromSnippet: (snippet: SnippetDefinition, expanded: string) => void;
  onCreateFromTemplate: (tpl: DocumentTemplate) => void;
}

type LibraryPillar = 'all' | 'textblock' | 'code-snippet' | 'templates';

const CODE_LANGUAGES = [
  'TypeScript',
  'JavaScript',
  'Bash',
  'SQL',
  'Python',
  'JSON',
  'YAML',
  'TOML',
  'XML',
  'Markdown',
  'HTML/CSS',
];

export function LibraryView({
  settings,
  snippets,
  activeDoc,
  activeDraftContent,
  onAddSnippet,
  onUpdateSnippet,
  onDeleteSnippet,
  onCopyText,
  onInsertSnippetIntoActive,
  onCreateClipFromSnippet,
  onCreateFromTemplate,
}: LibraryViewProps) {
  const [pillar, setPillar] = useState<LibraryPillar>('all');
  const [selectedRepo, setSelectedRepo] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [formatFilter, setFormatFilter] = useState<DocumentFormat | 'all'>('all');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Create / Edit Form State
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<SnippetId | null>(null);
  const [formKind, setFormKind] = useState<SnippetKind>('textblock');
  const [formLanguage, setFormLanguage] = useState('TypeScript');
  const [formTitle, setFormTitle] = useState('');
  const [formRepo, setFormRepo] = useState('Eigene Bausteine');
  const [formPrefix, setFormPrefix] = useState('');
  const [formDesc, setFormDesc] = useState('');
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

  const textBlocksAll = useMemo(
    () => snippets.filter((s) => resolveSnippetKind(s) === 'textblock'),
    [snippets],
  );
  const codeSnippetsAll = useMemo(
    () => snippets.filter((s) => resolveSnippetKind(s) === 'code-snippet'),
    [snippets],
  );

  const snippetRepos = useMemo(
    () => Array.from(new Set(snippets.map((s) => s.repository))).sort((a, b) => a.localeCompare(b, 'de')),
    [snippets],
  );

  const normalizedQuery = query.trim().toLowerCase();

  const matchesSnippet = (s: SnippetDefinition) => {
    if (selectedRepo !== 'all' && s.repository !== selectedRepo) return false;
    if (formatFilter !== 'all' && s.format !== formatFilter) return false;
    if (!normalizedQuery) return true;
    return (
      s.title.toLowerCase().includes(normalizedQuery) ||
      s.prefix.toLowerCase().includes(normalizedQuery) ||
      s.description.toLowerCase().includes(normalizedQuery) ||
      (s.language ?? '').toLowerCase().includes(normalizedQuery) ||
      s.repository.toLowerCase().includes(normalizedQuery) ||
      s.body.toLowerCase().includes(normalizedQuery)
    );
  };

  const filteredTextBlocks = useMemo(() => {
    if (pillar !== 'all' && pillar !== 'textblock') return [];
    return textBlocksAll.filter(matchesSnippet);
  }, [textBlocksAll, pillar, selectedRepo, formatFilter, normalizedQuery]);

  const filteredCodeSnippets = useMemo(() => {
    if (pillar !== 'all' && pillar !== 'code-snippet') return [];
    return codeSnippetsAll.filter(matchesSnippet);
  }, [codeSnippetsAll, pillar, selectedRepo, formatFilter, normalizedQuery]);

  const filteredTemplates = useMemo(() => {
    if (selectedRepo !== 'all') return [];
    if (pillar !== 'all' && pillar !== 'templates') return [];
    return visibleTemplates.filter((t) => {
      if (formatFilter !== 'all' && t.format !== formatFilter) return false;
      if (!normalizedQuery) return true;
      return (
        t.label.toLowerCase().includes(normalizedQuery) ||
        t.description.toLowerCase().includes(normalizedQuery) ||
        t.defaultFilename.toLowerCase().includes(normalizedQuery) ||
        t.content.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [visibleTemplates, pillar, selectedRepo, formatFilter, normalizedQuery]);

  const markCopied = (key: string, text: string, label: string) => {
    onCopyText(text, label);
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((cur) => (cur === key ? null : cur));
    }, 1400);
  };

  const openCreateForm = (defaultKind: SnippetKind = 'textblock') => {
    setEditingId(null);
    setFormKind(defaultKind);
    setFormLanguage(defaultKind === 'code-snippet' ? 'TypeScript' : '');
    setFormTitle('');
    setFormRepo(defaultKind === 'code-snippet' ? 'Eigene Code-Snippets' : 'Eigene Bausteine');
    setFormPrefix('');
    setFormDesc('');
    setFormFormat(defaultKind === 'code-snippet' ? 'plaintext' : 'markdown');
    setFormBody('');
    setFormOpen(true);
  };

  const openEditForm = (snip: SnippetDefinition) => {
    const kind = resolveSnippetKind(snip);
    setEditingId(snip.id);
    setFormKind(kind);
    setFormLanguage(snip.language || (kind === 'code-snippet' ? 'TypeScript' : ''));
    setFormTitle(snip.title);
    setFormRepo(snip.repository);
    setFormPrefix(snip.prefix);
    setFormDesc(snip.description);
    setFormFormat(snip.format);
    setFormBody(snip.body);
    setFormOpen(true);
  };

  const handleDuplicateSnippet = (snip: SnippetDefinition) => {
    onAddSnippet({
      kind: resolveSnippetKind(snip),
      language: snip.language,
      repository: snip.repository,
      title: `${snip.title} (Kopie)`,
      prefix: `${snip.prefix}2`,
      description: snip.description,
      format: snip.format,
      body: snip.body,
      tags: snip.tags,
    });
  };

  const handleSeedFromActiveDoc = () => {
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
    setFormRepo(isCodeLike ? 'Eigene Code-Snippets' : 'Eigene Bausteine');
    setFormPrefix(
      activeDoc.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '')
        .slice(0, 12) || 'clip',
    );
    setFormDesc(`Aus aktivem Eintrag übernommen (${FORMAT_META[activeDoc.format].short})`);
    setFormFormat(activeDoc.format);
    setFormBody(activeDraftContent || activeDoc.content);
    setFormOpen(true);
  };

  const handleSaveForm = () => {
    if (!formTitle.trim() || !formBody.trim()) return;
    const payload: Omit<SnippetDefinition, 'id'> = {
      kind: formKind,
      language: formKind === 'code-snippet' ? formLanguage.trim() || 'Code' : undefined,
      repository:
        formRepo.trim() ||
        (formKind === 'code-snippet' ? 'Eigene Code-Snippets' : 'Eigene Bausteine'),
      title: formTitle.trim(),
      prefix: formPrefix.trim().replace(/^\//, '') || 'baustein',
      description:
        formDesc.trim() ||
        (formKind === 'code-snippet'
          ? 'Wiederverwendbares Code-Snippet'
          : 'Wiederverwendbarer Textbaustein'),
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

  const totalCount = snippets.length + visibleTemplates.length;

  const renderSnippetCard = (snip: SnippetDefinition) => {
    const key = `snip-${snip.id}`;
    const isCopied = copiedKey === key;
    const isCode = resolveSnippetKind(snip) === 'code-snippet';
    const expanded = expandTextMateSnippet(snip.body, {
      clipboardText: activeDraftContent.slice(0, 200),
      filenameBase: activeDoc?.title,
    });

    return (
      <article
        key={snip.id}
        className="flex flex-col justify-between rounded-lg border p-3.5 transition-colors hover:border-[var(--border-strong)]"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-hairline)',
        }}
      >
        <div>
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {isCode ? (
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--zone-a-accent-strong)',
                  }}
                >
                  <Code2 className="h-3.5 w-3.5" />
                </span>
              ) : (
                <FormatGlyphSvg format={snip.format} size={20} />
              )}
              <div className="min-w-0">
                <h3
                  className="truncate text-xs font-bold"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {snip.title}
                </h3>
                <div
                  className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10.5px]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {snip.language && (
                    <>
                      <span className="font-semibold" style={{ color: 'var(--text-secondary)' }}>
                        {snip.language}
                      </span>
                      <span aria-hidden="true">·</span>
                    </>
                  )}
                  <span style={{ color: 'var(--zone-a-accent-strong)' }}>/{snip.prefix}</span>
                  <span aria-hidden="true">·</span>
                  <span>{snip.repository}</span>
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              <StudioTooltip title="Bearbeiten" hint="Titel, Kürzel und Inhalt direkt bearbeiten">
                <button
                  type="button"
                  onClick={() => openEditForm(snip)}
                  aria-label={`${snip.title} bearbeiten`}
                  className="rounded p-1 transition-colors hover:bg-[var(--bg-surface-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              </StudioTooltip>

              <StudioTooltip title="Duplizieren" hint="Kopie dieses Bausteins anlegen">
                <button
                  type="button"
                  onClick={() => handleDuplicateSnippet(snip)}
                  aria-label={`${snip.title} duplizieren`}
                  className="rounded p-1 transition-colors hover:bg-[var(--bg-surface-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <CopyPlus className="h-3.5 w-3.5" />
                </button>
              </StudioTooltip>

              <StudioTooltip title="Löschen" hint="Entfernt diesen Eintrag aus der Bibliothek">
                <button
                  type="button"
                  onClick={() => onDeleteSnippet(snip.id)}
                  aria-label={`${snip.title} löschen`}
                  className="rounded p-1 transition-colors hover:bg-[var(--bg-surface-hover)]"
                  style={{ color: 'var(--status-err)' }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </StudioTooltip>
            </div>
          </div>

          <p className="mt-1.5 text-[11.5px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
            {snip.description}
          </p>

          <pre
            className="mt-2.5 max-h-32 overflow-auto rounded-md border p-2.5 font-mono text-[10.5px] leading-relaxed whitespace-pre-wrap"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-secondary)',
            }}
          >
            {snip.body}
          </pre>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <StudioTooltip
            title="Sofort kopieren"
            hint="Kopiert den Inhalt mit aufgelösten Platzhaltern direkt in die Zwischenablage"
          >
            <button
              type="button"
              onClick={() => markCopied(key, expanded, snip.title)}
              className="inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11px] font-semibold text-white transition-colors"
              style={{
                backgroundColor: isCopied ? 'var(--status-ok)' : 'var(--zone-a-accent)',
              }}
            >
              {isCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{isCopied ? 'Kopiert' : 'Kopieren'}</span>
            </button>
          </StudioTooltip>

          {activeDoc && (
            <StudioTooltip
              title="In aktiven Eintrag einfügen"
              hint={`Fügt diesen Baustein in „${activeDoc.title}“ ein`}
            >
              <button
                type="button"
                onClick={() => onInsertSnippetIntoActive(expanded)}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-semibold transition-colors hover:bg-[var(--bg-surface-hover)]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Einfügen</span>
              </button>
            </StudioTooltip>
          )}

          <StudioTooltip
            title="Als neuen Eintrag öffnen"
            hint="Erstellt aus diesem Baustein einen neuen Clip in der Zwischenablage"
          >
            <button
              type="button"
              onClick={() => onCreateClipFromSnippet(snip, expanded)}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
              style={{
                backgroundColor: 'transparent',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-secondary)',
              }}
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              <span>Neuer Clip</span>
            </button>
          </StudioTooltip>
        </div>
      </article>
    );
  };

  return (
    <div className="relative z-10 flex min-h-0 flex-1 overflow-hidden">
      {/* Permanent Left Library Tree Sidebar */}
      <aside
        aria-label="Bibliotheks-Struktur"
        className="studio-panel hidden w-[234px] shrink-0 flex-col border-r md:flex xl:w-[248px]"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-hairline)',
        }}
      >
        <div
          className="flex h-9 shrink-0 items-center justify-between border-b px-3"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-hairline)',
          }}
        >
          <div className="flex items-center gap-1.5 text-[11.5px] font-bold" style={{ color: 'var(--text-primary)' }}>
            <BookMarked className="h-3.5 w-3.5" style={{ color: 'var(--zone-a-accent-strong)' }} />
            <span>Bibliothek</span>
          </div>
          <span className="font-mono text-[10px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
            {totalCount}
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-1.5 py-2 space-y-2.5">
          {/* 3 Pillars + All */}
          <div className="space-y-0.5">
            {(
              [
                {
                  id: 'all' as const,
                  label: 'Alle Bausteine',
                  count: totalCount,
                  icon: <Layers className="h-3.5 w-3.5 shrink-0" />,
                },
                {
                  id: 'textblock' as const,
                  label: 'Textbausteine',
                  count: textBlocksAll.length,
                  icon: <FileText className="h-3.5 w-3.5 shrink-0" />,
                },
                {
                  id: 'code-snippet' as const,
                  label: 'Code-Snippets',
                  count: codeSnippetsAll.length,
                  icon: <Code2 className="h-3.5 w-3.5 shrink-0" />,
                },
                {
                  id: 'templates' as const,
                  label: 'Dokument-Vorlagen',
                  count: visibleTemplates.length,
                  icon: <FilePlus2 className="h-3.5 w-3.5 shrink-0" />,
                },
              ] as const
            ).map((item) => {
              const active = pillar === item.id && selectedRepo === 'all';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setPillar(item.id);
                    setSelectedRepo('all');
                  }}
                  className="flex h-7 w-full items-center justify-between rounded-md px-2 text-[12px] transition-colors hover:bg-[var(--bg-surface-hover)]"
                  style={{
                    backgroundColor: active ? 'var(--zone-a-tint)' : 'transparent',
                    color: active ? 'var(--zone-a-accent-strong)' : 'var(--text-primary)',
                    fontWeight: active ? 600 : 500,
                  }}
                >
                  <span className="flex min-w-0 items-center gap-2 truncate">
                    {item.icon}
                    <span className="truncate">{item.label}</span>
                  </span>
                  <span className="font-mono text-[10px] opacity-75 tabular-nums">
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mx-1 h-px" style={{ backgroundColor: 'var(--border-hairline)' }} />

          {/* Category Folders */}
          <div className="space-y-0.5">
            <div className="px-2 pb-1 text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
              Kategorien
            </div>
            {snippetRepos.map((repo) => {
              const count = snippets.filter((s) => s.repository === repo).length;
              const active = selectedRepo === repo;
              return (
                <button
                  key={repo}
                  type="button"
                  onClick={() => {
                    setSelectedRepo(active ? 'all' : repo);
                    setPillar('all');
                  }}
                  className="flex h-7 w-full items-center justify-between rounded-md px-2 text-left text-[12px] transition-colors hover:bg-[var(--bg-surface-hover)]"
                  style={{
                    backgroundColor: active ? 'var(--zone-a-tint)' : 'transparent',
                    color: active ? 'var(--zone-a-accent-strong)' : 'var(--text-secondary)',
                    fontWeight: active ? 600 : 400,
                  }}
                >
                  <span className="flex min-w-0 items-center gap-2 truncate">
                    <FolderOpen className="h-3.5 w-3.5 shrink-0 opacity-75" />
                    <span className="truncate">{repo}</span>
                  </span>
                  <span className="font-mono text-[10px] opacity-75 tabular-nums">{count}</span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Bottom Quick Creation Actions */}
        <div
          className="border-t p-2.5 space-y-1.5"
          style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
        >
          {activeDoc && (
            <StudioTooltip
              title="Aktiven Eintrag übernehmen"
              hint={`Speichert „${activeDoc.title}“ als wiederverwendbaren Baustein`}
              side="right"
              className="flex w-full"
            >
              <button
                type="button"
                onClick={handleSeedFromActiveDoc}
                className="flex h-7 w-full items-center justify-center gap-1.5 rounded-md border px-2.5 text-[11px] font-semibold transition-colors hover:bg-[var(--bg-surface-hover)]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                <BookPlus className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--zone-a-accent-strong)' }} />
                <span className="truncate">Aktiven Eintrag sichern</span>
              </button>
            </StudioTooltip>
          )}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => openCreateForm('textblock')}
              className="flex h-7 items-center justify-center gap-1 rounded-md px-2 text-[11px] font-semibold text-white transition-opacity hover:opacity-95"
              style={{ backgroundColor: 'var(--zone-a-accent)' }}
            >
              <Plus className="h-3 w-3 shrink-0" />
              <span className="truncate">Baustein</span>
            </button>
            <button
              type="button"
              onClick={() => openCreateForm('code-snippet')}
              className="flex h-7 items-center justify-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition-colors hover:bg-[var(--bg-surface-hover)]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--zone-a-border)',
                color: 'var(--zone-a-accent-strong)',
              }}
            >
              <Code2 className="h-3 w-3 shrink-0" />
              <span className="truncate">Snippet</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Browsable 3-Pillar Library Workspace */}
      <main
        aria-label="Wiederverwendbare Bibliothek für Textbausteine, Code-Snippets und Vorlagen"
        className="studio-panel flex min-w-0 flex-1 flex-col overflow-hidden"
      >
        {/* Focused Single-Purpose Library Toolbar */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2"
          style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
        >
          {/* Segmented Pillar Switcher */}
          <div
            role="tablist"
            aria-label="Bibliotheks-Bereiche"
            className="flex items-center gap-0.5 rounded-lg border p-0.5"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
            }}
          >
            {(
              [
                { id: 'all' as const, label: 'Alle' },
                { id: 'textblock' as const, label: 'Textbausteine' },
                { id: 'code-snippet' as const, label: 'Code-Snippets' },
                { id: 'templates' as const, label: 'Vorlagen' },
              ] as const
            ).map((tab) => {
              const active = pillar === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setPillar(tab.id);
                    if (tab.id === 'templates') setSelectedRepo('all');
                  }}
                  className="whitespace-nowrap rounded-md px-2.5 py-1 text-[11.5px] font-semibold transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--zone-a-accent)' : 'transparent',
                    color: active ? '#ffffff' : 'var(--text-secondary)',
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
            <div
              className="flex h-7 min-w-[170px] flex-1 max-w-sm items-center gap-2 rounded-md border px-2.5"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: query ? 'var(--zone-a-accent)' : 'var(--border-hairline)',
              }}
            >
              <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Suchen (Titel, /Kürzel, Sprache, Inhalt)..."
                aria-label="Bibliothek durchsuchen"
                className="w-full bg-transparent text-xs outline-none placeholder:opacity-55"
                style={{ color: 'var(--text-primary)' }}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Suche leeren"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <select
              aria-label="Nach Format filtern"
              value={formatFilter}
              onChange={(e) => setFormatFilter(e.target.value as DocumentFormat | 'all')}
              className="h-7 rounded-md border px-2 text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="all">Alle Formate</option>
              {(Object.keys(FORMAT_META) as DocumentFormat[]).map((fmt) => (
                <option key={fmt} value={fmt}>
                  {FORMAT_META[fmt].label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() =>
                openCreateForm(pillar === 'code-snippet' ? 'code-snippet' : 'textblock')
              }
              className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-xs font-semibold text-white transition-opacity hover:opacity-95"
              style={{ backgroundColor: 'var(--zone-a-accent)' }}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Neu anlegen</span>
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-6">
          {/* Create / Edit Inline Panel */}
          {formOpen && (
            <section
              aria-label={editingId ? 'Eintrag bearbeiten' : 'Neuen Bibliothekseintrag anlegen'}
              className="rounded-lg border p-4 space-y-3"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--zone-a-border)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                  {formKind === 'code-snippet' ? (
                    <Code2 className="h-4 w-4" style={{ color: 'var(--zone-a-accent-strong)' }} />
                  ) : (
                    <FileText className="h-4 w-4" style={{ color: 'var(--zone-a-accent-strong)' }} />
                  )}
                  <span>
                    {editingId
                      ? 'Bibliothekseintrag bearbeiten'
                      : formKind === 'code-snippet'
                        ? 'Neues Code-Snippet anlegen'
                        : 'Neuen Textbaustein anlegen'}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <div
                    className="flex items-center rounded-md border p-0.5 text-[11px]"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-hairline)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setFormKind('textblock')}
                      className="rounded px-2 py-0.5 font-semibold"
                      style={{
                        backgroundColor:
                          formKind === 'textblock' ? 'var(--zone-a-accent)' : 'transparent',
                        color: formKind === 'textblock' ? '#ffffff' : 'var(--text-secondary)',
                      }}
                    >
                      Textbaustein
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFormKind('code-snippet');
                        if (!formLanguage) setFormLanguage('TypeScript');
                      }}
                      className="rounded px-2 py-0.5 font-semibold"
                      style={{
                        backgroundColor:
                          formKind === 'code-snippet' ? 'var(--zone-a-accent)' : 'transparent',
                        color: formKind === 'code-snippet' ? '#ffffff' : 'var(--text-secondary)',
                      }}
                    >
                      Code-Snippet
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setFormOpen(false)}
                    aria-label="Formular schließen"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <input
                  type="text"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder={
                    formKind === 'code-snippet'
                      ? 'Titel (z. B. React Debounce Hook)'
                      : 'Titel (z. B. Kunden-Antwort Baustein)'
                  }
                  aria-label="Titel"
                  className="rounded-md border px-2.5 py-1.5 text-xs outline-none sm:col-span-2"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                />
                <input
                  type="text"
                  value={formPrefix}
                  onChange={(e) => setFormPrefix(e.target.value)}
                  placeholder="Kürzel (z. B. debounce)"
                  aria-label="Kürzel"
                  className="rounded-md border px-2.5 py-1.5 font-mono text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                />
                {formKind === 'code-snippet' ? (
                  <select
                    value={formLanguage}
                    onChange={(e) => setFormLanguage(e.target.value)}
                    aria-label="Programmiersprache"
                    className="rounded-md border px-2.5 py-1.5 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {CODE_LANGUAGES.map((lang) => (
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
                    className="rounded-md border px-2.5 py-1.5 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {(Object.keys(FORMAT_META) as DocumentFormat[]).map((fmt) => (
                      <option key={fmt} value={fmt}>
                        {FORMAT_META[fmt].label}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={formRepo}
                  onChange={(e) => setFormRepo(e.target.value)}
                  placeholder="Kategorie / Ordner"
                  aria-label="Kategorie"
                  className="rounded-md border px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                />
                <input
                  type="text"
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                  placeholder="Kurzbeschreibung..."
                  aria-label="Kurzbeschreibung"
                  className="rounded-md border px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>

              <textarea
                rows={6}
                value={formBody}
                onChange={(e) => setFormBody(e.target.value)}
                placeholder="Inhalt — unterstützt Platzhalter wie ${1:Wert}, $CURRENT_DATE oder $TM_SELECTED_TEXT..."
                aria-label="Inhalt"
                className="w-full rounded-md border p-2.5 font-mono text-xs leading-relaxed outline-none"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-primary)',
                }}
              />

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="rounded-md border px-3 py-1.5 text-xs font-medium"
                  style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-secondary)' }}
                >
                  Abbrechen
                </button>
                <button
                  type="button"
                  onClick={handleSaveForm}
                  disabled={!formTitle.trim() || !formBody.trim()}
                  className="rounded-md px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                  style={{ backgroundColor: 'var(--zone-a-accent)' }}
                >
                  {editingId ? 'Änderungen speichern' : 'In Bibliothek speichern'}
                </button>
              </div>
            </section>
          )}

          {/* PILLAR 1: Textbausteine */}
          {filteredTextBlocks.length > 0 && (
            <section className="space-y-3">
              <div
                className="flex items-center justify-between border-b pb-1.5"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                <h2 className="flex items-center gap-2 text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                  <FileText className="h-3.5 w-3.5" style={{ color: 'var(--zone-a-accent-strong)' }} />
                  <span>Textbausteine</span>
                  <span className="font-mono text-[11px] font-normal tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    · {filteredTextBlocks.length}
                  </span>
                </h2>
                <span className="hidden text-[11px] sm:inline" style={{ color: 'var(--text-muted)' }}>
                  Wiederverwendbare Text- &amp; Prompt-Bausteine mit Platzhaltern
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {filteredTextBlocks.map(renderSnippetCard)}
              </div>
            </section>
          )}

          {/* PILLAR 2: Code-Snippets */}
          {filteredCodeSnippets.length > 0 && (
            <section className="space-y-3">
              <div
                className="flex items-center justify-between border-b pb-1.5"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                <h2 className="flex items-center gap-2 text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                  <Code2 className="h-3.5 w-3.5" style={{ color: 'var(--zone-a-accent-strong)' }} />
                  <span>Code-Snippets</span>
                  <span className="font-mono text-[11px] font-normal tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    · {filteredCodeSnippets.length}
                  </span>
                </h2>
                <span className="hidden text-[11px] sm:inline" style={{ color: 'var(--text-muted)' }}>
                  Sofort kopierbare Programmier-, Shell-, SQL- &amp; JSON-Bausteine
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {filteredCodeSnippets.map(renderSnippetCard)}
              </div>
            </section>
          )}

          {/* PILLAR 3: Dokument-Vorlagen */}
          {filteredTemplates.length > 0 && (
            <section className="space-y-3 pb-6">
              <div
                className="flex items-center justify-between border-b pb-1.5"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                <h2 className="flex items-center gap-2 text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                  <FilePlus2 className="h-3.5 w-3.5" style={{ color: 'var(--zone-a-accent-strong)' }} />
                  <span>Dokument-Vorlagen</span>
                  <span className="font-mono text-[11px] font-normal tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    · {filteredTemplates.length}
                  </span>
                </h2>
                <span className="hidden text-[11px] sm:inline" style={{ color: 'var(--text-muted)' }}>
                  Startet direkt ein neues, vorstrukturiertes Dokument
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {filteredTemplates.map((tpl) => {
                  const key = `tpl-${tpl.id}`;
                  const isCopied = copiedKey === key;
                  const isGovTpl = tpl.zone === 'governance';

                  return (
                    <article
                      key={tpl.id}
                      className="flex flex-col justify-between rounded-lg border p-3.5 transition-colors hover:border-[var(--border-strong)]"
                      style={{
                        backgroundColor: isGovTpl ? 'var(--zone-b-tint)' : 'var(--bg-canvas)',
                        borderColor: isGovTpl ? 'var(--zone-b-border)' : 'var(--border-hairline)',
                      }}
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <FormatGlyphSvg format={tpl.format} size={18} />
                          <div className="min-w-0">
                            <h3
                              className="truncate text-xs font-bold"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {tpl.label}
                            </h3>
                            <div
                              className="font-mono text-[10.5px]"
                              style={{
                                color: isGovTpl
                                  ? 'var(--zone-b-accent-strong)'
                                  : 'var(--text-muted)',
                              }}
                            >
                              {tpl.defaultFilename}
                              {tpl.targetAgents && tpl.targetAgents.length > 0
                                ? ` · ${tpl.targetAgents.join(', ')}`
                                : ''}
                            </div>
                          </div>
                        </div>

                        <p className="mt-1.5 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                          {tpl.description}
                        </p>

                        {tpl.content && (
                          <pre
                            className="mt-2.5 max-h-24 overflow-hidden rounded-md border p-2 font-mono text-[10.5px] leading-relaxed whitespace-pre-wrap"
                            style={{
                              backgroundColor: 'var(--bg-surface)',
                              borderColor: 'var(--border-hairline)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            {tpl.content}
                          </pre>
                        )}
                      </div>

                      <div className="mt-3 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onCreateFromTemplate(tpl)}
                          className="inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11px] font-semibold text-white"
                          style={{
                            backgroundColor: isGovTpl
                              ? 'var(--zone-b-accent)'
                              : 'var(--zone-a-accent)',
                          }}
                        >
                          <FilePlus2 className="h-3.5 w-3.5" />
                          <span>Vorlage verwenden</span>
                        </button>

                        {tpl.content && (
                          <button
                            type="button"
                            onClick={() => markCopied(key, tpl.content, tpl.label)}
                            className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium"
                            style={{
                              backgroundColor: 'var(--bg-surface)',
                              borderColor: 'var(--border-hairline)',
                              color: isCopied ? 'var(--status-ok)' : 'var(--text-secondary)',
                            }}
                          >
                            {isCopied ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>{isCopied ? 'Kopiert' : 'Kopieren'}</span>
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {filteredTextBlocks.length === 0 &&
            filteredCodeSnippets.length === 0 &&
            filteredTemplates.length === 0 && (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Keine passenden Einträge gefunden
                </p>
                <p className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Filter zurücksetzen oder oben einen neuen Textbaustein bzw. Code-Snippet anlegen.
                </p>
              </div>
            )}
        </div>
      </main>
    </div>
  );
}
