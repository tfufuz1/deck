/**
 * @fileoverview CopyQ-Inspired Clipboard & Document Explorer Pane.
 *
 * Features:
 * - Direct inline editing for clipboard items (Title, Content, live Byte/Token stats,
 *   instant text transforms, secret redaction, folder reassignment, tag editing, and
 *   1-click "Speichern & Kopieren")
 * - Search DSL helper popover with 1-click query chips + live full-text highlighting (`<mark>`)
 * - Quick-filter toggle badges for File Sizes and Token Thresholds with live item counts
 * - Numbered CopyQ Quick-Slots (`#1`–`#9`, instant copy via `Alt+1`..`Alt+9`)
 * - Keyboard-accessible inline row actions (`group-hover` & `group-focus-within`) with
 *   unified `StudioTooltip` coverage across every interactive control
 *
 * @module components/ExplorerPane
 */

import {
  ArrowUpToLine,
  Braces,
  Check,
  CheckCheck,
  CheckSquare,
  ClipboardPlus,
  Combine,
  Copy,
  CopyPlus,
  FolderInput,
  FolderOpen,
  Gauge,
  HardDrive,
  HelpCircle,
  ListFilter,
  ListOrdered,
  MoreHorizontal,
  Package,
  Pencil,
  Pin,
  Plus,
  RemoveFormatting,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  StickyNote,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import {
  estimateTokensO200k,
  redactSecrets,
  scanForSecrets,
  utf8ByteLength,
} from '../core/aiAnalyzers.ts';
import type {
  CopyQueueEntry,
  GroupedCopySeparator,
  SequentialQueueMode,
} from '../core/clipboardQueue.ts';
import { FORMAT_META } from '../core/formatEngine.ts';
import { buildFolderTree, flattenFolderTree } from '../core/suiteHierarchy.ts';
import type {
  DocId,
  DocumentRecord,
  FolderId,
  FolderNode,
  GroupByField,
  ListViewDensity,
  SortDirection,
  SortField,
  WorkspaceSettings,
  WorkspaceZone,
} from '../core/types.ts';
import {
  applyTextTransform,
  buildFullTextExplorerMatches,
  computeMetricFilterCounts,
  formatByteSize,
  type SearchHighlightSegment,
  type SizeQuickFilter,
  type TextTransformId,
  type TokenQuickFilter,
} from '../core/workspaceTools.ts';
import { CopyGroupDock } from './CopyGroupDock.tsx';
import {
  type DropdownSection,
  FormatGlyphSvg,
  StudioDropdown,
  StudioIconButton,
  StudioTooltip,
} from './StudioPrimitives.tsx';

export type SmartFilterId = 'all' | 'pinned' | 'secrets' | 'xml-prompts';

export interface InlineDocPatch {
  title: string;
  content: string;
  folderId: FolderId;
  tags: string[];
  note?: string;
}

interface ExplorerPaneProps {
  activeZone: WorkspaceZone;
  settings: WorkspaceSettings;
  folders: FolderNode[];
  allZoneDocs: DocumentRecord[];
  metricPoolDocs: DocumentRecord[];
  visibleDocs: DocumentRecord[];
  selectedFolderId: FolderId | SmartFilterId;
  onSelectFolder: (id: FolderId | SmartFilterId) => void;
  sizeFilter: SizeQuickFilter;
  onChangeSizeFilter: (filter: SizeQuickFilter) => void;
  tokenFilter: TokenQuickFilter;
  onChangeTokenFilter: (filter: TokenQuickFilter) => void;
  onCreateBlankClip: () => void;
  onQuickCopyDoc: (doc: DocumentRecord) => void;
  onInlineUpdateDoc: (id: DocId, patch: InlineDocPatch) => void;
  onDuplicateDoc: (id: DocId) => void;
  onMoveDocToTop: (id: DocId) => void;
  onDeleteDoc: (id: DocId) => void;
  activeDocId: DocId | null;
  secondaryDocId: DocId | null;
  splitCompareOpen: boolean;
  onSelectDoc: (id: DocId) => void;
  onSelectSecondaryDoc: (id: DocId) => void;
  searchQuery: string;
  onChangeSearch: (q: string) => void;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  sortField: SortField;
  sortDir: SortDirection;
  onChangeSort: (field: SortField, dir: SortDirection) => void;
  groupBy: GroupByField;
  onChangeGroupBy: (g: GroupByField) => void;
  density: ListViewDensity;
  onChangeDensity: (d: ListViewDensity) => void;
  selectedIds: Set<DocId>;
  onToggleSelectId: (id: DocId) => void;
  onSelectAllVisible?: () => void;
  onClearSelection: () => void;
  onOpenMergeSelected: () => void;
  onMoveSelectedToFolder?: (folderId: FolderId) => void;
  onPackSelected: () => void;
  onDeleteSelected: () => void;
  onTogglePinDoc: (id: DocId) => void;
  /** CopyQ / Pastebot Grouped Multi-Copy & Sequential Paste Queue */
  copyQueue: CopyQueueEntry[];
  queueSeparator: GroupedCopySeparator;
  sequentialMode: SequentialQueueMode;
  onAddToCopyQueue: (docIds: DocId[]) => void;
  onRemoveFromCopyQueue: (entryId: string) => void;
  onReorderCopyQueue: (fromIndex: number, toIndex: number) => void;
  onReorderCopyQueueById: (
    sourceEntryId: string,
    targetEntryId: string,
    position?: 'before' | 'after',
  ) => void;
  onReverseCopyQueue: () => void;
  onClearCopyQueue: () => void;
  onChangeQueueSeparator: (sep: GroupedCopySeparator) => void;
  onChangeSequentialMode: (mode: SequentialQueueMode) => void;
  onCopyGroupedQueue: () => void;
  onCopyNextSequential: () => void;
  onSaveGroupedQueueAsClip: () => void;
  onAppendCopyDoc?: (doc: DocumentRecord) => void;
  onQuickCopyPlainDoc?: (doc: DocumentRecord) => void;
  guidedMode: boolean;
  onStepDocument?: (action: 'next' | 'prev' | 'first' | 'last' | 'pageDown' | 'pageUp') => void;
  onCopyActiveDoc?: (asPlainText?: boolean) => void;
  onFocusEditor?: () => void;
  inlineEditActiveNonce?: number;
}

const SEARCH_DSL_HINTS = [
  { token: 'format:json', desc: 'Nur JSON-Dokumente' },
  { token: 'format:xml', desc: 'Nur XML-Prompts' },
  { token: 'format:markdown', desc: 'Nur Markdown' },
  { token: 'secret:true', desc: 'Mit erkannten Secrets' },
  { token: 'size:>=1kb', desc: 'Größe ab 1 KB' },
  { token: 'tokens:>200', desc: 'Mehr als 200 Tokens' },
  { token: '-entwurf', desc: 'Begriff ausschließen' },
];

function HighlightedSegments({ segments }: { segments: SearchHighlightSegment[] }) {
  return (
    <>
      {segments.map((seg, idx) =>
        seg.matched ? (
          <mark key={idx} className="search-hit-mark">
            {seg.text}
          </mark>
        ) : (
          <span key={idx}>{seg.text}</span>
        ),
      )}
    </>
  );
}

export function ExplorerPane({
  activeZone,
  settings,
  folders,
  allZoneDocs,
  metricPoolDocs,
  visibleDocs,
  selectedFolderId,
  onSelectFolder,
  sizeFilter,
  onChangeSizeFilter,
  tokenFilter,
  onChangeTokenFilter,
  onCreateBlankClip,
  onQuickCopyDoc,
  onInlineUpdateDoc,
  onDuplicateDoc,
  onMoveDocToTop,
  onDeleteDoc,
  activeDocId,
  secondaryDocId,
  splitCompareOpen,
  onSelectDoc,
  onSelectSecondaryDoc,
  searchQuery,
  onChangeSearch,
  searchInputRef,
  sortField,
  sortDir,
  onChangeSort,
  groupBy,
  onChangeGroupBy,
  density,
  onChangeDensity,
  selectedIds,
  onToggleSelectId,
  onSelectAllVisible,
  onClearSelection,
  onOpenMergeSelected,
  onMoveSelectedToFolder,
  onPackSelected,
  onDeleteSelected,
  onTogglePinDoc,
  copyQueue,
  queueSeparator,
  sequentialMode,
  onAddToCopyQueue,
  onRemoveFromCopyQueue,
  onReorderCopyQueue,
  onReorderCopyQueueById,
  onReverseCopyQueue,
  onClearCopyQueue,
  onChangeQueueSeparator,
  onChangeSequentialMode,
  onCopyGroupedQueue,
  onCopyNextSequential,
  onSaveGroupedQueueAsClip,
  onAppendCopyDoc,
  onQuickCopyPlainDoc,
  guidedMode,
  onStepDocument,
  onCopyActiveDoc,
  onFocusEditor,
  inlineEditActiveNonce = 0,
}: ExplorerPaneProps) {
  const [copiedId, setCopiedId] = useState<DocId | null>(null);
  const [searchHelpOpen, setSearchHelpOpen] = useState(false);
  const [metricFiltersOpen, setMetricFiltersOpen] = useState(false);
  const searchHelpRef = useRef<HTMLDivElement>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const localSearchRef = useRef<HTMLInputElement>(null);
  const resolvedSearchRef = searchInputRef ?? localSearchRef;

  // Direct inline clipboard editing state
  const [editingDocId, setEditingDocId] = useState<DocId | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editFolderId, setEditFolderId] = useState<FolderId>('folder-inbox' as FolderId);
  const [editTags, setEditTags] = useState<string[]>([]);
  const [newTagInput, setNewTagInput] = useState('');
  const inlineContentRef = useRef<HTMLTextAreaElement>(null);

  const queuedDocIdSet = useMemo(() => new Set(copyQueue.map((e) => e.docId)), [copyQueue]);

  useEffect(() => {
    if (!editingDocId) return;
    requestAnimationFrame(() => {
      inlineContentRef.current?.focus();
    });
  }, [editingDocId]);

  // Auto-scroll active item into view whenever user navigates with keyboard (↑/↓, j/k, Strg+↑/↓, Home/End)
  useEffect(() => {
    if (!activeDocId || !listContainerRef.current) return;
    const activeEl = listContainerRef.current.querySelector<HTMLElement>(
      `[data-doc-id="${CSS.escape(activeDocId)}"]`,
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeDocId]);

  const [copyGroupExpanded, setCopyGroupExpanded] = useState(false);
  const prevCopyQueueLenRef = useRef(copyQueue.length);

  // Auto-expand the Copy Group dock the first time clips are added so user immediately sees reorder controls
  useEffect(() => {
    if (copyQueue.length > prevCopyQueueLenRef.current) {
      setCopyGroupExpanded(true);
    }
    prevCopyQueueLenRef.current = copyQueue.length;
  }, [copyQueue.length]);

  // External F2 trigger from global clipboard browsing mode
  useEffect(() => {
    if (inlineEditActiveNonce <= 0 || isGov || !activeDocId) return;
    const target = visibleDocs.find((d) => d.id === activeDocId);
    if (target) {
      startInlineEdit(target);
    }
  }, [inlineEditActiveNonce]);

  useEffect(() => {
    if (!searchHelpOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (searchHelpRef.current && !searchHelpRef.current.contains(e.target as Node)) {
        setSearchHelpOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSearchHelpOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [searchHelpOpen]);

  const isGov = activeZone === 'governance';
  const xmlCount = allZoneDocs.filter((d) => d.format === 'xml').length;
  const workspaceFolders = useMemo(
    () => folders.filter((f) => f.zone === 'workspace'),
    [folders],
  );

  // Live bucket counts computed against folder + search filtered pool
  const metricCounts = useMemo(
    () => computeMetricFilterCounts(metricPoolDocs),
    [metricPoolDocs],
  );

  const hasActiveMetricFilter = sizeFilter !== 'all' || tokenFilter !== 'all';

  const startInlineEdit = (doc: DocumentRecord) => {
    setEditingDocId(doc.id);
    setEditTitle(doc.title);
    setEditContent(doc.content);
    setEditNote(doc.note ?? '');
    setEditFolderId(doc.folderId);
    setEditTags(doc.tags);
    setNewTagInput('');
  };

  const cancelInlineEdit = () => {
    setEditingDocId(null);
    setNewTagInput('');
  };

  const commitInlineEdit = (doc: DocumentRecord, alsoCopy = false) => {
    const cleanTitle = editTitle.trim() || 'Unbenannter Eintrag';
    onInlineUpdateDoc(doc.id, {
      title: cleanTitle,
      content: editContent,
      folderId: editFolderId,
      tags: editTags,
      note: editNote.trim() || undefined,
    });
    if (alsoCopy) {
      onQuickCopyDoc({ ...doc, title: cleanTitle, content: editContent });
      setCopiedId(doc.id);
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === doc.id ? null : cur));
      }, 1400);
    }
    setEditingDocId(null);
    setNewTagInput('');
  };

  const applyInlineTransform = (transform: TextTransformId) => {
    setEditContent((prev) => applyTextTransform(prev, transform));
  };

  const handleAddInlineTag = () => {
    const clean = newTagInput
      .trim()
      .toLowerCase()
      .replace(/^#/, '')
      .replace(/\s+/g, '-');
    if (!clean) return;
    if (!editTags.includes(clean)) {
      setEditTags((prev) => [...prev, clean]);
    }
    setNewTagInput('');
  };

  const appendSearchToken = (token: string) => {
    const trimmed = searchQuery.trim();
    const next = trimmed ? `${trimmed} ${token}` : token;
    onChangeSearch(next);
    setSearchHelpOpen(false);
    requestAnimationFrame(() => resolvedSearchRef.current?.focus());
  };

  const viewOptionsSections: DropdownSection[] = [
    {
      title: 'Sortierung',
      items: [
        {
          id: 'sort-recent',
          label: 'Neueste zuerst',
          active: sortField === 'updatedAt',
          onSelect: () => onChangeSort('updatedAt', 'desc'),
        },
        {
          id: 'sort-title',
          label: 'Titel A–Z',
          active: sortField === 'title',
          onSelect: () => onChangeSort('title', 'asc'),
        },
        {
          id: 'sort-tokens',
          label: 'Nach Token-Anzahl',
          active: sortField === 'tokens',
          onSelect: () => onChangeSort('tokens', 'desc'),
        },
        {
          id: 'sort-format',
          label: 'Nach Format',
          active: sortField === 'format',
          onSelect: () => onChangeSort('format', 'asc'),
        },
      ],
    },
    {
      title: 'Gruppierung',
      items: [
        {
          id: 'grp-none',
          label: 'Keine Gruppierung',
          active: groupBy === 'none',
          onSelect: () => onChangeGroupBy('none'),
        },
        {
          id: 'grp-format',
          label: 'Nach Format gruppieren',
          active: groupBy === 'format',
          onSelect: () => onChangeGroupBy('format'),
        },
        {
          id: 'grp-folder',
          label: 'Nach Pfad gruppieren',
          active: groupBy === 'folder',
          onSelect: () => onChangeGroupBy('folder'),
        },
      ],
    },
    {
      title: 'Listendichte',
      items: [
        {
          id: 'dens-compact',
          label: 'Kompakt (CopyQ-Zeilen)',
          active: density === 'compact',
          onSelect: () => onChangeDensity('compact'),
        },
        {
          id: 'dens-detail',
          label: 'Ausgewogen (mit Vorschauzeile)',
          active: density === 'detail',
          onSelect: () => onChangeDensity('detail'),
        },
        {
          id: 'dens-cards',
          label: 'Karten (mehrzeilige Vorschau)',
          active: density === 'cards',
          onSelect: () => onChangeDensity('cards'),
        },
      ],
    },
  ];

  // Grouping logic
  const groups = new Map<string, DocumentRecord[]>();
  if (groupBy === 'none') {
    groups.set('', visibleDocs);
  } else {
    for (const doc of visibleDocs) {
      const key =
        groupBy === 'format'
          ? FORMAT_META[doc.format].label
          : doc.path.split('/')[0] || 'Allgemein';
      const arr = groups.get(key) ?? [];
      arr.push(doc);
      groups.set(key, arr);
    }
  }

  const handleQuickCopy = (doc: DocumentRecord) => {
    onQuickCopyDoc(doc);
    setCopiedId(doc.id);
    window.setTimeout(() => {
      setCopiedId((cur) => (cur === doc.id ? null : cur));
    }, 1400);
  };

  const sizeBadges: Array<{
    id: Exclude<SizeQuickFilter, 'all'>;
    label: string;
    title: string;
    count: number;
  }> = [
    {
      id: 'lt-512b',
      label: '< 512 B',
      title: 'Kompakte Einträge unter 512 Byte filtern',
      count: metricCounts.size['lt-512b'],
    },
    {
      id: '512b-1kb',
      label: '512 B–1 KB',
      title: 'Mittlere Einträge zwischen 512 Byte und 1 KB filtern',
      count: metricCounts.size['512b-1kb'],
    },
    {
      id: 'gte-1kb',
      label: '≥ 1 KB',
      title: 'Größere Einträge ab 1 KB filtern',
      count: metricCounts.size['gte-1kb'],
    },
    ...(metricCounts.size['gte-4kb'] > 0 || sizeFilter === 'gte-4kb'
      ? [
          {
            id: 'gte-4kb' as const,
            label: '≥ 4 KB',
            title: 'Sehr große Einträge ab 4 KB filtern',
            count: metricCounts.size['gte-4kb'],
          },
        ]
      : []),
  ];

  const tokenBadges: Array<{
    id: Exclude<TokenQuickFilter, 'all'>;
    label: string;
    title: string;
    count: number;
  }> = [
    {
      id: 'lte-150',
      label: '≤ 150',
      title: 'Kurze Prompts/Clips bis 150 Tokens filtern',
      count: metricCounts.tokens['lte-150'],
    },
    {
      id: '151-300',
      label: '151–300',
      title: 'Mittlere Prompts/Clips zwischen 151 und 300 Tokens filtern',
      count: metricCounts.tokens['151-300'],
    },
    {
      id: 'gt-300',
      label: '> 300',
      title: 'Umfangreiche Kontexte über 300 Tokens filtern',
      count: metricCounts.tokens['gt-300'],
    },
    ...(metricCounts.tokens['gt-1000'] > 0 || tokenFilter === 'gt-1000'
      ? [
          {
            id: 'gt-1000' as const,
            label: '> 1K',
            title: 'Sehr lange Kontexte über 1.000 Tokens filtern',
            count: metricCounts.tokens['gt-1000'],
          },
        ]
      : []),
  ];

  // Running CopyQ slot counter (1..9) across visible items
  let slotIndex = 0;

  return (
    <section
      aria-label="Explorer und Dokumentenliste"
      className="studio-panel relative z-10 flex h-full w-full shrink-0 flex-col overflow-hidden border-r"
      style={{
        borderColor: isGov ? 'var(--zone-b-border)' : 'var(--border-hairline)',
      }}
    >
      {/* Streamlined CopyQ Search & Quick-Action Header */}
      <div
        ref={searchHelpRef}
        className="relative flex items-center gap-1 border-b px-2 py-1.5"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <div
          className="flex min-w-0 flex-1 items-center gap-1 rounded-md border px-1.5 py-0.5 transition-colors"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: searchQuery
              ? isGov
                ? 'var(--zone-b-accent)'
                : 'var(--zone-a-accent)'
              : 'var(--border-hairline)',
          }}
        >
          <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
          <input
            ref={resolvedSearchRef}
            type="text"
            value={searchQuery}
            onChange={(e) => onChangeSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                onStepDocument?.('next');
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                onStepDocument?.('prev');
              } else if (e.key === 'Enter') {
                e.preventDefault();
                if (e.shiftKey) {
                  e.currentTarget.blur();
                  onFocusEditor?.();
                } else {
                  onCopyActiveDoc?.(false);
                }
              } else if (e.key === 'Escape') {
                e.preventDefault();
                if (searchQuery) {
                  onChangeSearch('');
                } else {
                  e.currentTarget.blur();
                }
              }
            }}
            placeholder={
              isGov ? 'Configs filtern...' : 'Suchen (↑/↓ wählen, Enter kopiert)...'
            }
            aria-label="Dokumente mit Search DSL filtern"
            className="w-full bg-transparent text-[11.5px] outline-none placeholder:opacity-55"
            style={{ color: 'var(--text-primary)' }}
          />
          {searchQuery ? (
            <StudioTooltip title="Suche leeren" hint="Alle Suchbegriffe aus dem Filter entfernen">
              <button
                type="button"
                onClick={() => onChangeSearch('')}
                aria-label="Filter zurücksetzen"
                className="shrink-0 rounded p-0.5 opacity-70 transition-opacity hover:opacity-100"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </StudioTooltip>
          ) : (
            <StudioTooltip
              title="Suchfilter-Hilfe (DSL)"
              hint="Filter-Beispiele per Klick einfügen (z. B. format:json, secret:true)"
              shortcut="/"
              suppressed={searchHelpOpen}
            >
              <button
                type="button"
                onClick={() => setSearchHelpOpen((v) => !v)}
                aria-label="Suchfilter-Hilfe öffnen"
                aria-expanded={searchHelpOpen}
                className="shrink-0 rounded p-0.5 opacity-60 transition-opacity hover:opacity-100"
                style={{
                  color: searchHelpOpen ? 'var(--zone-a-accent-strong)' : 'var(--text-muted)',
                }}
              >
                <HelpCircle className="h-3.5 w-3.5" />
              </button>
            </StudioTooltip>
          )}
        </div>

        {/* Search DSL Quick-Insert Helper Popover */}
        {searchHelpOpen && (
          <div
            role="region"
            aria-label="Suchfilter-Beispiele"
            className="studio-popover absolute left-2 right-2 top-[calc(100%-2px)] z-50 rounded-lg border p-2.5"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <div className="mb-1.5 flex items-center justify-between">
              <span
                className="text-[10px] font-bold uppercase tracking-wider"
                style={{ color: 'var(--text-muted)' }}
              >
                Such-Operatoren (Klick fügt ein)
              </span>
              <button
                type="button"
                onClick={() => setSearchHelpOpen(false)}
                aria-label="Suchhilfe schließen"
                className="rounded p-0.5 opacity-70 hover:opacity-100"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="h-3 w-3" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1">
              {SEARCH_DSL_HINTS.map((h) => (
                <StudioTooltip key={h.token} title={h.token} hint={h.desc}>
                  <button
                    type="button"
                    onClick={() => appendSearchToken(h.token)}
                    className="rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors hover:border-[var(--zone-a-accent)]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {h.token}
                  </button>
                </StudioTooltip>
              ))}
            </div>
          </div>
        )}

        {/* Fast 1-click Blank Clip creation in Clipboard mode */}
        {!isGov && (
          <StudioIconButton
            icon={<Plus className="h-3.5 w-3.5" />}
            label="Neuer Clip"
            hint="Sofort neuen leeren Zwischenablage-Eintrag anlegen"
            shortcut="Alt+N"
            tone="zone-a"
            size="sm"
            onClick={onCreateBlankClip}
          />
        )}

        {/* Contextual: XML-Prompts filter ONLY shown in Zone A when enabled */}
        {!isGov && settings.enableXmlPromptTools && xmlCount > 0 && (
          <StudioIconButton
            icon={<FormatGlyphSvg format="xml" size={14} />}
            label="XML-Prompts"
            hint={`Nur XML-Prompts anzeigen (${xmlCount} vorhanden)`}
            status={selectedFolderId === 'xml-prompts' ? 'Filter aktiv' : undefined}
            active={selectedFolderId === 'xml-prompts'}
            size="sm"
            onClick={() =>
              onSelectFolder(selectedFolderId === 'xml-prompts' ? 'all' : 'xml-prompts')
            }
          />
        )}

        <StudioIconButton
          icon={<ListFilter className="h-3.5 w-3.5" />}
          label="Größen- & Token-Filter"
          hint="Schnellfilter-Leiste für Dateigröße & Token-Grenzwerte ein- oder ausblenden"
          status={hasActiveMetricFilter ? 'Filter aktiv' : metricFiltersOpen ? 'Geöffnet' : undefined}
          active={metricFiltersOpen || hasActiveMetricFilter}
          size="sm"
          onClick={() => setMetricFiltersOpen((v) => !v)}
        />

        <StudioDropdown
          icon={<SlidersHorizontal className="h-3.5 w-3.5" />}
          label="Sortierung & Ansicht"
          hint="Sortierreihenfolge, Gruppierung und Listendichte anpassen"
          showChevron={false}
          align="right"
          size="sm"
          sections={viewOptionsSections}
        />
      </div>

      {/* Collapsible Quick-Filter Badges Bar: File Sizes & Token Thresholds */}
      {(metricFiltersOpen || hasActiveMetricFilter) && (
      <div
        aria-label="Schnellfilter für Dateigrößen und Token-Grenzwerte"
        className="flex flex-col gap-1 border-b px-2 py-1"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-hairline)',
        }}
      >
        {/* Row 1: File Size Threshold Badges */}
        <div className="flex items-center gap-1">
          <StudioTooltip
            title="Dateigrößen-Filter"
            hint="Filtert die Liste nach UTF-8 Byte-Größe des Inhalts"
          >
            <span
              className="flex w-12 shrink-0 cursor-default items-center gap-1 text-[10px] font-semibold"
              style={{ color: 'var(--text-muted)' }}
            >
              <HardDrive className="h-3 w-3 shrink-0" />
              Größe
            </span>
          </StudioTooltip>
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
            {sizeBadges.map((b) => {
              const isActive = sizeFilter === b.id;
              return (
                <StudioTooltip
                  key={b.id}
                  title={`Größe ${b.label}`}
                  hint={b.title}
                  status={isActive ? 'Aktiv — klicken zum Aufheben' : `${b.count} Einträge`}
                >
                  <button
                    type="button"
                    data-filter-size={b.id}
                    aria-pressed={isActive}
                    onClick={() => onChangeSizeFilter(isActive ? 'all' : b.id)}
                    className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] leading-tight transition-colors tabular-nums hover:border-[var(--border-strong)]"
                    style={{
                      backgroundColor: isActive
                        ? isGov
                          ? 'var(--zone-b-tint)'
                          : 'var(--zone-a-tint)'
                        : 'var(--bg-surface)',
                      borderColor: isActive
                        ? isGov
                          ? 'var(--zone-b-accent)'
                          : 'var(--zone-a-accent)'
                        : 'var(--border-hairline)',
                      color: isActive
                        ? isGov
                          ? 'var(--zone-b-accent-strong)'
                          : 'var(--zone-a-accent-strong)'
                        : 'var(--text-secondary)',
                      opacity: b.count === 0 && !isActive ? 0.5 : 1,
                    }}
                  >
                    <span>{b.label}</span>
                    <span className="opacity-70">{b.count}</span>
                  </button>
                </StudioTooltip>
              );
            })}
          </div>
          {hasActiveMetricFilter && (
            <StudioTooltip title="Schnellfilter zurücksetzen" hint="Größen- und Token-Filter aufheben">
              <button
                type="button"
                onClick={() => {
                  onChangeSizeFilter('all');
                  onChangeTokenFilter('all');
                }}
                aria-label="Größen- und Token-Filter zurücksetzen"
                className="shrink-0 rounded p-0.5 transition-colors hover:bg-[var(--bg-surface-muted)]"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="h-3 w-3" />
              </button>
            </StudioTooltip>
          )}
        </div>

        {/* Row 2: Token Threshold Badges (shown when Token Budget is active) */}
        {settings.enableTokenBudget && (
          <div className="flex items-center gap-1">
            <StudioTooltip
              title="Token-Grenzwert-Filter"
              hint="Filtert nach geschätztem LLM-Token-Umfang (o200k)"
            >
              <span
                className="flex w-12 shrink-0 cursor-default items-center gap-1 text-[10px] font-semibold"
                style={{ color: 'var(--text-muted)' }}
              >
                <Gauge className="h-3 w-3 shrink-0" />
                Tokens
              </span>
            </StudioTooltip>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
              {tokenBadges.map((b) => {
                const isActive = tokenFilter === b.id;
                return (
                  <StudioTooltip
                    key={b.id}
                    title={`Tokens ${b.label}`}
                    hint={b.title}
                    status={isActive ? 'Aktiv — klicken zum Aufheben' : `${b.count} Einträge`}
                  >
                    <button
                      type="button"
                      data-filter-token={b.id}
                      aria-pressed={isActive}
                      onClick={() => onChangeTokenFilter(isActive ? 'all' : b.id)}
                      className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] leading-tight transition-colors tabular-nums hover:border-[var(--border-strong)]"
                      style={{
                        backgroundColor: isActive
                          ? isGov
                            ? 'var(--zone-b-tint)'
                            : 'var(--zone-a-tint)'
                          : 'var(--bg-surface)',
                        borderColor: isActive
                          ? isGov
                            ? 'var(--zone-b-accent)'
                            : 'var(--zone-a-accent)'
                          : 'var(--border-hairline)',
                        color: isActive
                          ? isGov
                            ? 'var(--zone-b-accent-strong)'
                            : 'var(--zone-a-accent-strong)'
                          : 'var(--text-secondary)',
                        opacity: b.count === 0 && !isActive ? 0.5 : 1,
                      }}
                    >
                      <span>{b.label}</span>
                      <span className="opacity-70">{b.count}</span>
                    </button>
                  </StudioTooltip>
                );
              })}
            </div>
          </div>
        )}
      </div>
      )}

      {/* CopyQ-Style Numbered Clipboard List */}
      <div
        ref={listContainerRef}
        className="flex-1 divide-y overflow-y-auto"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        {visibleDocs.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-5 py-12 text-center">
            <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              Keine passenden Einträge
            </p>
            <p className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {hasActiveMetricFilter || searchQuery
                ? 'Passe Suchbegriff oder Größen-/Token-Filter an.'
                : isGov
                  ? 'Aktiviere weitere CLIs in den Einstellungen oder wähle oben „Alle“.'
                  : 'Wähle oben eine andere Sammlung oder erstelle einen neuen Clip (+).'}
            </p>
            {(hasActiveMetricFilter || searchQuery) && (
              <button
                type="button"
                onClick={() => {
                  onChangeSearch('');
                  onChangeSizeFilter('all');
                  onChangeTokenFilter('all');
                }}
                className="mt-3 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors hover:opacity-90"
                style={{
                  borderColor: 'var(--border-strong)',
                  backgroundColor: 'var(--bg-surface-muted)',
                  color: 'var(--text-primary)',
                }}
              >
                Alle Filter zurücksetzen
              </button>
            )}
          </div>
        ) : (
          Array.from(groups.entries()).map(([groupLabel, items]) => (
            <div key={groupLabel || 'ungrouped'}>
              {groupLabel && (
                <div
                  className="border-b px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-muted)',
                  }}
                >
                  {groupLabel} · {items.length}
                </div>
              )}

              {items.map((doc) => {
                slotIndex += 1;
                const currentSlot = slotIndex;
                const isActive = doc.id === activeDocId;
                const isSecondary = splitCompareOpen && doc.id === secondaryDocId;
                const isChecked = selectedIds.has(doc.id);
                const isCopied = copiedId === doc.id;
                const isEditing = editingDocId === doc.id;

                const byteSize = utf8ByteLength(doc.content);
                const tokens = settings.enableTokenBudget ? estimateTokensO200k(doc.content) : 0;
                const secretCount = settings.enableSecretScanner
                  ? scanForSecrets(doc.content).length
                  : 0;
                const previewLine =
                  doc.content
                    .split(/\r?\n/)
                    .map((l) => l.trim())
                    .find((l) => l.length > 0 && l !== '---') ?? '';

                const searchHits = searchQuery.trim()
                  ? buildFullTextExplorerMatches(doc, searchQuery, 2, 60)
                  : null;

                // Inline edit live metrics
                const editBytes = isEditing ? utf8ByteLength(editContent) : 0;
                const editTokens =
                  isEditing && settings.enableTokenBudget ? estimateTokensO200k(editContent) : 0;
                const editSecretCount =
                  isEditing && settings.enableSecretScanner
                    ? scanForSecrets(editContent).length
                    : 0;
                const canFormatJson =
                  isEditing &&
                  (doc.format === 'json' ||
                    doc.format === 'jsonc' ||
                    editContent.trim().startsWith('{') ||
                    editContent.trim().startsWith('['));

                return (
                  <div
                    key={doc.id}
                    data-doc-id={doc.id}
                    draggable={!isEditing}
                    onDragStart={(e) => {
                      if (isEditing) return;
                      e.dataTransfer.setData('text/contextdeck-doc-id', doc.id);
                      if (selectedIds.has(doc.id) && selectedIds.size > 1) {
                        e.dataTransfer.setData(
                          'text/contextdeck-doc-ids',
                          JSON.stringify(Array.from(selectedIds)),
                        );
                      }
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    onClick={() => {
                      if (!isEditing) onSelectDoc(doc.id);
                    }}
                    onDoubleClick={() => {
                      if (!isEditing) handleQuickCopy(doc);
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (isEditing) return;
                      if (e.key === 'F2' && !isGov) {
                        e.preventDefault();
                        startInlineEdit(doc);
                        return;
                      }
                      if (e.key === 'ArrowDown' || e.key === 'j') {
                        e.preventDefault();
                        onStepDocument?.('next');
                        return;
                      }
                      if (e.key === 'ArrowUp' || e.key === 'k') {
                        e.preventDefault();
                        onStepDocument?.('prev');
                        return;
                      }
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (isActive) handleQuickCopy(doc);
                        else onSelectDoc(doc.id);
                        return;
                      }
                      if (e.key === ' ') {
                        e.preventDefault();
                        onSelectDoc(doc.id);
                      }
                    }}
                    className={`group relative flex cursor-pointer items-start gap-1.5 border-b px-2 transition-colors hover:bg-[var(--bg-surface-muted)]/60 ${
                      density === 'compact' ? 'py-1' : 'py-1.5'
                    }`}
                    style={{
                      borderColor: 'var(--border-hairline)',
                      backgroundColor: isEditing
                        ? 'var(--bg-surface-muted)'
                        : isActive
                          ? isGov
                            ? 'var(--zone-b-tint)'
                            : 'var(--zone-a-tint)'
                          : isSecondary
                            ? 'var(--bg-surface-muted)'
                            : undefined,
                    }}
                  >
                    {/* CopyQ Quick-Slot Index (1..9) + Format Glyph / Multi-Select */}
                    <div className="flex shrink-0 flex-col items-center gap-1 pt-0.5">
                      <StudioTooltip
                        title={isChecked ? 'Auswahl aufheben' : 'Für Mehrfachauswahl markieren'}
                        hint="Mehrere Einträge markieren zum Zusammenführen, Packen oder Löschen"
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleSelectId(doc.id);
                          }}
                          aria-label={`${doc.title} auswählen`}
                          aria-pressed={isChecked}
                          className="flex h-5 w-5 items-center justify-center rounded transition-transform hover:scale-105"
                        >
                          {isChecked ? (
                            <CheckSquare
                              className="h-4 w-4"
                              style={{
                                color: isGov
                                  ? 'var(--zone-b-accent-strong)'
                                  : 'var(--zone-a-accent-strong)',
                              }}
                            />
                          ) : (
                            <>
                              <span className="group-hover:hidden group-focus-within:hidden">
                                <FormatGlyphSvg format={doc.format} size={18} />
                              </span>
                              <Square
                                className="hidden h-4 w-4 group-hover:block group-focus-within:block"
                                style={{ color: 'var(--text-muted)' }}
                              />
                            </>
                          )}
                        </button>
                      </StudioTooltip>

                      {!isGov && currentSlot <= 9 && (
                        <StudioTooltip
                          title={`Schnell-Slot #${currentSlot}`}
                          hint="Klicken kopiert diesen Eintrag sofort in die Zwischenablage"
                          shortcut={`Alt+${currentSlot}`}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleQuickCopy(doc);
                            }}
                            aria-label={`Schnell-Slot ${currentSlot} kopieren`}
                            className="rounded px-0.5 font-mono text-[9.5px] font-bold leading-none tabular-nums opacity-60 transition-opacity hover:opacity-100"
                            style={{
                              color: isActive
                                ? 'var(--zone-a-accent-strong)'
                                : 'var(--text-muted)',
                            }}
                          >
                            #{currentSlot}
                          </button>
                        </StudioTooltip>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        /* ---------------- DIRECT INLINE CLIPBOARD EDITOR ---------------- */
                        <div
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => e.stopPropagation()}
                          className="flex flex-col gap-2"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className="text-[10px] font-bold uppercase tracking-wider"
                              style={{ color: 'var(--zone-a-accent-strong)' }}
                            >
                              Direkt bearbeiten
                            </span>
                            <span
                              className="font-mono text-[10px] tabular-nums"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              {formatByteSize(editBytes)}
                              {settings.enableTokenBudget ? ` · ${editTokens} Tok` : ''}
                            </span>
                          </div>

                          <input
                            type="text"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            aria-label="Titel direkt bearbeiten"
                            placeholder="Titel des Eintrags"
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                e.preventDefault();
                                cancelInlineEdit();
                              } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                                e.preventDefault();
                                commitInlineEdit(doc, e.shiftKey);
                              }
                            }}
                            className="w-full rounded border px-2 py-1 text-xs font-semibold outline-none"
                            style={{
                              backgroundColor: 'var(--bg-canvas)',
                              borderColor: 'var(--border-strong)',
                              color: 'var(--text-primary)',
                            }}
                          />

                          <textarea
                            ref={inlineContentRef}
                            rows={4}
                            value={editContent}
                            onChange={(e) => setEditContent(e.target.value)}
                            aria-label="Inhalt direkt bearbeiten"
                            placeholder="Inhalt der Zwischenablage..."
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                e.preventDefault();
                                cancelInlineEdit();
                              } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                                e.preventDefault();
                                commitInlineEdit(doc, e.shiftKey);
                              }
                            }}
                            className="code-editor w-full resize-y rounded border p-1.5 font-mono text-[11px] leading-relaxed outline-none"
                            style={{
                              backgroundColor: 'var(--bg-canvas)',
                              borderColor: 'var(--border-strong)',
                              color: 'var(--text-primary)',
                            }}
                          />

                          {/* Direct Inline Clipboard Quick Transforms */}
                          <div className="flex flex-wrap items-center gap-1">
                            <StudioTooltip
                              title="Leerzeichen bereinigen"
                              hint="Entfernt überflüssige Leerzeichen am Zeilenende und Rand"
                            >
                              <button
                                type="button"
                                onClick={() => applyInlineTransform('trim-whitespace')}
                                className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors hover:border-[var(--border-strong)]"
                                style={{
                                  backgroundColor: 'var(--bg-surface)',
                                  borderColor: 'var(--border-hairline)',
                                  color: 'var(--text-secondary)',
                                }}
                              >
                                <Sparkles className="h-3 w-3" />
                                Bereinigen
                              </button>
                            </StudioTooltip>

                            <StudioTooltip
                              title="Doppelte Zeilen entfernen"
                              hint="Behält jede eindeutige Zeile genau einmal"
                            >
                              <button
                                type="button"
                                onClick={() => applyInlineTransform('dedupe-lines')}
                                className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors hover:border-[var(--border-strong)]"
                                style={{
                                  backgroundColor: 'var(--bg-surface)',
                                  borderColor: 'var(--border-hairline)',
                                  color: 'var(--text-secondary)',
                                }}
                              >
                                <ListFilter className="h-3 w-3" />
                                Duplikate
                              </button>
                            </StudioTooltip>

                            <StudioTooltip
                              title="In Klartext wandeln"
                              hint="Entfernt Markdown-Syntax und Formatierungszeichen"
                            >
                              <button
                                type="button"
                                onClick={() => applyInlineTransform('strip-markdown')}
                                className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors hover:border-[var(--border-strong)]"
                                style={{
                                  backgroundColor: 'var(--bg-surface)',
                                  borderColor: 'var(--border-hairline)',
                                  color: 'var(--text-secondary)',
                                }}
                              >
                                <RemoveFormatting className="h-3 w-3" />
                                Klartext
                              </button>
                            </StudioTooltip>

                            {canFormatJson && (
                              <StudioTooltip
                                title="JSON formatieren"
                                hint="Rückt JSON-Strukturen sauber mit 2 Leerzeichen ein"
                              >
                                <button
                                  type="button"
                                  onClick={() => applyInlineTransform('pretty-json')}
                                  className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors hover:border-[var(--border-strong)]"
                                  style={{
                                    backgroundColor: 'var(--bg-surface)',
                                    borderColor: 'var(--border-hairline)',
                                    color: 'var(--text-secondary)',
                                  }}
                                >
                                  <Braces className="h-3 w-3" />
                                  JSON
                                </button>
                              </StudioTooltip>
                            )}

                            {editSecretCount > 0 && (
                              <StudioTooltip
                                title="Secrets schwärzen"
                                hint={`${editSecretCount} erkannte Schlüssel durch sichere Platzhalter ersetzen`}
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditContent((prev) => redactSecrets(prev).redactedText)
                                  }
                                  className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors"
                                  style={{
                                    backgroundColor: 'var(--bg-surface)',
                                    borderColor: 'var(--status-err)',
                                    color: 'var(--status-err)',
                                  }}
                                >
                                  <ShieldAlert className="h-3 w-3" />
                                  Schwärzen ({editSecretCount})
                                </button>
                              </StudioTooltip>
                            )}
                          </div>

                          {/* Folder Reassignment & Inline Tags */}
                          <div className="flex flex-col gap-1.5">
                            <label className="flex items-center gap-1.5 text-[10px]">
                              <FolderOpen
                                className="h-3 w-3 shrink-0"
                                style={{ color: 'var(--text-muted)' }}
                              />
                              <select
                                aria-label="Sammlung wählen"
                                value={editFolderId}
                                onChange={(e) => setEditFolderId(e.target.value as FolderId)}
                                className="min-w-0 flex-1 rounded border px-1.5 py-0.5 text-[10.5px] outline-none"
                                style={{
                                  backgroundColor: 'var(--bg-canvas)',
                                  borderColor: 'var(--border-hairline)',
                                  color: 'var(--text-primary)',
                                }}
                              >
                                {workspaceFolders.map((f) => (
                                  <option key={f.id} value={f.id}>
                                    {f.name}
                                  </option>
                                ))}
                              </select>
                            </label>

                            <label className="flex items-center gap-1.5 text-[10px]">
                              <StickyNote
                                className="h-3 w-3 shrink-0"
                                style={{ color: 'var(--text-muted)' }}
                              />
                              <input
                                type="text"
                                value={editNote}
                                onChange={(e) => setEditNote(e.target.value)}
                                placeholder="CopyQ-Notiz zu diesem Clip (optional)..."
                                aria-label="Notiz zum Clip"
                                className="min-w-0 flex-1 rounded border px-1.5 py-0.5 text-[10.5px] outline-none"
                                style={{
                                  backgroundColor: 'var(--bg-canvas)',
                                  borderColor: 'var(--border-hairline)',
                                  color: 'var(--text-primary)',
                                }}
                              />
                            </label>

                            <div className="flex flex-wrap items-center gap-1">
                              <Tag
                                className="h-3 w-3 shrink-0"
                                style={{ color: 'var(--text-muted)' }}
                              />
                              {editTags.map((tag) => (
                                <span
                                  key={tag}
                                  className="inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 font-mono text-[9.5px]"
                                  style={{
                                    backgroundColor: 'var(--bg-canvas)',
                                    borderColor: 'var(--border-hairline)',
                                    color: 'var(--text-secondary)',
                                  }}
                                >
                                  #{tag}
                                  <button
                                    type="button"
                                    aria-label={`Tag ${tag} entfernen`}
                                    onClick={() =>
                                      setEditTags((prev) => prev.filter((t) => t !== tag))
                                    }
                                    className="ml-0.5 opacity-65 hover:opacity-100"
                                  >
                                    <X className="h-2.5 w-2.5" />
                                  </button>
                                </span>
                              ))}
                              <input
                                type="text"
                                value={newTagInput}
                                onChange={(e) => setNewTagInput(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleAddInlineTag();
                                  } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    cancelInlineEdit();
                                  }
                                }}
                                placeholder="+ Tag"
                                aria-label="Neuen Tag hinzufügen"
                                className="w-16 rounded border px-1.5 py-0.5 font-mono text-[10px] outline-none"
                                style={{
                                  backgroundColor: 'var(--bg-canvas)',
                                  borderColor: 'var(--border-hairline)',
                                  color: 'var(--text-primary)',
                                }}
                              />
                            </div>
                          </div>

                          {/* Save / Save & Copy / Cancel Controls */}
                          <div className="flex items-center justify-end gap-1 pt-0.5">
                            <StudioTooltip title="Abbrechen" hint="Änderungen verwerfen" shortcut="Esc">
                              <button
                                type="button"
                                onClick={cancelInlineEdit}
                                className="rounded border px-2 py-0.5 text-[10.5px] font-medium transition-colors hover:bg-[var(--bg-surface-muted)]"
                                style={{
                                  borderColor: 'var(--border-hairline)',
                                  backgroundColor: 'var(--bg-surface)',
                                  color: 'var(--text-secondary)',
                                }}
                              >
                                Abbrechen
                              </button>
                            </StudioTooltip>
                            <StudioTooltip
                              title="Speichern & Kopieren"
                              hint="Änderungen sichern und direkt in die Zwischenablage kopieren"
                              shortcut="Strg+⇧+Enter"
                            >
                              <button
                                type="button"
                                onClick={() => commitInlineEdit(doc, true)}
                                className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10.5px] font-semibold transition-colors hover:border-[var(--zone-a-accent)]"
                                style={{
                                  borderColor: 'var(--border-strong)',
                                  backgroundColor: 'var(--bg-surface)',
                                  color: 'var(--zone-a-accent-strong)',
                                }}
                              >
                                <Copy className="h-3 w-3" />
                                <span>&amp; Kopieren</span>
                              </button>
                            </StudioTooltip>
                            <StudioTooltip
                              title="Speichern"
                              hint="Änderungen übernehmen"
                              shortcut="Strg+Enter"
                            >
                              <button
                                type="button"
                                onClick={() => commitInlineEdit(doc, false)}
                                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10.5px] font-semibold text-white transition-opacity hover:opacity-95"
                                style={{ backgroundColor: 'var(--zone-a-accent)' }}
                              >
                                <Check className="h-3 w-3" />
                                Speichern
                              </button>
                            </StudioTooltip>
                          </div>
                        </div>
                      ) : (
                        /* ---------------- STANDARD CLIPBOARD ROW VIEW ---------------- */
                        <>
                          <div className="relative flex items-center justify-between gap-1">
                            <span
                              className="truncate pr-1 text-xs font-semibold leading-snug"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {searchHits?.hasHighlightTerms ? (
                                <HighlightedSegments segments={searchHits.titleSegments} />
                              ) : (
                                doc.title
                              )}
                            </span>

                            {/* Persistent Fast Clipboard 1-Click Copy + Queue Indicator when idle */}
                            <div className="flex shrink-0 items-center gap-0.5 group-hover:hidden group-focus-within:hidden">
                              {secretCount > 0 && (
                                <StudioTooltip
                                  title={`${secretCount} offene Secrets`}
                                  hint="Enthält potenzielle API-Keys oder Zugangsdaten"
                                >
                                  <span
                                    className="p-0.5"
                                    style={{ color: 'var(--status-err)' }}
                                  >
                                    <ShieldAlert className="h-3.5 w-3.5" />
                                  </span>
                                </StudioTooltip>
                              )}
                              {!isGov && queuedDocIdSet.has(doc.id) && (
                                <StudioTooltip
                                  title="In Kopier-Gruppe"
                                  hint="Teil der gruppierten Kopier-Warteschlange"
                                >
                                  <span
                                    className="p-0.5"
                                    style={{ color: 'var(--zone-a-accent-strong)' }}
                                  >
                                    <ListOrdered className="h-3 w-3" />
                                  </span>
                                </StudioTooltip>
                              )}
                              {!isGov && (
                                <StudioTooltip
                                  title={isCopied ? 'Kopiert!' : 'Sofort kopieren'}
                                  hint="Kopiert diesen Clip mit einem Klick in die Zwischenablage"
                                >
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleQuickCopy(doc);
                                    }}
                                    aria-label={`${doc.title} sofort kopieren`}
                                    className="rounded p-0.5 opacity-80 transition-opacity hover:opacity-100"
                                    style={{
                                      color: isCopied
                                        ? 'var(--status-ok)'
                                        : isActive
                                          ? 'var(--zone-a-accent-strong)'
                                          : 'var(--text-muted)',
                                    }}
                                  >
                                    {isCopied ? (
                                      <Check className="h-3.5 w-3.5" />
                                    ) : (
                                      <Copy className="h-3.5 w-3.5" />
                                    )}
                                  </button>
                                </StudioTooltip>
                              )}
                              {doc.pinned && (
                                <StudioTooltip title="Angeheftet" hint="Bleibt oben in der Liste fixiert">
                                  <span
                                    className="p-0.5"
                                    style={{
                                      color: isGov
                                        ? 'var(--zone-b-accent-strong)'
                                        : 'var(--zone-a-accent-strong)',
                                    }}
                                  >
                                    <Pin className="h-3.5 w-3.5" />
                                  </span>
                                </StudioTooltip>
                              )}
                            </div>

                            {/* Streamlined 3-Control Row Hover Bar: Instant Copy + Group Queue + ⋯ Menu */}
                            <div
                              className="hidden shrink-0 items-center gap-0.5 rounded border px-0.5 py-0.5 group-hover:flex group-focus-within:flex"
                              style={{
                                backgroundColor: isActive
                                  ? isGov
                                    ? 'var(--zone-b-tint)'
                                    : 'var(--zone-a-tint)'
                                  : 'var(--bg-surface)',
                                borderColor: 'var(--border-hairline)',
                              }}
                            >
                              <StudioTooltip
                                title={isCopied ? 'Kopiert!' : 'Sofort kopieren'}
                                hint="Inhalt mit einem Klick kopieren (auch per Doppelklick)"
                              >
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleQuickCopy(doc);
                                  }}
                                  aria-label={`${doc.title} kopieren`}
                                  className="rounded p-0.5 transition-colors hover:bg-black/10 dark:hover:bg-white/10"
                                  style={{
                                    color: isCopied
                                      ? 'var(--status-ok)'
                                      : 'var(--zone-a-accent-strong)',
                                  }}
                                >
                                  {isCopied ? (
                                    <Check className="h-3.5 w-3.5" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              </StudioTooltip>

                              {!isGov && (
                                <StudioTooltip
                                  title={
                                    queuedDocIdSet.has(doc.id)
                                      ? 'Erneut in Kopier-Gruppe aufnehmen'
                                      : 'In Kopier-Gruppe aufnehmen'
                                  }
                                  hint="Für gruppiertes Kopieren mit anpassbarer Reihenfolge vormerken"
                                >
                                  <button
                                    type="button"
                                    data-add-queue-doc={doc.id}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onAddToCopyQueue([doc.id]);
                                    }}
                                    aria-label={`${doc.title} in Kopier-Gruppe aufnehmen`}
                                    className="rounded p-0.5 transition-colors hover:bg-black/10 dark:hover:bg-white/10"
                                    style={{
                                      color: queuedDocIdSet.has(doc.id)
                                        ? 'var(--zone-a-accent-strong)'
                                        : 'var(--text-secondary)',
                                    }}
                                  >
                                    <ListOrdered className="h-3.5 w-3.5" />
                                  </button>
                                </StudioTooltip>
                              )}

                              <StudioDropdown
                                icon={<MoreHorizontal className="h-3 w-3" />}
                                label="Clip-Aktionen"
                                hint="Bearbeiten, CopyQ-Optionen, Anheften oder Löschen"
                                showChevron={false}
                                align="right"
                                size="xs"
                                sections={[
                                  {
                                    title: 'Kopieren & Bearbeiten',
                                    items: [
                                      ...(!isGov
                                        ? [
                                            {
                                              id: `row-edit-${doc.id}`,
                                              label: 'Direkt bearbeiten',
                                              description: 'Titel, Text, Notiz & Tags ändern',
                                              icon: <Pencil className="h-3.5 w-3.5" />,
                                              shortcut: 'F2',
                                              onSelect: () => startInlineEdit(doc),
                                            },
                                          ]
                                        : []),
                                      ...(onQuickCopyPlainDoc
                                        ? [
                                            {
                                              id: `row-plain-${doc.id}`,
                                              label: 'Als Klartext kopieren',
                                              icon: <RemoveFormatting className="h-3.5 w-3.5" />,
                                              onSelect: () => onQuickCopyPlainDoc(doc),
                                            },
                                          ]
                                        : []),
                                      ...(onAppendCopyDoc
                                        ? [
                                            {
                                              id: `row-append-${doc.id}`,
                                              label: 'An Zwischenablage anhängen',
                                              description: 'CopyQ Append-Copy',
                                              icon: <ClipboardPlus className="h-3.5 w-3.5" />,
                                              onSelect: () => onAppendCopyDoc(doc),
                                            },
                                          ]
                                        : []),
                                    ],
                                  },
                                  {
                                    title: 'Organisieren',
                                    items: [
                                      {
                                        id: `row-pin-${doc.id}`,
                                        label: doc.pinned ? 'Lösen' : 'Anheften',
                                        icon: <Pin className="h-3.5 w-3.5" />,
                                        active: doc.pinned,
                                        onSelect: () => onTogglePinDoc(doc.id),
                                      },
                                      ...(!isGov && currentSlot > 1
                                        ? [
                                            {
                                              id: `row-top-${doc.id}`,
                                              label: 'Nach oben (#1)',
                                              icon: <ArrowUpToLine className="h-3.5 w-3.5" />,
                                              onSelect: () => onMoveDocToTop(doc.id),
                                            },
                                          ]
                                        : []),
                                      ...(!isGov
                                        ? [
                                            {
                                              id: `row-dup-${doc.id}`,
                                              label: 'Duplizieren',
                                              icon: <CopyPlus className="h-3.5 w-3.5" />,
                                              onSelect: () => onDuplicateDoc(doc.id),
                                            },
                                            {
                                              id: `row-del-${doc.id}`,
                                              label: 'Löschen',
                                              icon: <Trash2 className="h-3.5 w-3.5" />,
                                              tone: 'danger' as const,
                                              onSelect: () => onDeleteDoc(doc.id),
                                            },
                                          ]
                                        : []),
                                    ],
                                  },
                                ]}
                              />
                            </div>
                          </div>

                          {/* Quiet single-line metadata: Format · Size · Tokens · Source/Hits */}
                          <div
                            className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] tabular-nums"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <span>{FORMAT_META[doc.format].short}</span>
                            <span>·</span>
                            <span>{formatByteSize(byteSize)}</span>
                            {settings.enableTokenBudget && (
                              <>
                                <span>·</span>
                                <span>{tokens} Tok</span>
                              </>
                            )}
                            {searchHits?.hasHighlightTerms && searchHits.totalMatches > 0 && (
                              <>
                                <span>·</span>
                                <span
                                  className="font-semibold"
                                  style={{ color: 'var(--status-warn)' }}
                                >
                                  {searchHits.totalMatches} Treffer
                                </span>
                              </>
                            )}
                            {!searchHits?.hasHighlightTerms &&
                              doc.targetAgents.length > 0 &&
                              isGov &&
                              (() => {
                                const visibleAgents =
                                  settings.showAllAgentConfigs ||
                                  settings.enabledAgents.length === 0
                                    ? doc.targetAgents
                                    : doc.targetAgents.filter((a) =>
                                        settings.enabledAgents.includes(a),
                                      );
                                const shown =
                                  visibleAgents.length > 0 ? visibleAgents : doc.targetAgents;
                                return (
                                  <>
                                    <span>·</span>
                                    <span
                                      className="truncate"
                                      style={{ color: 'var(--zone-b-accent-strong)' }}
                                    >
                                      {shown.slice(0, 2).join(', ')}
                                    </span>
                                  </>
                                );
                              })()}
                            {!searchHits?.hasHighlightTerms &&
                              doc.sourceApp &&
                              doc.zone === 'workspace' && (
                                <>
                                  <span>·</span>
                                  <span className="truncate">{doc.sourceApp}</span>
                                </>
                              )}
                          </div>

                          {/* Optional CopyQ Clip Note */}
                          {doc.note && (
                            <div
                              className="mt-0.5 flex items-center gap-1 truncate text-[10px] italic"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              <StickyNote className="h-2.5 w-2.5 shrink-0 opacity-75" />
                              <span className="truncate">{doc.note}</span>
                            </div>
                          )}

                          {/* Extended Full-Text Search Match Snippets with Line Numbers */}
                          {searchHits?.hasHighlightTerms && searchHits.contentMatches.length > 0 ? (
                            <div
                              data-search-snippets="true"
                              className="mt-1.5 flex flex-col gap-0.5 rounded border px-1.5 py-1 font-mono text-[10px] leading-snug"
                              style={{
                                backgroundColor: 'var(--bg-canvas)',
                                borderColor: 'var(--border-hairline)',
                              }}
                            >
                              {searchHits.contentMatches.map((match) => (
                                <div
                                  key={match.lineNumber}
                                  className="flex items-baseline gap-1.5"
                                >
                                  <span
                                    className="shrink-0 text-[9.5px] font-semibold tabular-nums opacity-65"
                                    style={{ color: 'var(--text-muted)' }}
                                  >
                                    Z.{match.lineNumber}
                                  </span>
                                  <span
                                    className="min-w-0 break-words"
                                    style={{ color: 'var(--text-secondary)' }}
                                  >
                                    <HighlightedSegments segments={match.segments} />
                                  </span>
                                </div>
                              ))}
                              {searchHits.remainingMatchLines > 0 && (
                                <span
                                  className="text-[9.5px] opacity-70"
                                  style={{ color: 'var(--text-muted)' }}
                                >
                                  +{searchHits.remainingMatchLines} weitere{' '}
                                  {searchHits.remainingMatchLines === 1 ? 'Zeile' : 'Zeilen'}
                                </span>
                              )}
                            </div>
                          ) : (
                            density !== 'compact' &&
                            previewLine && (
                              <p
                                className={`mt-0.5 font-mono text-[10.5px] leading-snug opacity-80 ${
                                  density === 'cards' ? 'line-clamp-2' : 'line-clamp-1'
                                }`}
                                style={{ color: 'var(--text-secondary)' }}
                              >
                                {previewLine}
                              </p>
                            )
                          )}

                          {splitCompareOpen && !isActive && (
                            <StudioTooltip
                              title="Vergleichsansicht (B)"
                              hint="Diesen Eintrag im rechten Vergleichsfenster (F3) laden"
                            >
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectSecondaryDoc(doc.id);
                                }}
                                className="mt-1 text-[10px] font-semibold underline"
                                style={{ color: 'var(--zone-a-accent-strong)' }}
                              >
                                {isSecondary ? 'Vergleich B aktiv' : 'Als Vergleich B öffnen'}
                              </button>
                            </StudioTooltip>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>

      {/* CONTEXTUAL FOOTER 1: Multi-Select Action Dock */}
      {selectedIds.size > 0 && (
        <div
          className="flex items-center justify-between gap-1.5 border-t px-2.5 py-1.5"
          style={{
            backgroundColor: 'var(--bg-surface-muted)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <span
            className="font-mono text-[11px] font-semibold tabular-nums"
            style={{ color: 'var(--text-primary)' }}
          >
            {selectedIds.size} gewählt
          </span>
          <div className="flex items-center gap-1">
            {onSelectAllVisible && selectedIds.size < visibleDocs.length && (
              <StudioIconButton
                icon={<CheckCheck className="h-3.5 w-3.5" />}
                label="Alle auswählen"
                hint={`Alle ${visibleDocs.length} sichtbaren Einträge markieren`}
                size="sm"
                tooltipSide="top"
                onClick={onSelectAllVisible}
              />
            )}
            {!isGov && (
              <StudioIconButton
                icon={<ListOrdered className="h-3.5 w-3.5" />}
                label="In Kopier-Gruppe"
                hint="Alle markierten Einträge in die Kopier-Gruppe aufnehmen, um Reihenfolge festzulegen & gruppiert zu kopieren"
                tone="zone-a"
                size="sm"
                showLabel
                tooltipSide="top"
                onClick={() => {
                  onAddToCopyQueue(Array.from(selectedIds));
                  onClearSelection();
                }}
              />
            )}
            {onMoveSelectedToFolder && folders.some((f) => f.zone === activeZone) && (
              <StudioDropdown
                icon={<FolderInput className="h-3.5 w-3.5" />}
                label="Ordner"
                hint="Markierte Einträge gemeinsam in einen Ordner verschieben"
                showLabel={guidedMode}
                showChevron={false}
                align="right"
                size="sm"
                sections={[
                  {
                    title: `${selectedIds.size} Einträge in Ordner gruppieren`,
                    items: flattenFolderTree(
                      buildFolderTree(
                        folders.filter((f) => f.zone === activeZone),
                        allZoneDocs,
                        'default',
                      ),
                    ).map(
                      ({ folder, displayPath }) => ({
                        id: `move-${folder.id}`,
                        label: displayPath,
                        icon: <FolderOpen className="h-3.5 w-3.5" />,
                        onSelect: () => onMoveSelectedToFolder(folder.id),
                      }),
                    ),
                  },
                ]}
              />
            )}
            {selectedIds.size >= 2 && (
              <StudioIconButton
                icon={<Combine className="h-3.5 w-3.5" />}
                label="Zusammenführen"
                hint="Gewählte Einträge via CopyQ Merge verbinden"
                size="sm"
                showLabel={guidedMode}
                tooltipSide="top"
                onClick={onOpenMergeSelected}
              />
            )}
            {settings.enableLlmCodingModule && settings.enablePromptPacker && (
              <StudioIconButton
                icon={<Package className="h-3.5 w-3.5" />}
                label="Packen"
                hint="Auswahl im Prompt-Packer bündeln"
                size="sm"
                tooltipSide="top"
                onClick={onPackSelected}
              />
            )}
            <StudioIconButton
              icon={<Trash2 className="h-3.5 w-3.5" />}
              label="Löschen"
              hint="Ausgewählte Einträge entfernen (mit Rückgängig-Option)"
              tone="danger"
              size="sm"
              tooltipSide="top"
              onClick={onDeleteSelected}
            />
            <StudioIconButton
              icon={<X className="h-3.5 w-3.5" />}
              label="Auswahl aufheben"
              hint="Alle Markierungen entfernen"
              size="sm"
              tooltipSide="top"
              onClick={onClearSelection}
            />
          </div>
        </div>
      )}

      {/* CONTEXTUAL FOOTER 2: CopyQ / Pastebot Grouped Multi-Copy & Sequential Paste Dock */}
      {!isGov && selectedIds.size === 0 && (
        <CopyGroupDock
          queue={copyQueue}
          separator={queueSeparator}
          sequentialMode={sequentialMode}
          expanded={copyGroupExpanded}
          onToggleExpanded={() => setCopyGroupExpanded((v) => !v)}
          onChangeSeparator={onChangeQueueSeparator}
          onChangeSequentialMode={onChangeSequentialMode}
          onAddActiveDoc={() => {
            if (activeDocId) {
              onAddToCopyQueue([activeDocId]);
              setCopyGroupExpanded(true);
            }
          }}
          onDropDocIds={(ids) => {
            onAddToCopyQueue(ids as DocId[]);
            setCopyGroupExpanded(true);
          }}
          onRemoveEntry={onRemoveFromCopyQueue}
          onMoveEntry={onReorderCopyQueue}
          onReorderById={(src, tgt, pos) => onReorderCopyQueueById(src, tgt, pos)}
          onReverseQueue={onReverseCopyQueue}
          onClearQueue={onClearCopyQueue}
          onCopyGroupedAll={onCopyGroupedQueue}
          onPopSequentialNext={onCopyNextSequential}
          onSaveGroupedAsClip={onSaveGroupedQueueAsClip}
        />
      )}
    </section>
  );
}
