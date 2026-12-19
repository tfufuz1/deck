/**
 * @fileoverview ContextDeck Studio — Zero-Gap, Top-Bar-Unified Ergonomic Studio Shell.
 *
 * Orchestrates:
 * - Unified 44px Top Bar (`TopBar`) integrating all navigation, pane controls, quick actions,
 *   and section switching — zero left sidebar rail, zero wasted gutter gaps (`gap-0 p-0`)
 * - Strict separation between primary Clipboard Management (`Zwischenablage`), optional
 *   `LLM & Coding` studio (filtered by user-selected CLIs such as Antigravity-cli & Claude-Code),
 *   and the dedicated `Einstellungen` configuration page
 * - Flush hairline-separated `[ExplorerPane | EditorWorkspace | InspectorPanel]` layout
 * - LocalStorage persistence (`contextdeck_studio_v3`) & ergonomic keyboard shortcuts
 *
 * @module App
 */

import { ClipboardPaste, Undo2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorWorkspace } from './components/EditorWorkspace.tsx';
import {
  ExplorerPane,
  type InlineDocPatch,
  type SmartFilterId,
} from './components/ExplorerPane.tsx';
import { FolderTreeSidebar } from './components/FolderTreeSidebar.tsx';
import { InspectorPanel, type InspectorTabId } from './components/InspectorPanel.tsx';
import { LibraryView } from './components/LibraryView.tsx';
import {
  CommandPaletteModal,
  DiffConfirmModal,
  KeyboardShortcutsModal,
  MergeDocsModal,
  type PaletteCommand,
  PromptPackerDrawer,
} from './components/Modals.tsx';
import { ObsidianKnowledgePanel } from './components/ObsidianKnowledgePanel.tsx';
import { ResizeHandle } from './components/ResizeHandle.tsx';
import { SettingsPage } from './components/SettingsPage.tsx';
import { StudioBackdropSvg, StudioTooltip } from './components/StudioPrimitives.tsx';
import { TopBar } from './components/TopBar.tsx';
import {
  detectAgentConfig,
  filterGovernanceDocsBySettings,
  isSecuritySensitiveChange,
  lintAgentConfig,
} from './core/agentGovernance.ts';
import { estimateTokensO200k, redactSecrets, scanForSecrets } from './core/aiAnalyzers.ts';
import { tooly, type ToolyEntry, type ToolySkipReason } from './core/toolyBridge.ts';
import {
  copyOfMirroredDoc,
  editsUserContent,
  reconcileToolyDocs,
  skipMessage,
  toolyCopyDocId,
  toolyEntryIdOf,
} from './core/toolyModel.ts';
import { useToolyEngine } from './core/useToolyEngine.ts';
import {
  appendClipboardText,
  type CopyQueueEntry,
  enqueueDocsToCopyGroup,
  findDuplicateWorkspaceDocIds,
  formatGroupedCopyText,
  type GroupedCopySeparator,
  popSequentialCopyItem,
  reorderCopyQueue,
  reorderCopyQueueById,
  resolveCopyQueueContents,
  type SequentialQueueMode,
} from './core/clipboardQueue.ts';
import { type ListNavAction, resolveNextListIndex } from './core/editorEditing.ts';
import { detectDocumentFormat, FORMAT_META } from './core/formatEngine.ts';
import {
  clampPaneLayout,
  computeSafePaneWidth,
  DEFAULT_PANE_LAYOUT,
  loadPaneLayout,
  PANE_LAYOUT_STORAGE_KEY,
  type PaneLayoutSizes,
} from './core/paneLayout.ts';
import {
  DEFAULT_MOUNTED_PATHS,
  DEFAULT_WORKSPACE_SETTINGS,
  DOCUMENT_TEMPLATES,
  type DocumentTemplate,
  SEED_CLIPBOARD_RULES,
  SEED_DOCUMENTS,
  SEED_FOLDERS,
  SEED_SNIPPETS,
} from './core/seedData.ts';
import {
  computeFolderPath,
  deleteFolderWithRehome,
  type FolderDropPlacement,
  formatExtensionsSummary,
  getDescendantFolderIds,
  matchesMountedPathFilter,
  normalizePathPrefix,
  reparentOrReorderFolder,
  resolveMountedPathDocuments,
  resolveWikiLinkTarget,
} from './core/suiteHierarchy.ts';
import type {
  AppSection,
  ClipboardRule,
  DocId,
  DocumentFormat,
  DocumentRecord,
  EditorViewMode,
  FolderId,
  FolderNode,
  GroupByField,
  LeftSidebarTab,
  ListViewDensity,
  MountedPathConfig,
  RuleId,
  SnippetDefinition,
  SnippetId,
  SortDirection,
  SortField,
  TagStyleRule,
  WorkspaceSettings,
  WorkspaceZone,
} from './core/types.ts';
import {
  applyTextTransform,
  evaluateClipboardRules,
  evaluateSearchDsl,
  matchesMetricQuickFilter,
  type SizeQuickFilter,
  type TokenQuickFilter,
} from './core/workspaceTools.ts';

const STORAGE_KEY = 'contextdeck_studio_v3';

interface PersistedState {
  documents: DocumentRecord[];
  folders: FolderNode[];
  snippets: SnippetDefinition[];
  clipboardRules: ClipboardRule[];
  customTagRules: Record<string, TagStyleRule>;
  settings: WorkspaceSettings;
  isDark: boolean;
  guidedMode: boolean;
}

function loadInitialState(): PersistedState {
  try {
    const raw =
      localStorage.getItem(STORAGE_KEY) ??
      localStorage.getItem('contextdeck_studio_v2') ??
      localStorage.getItem('contextdeck_studio_v1');
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState> & {
        schreibschutzEnabled?: boolean;
      };
      if (Array.isArray(parsed.documents) && parsed.documents.length > 0) {
        // Seamlessly migrate new suite seed docs, nested folders & code snippets
        const existingDocIds = new Set(parsed.documents.map((d) => d.id));
        const missingDocs = SEED_DOCUMENTS.filter(
          (d) =>
            (d.id === ('doc-gov-antigravity-md' as DocId) ||
              d.id === ('doc-gov-antigravity-config' as DocId) ||
              d.id === ('doc-obsidian-adr' as DocId) ||
              d.id === ('doc-mounted-md-checklist' as DocId) ||
              d.id === ('doc-mounted-md-meeting' as DocId) ||
              d.id === ('doc-mounted-app-readme' as DocId)) &&
            !existingDocIds.has(d.id),
        );
        const savedFolders = Array.isArray(parsed.folders) ? parsed.folders : SEED_FOLDERS;
        const existingFolderIds = new Set(savedFolders.map((f) => f.id));
        const migratedFolders = [
          ...savedFolders.map((f) =>
            f.id === ('folder-prompts-arch' as FolderId) && f.parentId === null
              ? { ...f, name: 'Architektur', parentId: 'folder-prompts' as FolderId }
              : f,
          ),
          ...SEED_FOLDERS.filter((sf) => !existingFolderIds.has(sf.id)),
        ];
        const savedSnippets = Array.isArray(parsed.snippets) ? parsed.snippets : SEED_SNIPPETS;
        const existingSnippetIds = new Set(savedSnippets.map((s) => s.id));
        const migratedSnippets = [
          ...savedSnippets,
          ...SEED_SNIPPETS.filter((ss) => !existingSnippetIds.has(ss.id)),
        ];
        const mergedSettings: WorkspaceSettings = {
          ...DEFAULT_WORKSPACE_SETTINGS,
          ...(parsed.settings ?? {}),
          mountedPaths:
            Array.isArray(parsed.settings?.mountedPaths)
              ? parsed.settings.mountedPaths
              : DEFAULT_MOUNTED_PATHS,
          showMountedPathsInClipboard:
            parsed.settings?.showMountedPathsInClipboard ??
            DEFAULT_WORKSPACE_SETTINGS.showMountedPathsInClipboard,
          schreibschutzEnabled:
            parsed.settings?.schreibschutzEnabled ??
            parsed.schreibschutzEnabled ??
            DEFAULT_WORKSPACE_SETTINGS.schreibschutzEnabled,
        };
        return {
          documents: [...missingDocs, ...parsed.documents],
          folders: migratedFolders,
          snippets: migratedSnippets,
          clipboardRules: parsed.clipboardRules ?? SEED_CLIPBOARD_RULES,
          customTagRules: parsed.customTagRules ?? {},
          settings: mergedSettings,
          isDark: parsed.isDark ?? true,
          guidedMode: parsed.guidedMode ?? false,
        };
      }
    }
  } catch {
    // Fall back cleanly to curated seed state
  }
  return {
    documents: SEED_DOCUMENTS,
    folders: SEED_FOLDERS,
    snippets: SEED_SNIPPETS,
    clipboardRules: SEED_CLIPBOARD_RULES,
    customTagRules: {},
    settings: DEFAULT_WORKSPACE_SETTINGS,
    isDark: true,
    guidedMode: false,
  };
}

export default function App() {
  const initial = useMemo(() => loadInitialState(), []);

  const [documents, setDocuments] = useState<DocumentRecord[]>(initial.documents);
  const [folders, setFolders] = useState<FolderNode[]>(initial.folders);
  const [snippets, setSnippets] = useState<SnippetDefinition[]>(initial.snippets);
  const [clipboardRules, setClipboardRules] = useState<ClipboardRule[]>(initial.clipboardRules);
  const [customTagRules, setCustomTagRules] = useState<Record<string, TagStyleRule>>(
    initial.customTagRules,
  );
  const [settings, setSettings] = useState<WorkspaceSettings>(initial.settings);
  const [isDark, setIsDark] = useState<boolean>(initial.isDark);
  const [guidedMode, setGuidedMode] = useState<boolean>(initial.guidedMode);

  // Adaptive Studio Pane Visibility (3 spacious columns at 1440px, permanent Dolphin/VSC FolderTree on desktop!)
  const [mobileTreeOpen, setMobileTreeOpen] = useState(false);
  const [explorerOpen, setExplorerOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true,
  );
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1536 : false,
  );
  const [obsidianPanelOpen, setObsidianPanelOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1100 : true,
  );
  const [obsidianTagFilter, setObsidianTagFilter] = useState<string | null>(null);

  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      if (w < 1536) setInspectorOpen(false);
      if (w < 1100) setObsidianPanelOpen(false);
      if (w < 768) {
        setExplorerOpen(false);
        setMobileTreeOpen(false);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Top-level Navigation: Zwischenablage | Dokumente | Bibliothek | LLM & Coding | Einstellungen
  const [activeSection, setActiveSection] = useState<AppSection>('clipboard');
  const [lastLeftTab, setLastLeftTab] = useState<LeftSidebarTab>('clipboard');
  const [libraryFullViewOpen, setLibraryFullViewOpen] = useState(false);
  const [selectedMountedPathId, setSelectedMountedPathId] = useState<string | null>(null);
  const activeZone: WorkspaceZone = activeSection === 'llm-coding' ? 'governance' : 'workspace';
  const activeLeftTab: LeftSidebarTab =
    activeSection === 'settings' ? lastLeftTab : activeSection;

  const [selectedFolderId, setSelectedFolderId] = useState<FolderId | SmartFilterId>('all');
  const [activeDocId, setActiveDocId] = useState<DocId | null>(
    initial.documents.find((d) => d.zone === 'workspace')?.id ?? initial.documents[0]?.id ?? null,
  );
  const [secondaryDocId, setSecondaryDocId] = useState<DocId | null>(
    initial.documents[1]?.id ?? null,
  );
  const [splitCompareOpen, setSplitCompareOpen] = useState(false);

  const [draftContent, setDraftContent] = useState<string>(
    initial.documents.find((d) => d.id === activeDocId)?.content ?? '',
  );

  const [viewMode, setViewMode] = useState<EditorViewMode>(initial.settings.defaultViewMode);
  const [inspectorTab, setInspectorTab] = useState<InspectorTabId>('snippets');

  // Explorer Filter / Sort / Density / Multi-Select
  const [searchQuery, setSearchQuery] = useState('');
  const [sizeFilter, setSizeFilter] = useState<SizeQuickFilter>('all');
  const [tokenFilter, setTokenFilter] = useState<TokenQuickFilter>('all');
  const [sortField, setSortField] = useState<SortField>('updatedAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [groupBy, setGroupBy] = useState<GroupByField>('none');
  const [density, setDensity] = useState<ListViewDensity>(initial.settings.defaultDensity);
  const [selectedIds, setSelectedIds] = useState<Set<DocId>>(new Set());

  // Dynamic Edge-Resizable Pane Sizes (persisted in localStorage)
  const [paneLayout, setPaneLayout] = useState<PaneLayoutSizes>(() => loadPaneLayout());

  useEffect(() => {
    try {
      localStorage.setItem(PANE_LAYOUT_STORAGE_KEY, JSON.stringify(paneLayout));
    } catch {
      // ignore
    }
  }, [paneLayout]);

  // CopyQ / Pastebot Grouped Multi-Copy Queue & Sequential Paste State
  const [copyQueue, setCopyQueue] = useState<CopyQueueEntry[]>(() => {
    try {
      const raw = localStorage.getItem('contextdeck_copy_queue_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [queueSeparator, setQueueSeparator] = useState<GroupedCopySeparator>('paragraphs');
  const [sequentialMode, setSequentialMode] = useState<SequentialQueueMode>('fifo');
  const [capturePaused, setCapturePaused] = useState<boolean>(false);
  const lastCopiedTextRef = useRef<string>('');

  useEffect(() => {
    try {
      localStorage.setItem('contextdeck_copy_queue_v1', JSON.stringify(copyQueue));
    } catch {
      // ignore
    }
  }, [copyQueue]);

  // Modals, Drawers & Cross-Component Requests
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [packerOpen, setPackerOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [captureDialogOpen, setCaptureDialogOpen] = useState(false);
  const [captureText, setCaptureText] = useState('');
  const [captureSourceApp, setCaptureSourceApp] = useState('Zwischenablage');
  const [jumpLineRequest, setJumpLineRequest] = useState<{ line: number; nonce: number } | null>(
    null,
  );
  const [openFindNonce, setOpenFindNonce] = useState(0);
  const [focusEditorNonce, setFocusEditorNonce] = useState(0);
  const [inlineEditActiveNonce, setInlineEditActiveNonce] = useState(0);
  const explorerSearchRef = useRef<HTMLInputElement | null>(null);
  const [diffModalState, setDiffModalState] = useState<{
    open: boolean;
    title: string;
    subtitle: string;
    reasons: string[];
    oldText: string;
    newText: string;
    onConfirm?: () => void;
  }>({
    open: false,
    title: '',
    subtitle: '',
    reasons: [],
    oldText: '',
    newText: '',
  });

  const [toastState, setToastState] = useState<{
    msg: string;
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);

  const showToast = useCallback(
    (msg: string, action?: { label: string; onClick: () => void }) => {
      setToastState({
        msg,
        actionLabel: action?.label,
        onAction: action?.onClick,
      });
    },
    [],
  );

  useEffect(() => {
    if (!toastState) return;
    const ms = toastState.onAction ? 5500 : 3000;
    const t = setTimeout(() => setToastState(null), ms);
    return () => clearTimeout(t);
  }, [toastState]);

  const handleToolyEntries = useCallback((entries: ToolyEntry[]) => {
    setDocuments((prev) => reconcileToolyDocs(prev, entries));
  }, []);

  const handleToolySkipped = useCallback(
    (reason: ToolySkipReason) => {
      const msg = skipMessage(reason);
      if (msg) showToast(msg);
    },
    [showToast],
  );

  const toolyEngine = useToolyEngine({
    onEntries: handleToolyEntries,
    onSkipped: handleToolySkipped,
  });
  const toolyCopyText = toolyEngine.copyText;
  const toolyPinnedRef = useRef<Map<number, boolean>>(new Map());

  useEffect(() => {
    if (toolyEngine.loadError) {
      showToast(`Zwischenablage-Motor nicht erreichbar: ${toolyEngine.loadError}`);
    }
  }, [toolyEngine.loadError, showToast]);

  // Löschen und Anheften gespiegelter Einträge gehen an den Motor weiter.
  useEffect(() => {
    if (!toolyEngine.available) return;
    const current = new Map<number, boolean>();
    for (const d of documents) {
      const entryId = toolyEntryIdOf(d.id);
      if (entryId !== null) current.set(entryId, d.pinned);
    }
    const previous = toolyPinnedRef.current;
    for (const entryId of previous.keys()) {
      // Fehlt der Eintrag im Motor schon (z. B. verdrängt), ist das ohne Folgen.
      if (!current.has(entryId)) void tooly.deleteEntry(entryId).catch(() => undefined);
    }
    for (const [entryId, pinned] of current) {
      if (previous.has(entryId) && previous.get(entryId) !== pinned) {
        void tooly.setPinned(entryId, pinned).catch(() => undefined);
      }
    }
    toolyPinnedRef.current = current;
  }, [documents, toolyEngine.available]);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [isDark]);

  useEffect(() => {
    try {
      const payload: PersistedState = {
        documents: documents.filter((d) => toolyEntryIdOf(d.id) === null),
        folders,
        snippets,
        clipboardRules,
        customTagRules,
        settings,
        isDark,
        guidedMode,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota issues gracefully
    }
  }, [documents, folders, snippets, clipboardRules, customTagRules, settings, isDark, guidedMode]);

  const activeDoc = useMemo(
    () => documents.find((d) => d.id === activeDocId) ?? null,
    [documents, activeDocId],
  );
  const secondaryDoc = useMemo(
    () => documents.find((d) => d.id === secondaryDocId) ?? null,
    [documents, secondaryDocId],
  );

  // Governance docs strictly filtered by user's selected CLI profiles (e.g. Antigravity CLI & Claude Code)
  const filteredGovDocs = useMemo(
    () => filterGovernanceDocsBySettings(documents, settings),
    [documents, settings],
  );

  const clipboardDocs = useMemo(
    () => documents.filter((d) => d.zone === 'workspace'),
    [documents],
  );

  const allZoneDocs = activeZone === 'governance' ? filteredGovDocs : clipboardDocs;

  const isDirty = Boolean(
    activeDoc && activeDoc.zone === 'governance' && draftContent !== activeDoc.content,
  );

  const handleSelectSection = useCallback(
    (section: AppSection) => {
      if (section === 'llm-coding' && !settings.enableLlmCodingModule) {
        setActiveSection('settings');
        showToast('Aktiviere „LLM & Coding“ in den Einstellungen.');
        return;
      }
      setActiveSection(section);
      if (section !== 'settings') {
        setLastLeftTab(section);
      }
      if (section !== 'library') {
        setLibraryFullViewOpen(false);
      }
      setMobileTreeOpen(false);
      if (section === 'settings' || section === 'library') return;

      setSelectedFolderId('all');
      setSelectedMountedPathId(null);
      setObsidianTagFilter(null);
      setSizeFilter('all');
      setTokenFilter('all');
      setSelectedIds(new Set());
      const pool = section === 'llm-coding' ? filteredGovDocs : clipboardDocs;
      if (section === 'documents') {
        // Prefer an Obsidian Markdown note when opening Dokumente if current isn't Markdown
        const currentDoc = pool.find((d) => d.id === activeDocId);
        if (!currentDoc) {
          const preferred = pool.find((d) => d.format === 'markdown') ?? pool[0] ?? null;
          setActiveDocId(preferred?.id ?? null);
          setDraftContent(preferred?.content ?? '');
        }
        return;
      }
      const currentValid = pool.some((d) => d.id === activeDocId);
      if (!currentValid) {
        const first = pool[0] ?? null;
        setActiveDocId(first?.id ?? null);
        setDraftContent(first?.content ?? '');
      }
      setInspectorTab(section === 'llm-coding' ? 'governance' : 'snippets');
    },
    [settings.enableLlmCodingModule, filteredGovDocs, clipboardDocs, activeDocId, showToast],
  );

  const handleUpdateSettings = useCallback(
    (patch: Partial<WorkspaceSettings>) => {
      setSettings((prev) => {
        const next: WorkspaceSettings = { ...prev, ...patch };
        if (patch.enableLlmCodingModule === false && activeSection === 'llm-coding') {
          setActiveSection('clipboard');
          const firstClip = documents.find((d) => d.zone === 'workspace') ?? null;
          setActiveDocId(firstClip?.id ?? null);
          setDraftContent(firstClip?.content ?? '');
          setInspectorTab('snippets');
        }
        if (patch.defaultViewMode) {
          setViewMode(patch.defaultViewMode);
        }
        if (patch.defaultDensity) {
          setDensity(patch.defaultDensity);
        }
        return next;
      });
    },
    [activeSection, documents],
  );

  const handleResetSettings = useCallback(() => {
    setSettings(DEFAULT_WORKSPACE_SETTINGS);
    setViewMode(DEFAULT_WORKSPACE_SETTINGS.defaultViewMode);
    setDensity(DEFAULT_WORKSPACE_SETTINGS.defaultDensity);
    showToast('Standardwerte (Antigravity-cli & Claude-Code) wiederhergestellt.');
  }, [showToast]);

  const selectDocument = useCallback(
    (id: DocId) => {
      const target = documents.find((d) => d.id === id);
      if (!target) return;
      setActiveDocId(target.id);
      setDraftContent(target.content);
      const targetSection: AppSection =
        target.zone === 'governance' && settings.enableLlmCodingModule
          ? 'llm-coding'
          : activeSection === 'documents'
            ? 'documents'
            : 'clipboard';
      if (activeSection !== targetSection) {
        setActiveSection(targetSection);
        setSelectedFolderId('all');
      }
      if (target.zone === 'governance') {
        setInspectorTab('governance');
      } else if (settings.enableSecretScanner && scanForSecrets(target.content).length > 0) {
        setInspectorTab('secrets');
      }
      if (typeof window !== 'undefined' && window.innerWidth < 768) {
        setExplorerOpen(false);
        setMobileTreeOpen(false);
      }
    },
    [documents, activeSection, settings.enableLlmCodingModule, settings.enableSecretScanner],
  );

  const governanceIssueCount = useMemo(() => {
    return filteredGovDocs.reduce(
      (acc, doc) =>
        acc +
        lintAgentConfig(doc.agentKind, doc.path, doc.content).filter(
          (d) => d.severity === 'error' || d.severity === 'security' || d.severity === 'warning',
        ).length,
      0,
    );
  }, [filteredGovDocs]);

  const libraryCount = useMemo(() => {
    const visibleTemplateCount = DOCUMENT_TEMPLATES.filter((tpl) => {
      if (tpl.zone === 'governance') {
        if (!settings.enableLlmCodingModule) return false;
        if (settings.showAllAgentConfigs || !tpl.targetAgents || settings.enabledAgents.length === 0) {
          return true;
        }
        return tpl.targetAgents.some((a) => settings.enabledAgents.includes(a));
      }
      if (tpl.format === 'xml' && !settings.enableXmlPromptTools) return false;
      return true;
    }).length;
    return snippets.length + visibleTemplateCount;
  }, [snippets.length, settings]);

  const activeMountedPath = useMemo(
    () =>
      selectedMountedPathId
        ? (settings.mountedPaths ?? []).find((m) => m.id === selectedMountedPathId && m.enabled) ??
          null
        : null,
    [selectedMountedPathId, settings.mountedPaths],
  );

  const metricPoolDocs = useMemo(() => {
    let list = allZoneDocs;

    if (activeMountedPath) {
      list = resolveMountedPathDocuments(activeMountedPath, allZoneDocs);
    } else if (selectedFolderId === 'pinned') {
      list = list.filter((d) => d.pinned);
    } else if (selectedFolderId === 'secrets') {
      list = list.filter((d) => scanForSecrets(d.content).length > 0);
    } else if (selectedFolderId === 'xml-prompts') {
      list = list.filter((d) => d.format === 'xml');
    } else if (selectedFolderId !== 'all') {
      // Recursive Dolphin/VS Code folder matching (includes nested subfolders)
      const matchingFolders = getDescendantFolderIds(folders, selectedFolderId as FolderId);
      list = list.filter((d) => matchingFolders.has(d.folderId));
    }

    if (searchQuery.trim()) {
      list = list.filter((d) => evaluateSearchDsl(d, searchQuery));
    }

    return list;
  }, [allZoneDocs, activeMountedPath, folders, selectedFolderId, searchQuery]);

  const visibleDocuments = useMemo(() => {
    const filtered = metricPoolDocs.filter((d) =>
      matchesMetricQuickFilter(d, sizeFilter, tokenFilter),
    );

    return [...filtered].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      let cmp = 0;
      if (sortField === 'updatedAt') cmp = a.updatedAt.localeCompare(b.updatedAt);
      else if (sortField === 'title') cmp = a.title.localeCompare(b.title, 'de');
      else if (sortField === 'format') cmp = a.format.localeCompare(b.format);
      else if (sortField === 'tokens')
        cmp = estimateTokensO200k(a.content) - estimateTokensO200k(b.content);
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [metricPoolDocs, sizeFilter, tokenFilter, sortField, sortDir]);

  const persistDocUpdate = useCallback(
    (docId: DocId, updater: (d: DocumentRecord) => DocumentRecord) => {
      setDocuments((prev) => {
        const now = new Date().toISOString();
        const target = prev.find((d) => d.id === docId);
        const entryId = target ? toolyEntryIdOf(target.id) : null;
        if (!target || entryId === null) {
          return prev.map((d) => (d.id === docId ? { ...updater(d), updatedAt: now } : d));
        }
        const updated = updater(target);
        if (!editsUserContent(target, updated)) {
          // Anheften und Format gelten für den Verlaufseintrag selbst.
          return prev.map((d) => (d.id === docId ? { ...updated, updatedAt: now } : d));
        }
        // Inhaltsänderungen an einem Verlaufseintrag landen in einer eigenen Kopie.
        const copyId = toolyCopyDocId(entryId);
        const base = prev.find((d) => d.id === copyId) ?? copyOfMirroredDoc(target, copyId);
        const copy = { ...updater(base), id: copyId, updatedAt: now };
        return prev.some((d) => d.id === copyId)
          ? prev.map((d) => (d.id === copyId ? copy : d))
          : [copy, ...prev];
      });
    },
    [],
  );

  const handleDraftChange = useCallback(
    (nextText: string) => {
      setDraftContent(nextText);
      if (!activeDoc) return;
      if (activeDoc.zone === 'workspace' || !settings.schreibschutzEnabled) {
        const mirroredEntryId = toolyEntryIdOf(activeDoc.id);
        if (mirroredEntryId !== null && nextText !== activeDoc.content) {
          setActiveDocId(toolyCopyDocId(mirroredEntryId));
        }
        persistDocUpdate(activeDoc.id, (d) => {
          const nextFormat =
            d.formatLocked || !settings.autoDetectFormat
              ? d.format
              : detectDocumentFormat(nextText, d.path).format;
          return { ...d, content: nextText, format: nextFormat };
        });
      }
    },
    [activeDoc, settings.schreibschutzEnabled, settings.autoDetectFormat, persistDocUpdate],
  );

  const commitZoneBSave = useCallback(() => {
    if (!activeDoc) return;
    const check = isSecuritySensitiveChange(activeDoc.agentKind, activeDoc.content, draftContent);

    if (settings.schreibschutzEnabled && check.sensitive) {
      setDiffModalState({
        open: true,
        title: `Schreibschutz-Gate: ${activeDoc.title}`,
        subtitle:
          'Diese Änderung betrifft sicherheitsrelevante Agenten-Einstellungen. Bitte prüfe den Diff vor dem Speichern.',
        reasons: check.reasons,
        oldText: activeDoc.content,
        newText: draftContent,
        onConfirm: () => {
          persistDocUpdate(activeDoc.id, (d) => ({ ...d, content: draftContent }));
          setDiffModalState((s) => ({ ...s, open: false }));
          showToast(`Governance-Änderung in ${activeDoc.title} gespeichert.`);
        },
      });
      return;
    }

    persistDocUpdate(activeDoc.id, (d) => ({ ...d, content: draftContent }));
    showToast(`${activeDoc.title} gespeichert.`);
  }, [activeDoc, draftContent, settings.schreibschutzEnabled, persistDocUpdate, showToast]);

  const handleCopyText = useCallback(
    async (text: string, label: string) => {
      lastCopiedTextRef.current = text;
      if (await toolyCopyText(text)) {
        showToast(`„${label}“ kopiert.`);
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        showToast(`„${label}“ kopiert.`);
      } catch {
        showToast(`„${label}“ zum Kopieren bereit.`);
      }
    },
    [showToast, toolyCopyText],
  );

  // CopyQ Append-Copy: appends text onto the last copied clipboard payload
  const handleAppendCopyText = useCallback(
    (text: string, label: string) => {
      const combined = appendClipboardText(lastCopiedTextRef.current, text);
      void handleCopyText(combined, `${label} (angehängt)`);
    },
    [handleCopyText],
  );

  // Dynamic Edge-Resize Handlers (with viewport-safe clamping so Editor stays spacious)
  const handleResizeSidebar = useCallback(
    (deltaPx: number) => {
      setPaneLayout((prev) => {
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
        const visiblePanes = {
          sidebar: true,
          explorer: explorerOpen && (activeSection === 'clipboard' || activeSection === 'llm-coding'),
          inspector:
            (activeSection === 'documents' && obsidianPanelOpen && vw >= 1024) ||
            (activeSection !== 'documents' && inspectorOpen && vw >= 1536),
        };
        const safe = computeSafePaneWidth(
          'sidebarWidth',
          prev.sidebarWidth + deltaPx,
          prev,
          visiblePanes,
          vw,
        );
        return { ...prev, sidebarWidth: safe };
      });
    },
    [explorerOpen, activeSection, obsidianPanelOpen, inspectorOpen],
  );

  const handleResizeExplorer = useCallback(
    (deltaPx: number) => {
      setPaneLayout((prev) => {
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
        const visiblePanes = {
          sidebar: true,
          explorer: true,
          inspector: activeSection !== 'documents' && inspectorOpen && vw >= 1536,
        };
        const safe = computeSafePaneWidth(
          'explorerWidth',
          prev.explorerWidth + deltaPx,
          prev,
          visiblePanes,
          vw,
        );
        return { ...prev, explorerWidth: safe };
      });
    },
    [activeSection, inspectorOpen],
  );

  const handleResizeInspector = useCallback(
    (deltaPx: number) => {
      setPaneLayout((prev) => {
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
        const visiblePanes = {
          sidebar: true,
          explorer: explorerOpen && (activeSection === 'clipboard' || activeSection === 'llm-coding'),
          inspector: true,
        };
        const safe = computeSafePaneWidth(
          'inspectorWidth',
          prev.inspectorWidth + deltaPx,
          prev,
          visiblePanes,
          vw,
        );
        return { ...prev, inspectorWidth: safe };
      });
    },
    [explorerOpen, activeSection],
  );

  const handleResizeMountedPaths = useCallback((deltaPx: number) => {
    setPaneLayout((prev) =>
      clampPaneLayout({ ...prev, mountedPathsHeight: prev.mountedPathsHeight + deltaPx }),
    );
  }, []);

  const handleResetPaneLayout = useCallback(() => {
    setPaneLayout(DEFAULT_PANE_LAYOUT);
    showToast('Alle Panel-Größen auf Standard zurückgesetzt.');
  }, [showToast]);

  const handleCreateBlankClip = useCallback(() => {
    const now = new Date();
    const hhmm = now.toTimeString().slice(0, 5);
    const id = `doc-${Date.now()}` as DocId;
    const doc: DocumentRecord = {
      id,
      title: `Notiz ${hhmm}`,
      path: `Zwischenablage/notiz-${hhmm.replace(':', '')}.txt`,
      folderId: 'folder-inbox' as FolderId,
      zone: 'workspace',
      format: 'plaintext',
      agentKind: 'none',
      targetAgents: [],
      content: '',
      tags: ['clipboard'],
      pinned: false,
      sourceApp: 'Manuell',
      bookmarks: [],
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    setDocuments((prev) => [doc, ...prev]);
    setActiveSection('clipboard');
    setSelectedFolderId('all');
    setActiveDocId(id);
    setDraftContent('');
    setViewMode('source');
    showToast('Neuer leerer Zwischenablage-Eintrag bereit.');
  }, [showToast]);

  const handleDuplicateActiveDoc = useCallback(() => {
    if (!activeDoc) return;
    const now = new Date().toISOString();
    const id = `doc-${Date.now()}` as DocId;
    const copy: DocumentRecord = {
      ...activeDoc,
      id,
      title: `${activeDoc.title} (Kopie)`,
      pinned: false,
      content: draftContent,
      createdAt: now,
      updatedAt: now,
    };
    setDocuments((prev) => [copy, ...prev]);
    setActiveDocId(id);
    setDraftContent(draftContent);
    showToast(`Kopie von „${activeDoc.title}“ angelegt.`);
  }, [activeDoc, draftContent, showToast]);

  // Grouped Multi-Copy Queue & Sequential Paste Handlers
  const handleAddToCopyQueue = useCallback(
    (docIds: DocId[]) => {
      const toAdd = docIds
        .map((id) => documents.find((d) => d.id === id))
        .filter((d): d is DocumentRecord => Boolean(d))
        .map((d) => ({
          id: d.id,
          title: d.title,
          content: d.id === activeDocId ? draftContent : d.content,
        }));
      if (toAdd.length === 0) return;
      setCopyQueue((prev) => enqueueDocsToCopyGroup(prev, toAdd).nextQueue);
      showToast(
        toAdd.length === 1
          ? `„${toAdd[0].title}“ zur Kopier-Gruppe hinzugefügt.`
          : `${toAdd.length} Einträge zur Kopier-Gruppe hinzugefügt.`,
      );
    },
    [documents, activeDocId, draftContent, showToast],
  );

  const handleRemoveFromCopyQueue = useCallback((entryId: string) => {
    setCopyQueue((prev) => prev.filter((e) => e.id !== entryId));
  }, []);

  const handleReorderCopyQueue = useCallback((fromIndex: number, toIndex: number) => {
    setCopyQueue((prev) => reorderCopyQueue(prev, fromIndex, toIndex));
  }, []);

  const handleReorderCopyQueueById = useCallback(
    (sourceId: string, targetId: string, position: 'before' | 'after' = 'before') => {
      setCopyQueue((prev) => reorderCopyQueueById(prev, sourceId, targetId, position));
    },
    [],
  );

  const handleReverseCopyQueue = useCallback(() => {
    setCopyQueue((prev) => [...prev].reverse());
    showToast('Reihenfolge der Kopier-Gruppe umgekehrt.');
  }, [showToast]);

  const handleClearCopyQueue = useCallback(() => {
    setCopyQueue([]);
    showToast('Kopier-Gruppe geleert.');
  }, [showToast]);

  const handleCopyGroupedQueue = useCallback(() => {
    if (copyQueue.length === 0) {
      showToast('Kopier-Gruppe ist leer — erst Elemente hinzufügen.');
      return;
    }
    const resolved = resolveCopyQueueContents(copyQueue, documents);
    const payload = formatGroupedCopyText(resolved, queueSeparator);
    void handleCopyText(
      payload,
      `${resolved.length} gruppierte Elemente`,
    );
  }, [copyQueue, documents, queueSeparator, handleCopyText, showToast]);

  const handleCopyNextSequential = useCallback(() => {
    if (copyQueue.length === 0) {
      showToast('Kopier-Gruppe ist leer.');
      return;
    }
    const resolved = resolveCopyQueueContents(copyQueue, documents);
    const { popped, nextQueue } = popSequentialCopyItem(resolved, sequentialMode);
    if (!popped) return;
    setCopyQueue(nextQueue);
    void handleCopyText(
      popped.content,
      `Sequenz (${sequentialMode === 'fifo' ? '1→N' : 'Stapel'}): ${popped.title}${
        nextQueue.length > 0 ? ` · noch ${nextQueue.length}` : ' · fertig'
      }`,
    );
  }, [copyQueue, documents, sequentialMode, handleCopyText, showToast]);

  const handleSaveGroupedQueueAsClip = useCallback(() => {
    if (copyQueue.length === 0) return;
    const resolved = resolveCopyQueueContents(copyQueue, documents);
    const content = formatGroupedCopyText(resolved, queueSeparator);
    const now = new Date().toISOString();
    const id = `doc-${Date.now()}` as DocId;
    const title = `Kopier-Gruppe (${resolved.length} Elemente)`;
    const format: DocumentFormat =
      queueSeparator === 'xml'
        ? 'xml'
        : queueSeparator === 'divider' || queueSeparator === 'numbered'
          ? 'markdown'
          : 'plaintext';
    const newDoc: DocumentRecord = {
      id,
      title,
      path: `Zwischenablage/gruppe-${resolved.length}${FORMAT_META[format].extension}`,
      folderId: 'folder-inbox' as FolderId,
      zone: 'workspace',
      format,
      agentKind: 'none',
      targetAgents: [],
      content,
      tags: ['gruppe', 'clipboard'],
      pinned: false,
      sourceApp: 'Kopier-Gruppe',
      bookmarks: [],
      createdAt: now,
      updatedAt: now,
    };
    setDocuments((prev) => [newDoc, ...prev]);
    setActiveSection('clipboard');
    setActiveDocId(id);
    setDraftContent(content);
    showToast(`„${title}“ als neuen Clip gespeichert.`);
  }, [copyQueue, documents, queueSeparator, showToast]);

  // CopyQ / Ditto History Deduplication (with Undo toast)
  const handleDeduplicateHistory = useCallback(() => {
    const dupIds = findDuplicateWorkspaceDocIds(documents);
    if (dupIds.length === 0) {
      showToast('Keine Duplikate im Verlauf gefunden.');
      return;
    }
    const dupSet = new Set(dupIds);
    const prevDocs = documents;
    setDocuments((prev) => prev.filter((d) => !dupSet.has(d.id)));
    showToast(
      `${dupIds.length} ${dupIds.length === 1 ? 'Duplikat' : 'Duplikate'} entfernt.`,
      {
        label: 'Rückgängig',
        onClick: () => {
          setDocuments(prevDocs);
          setToastState({ msg: 'Entfernte Duplikate wiederhergestellt.' });
        },
      },
    );
  }, [documents, showToast]);

  const ingestClipboardText = useCallback(
    (rawText: string, sourceApp = 'Zwischenablage', customFilename?: string) => {
      if (capturePaused && !customFilename) {
        showToast('Aufzeichnung ist pausiert (CopyQ Pause).', {
          label: 'Fortsetzen',
          onClick: () => {
            setCapturePaused(false);
            setToastState({ msg: 'Zwischenablage-Aufzeichnung fortgesetzt.' });
          },
        });
        return;
      }
      const trimmed = rawText.trim();
      if (!trimmed) {
        showToast('Zwischenablage ist leer.');
        return;
      }

      const ruleEval = evaluateClipboardRules(trimmed, sourceApp, clipboardRules);
      if (ruleEval.ignored) {
        showToast(`Regel „${ruleEval.matchedRuleNames.join(', ')}“: Eintrag ignoriert.`);
        return;
      }

      let finalContent = rawText;
      if (ruleEval.autoRedact || settings.autoRedactOnPaste) {
        finalContent = redactSecrets(rawText).redactedText;
      }

      const detectedFormat = settings.autoDetectFormat
        ? detectDocumentFormat(finalContent, customFilename)
        : {
            format: 'plaintext' as DocumentFormat,
            confidence: 1,
            reason: 'Auto-Erkennung deaktiviert',
            detectedXmlTags: [],
          };

      const agentCheck = detectAgentConfig(customFilename ?? '', finalContent);
      const isAgentFile =
        settings.enableLlmCodingModule && (agentCheck.kind !== 'none' || ruleEval.routeToGovernance);
      const targetZone: WorkspaceZone = isAgentFile ? 'governance' : 'workspace';

      const targetFolderId = (
        isAgentFile
          ? agentCheck.kind.includes('mcp') ||
            agentCheck.kind.includes('toml') ||
            agentCheck.kind.includes('settings') ||
            agentCheck.kind.includes('config')
            ? 'folder-gov-mcp'
            : 'folder-gov-instructions'
          : ruleEval.targetFolderId ?? 'folder-inbox'
      ) as FolderId;

      const firstLine = finalContent
        .split(/\r?\n/)
        .map((l) => l.trim().replace(/^#+\s*/, ''))
        .find((l) => l.length > 0 && l !== '---');

      const title =
        customFilename?.split('/').pop() ||
        (firstLine ? firstLine.slice(0, 44) : `Clip (${FORMAT_META[detectedFormat.format].short})`);

      const newId = `doc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` as DocId;
      const folderObj = folders.find((f) => f.id === targetFolderId);
      const path =
        customFilename ||
        `${folderObj?.path ?? 'Zwischenablage'}/${title
          .toLowerCase()
          .replace(/[^a-z0-9äöüß.-]+/gi, '-')}${FORMAT_META[detectedFormat.format].extension}`;

      const now = new Date().toISOString();
      const newDoc: DocumentRecord = {
        id: newId,
        title,
        path,
        folderId: targetFolderId,
        zone: targetZone,
        format: detectedFormat.format,
        agentKind: agentCheck.kind,
        targetAgents: agentCheck.targetAgents,
        content: finalContent,
        tags: Array.from(new Set(['clipboard', ...ruleEval.addedTags])),
        pinned: false,
        sourceApp,
        bookmarks: [],
        createdAt: now,
        updatedAt: now,
      };

      setDocuments((prev) => [newDoc, ...prev]);
      setActiveDocId(newId);
      setDraftContent(finalContent);
      setActiveSection(targetZone === 'governance' ? 'llm-coding' : 'clipboard');
      setSelectedFolderId('all');

      if (targetZone === 'governance') {
        setInspectorTab('governance');
        setInspectorOpen(true);
        showToast(
          `Agenten-Config erkannt → in „LLM & Coding“ isoliert (${detectedFormat.format.toUpperCase()}).`,
        );
      } else {
        const secretsFound = settings.enableSecretScanner ? scanForSecrets(finalContent).length : 0;
        if (secretsFound > 0) {
          setInspectorTab('secrets');
          setInspectorOpen(true);
          showToast(
            `Erfasst als ${FORMAT_META[detectedFormat.format].label} — ${secretsFound} Secret(s) erkannt!`,
          );
        } else {
          showToast(`Aus Zwischenablage erfasst (${FORMAT_META[detectedFormat.format].label}).`);
        }
      }
    },
    [capturePaused, clipboardRules, folders, settings, showToast],
  );

  const handleCaptureClipboardClick = useCallback(async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const text = await navigator.clipboard.readText();
        if (text && text.trim()) {
          ingestClipboardText(text, 'System-Zwischenablage');
          return;
        }
      }
    } catch {
      // Fallback to clean paste modal
    }
    setCaptureText('');
    setCaptureDialogOpen(true);
  }, [ingestClipboardText]);

  const handleRedactCurrentDoc = useCallback(() => {
    if (!activeDoc) return;
    const { redactedText, redactionCount } = redactSecrets(draftContent);
    if (redactionCount === 0) return;
    handleDraftChange(redactedText);
    showToast(`${redactionCount} Secret(s) sicher geschwärzt.`);
  }, [activeDoc, draftContent, handleDraftChange, showToast]);

  const handleCreateFromTemplate = useCallback(
    (tpl: DocumentTemplate) => {
      const folderId = (
        tpl.zone === 'governance'
          ? tpl.defaultFilename.includes('mcp') ||
            tpl.defaultFilename.includes('config') ||
            tpl.defaultFilename.includes('settings')
            ? 'folder-gov-mcp'
            : 'folder-gov-instructions'
          : 'folder-inbox'
      ) as FolderId;
      const agentCheck = detectAgentConfig(tpl.defaultFilename, tpl.content);
      const id = `doc-${Date.now()}` as DocId;
      const now = new Date().toISOString();
      const doc: DocumentRecord = {
        id,
        title: tpl.defaultFilename.split('/').pop() ?? tpl.label,
        path:
          tpl.zone === 'governance'
            ? `~/Projects/contextdeck-app/${tpl.defaultFilename}`
            : `Zwischenablage/${tpl.defaultFilename}`,
        folderId,
        zone: tpl.zone,
        format: tpl.format,
        agentKind: agentCheck.kind,
        targetAgents: tpl.targetAgents ?? agentCheck.targetAgents,
        content: tpl.content,
        tags: ['vorlage'],
        pinned: false,
        bookmarks: [],
        createdAt: now,
        updatedAt: now,
      };
      setDocuments((prev) => [doc, ...prev]);
      setActiveSection(
        tpl.zone === 'governance' && settings.enableLlmCodingModule ? 'llm-coding' : 'clipboard',
      );
      setActiveDocId(id);
      setDraftContent(tpl.content);
      setViewMode(tpl.format === 'plaintext' ? 'source' : 'split');
      if (tpl.zone === 'governance') setInspectorTab('governance');
      showToast(`Vorlage „${tpl.label}“ erstellt.`);
    },
    [settings.enableLlmCodingModule, showToast],
  );

  const handleSaveActiveToLibrary = useCallback(() => {
    if (!activeDoc) return;
    const prefix =
      activeDoc.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '')
        .slice(0, 12) || 'clip';
    const created: SnippetDefinition = {
      id: `snip-${Date.now()}` as SnippetId,
      repository: 'Eigene Bausteine',
      title: activeDoc.title,
      prefix,
      description: `Gespeichert aus Zwischenablage (${FORMAT_META[activeDoc.format].short})`,
      format: activeDoc.format,
      body: draftContent || activeDoc.content,
    };
    setSnippets((prev) => [created, ...prev]);
    showToast(`„${activeDoc.title}“ in der Vorlagen-Bibliothek gespeichert.`);
  }, [activeDoc, draftContent, showToast]);

  const handleCreateClipFromSnippet = useCallback(
    (snip: SnippetDefinition, expanded: string) => {
      const id = `doc-${Date.now()}` as DocId;
      const now = new Date().toISOString();
      const doc: DocumentRecord = {
        id,
        title: snip.title,
        path: `Zwischenablage/${snip.prefix}${FORMAT_META[snip.format].extension}`,
        folderId: 'folder-inbox' as FolderId,
        zone: 'workspace',
        format: snip.format,
        agentKind: 'none',
        targetAgents: [],
        content: expanded,
        tags: ['bibliothek', snip.prefix],
        pinned: false,
        sourceApp: 'Bibliothek',
        bookmarks: [],
        createdAt: now,
        updatedAt: now,
      };
      setDocuments((prev) => [doc, ...prev]);
      setActiveSection('clipboard');
      setSelectedFolderId('all');
      setActiveDocId(id);
      setDraftContent(expanded);
      setViewMode(snip.format === 'plaintext' ? 'source' : 'split');
      showToast(`Neuer Clip aus „${snip.title}“ erstellt.`);
    },
    [showToast],
  );

  const handleMoveDocToTop = useCallback(
    (id: DocId) => {
      const now = new Date().toISOString();
      setDocuments((prev) => {
        const target = prev.find((d) => d.id === id);
        if (!target) return prev;
        const updated = { ...target, updatedAt: now };
        return [updated, ...prev.filter((d) => d.id !== id)];
      });
      showToast('Eintrag nach oben in den Verlauf verschoben.');
    },
    [showToast],
  );

  const handleInlineUpdateDoc = useCallback(
    (id: DocId, patch: InlineDocPatch) => {
      const targetFolder = folders.find((f) => f.id === patch.folderId);
      persistDocUpdate(id, (d) => {
        const nextFormat =
          d.formatLocked || !settings.autoDetectFormat
            ? d.format
            : detectDocumentFormat(patch.content, d.path).format;
        const filename = d.path.split('/').pop() ?? `${patch.title}.txt`;
        const nextPath =
          targetFolder && d.folderId !== patch.folderId
            ? `${targetFolder.path}/${filename}`
            : d.path;
        return {
          ...d,
          title: patch.title,
          content: patch.content,
          folderId: patch.folderId,
          path: nextPath,
          tags: patch.tags,
          note: patch.note,
          format: nextFormat,
        };
      });
      if (id === activeDocId) {
        setDraftContent(patch.content);
      }
      showToast(`„${patch.title}“ direkt aktualisiert.`);
    },
    [folders, persistDocUpdate, settings.autoDetectFormat, activeDocId, showToast],
  );

  const handleDuplicateDocById = useCallback(
    (id: DocId) => {
      const source = documents.find((d) => d.id === id);
      if (!source) return;
      const now = new Date().toISOString();
      const newId = `doc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}` as DocId;
      const duplicated: DocumentRecord = {
        ...source,
        id: newId,
        title: `${source.title} (Kopie)`,
        pinned: false,
        content: id === activeDocId ? draftContent : source.content,
        createdAt: now,
        updatedAt: now,
      };
      setDocuments((prev) => [duplicated, ...prev]);
      setActiveDocId(newId);
      setDraftContent(duplicated.content);
      showToast(`Kopie von „${source.title}“ angelegt.`);
    },
    [documents, activeDocId, draftContent, showToast],
  );

  const handleDeleteDoc = useCallback(
    (id: DocId) => {
      const removed = documents.find((d) => d.id === id);
      if (!removed) return;
      const removedIdx = documents.findIndex((d) => d.id === id);
      setDocuments((prev) => prev.filter((d) => d.id !== id));
      if (activeDocId === id) {
        const nextDoc = clipboardDocs.find((d) => d.id !== id) ?? null;
        setActiveDocId(nextDoc?.id ?? null);
        setDraftContent(nextDoc?.content ?? '');
      }
      setSelectedIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      if (toolyEntryIdOf(removed.id) !== null) {
        // Verlaufseinträge werden im Motor entfernt; ein lokales Rückgängig würde nicht greifen.
        showToast(`„${removed.title}“ aus dem Verlauf entfernt.`);
        return;
      }
      showToast(`„${removed.title}“ gelöscht.`, {
        label: 'Rückgängig',
        onClick: () => {
          setDocuments((prev) => {
            if (prev.some((d) => d.id === removed.id)) return prev;
            const copy = [...prev];
            copy.splice(Math.min(removedIdx, copy.length), 0, removed);
            return copy;
          });
          setActiveDocId(removed.id);
          setDraftContent(removed.content);
          setToastState({ msg: `„${removed.title}“ wiederhergestellt.` });
        },
      });
    },
    [documents, activeDocId, clipboardDocs, showToast],
  );

  const handleCreateClipFromSelection = useCallback(
    (selectionText: string) => {
      const trimmed = selectionText.trim();
      if (!trimmed) return;
      ingestClipboardText(trimmed, 'Auswahl aus Editor');
    },
    [ingestClipboardText],
  );

  const handleImportFiles = useCallback(
    (files: FileList) => {
      Array.from(files).forEach((file) => {
        const reader = new FileReader();
        reader.onload = () => {
          const text = typeof reader.result === 'string' ? reader.result : '';
          ingestClipboardText(text, 'Lokale Datei', file.name);
        };
        reader.readAsText(file);
      });
    },
    [ingestClipboardText],
  );

  const handleImportMountedDirectory = useCallback(
    async (files: FileList, existingMount?: MountedPathConfig) => {
      const fileArray = Array.from(files);
      if (fileArray.length === 0) return;

      const firstRel = (fileArray[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const rootDirName = firstRel.split('/')[0] || 'Lokaler-Ordner';
      const mountPath = existingMount
        ? normalizePathPrefix(existingMount.path)
        : normalizePathPrefix(`~/Lokal/${rootDirName}`);
      const mountConfig: MountedPathConfig = existingMount
        ? { ...existingMount, syncedViaDisk: true, lastSyncedAt: new Date().toISOString() }
        : {
            id: `mount-${Date.now()}`,
            label: rootDirName,
            path: mountPath,
            extensions: ['.md'],
            recursive: true,
            showInClipboardBottom: true,
            showInDocuments: true,
            enabled: true,
            syncedViaDisk: true,
            lastSyncedAt: new Date().toISOString(),
          };

      const TEXT_EXTENSIONS = [
        '.md',
        '.markdown',
        '.txt',
        '.xml',
        '.json',
        '.jsonc',
        '.yaml',
        '.yml',
        '.toml',
        '.ts',
        '.tsx',
        '.js',
        '.css',
        '.html',
        '.sql',
        '.sh',
      ];

      // Filter files to readable text formats & mounted path filter
      const candidates = fileArray
        .filter((f) => {
          const lower = f.name.toLowerCase();
          return TEXT_EXTENSIONS.some((ext) => lower.endsWith(ext));
        })
        .slice(0, 60);

      const importedDocs: DocumentRecord[] = [];
      const now = new Date().toISOString();
      const folderId = (`folder-mount-${mountConfig.id}`) as FolderId;

      for (const file of candidates) {
        try {
          const rel =
            (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
          const subRel = rel.startsWith(`${rootDirName}/`) ? rel.slice(rootDirName.length + 1) : rel;
          const virtualPath = `${mountPath}/${subRel}`;
          if (existingMount && !matchesMountedPathFilter(virtualPath, mountConfig)) {
            continue;
          }
          const text = await file.text();
          const detected = detectDocumentFormat(text, file.name);
          importedDocs.push({
            id: `doc-mount-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` as DocId,
            title: file.name,
            path: virtualPath,
            folderId,
            zone: 'workspace',
            format: detected.format,
            agentKind: 'none',
            targetAgents: [],
            content: text,
            tags: ['pfad', rootDirName.toLowerCase()],
            pinned: false,
            sourceApp: `Pfad: ${mountConfig.label}`,
            bookmarks: [],
            createdAt: now,
            updatedAt: now,
          });
        } catch {
          // Skip unreadable files
        }
      }

      // Ensure mounted folder exists in folders state
      setFolders((prev) =>
        prev.some((f) => f.id === folderId)
          ? prev
          : [
              ...prev,
              {
                id: folderId,
                name: mountPath,
                path: mountPath,
                kind: 'mounted',
                zone: 'workspace',
                parentId: null,
                description: `Eingebundener lokaler Ordner (${formatExtensionsSummary(mountConfig.extensions)})`,
              },
            ],
      );

      // Update or add the MountedPathConfig in settings
      setSettings((prev) => {
        const list = prev.mountedPaths ?? [];
        const exists = list.some((m) => m.id === mountConfig.id);
        return {
          ...prev,
          showMountedPathsInClipboard: true,
          mountedPaths: exists
            ? list.map((m) => (m.id === mountConfig.id ? mountConfig : m))
            : [...list, mountConfig],
        };
      });

      if (importedDocs.length > 0) {
        setDocuments((prev) => {
          const importedPaths = new Set(importedDocs.map((d) => d.path.toLowerCase()));
          const kept = prev.filter((d) => !importedPaths.has(d.path.toLowerCase()));
          return [...importedDocs, ...kept];
        });
        setSelectedMountedPathId(mountConfig.id);
        setActiveDocId(importedDocs[0].id);
        setDraftContent(importedDocs[0].content);
        showToast(
          `${importedDocs.length} Datei${importedDocs.length === 1 ? '' : 'en'} aus „${mountConfig.label}“ eingebunden.`,
        );
      } else {
        showToast(
          `Pfad „${mountConfig.label}“ konfiguriert (keine passenden Dateien gefunden).`,
        );
      }
    },
    [showToast],
  );

  const handleOpenMountedPathsSettings = useCallback(() => {
    setActiveSection('settings');
    setMobileTreeOpen(false);
    requestAnimationFrame(() => {
      document.getElementById('settings-mounted-paths')?.scrollIntoView({ behavior: 'smooth' });
    });
  }, []);

  const handleExportWorkspaceJson = useCallback(() => {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            settings,
            folders,
            documents,
            snippets,
            customTagRules,
          },
          null,
          2,
        ),
      ],
      { type: 'application/json;charset=utf-8' },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `contextdeck-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Lokales JSON-Backup exportiert.');
  }, [settings, folders, documents, snippets, customTagRules, showToast]);

  // Dolphin/VSC Folder Tree CRUD & Drag/Batch Grouping Handlers
  const handleCreateFolder = useCallback(
    (name: string, parentId: FolderId | null) => {
      const id = `folder-${Date.now()}` as FolderId;
      const tempFolder: FolderNode = {
        id,
        name,
        path: name,
        kind: activeZone === 'governance' ? 'governance' : 'virtual',
        zone: activeZone,
        parentId,
      };
      setFolders((prev) => {
        const nextList = [...prev, tempFolder];
        const fullPath = computeFolderPath(nextList, id);
        return nextList.map((f) => (f.id === id ? { ...f, path: fullPath } : f));
      });
      setSelectedFolderId(id);
      showToast(`Ordner „${name}“ angelegt.`);
    },
    [activeZone, showToast],
  );

  const handleRenameFolder = useCallback(
    (id: FolderId, newName: string) => {
      setFolders((prev) => {
        const updatedNames = prev.map((f) => (f.id === id ? { ...f, name: newName } : f));
        return updatedNames.map((f) => ({ ...f, path: computeFolderPath(updatedNames, f.id) }));
      });
      showToast(`Ordner in „${newName}“ umbenannt.`);
    },
    [showToast],
  );

  const handleDeleteFolder = useCallback(
    (id: FolderId) => {
      const target = folders.find((f) => f.id === id);
      if (!target || target.kind === 'clipboard') return;
      const fallbackId = (
        target.zone === 'governance'
          ? (folders.find((f) => f.zone === 'governance' && f.id !== id)?.id ??
            'folder-gov-instructions')
          : 'folder-inbox'
      ) as FolderId;

      const prevFolders = folders;
      const prevDocs = documents;
      const res = deleteFolderWithRehome(folders, documents, id, fallbackId);
      setFolders(res.nextFolders);
      setDocuments(res.nextDocs);
      if (
        typeof selectedFolderId === 'string' &&
        res.removedFolderIds.has(selectedFolderId as FolderId)
      ) {
        setSelectedFolderId('all');
      }
      showToast(
        res.rehomedDocCount > 0
          ? `Ordner „${target.name}“ entfernt (${res.rehomedDocCount} Einträge verschoben).`
          : `Ordner „${target.name}“ entfernt.`,
        {
          label: 'Rückgängig',
          onClick: () => {
            setFolders(prevFolders);
            setDocuments(prevDocs);
            setToastState({ msg: `Ordner „${target.name}“ wiederhergestellt.` });
          },
        },
      );
    },
    [folders, documents, selectedFolderId, showToast],
  );

  const handleMoveDocsToFolder = useCallback(
    (docIds: DocId[], targetFolderId: FolderId) => {
      if (docIds.length === 0) return;
      const targetFolder = folders.find((f) => f.id === targetFolderId);
      if (!targetFolder) return;
      const idSet = new Set(docIds);
      const now = new Date().toISOString();
      setDocuments((prev) =>
        prev.map((d) => {
          if (!idSet.has(d.id)) return d;
          const filename = d.path.split('/').pop() ?? `${d.title}.txt`;
          return {
            ...d,
            folderId: targetFolderId,
            path: `${targetFolder.path}/${filename}`,
            updatedAt: now,
          };
        }),
      );
      setSelectedIds(new Set());
      showToast(
        `${docIds.length} ${docIds.length === 1 ? 'Eintrag' : 'Einträge'} in „${targetFolder.name}“ gruppiert.`,
      );
    },
    [folders, showToast],
  );

  const handleDropFolder = useCallback(
    (
      sourceFolderId: FolderId,
      targetFolderId: FolderId | null,
      placement: FolderDropPlacement,
    ) => {
      const source = folders.find((f) => f.id === sourceFolderId);
      const target = targetFolderId ? folders.find((f) => f.id === targetFolderId) : null;
      const res = reparentOrReorderFolder(
        folders,
        documents,
        sourceFolderId,
        targetFolderId,
        placement,
      );
      if (!res.changed) return;

      const prevFolders = folders;
      const prevDocs = documents;
      setFolders(res.nextFolders);
      setDocuments(res.nextDocs);

      const label = !target
        ? `Ordner „${source?.name ?? ''}“ auf oberste Ebene verschoben.`
        : placement === 'inside'
          ? `Ordner „${source?.name ?? ''}“ in „${target.name}“ verschachtelt.`
          : `Ordner „${source?.name ?? ''}“ neu angeordnet.`;

      showToast(label, {
        label: 'Rückgängig',
        onClick: () => {
          setFolders(prevFolders);
          setDocuments(prevDocs);
          setToastState({ msg: 'Ordner-Verschiebung rückgängig gemacht.' });
        },
      });
    },
    [folders, documents, showToast],
  );

  const handleDropDocsOnPinned = useCallback(
    (docIds: DocId[]) => {
      if (docIds.length === 0) return;
      const idSet = new Set(docIds);
      const now = new Date().toISOString();
      setDocuments((prev) =>
        prev.map((d) => (idSet.has(d.id) ? { ...d, pinned: true, updatedAt: now } : d)),
      );
      showToast(
        docIds.length === 1
          ? 'Eintrag per Drag & Drop angeheftet.'
          : `${docIds.length} Einträge angeheftet.`,
      );
    },
    [showToast],
  );

  const handleDropDocsOnTag = useCallback(
    (docIds: DocId[], tag: string) => {
      if (docIds.length === 0 || !tag) return;
      const idSet = new Set(docIds);
      const cleanTag = tag.trim().toLowerCase();
      const now = new Date().toISOString();
      setDocuments((prev) =>
        prev.map((d) => {
          if (!idSet.has(d.id)) return d;
          if (d.tags.includes(cleanTag)) return d;
          return { ...d, tags: [...d.tags, cleanTag], updatedAt: now };
        }),
      );
      showToast(`Tag #${cleanTag} per Drag & Drop zugewiesen.`);
    },
    [showToast],
  );

  // Obsidian Knowledge Vault Handlers
  const handleCreateObsidianNote = useCallback(
    (explicitFolderId?: FolderId, explicitTitle?: string) => {
      const targetFolderId =
        explicitFolderId ??
        (typeof selectedFolderId === 'string' &&
        folders.some((f) => f.zone === 'workspace' && f.id === selectedFolderId)
          ? (selectedFolderId as FolderId)
          : ('folder-notes' as FolderId));
      const folder =
        folders.find((f) => f.id === targetFolderId) ??
        folders.find((f) => f.zone === 'workspace');
      const title =
        explicitTitle?.trim() ||
        `Neue Notiz (${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })})`;
      const slug =
        title
          .toLowerCase()
          .replace(/[^a-z0-9äöüß]+/g, '-')
          .replace(/^-|-$/g, '') || 'notiz';
      const id = `doc-${Date.now()}` as DocId;
      const now = new Date().toISOString();
      const content = `---\ntitle: ${title}\nstatus: entwurf\n---\n\n# ${title}\n\n`;
      const created: DocumentRecord = {
        id,
        title,
        path: `${folder?.path ?? 'Wissensbasis'}/${slug}.md`,
        folderId: (folder?.id ?? 'folder-inbox') as FolderId,
        zone: 'workspace',
        format: 'markdown',
        agentKind: 'none',
        targetAgents: [],
        content,
        tags: ['notiz'],
        pinned: false,
        sourceApp: 'Dokumente',
        bookmarks: [],
        createdAt: now,
        updatedAt: now,
      };
      setDocuments((prev) => [created, ...prev]);
      setActiveSection('documents');
      setActiveDocId(id);
      setDraftContent(content);
      setViewMode('split');
      showToast(`Notiz „${title}“ angelegt.`);
    },
    [folders, selectedFolderId, showToast],
  );

  const handleOpenWikiLink = useCallback(
    (target: string) => {
      const resolved = resolveWikiLinkTarget(target, clipboardDocs);
      if (resolved) {
        setActiveDocId(resolved.id);
        setDraftContent(resolved.content);
        showToast(`Verknüpfung geöffnet: ${resolved.title}`);
      } else {
        handleCreateObsidianNote(activeDoc?.folderId, target);
      }
    },
    [clipboardDocs, activeDoc?.folderId, handleCreateObsidianNote, showToast],
  );

  const handleInsertWikiLink = useCallback(
    (targetTitle: string) => {
      if (!activeDoc) return;
      const next = `${draftContent.trimEnd()}\n- Siehe [[${targetTitle}]]`;
      handleDraftChange(next);
      showToast(`Verknüpfung [[${targetTitle}]] eingefügt.`);
    },
    [activeDoc, draftContent, handleDraftChange, showToast],
  );

  const handleAddFrontmatterProperty = useCallback(
    (key: string, value: string) => {
      if (!activeDoc) return;
      const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(draftContent);
      let next: string;
      if (fmMatch) {
        const body = fmMatch[1].trimEnd();
        next = draftContent.replace(fmMatch[0], `---\n${body}\n${key}: ${value}\n---`);
      } else {
        next = `---\n${key}: ${value}\n---\n\n${draftContent}`;
      }
      handleDraftChange(next);
      showToast(`Eigenschaft „${key}“ ergänzt.`);
    },
    [activeDoc, draftContent, handleDraftChange, showToast],
  );

  const activeDocIndex = useMemo(
    () => (activeDocId ? visibleDocuments.findIndex((d) => d.id === activeDocId) : -1),
    [visibleDocuments, activeDocId],
  );

  const handleStepDocument = useCallback(
    (action: ListNavAction) => {
      if (visibleDocuments.length === 0) return;
      const ids = visibleDocuments.map((d) => d.id);
      const { id: nextId } = resolveNextListIndex(ids, activeDocId, action, {
        wrap: true,
        pageSize: 5,
      });
      if (nextId && nextId !== activeDocId) {
        selectDocument(nextId);
      } else if (nextId && !activeDocId) {
        selectDocument(nextId);
      }
    },
    [visibleDocuments, activeDocId, selectDocument],
  );

  const handleCopyActiveDoc = useCallback(
    (asPlainText = false) => {
      if (!activeDoc) return;
      const payload = asPlainText
        ? applyTextTransform(draftContent, 'strip-markdown')
        : draftContent;
      handleCopyText(
        payload,
        asPlainText ? `${activeDoc.title} (Klartext)` : activeDoc.title,
      );
    },
    [activeDoc, draftContent, handleCopyText],
  );

  // Global Keyboard Shortcuts (CopyQ / Ditto / Raycast Clipboard-Manager Ergonomics)
  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target.isContentEditable
      );
    };

    const isNativeActionButton = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      return Boolean(
        target.closest('button, a, summary, [role="tab"], [role="menuitem"], [role="switch"]'),
      );
    };

    const modalOpen =
      paletteOpen ||
      shortcutsOpen ||
      packerOpen ||
      mergeOpen ||
      captureDialogOpen ||
      diffModalState.open;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const mod = e.ctrlKey || e.metaKey;
      const typing = isTypingTarget(e.target);
      const keyLower = e.key.toLowerCase();
      const inWorkspace =
        activeSection === 'clipboard' ||
        activeSection === 'documents' ||
        activeSection === 'llm-coding' ||
        (activeSection === 'library' && !libraryFullViewOpen);

      if (mod && (keyLower === 'k' || (e.shiftKey && keyLower === 'p'))) {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (mod && e.key === ',') {
        e.preventDefault();
        setActiveSection((s) => (s === 'settings' ? 'clipboard' : 'settings'));
      } else if (modalOpen) {
        return;
      } else if (mod && !e.shiftKey && !e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        if (inWorkspace && visibleDocuments.length > 0) {
          e.preventDefault();
          handleStepDocument(e.key === 'ArrowDown' ? 'next' : 'prev');
        }
      } else if (e.altKey && !mod && !e.shiftKey && (keyLower === 'j' || keyLower === 'k')) {
        if (inWorkspace && visibleDocuments.length > 0) {
          e.preventDefault();
          handleStepDocument(keyLower === 'j' ? 'next' : 'prev');
        }
      } else if (mod && e.shiftKey && keyLower === 'c') {
        if (inWorkspace && activeDoc) {
          e.preventDefault();
          handleCopyActiveDoc(false);
        }
      } else if (mod && e.shiftKey && keyLower === 'g') {
        if (inWorkspace) {
          e.preventDefault();
          if (copyQueue.length > 0) {
            handleCopyGroupedQueue();
          } else if (activeDoc) {
            handleAddToCopyQueue([activeDoc.id]);
          }
        }
      } else if (e.altKey && !mod && !e.shiftKey && keyLower === 'q') {
        if (inWorkspace && copyQueue.length > 0) {
          e.preventDefault();
          handleCopyNextSequential();
        }
      } else if (e.altKey && !mod && !e.shiftKey && keyLower === 'p') {
        if (inWorkspace && activeDoc) {
          e.preventDefault();
          persistDocUpdate(activeDoc.id, (d) => ({ ...d, pinned: !d.pinned }));
          showToast(activeDoc.pinned ? 'Eintrag gelöst.' : 'Eintrag angeheftet.');
        }
      } else if (mod && keyLower === 'h') {
        if (inWorkspace) {
          e.preventDefault();
          setOpenFindNonce((n) => n + 1);
        }
      } else if (e.altKey && !mod && keyLower === 'n') {
        e.preventDefault();
        if (activeSection === 'documents') {
          handleCreateObsidianNote();
        } else {
          handleCreateBlankClip();
        }
      } else if (e.altKey && !mod && keyLower === 'v') {
        e.preventDefault();
        void handleCaptureClipboardClick();
      } else if (e.altKey && e.shiftKey && !mod && e.key === '1') {
        e.preventDefault();
        handleSelectSection('clipboard');
      } else if (e.altKey && e.shiftKey && !mod && e.key === '2') {
        e.preventDefault();
        handleSelectSection('documents');
      } else if (e.altKey && e.shiftKey && !mod && e.key === '3') {
        e.preventDefault();
        handleSelectSection('library');
      } else if (e.altKey && !e.shiftKey && !mod && /^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        const slotDoc = visibleDocuments[idx];
        if (slotDoc) {
          e.preventDefault();
          handleCopyText(slotDoc.content, `Slot #${e.key}: ${slotDoc.title}`);
        }
      } else if (e.key === 'F1') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      } else if (!typing && !mod && !e.altKey && e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      } else if (!typing && !mod && !e.altKey && e.key === '/') {
        if (activeSection === 'clipboard' || activeSection === 'llm-coding') {
          e.preventDefault();
          setExplorerOpen(true);
          requestAnimationFrame(() => explorerSearchRef.current?.focus());
        }
      } else if (e.ctrlKey && e.altKey && keyLower === 'a') {
        e.preventDefault();
        if (settings.enableLlmCodingModule) {
          handleSelectSection(activeSection === 'llm-coding' ? 'clipboard' : 'llm-coding');
        }
      } else if (mod && keyLower === 'b') {
        e.preventDefault();
        setExplorerOpen((v) => !v);
      } else if (mod && keyLower === 'i') {
        e.preventDefault();
        if (activeSection === 'documents') setObsidianPanelOpen((v) => !v);
        else setInspectorOpen((v) => !v);
      } else if (mod && keyLower === 'e') {
        e.preventDefault();
        setViewMode((m) =>
          m === 'live-preview' ? 'split' : m === 'split' ? 'source' : 'live-preview',
        );
      } else if (e.key === 'F3') {
        e.preventDefault();
        setSplitCompareOpen((v) => !v);
      } else if (mod && e.shiftKey && keyLower === 'x') {
        if (settings.enableLlmCodingModule && settings.enablePromptPacker) {
          e.preventDefault();
          setPackerOpen(true);
        }
      } else if (!typing && !mod && !e.altKey && inWorkspace) {
        // Clipboard-Manager List Browsing Shortcuts (CopyQ / Ditto / Maccy / Raycast style)
        if (e.key === 'ArrowDown' || keyLower === 'j') {
          e.preventDefault();
          handleStepDocument('next');
        } else if (e.key === 'ArrowUp' || keyLower === 'k') {
          e.preventDefault();
          handleStepDocument('prev');
        } else if (e.key === 'Home') {
          e.preventDefault();
          handleStepDocument('first');
        } else if (e.key === 'End') {
          e.preventDefault();
          handleStepDocument('last');
        } else if (e.key === 'PageDown') {
          e.preventDefault();
          handleStepDocument('pageDown');
        } else if (e.key === 'PageUp') {
          e.preventDefault();
          handleStepDocument('pageUp');
        } else if (e.key === 'Enter' && !isNativeActionButton(e.target)) {
          e.preventDefault();
          handleCopyActiveDoc(e.shiftKey);
        } else if (keyLower === 'e' && activeDoc) {
          e.preventDefault();
          setFocusEditorNonce((n) => n + 1);
        } else if (e.key === 'F2' && activeDoc && activeZone === 'workspace') {
          e.preventDefault();
          setExplorerOpen(true);
          setInlineEditActiveNonce((n) => n + 1);
        } else if (keyLower === 'p' && activeDoc) {
          e.preventDefault();
          persistDocUpdate(activeDoc.id, (d) => ({ ...d, pinned: !d.pinned }));
          showToast(activeDoc.pinned ? 'Eintrag gelöst.' : 'Eintrag angeheftet.');
        } else if (keyLower === 'd' && activeDoc) {
          e.preventDefault();
          handleDuplicateActiveDoc();
        } else if ((e.key === 'Delete' || e.key === 'Backspace') && activeDoc && activeZone === 'workspace' && !isNativeActionButton(e.target)) {
          e.preventDefault();
          handleDeleteDoc(activeDoc.id);
        } else if (e.key === 'Escape') {
          if (searchQuery) {
            e.preventDefault();
            setSearchQuery('');
          } else if (selectedMountedPathId) {
            e.preventDefault();
            setSelectedMountedPathId(null);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeSection,
    activeZone,
    activeDoc,
    libraryFullViewOpen,
    visibleDocuments,
    searchQuery,
    selectedMountedPathId,
    paletteOpen,
    shortcutsOpen,
    packerOpen,
    mergeOpen,
    captureDialogOpen,
    diffModalState.open,
    handleStepDocument,
    handleCopyActiveDoc,
    handleCopyText,
    copyQueue.length,
    handleCopyGroupedQueue,
    handleAddToCopyQueue,
    handleCopyNextSequential,
    handleCreateBlankClip,
    handleCreateObsidianNote,
    handleCaptureClipboardClick,
    handleSelectSection,
    handleDuplicateActiveDoc,
    handleDeleteDoc,
    persistDocUpdate,
    showToast,
    settings.enableLlmCodingModule,
    settings.enablePromptPacker,
  ]);

  const paletteCommands: PaletteCommand[] = useMemo(
    () => [
      {
        id: 'cmd-new-blank',
        category: 'Zwischenablage',
        label: 'Neuen leeren Zwischenablage-Eintrag anlegen',
        shortcut: 'Alt+N',
        run: handleCreateBlankClip,
      },
      {
        id: 'cmd-capture',
        category: 'Zwischenablage',
        label: 'Neuen Inhalt aus Zwischenablage erfassen',
        shortcut: 'Alt+V',
        run: () => setCaptureDialogOpen(true),
      },
      {
        id: 'cmd-find-replace',
        category: 'Bearbeitung',
        label: 'Im aktiven Dokument suchen & ersetzen',
        shortcut: 'Strg+H',
        run: () => setOpenFindNonce((n) => n + 1),
      },
      {
        id: 'cmd-shortcuts',
        category: 'Hilfe',
        label: 'Alle Tastaturkürzel anzeigen',
        shortcut: '?',
        run: () => setShortcutsOpen(true),
      },
      {
        id: 'cmd-documents',
        category: 'Navigation',
        label: 'Dokumente (Obsidian-Vault) öffnen',
        shortcut: 'Alt+⇧+2',
        run: () => handleSelectSection('documents'),
      },
      {
        id: 'cmd-library',
        category: 'Bibliothek',
        label: 'Bibliothek (Textbausteine, Code-Snippets & Vorlagen) öffnen',
        shortcut: 'Alt+⇧+3',
        run: () => setActiveSection('library'),
      },
      {
        id: 'cmd-settings',
        category: 'Einstellungen',
        label: 'Einstellungen: Module & Coding-CLIs konfigurieren',
        shortcut: 'Strg+,',
        run: () => setActiveSection('settings'),
      },
      ...(settings.enableLlmCodingModule
        ? [
            {
              id: 'cmd-zone-switch',
              category: 'Bereich',
              label:
                activeSection === 'llm-coding'
                  ? 'Zurück zur Zwischenablage wechseln'
                  : 'In LLM & Coding-Studio wechseln',
              shortcut: 'Strg+Alt+A',
              run: () =>
                handleSelectSection(activeSection === 'llm-coding' ? 'clipboard' : 'llm-coding'),
            },
          ]
        : []),
      {
        id: 'cmd-guided',
        category: 'Ergonomie',
        label: guidedMode
          ? 'Power-User-Modus (kompakte Symbole) aktivieren'
          : 'Geführten Modus (mit Beschriftungen) aktivieren',
        run: () => setGuidedMode((g) => !g),
      },
      {
        id: 'cmd-explorer',
        category: 'Ansicht',
        label: explorerOpen ? 'Eintragsliste ausblenden' : 'Eintragsliste einblenden',
        shortcut: 'Strg+B',
        run: () => setExplorerOpen((v) => !v),
      },
      {
        id: 'cmd-inspector',
        category: 'Ansicht',
        label: inspectorOpen ? 'Werkzeug-Panel ausblenden' : 'Werkzeug-Panel einblenden',
        shortcut: 'Strg+I',
        run: () => setInspectorOpen((v) => !v),
      },
      ...(settings.enableLlmCodingModule && settings.enablePromptPacker
        ? [
            {
              id: 'cmd-packer',
              category: 'LLM & Coding',
              label: 'Interaktiven Prompt-Packer (Repomix) öffnen',
              shortcut: 'Strg+⇧+X',
              run: () => setPackerOpen(true),
            },
          ]
        : []),
      {
        id: 'cmd-redact',
        category: 'Sicherheit',
        label: 'Alle Secrets im aktiven Eintrag schwärzen',
        run: handleRedactCurrentDoc,
      },
      {
        id: 'cmd-split',
        category: 'Ansicht',
        label: 'Split-Vergleichsansicht umschalten',
        shortcut: 'F3',
        run: () => setSplitCompareOpen((v) => !v),
      },
      {
        id: 'cmd-copy-group',
        category: 'Zwischenablage',
        label:
          copyQueue.length > 0
            ? `Kopier-Gruppe (${copyQueue.length}) gesammelt kopieren`
            : 'Aktiven Clip in Kopier-Gruppe aufnehmen',
        shortcut: 'Strg+⇧+G',
        run: () => {
          if (copyQueue.length > 0) handleCopyGroupedQueue();
          else if (activeDoc) handleAddToCopyQueue([activeDoc.id]);
        },
      },
      {
        id: 'cmd-dedupe',
        category: 'Zwischenablage',
        label: 'CopyQ Verlauf deduplizieren (Doppelte entfernen)',
        run: handleDeduplicateHistory,
      },
      {
        id: 'cmd-pause',
        category: 'Zwischenablage',
        label: capturePaused
          ? 'Zwischenablage-Aufzeichnung fortsetzen'
          : 'Zwischenablage-Aufzeichnung pausieren (CopyQ Pause)',
        run: () => setCapturePaused((p) => !p),
      },
      {
        id: 'cmd-reset-layout',
        category: 'Ansicht',
        label: 'Alle Panel-Größen zurücksetzen',
        run: handleResetPaneLayout,
      },
      {
        id: 'cmd-theme',
        category: 'Design',
        label: isDark ? 'Helles Studio-Design aktivieren' : 'Dunkles Studio-Design aktivieren',
        run: () => setIsDark((d) => !d),
      },
    ],
    [
      activeSection,
      activeDoc,
      guidedMode,
      explorerOpen,
      inspectorOpen,
      copyQueue.length,
      capturePaused,
      settings.enableLlmCodingModule,
      settings.enablePromptPacker,
      handleCreateBlankClip,
      handleSelectSection,
      handleRedactCurrentDoc,
      handleCopyGroupedQueue,
      handleAddToCopyQueue,
      handleDeduplicateHistory,
      handleResetPaneLayout,
      isDark,
    ],
  );

  const selectedDocObjects = useMemo(
    () => documents.filter((d) => selectedIds.has(d.id)),
    [documents, selectedIds],
  );

  const obsidianTaggedDocs = useMemo(() => {
    if (!obsidianTagFilter) return [];
    return clipboardDocs.filter((d) =>
      d.tags.some((t) => t.toLowerCase() === obsidianTagFilter.toLowerCase()),
    );
  }, [clipboardDocs, obsidianTagFilter]);

  const activeFolderLabel = useMemo(() => {
    if (selectedFolderId === 'all') return undefined;
    if (selectedFolderId === 'pinned') return 'Angeheftet';
    if (selectedFolderId === 'secrets') return 'Secret-Warnungen';
    if (selectedFolderId === 'xml-prompts') return 'XML-Prompts';
    return folders.find((f) => f.id === selectedFolderId)?.name;
  }, [selectedFolderId, folders]);

  const handleAddSnippetRecord = useCallback(
    (snip: Omit<SnippetDefinition, 'id'>) => {
      const created: SnippetDefinition = {
        ...snip,
        id: `snip-${Date.now()}` as SnippetId,
      };
      setSnippets((prev) => [created, ...prev]);
      showToast(`„${snip.title}“ in Bibliothek gespeichert.`);
    },
    [showToast],
  );

  const handleUpdateSnippetRecord = useCallback(
    (id: SnippetId, patch: Omit<SnippetDefinition, 'id'>) => {
      setSnippets((prev) => prev.map((s) => (s.id === id ? { ...patch, id } : s)));
      showToast(`„${patch.title}“ aktualisiert.`);
    },
    [showToast],
  );

  const handleDeleteSnippetRecord = useCallback(
    (id: SnippetId) => {
      setSnippets((prev) => prev.filter((s) => s.id !== id));
      showToast('Eintrag aus Bibliothek entfernt.');
    },
    [showToast],
  );

  const handleInsertSnippetDirectly = useCallback(
    (expanded: string) => {
      if (!activeDoc) return;
      const next = draftContent ? `${draftContent.trimEnd()}\n\n${expanded}` : expanded;
      handleDraftChange(next);
      showToast('Baustein in aktiven Eintrag eingefügt.');
    },
    [activeDoc, draftContent, handleDraftChange, showToast],
  );

  return (
    <div
      className="relative flex h-screen w-screen flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      {/* Subtle Ambient SVG Studio Backdrop */}
      <StudioBackdropSvg zone={activeZone} />

      {/* Clean Unified 44px Top Bar (Navigation Icon Tabs live permanently in the left sidebar) */}
      <TopBar
        activeSection={activeSection}
        onSelectSection={handleSelectSection}
        settings={settings}
        activeContextLabel={activeFolderLabel}
        activeMountLabel={
          activeMountedPath
            ? `${activeMountedPath.label} (${formatExtensionsSummary(activeMountedPath.extensions)})`
            : null
        }
        onClearMountFilter={() => setSelectedMountedPathId(null)}
        mobileTreeOpen={mobileTreeOpen}
        onToggleMobileTree={() => setMobileTreeOpen((v) => !v)}
        explorerOpen={explorerOpen}
        onToggleExplorer={() => setExplorerOpen((v) => !v)}
        inspectorOpen={inspectorOpen}
        onToggleInspector={() => setInspectorOpen((v) => !v)}
        obsidianPanelOpen={obsidianPanelOpen}
        onToggleObsidianPanel={() => setObsidianPanelOpen((v) => !v)}
        splitCompareOpen={splitCompareOpen}
        onToggleSplitCompare={() => setSplitCompareOpen((v) => !v)}
        guidedMode={guidedMode}
        onToggleGuidedMode={() => {
          setGuidedMode((g) => {
            showToast(
              !g
                ? 'Geführter Modus: Beschriftungen eingeblendet.'
                : 'Power-User-Modus: Kompakte Symbole aktiv.',
            );
            return !g;
          });
        }}
        isDark={isDark}
        onToggleTheme={() => setIsDark((d) => !d)}
        capturePaused={capturePaused}
        onToggleCapturePaused={() =>
          setCapturePaused((p) => {
            showToast(
              !p
                ? 'Zwischenablage-Aufzeichnung pausiert.'
                : 'Zwischenablage-Aufzeichnung fortgesetzt.',
            );
            return !p;
          })
        }
        onDeduplicateHistory={handleDeduplicateHistory}
        onResetPaneLayout={handleResetPaneLayout}
        onOpenCommandPalette={() => setPaletteOpen(true)}
        onOpenShortcutsModal={() => setShortcutsOpen(true)}
        onOpenPromptPacker={() => setPackerOpen(true)}
        onCaptureClipboard={handleCaptureClipboardClick}
        onCreateBlankClip={handleCreateBlankClip}
        onCreateObsidianNote={() => handleCreateObsidianNote()}
        onCreateFromTemplate={handleCreateFromTemplate}
        onImportFiles={handleImportFiles}
        onExportWorkspaceJson={handleExportWorkspaceJson}
      />

      {/* Flush Zero-Gap Suite Workspace Canvas with PERMANENT TABBED LEFT SIDEBAR & Dynamic Edge Resize Handles */}
      <div
        className="relative z-10 flex min-h-0 flex-1 gap-0 overflow-hidden p-0"
        style={
          {
            '--sidebar-w': `${paneLayout.sidebarWidth}px`,
            '--explorer-w': `${paneLayout.explorerWidth}px`,
            '--inspector-w': `${paneLayout.inspectorWidth}px`,
          } as React.CSSProperties
        }
      >
        {/* PERMANENT LEFT SIDEBAR WITH ICON TABS, FOLDER TREE, BOTTOM MOUNTED PATHS & LIBRARY */}
        {mobileTreeOpen && (
          <div
            className="fixed inset-0 top-9 z-30 bg-black/55 backdrop-blur-[1px] md:hidden"
            onClick={() => setMobileTreeOpen(false)}
            aria-hidden="true"
          />
        )}
        <div
          data-pane="sidebar"
          className={`${
            mobileTreeOpen
              ? 'fixed inset-y-9 left-0 z-40 flex w-[264px] shadow-2xl'
              : 'hidden md:flex'
          } shrink-0 md:static md:inset-auto md:z-10 md:w-[var(--sidebar-w)] md:shadow-none`}
        >
          <FolderTreeSidebar
            activeLeftTab={activeLeftTab}
            onSelectLeftTab={(tab) => handleSelectSection(tab)}
            clipboardCount={clipboardDocs.length}
            documentsCount={clipboardDocs.length}
            libraryCount={libraryCount}
            governanceCount={filteredGovDocs.length}
            governanceIssueCount={governanceIssueCount}
            mode={activeLeftTab === 'documents' ? 'obsidian-files' : 'collections'}
            activeZone={activeZone}
            settings={settings}
            folders={folders}
            allZoneDocs={allZoneDocs}
            selectedFolderId={selectedFolderId}
            onSelectFolder={(fid) => {
              setSelectedMountedPathId(null);
              setSelectedFolderId(fid);
              setObsidianTagFilter(null);
            }}
            selectedMountedPathId={selectedMountedPathId}
            onSelectMountedPath={(mountId) => {
              setSelectedMountedPathId(mountId);
              if (mountId) {
                setSelectedFolderId('all');
                const targetMount = (settings.mountedPaths ?? []).find((m) => m.id === mountId);
                if (targetMount) {
                  const matched = resolveMountedPathDocuments(targetMount, allZoneDocs);
                  if (matched[0]) {
                    setActiveDocId(matched[0].id);
                    setDraftContent(matched[0].content);
                  }
                }
              }
            }}
            onQuickCopyDoc={(doc) => handleCopyText(doc.content, doc.title)}
            onOpenMountedPathsSettings={handleOpenMountedPathsSettings}
            onImportMountedDirectory={(files, targetMount) => {
              void handleImportMountedDirectory(files, targetMount);
            }}
            activeDocId={activeDocId}
            onSelectDoc={selectDocument}
            onCreateNoteInFolder={(fid) => handleCreateObsidianNote(fid)}
            activeTagFilter={obsidianTagFilter}
            onToggleTagFilter={(tag) =>
              setObsidianTagFilter((cur) => (cur === tag ? null : tag))
            }
            onCreateFolder={handleCreateFolder}
            onRenameFolder={handleRenameFolder}
            onDeleteFolder={handleDeleteFolder}
            selectedDocCount={activeLeftTab === 'documents' ? 0 : selectedIds.size}
            onMoveSelectedToFolder={(folderId) =>
              handleMoveDocsToFolder(Array.from(selectedIds), folderId)
            }
            onDropDocOnFolder={(docIds, folderId) => handleMoveDocsToFolder(docIds, folderId)}
            onDropFolder={handleDropFolder}
            onDropDocOnPinned={handleDropDocsOnPinned}
            onDropDocOnTag={handleDropDocsOnTag}
            snippets={snippets}
            activeDoc={activeDoc}
            activeDraftContent={draftContent}
            libraryFullViewOpen={libraryFullViewOpen}
            onToggleLibraryFullView={() => setLibraryFullViewOpen((v) => !v)}
            onAddSnippet={handleAddSnippetRecord}
            onUpdateSnippet={handleUpdateSnippetRecord}
            onDeleteSnippet={handleDeleteSnippetRecord}
            onCopyText={handleCopyText}
            onInsertSnippetIntoActive={handleInsertSnippetDirectly}
            onCreateClipFromSnippet={handleCreateClipFromSnippet}
            onCreateFromTemplate={handleCreateFromTemplate}
            mountedPathsHeight={paneLayout.mountedPathsHeight}
            onResizeMountedPaths={handleResizeMountedPaths}
            onResetMountedPathsHeight={() =>
              setPaneLayout((prev) => ({
                ...prev,
                mountedPathsHeight: DEFAULT_PANE_LAYOUT.mountedPathsHeight,
              }))
            }
            onCloseMobile={() => setMobileTreeOpen(false)}
          />
        </div>

        {/* Desktop Edge-Resize Splitter: Left Sidebar ↔ Main Area */}
        <div className="hidden md:flex">
          <ResizeHandle
            orientation="vertical"
            handleId="sidebar"
            label="Breite der linken Seitenleiste anpassen (Doppelklick: Standard)"
            tone={activeZone === 'governance' ? 'zone-b' : 'zone-a'}
            onResizeDelta={handleResizeSidebar}
            onReset={() =>
              setPaneLayout((prev) => ({
                ...prev,
                sidebarWidth: DEFAULT_PANE_LAYOUT.sidebarWidth,
              }))
            }
          />
        </div>

        {/* MAIN RIGHT CANVAS: Settings, Full-View Library Catalog, or Active Workspace */}
        {activeSection === 'settings' ? (
          <SettingsPage
            settings={settings}
            toolyEngine={toolyEngine}
            onUpdateSettings={handleUpdateSettings}
            onResetSettings={handleResetSettings}
            documents={documents}
            clipboardRules={clipboardRules}
            onToggleClipboardRule={(id: RuleId) =>
              setClipboardRules((prev) =>
                prev.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)),
              )
            }
            onAddClipboardRule={(rule) => {
              const created: ClipboardRule = {
                ...rule,
                id: `rule-${Date.now()}` as RuleId,
              };
              setClipboardRules((prev) => [created, ...prev]);
              showToast(`Regel „${rule.name}“ angelegt.`);
            }}
            onImportMountedDirectory={(files, targetMount) => {
              void handleImportMountedDirectory(files, targetMount);
            }}
            isDark={isDark}
            onToggleTheme={() => setIsDark((d) => !d)}
            guidedMode={guidedMode}
            onToggleGuidedMode={() => setGuidedMode((g) => !g)}
            onExportBackup={handleExportWorkspaceJson}
            onBackToClipboard={() => handleSelectSection('clipboard')}
          />
        ) : activeSection === 'library' && libraryFullViewOpen ? (
          <LibraryView
            settings={settings}
            snippets={snippets}
            activeDoc={activeDoc}
            activeDraftContent={draftContent}
            onAddSnippet={handleAddSnippetRecord}
            onUpdateSnippet={handleUpdateSnippetRecord}
            onDeleteSnippet={handleDeleteSnippetRecord}
            onCopyText={handleCopyText}
            onInsertSnippetIntoActive={(expanded) => {
              handleInsertSnippetDirectly(expanded);
              setLibraryFullViewOpen(false);
            }}
            onCreateClipFromSnippet={handleCreateClipFromSnippet}
            onCreateFromTemplate={handleCreateFromTemplate}
          />
        ) : (
          <>
            {/* MIDDLE-LEFT: CopyQ Clipboard-First Action Stream (in Zwischenablage & LLM/Coding) */}
            {(activeSection === 'clipboard' || activeSection === 'llm-coding') && explorerOpen && (
              <>
                <div
                  className="fixed inset-0 top-9 z-30 bg-black/35 md:hidden"
                  onClick={() => setExplorerOpen(false)}
                  aria-hidden="true"
                />
                <div
                  data-pane="explorer"
                  className="fixed inset-y-9 left-0 z-40 flex w-[296px] shrink-0 flex-col md:static md:inset-auto md:z-10 md:w-[var(--explorer-w)]"
                >
                  {activeMountedPath && (
                    <div
                      className="flex shrink-0 items-center justify-between gap-2 border-b border-r px-2.5 py-1.5 text-[11px]"
                      style={{
                        backgroundColor: 'var(--zone-a-tint)',
                        borderColor: 'var(--border-hairline)',
                        color: 'var(--zone-a-accent-strong)',
                      }}
                    >
                      <span className="truncate font-semibold">
                        Pfad: {activeMountedPath.label} (
                        {formatExtensionsSummary(activeMountedPath.extensions)})
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedMountedPathId(null)}
                        className="shrink-0 font-semibold underline hover:opacity-80"
                      >
                        Alle
                      </button>
                    </div>
                  )}
                  <div className="flex min-h-0 flex-1">
                    <ExplorerPane
                      activeZone={activeZone}
                      settings={settings}
                      folders={folders}
                      allZoneDocs={allZoneDocs}
                      metricPoolDocs={metricPoolDocs}
                      visibleDocs={visibleDocuments}
                      selectedFolderId={selectedFolderId}
                      onSelectFolder={(fid) => {
                        setSelectedMountedPathId(null);
                        setSelectedFolderId(fid);
                      }}
                      sizeFilter={sizeFilter}
                      onChangeSizeFilter={setSizeFilter}
                      tokenFilter={tokenFilter}
                      onChangeTokenFilter={setTokenFilter}
                      onCreateBlankClip={handleCreateBlankClip}
                      onQuickCopyDoc={(doc) => handleCopyText(doc.content, doc.title)}
                      onInlineUpdateDoc={handleInlineUpdateDoc}
                      onDuplicateDoc={handleDuplicateDocById}
                      onMoveDocToTop={handleMoveDocToTop}
                      onDeleteDoc={handleDeleteDoc}
                      activeDocId={activeDocId}
                      secondaryDocId={secondaryDocId}
                      splitCompareOpen={splitCompareOpen}
                      onSelectDoc={selectDocument}
                      onSelectSecondaryDoc={setSecondaryDocId}
                      searchQuery={searchQuery}
                      onChangeSearch={setSearchQuery}
                      searchInputRef={explorerSearchRef}
                      sortField={sortField}
                      sortDir={sortDir}
                      onChangeSort={(f, d) => {
                        setSortField(f);
                        setSortDir(d);
                      }}
                      groupBy={groupBy}
                      onChangeGroupBy={setGroupBy}
                      density={density}
                      onChangeDensity={setDensity}
                      selectedIds={selectedIds}
                      onToggleSelectId={(id) =>
                        setSelectedIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(id)) next.delete(id);
                          else next.add(id);
                          return next;
                        })
                      }
                      onSelectAllVisible={() =>
                        setSelectedIds(new Set(visibleDocuments.map((d) => d.id)))
                      }
                      onClearSelection={() => setSelectedIds(new Set())}
                      onOpenMergeSelected={() => setMergeOpen(true)}
                      onMoveSelectedToFolder={(folderId) =>
                        handleMoveDocsToFolder(Array.from(selectedIds), folderId)
                      }
                      onPackSelected={() => setPackerOpen(true)}
                      onDeleteSelected={() => {
                        const idsSnapshot = new Set(selectedIds);
                        const removedDocs = documents.filter((d) => idsSnapshot.has(d.id));
                        const count = removedDocs.length;
                        if (count === 0) return;
                        setDocuments((prev) => prev.filter((d) => !idsSnapshot.has(d.id)));
                        if (activeDocId && idsSnapshot.has(activeDocId)) {
                          const fallback =
                            documents.find(
                              (d) => d.zone === activeZone && !idsSnapshot.has(d.id),
                            ) ?? null;
                          setActiveDocId(fallback?.id ?? null);
                          setDraftContent(fallback?.content ?? '');
                        }
                        setSelectedIds(new Set());
                        showToast(`${count} ${count === 1 ? 'Eintrag' : 'Einträge'} gelöscht.`, {
                          label: 'Rückgängig',
                          onClick: () => {
                            setDocuments((prev) => {
                              const existing = new Set(prev.map((d) => d.id));
                              const toRestore = removedDocs.filter((d) => !existing.has(d.id));
                              return [...toRestore, ...prev];
                            });
                            setToastState({
                              msg: `${count} ${count === 1 ? 'Eintrag' : 'Einträge'} wiederhergestellt.`,
                            });
                          },
                        });
                      }}
                      onTogglePinDoc={(id) =>
                        persistDocUpdate(id, (d) => ({ ...d, pinned: !d.pinned }))
                      }
                      copyQueue={copyQueue}
                      queueSeparator={queueSeparator}
                      sequentialMode={sequentialMode}
                      onAddToCopyQueue={handleAddToCopyQueue}
                      onRemoveFromCopyQueue={handleRemoveFromCopyQueue}
                      onReorderCopyQueue={handleReorderCopyQueue}
                      onReorderCopyQueueById={handleReorderCopyQueueById}
                      onReverseCopyQueue={handleReverseCopyQueue}
                      onClearCopyQueue={handleClearCopyQueue}
                      onChangeQueueSeparator={setQueueSeparator}
                      onChangeSequentialMode={setSequentialMode}
                      onCopyGroupedQueue={handleCopyGroupedQueue}
                      onCopyNextSequential={handleCopyNextSequential}
                      onSaveGroupedQueueAsClip={handleSaveGroupedQueueAsClip}
                      onAppendCopyDoc={(doc) => handleAppendCopyText(doc.content, doc.title)}
                      onQuickCopyPlainDoc={(doc) =>
                        handleCopyText(
                          applyTextTransform(doc.content, 'strip-markdown'),
                          `${doc.title} (Klartext)`,
                        )
                      }
                      guidedMode={guidedMode}
                      onStepDocument={handleStepDocument}
                      onCopyActiveDoc={handleCopyActiveDoc}
                      onFocusEditor={() => setFocusEditorNonce((n) => n + 1)}
                      inlineEditActiveNonce={inlineEditActiveNonce}
                    />
                  </div>
                </div>

                {/* Desktop Edge-Resize Splitter: Explorer ↔ Editor */}
                <div className="hidden md:flex">
                  <ResizeHandle
                    orientation="vertical"
                    handleId="explorer"
                    label="Breite der Zwischenablage-Liste anpassen (Doppelklick: Standard)"
                    tone={activeZone === 'governance' ? 'zone-b' : 'zone-a'}
                    onResizeDelta={handleResizeExplorer}
                    onReset={() =>
                      setPaneLayout((prev) => ({
                        ...prev,
                        explorerWidth: DEFAULT_PANE_LAYOUT.explorerWidth,
                      }))
                    }
                  />
                </div>
              </>
            )}

            {/* CENTER: Hero Editor Workspace (plus optional Obsidian Tag Filter Strip) */}
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
              {activeSection === 'documents' && obsidianTagFilter && (
                <div
                  className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 text-xs"
                  style={{
                    backgroundColor: 'var(--zone-a-tint)',
                    borderColor: 'var(--zone-a-border)',
                  }}
                >
                  <div className="flex min-w-0 items-center gap-2 overflow-x-auto">
                    <span
                      className="shrink-0 font-semibold"
                      style={{ color: 'var(--zone-a-accent-strong)' }}
                    >
                      Tag #{obsidianTagFilter} ({obsidianTaggedDocs.length}):
                    </span>
                    {obsidianTaggedDocs.map((td) => (
                      <button
                        key={td.id}
                        type="button"
                        onClick={() => selectDocument(td.id)}
                        className="shrink-0 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors"
                        style={{
                          backgroundColor:
                            td.id === activeDocId ? 'var(--zone-a-accent)' : 'var(--bg-surface)',
                          borderColor: 'var(--border-hairline)',
                          color: td.id === activeDocId ? '#ffffff' : 'var(--text-primary)',
                        }}
                      >
                        {td.title}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setObsidianTagFilter(null)}
                    aria-label="Tag-Filter aufheben"
                    className="shrink-0 rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                    style={{ color: 'var(--zone-a-accent-strong)' }}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

            {/* Flush Hero Editor Workspace */}
            <EditorWorkspace
              doc={activeDoc}
              secondaryDoc={secondaryDoc}
              allDocs={clipboardDocs}
              folders={folders}
              settings={settings}
              splitCompareOpen={splitCompareOpen}
              draftContent={draftContent}
              isDirty={isDirty}
              schreibschutzEnabled={settings.schreibschutzEnabled}
              guidedMode={guidedMode}
              onToggleSchreibschutz={() =>
                handleUpdateSettings({ schreibschutzEnabled: !settings.schreibschutzEnabled })
              }
              onChangeDraftContent={handleDraftChange}
              onCommitZoneBSave={commitZoneBSave}
              onDiscardDraft={() => {
                if (activeDoc) {
                  setDraftContent(activeDoc.content);
                  showToast('Entwurf verworfen.');
                }
              }}
              onChangeFormat={(fmt, locked) => {
                if (!activeDoc) return;
                persistDocUpdate(activeDoc.id, (d) => ({ ...d, format: fmt, formatLocked: locked }));
              }}
              onChangeTitle={(title) => {
                if (!activeDoc) return;
                persistDocUpdate(activeDoc.id, (d) => ({ ...d, title }));
              }}
              onUpdateTags={(tags) => {
                if (!activeDoc) return;
                persistDocUpdate(activeDoc.id, (d) => ({ ...d, tags }));
              }}
              onUpdateNote={(note) => {
                if (!activeDoc) return;
                persistDocUpdate(activeDoc.id, (d) => ({ ...d, note: note || undefined }));
                showToast(note ? 'Clip-Notiz gespeichert.' : 'Clip-Notiz entfernt.');
              }}
              onChangeFolder={(folderId) => {
                if (!activeDoc) return;
                const folder = folders.find((f) => f.id === folderId);
                persistDocUpdate(activeDoc.id, (d) => {
                  const filename = d.path.split('/').pop() ?? `${d.title}.txt`;
                  return {
                    ...d,
                    folderId,
                    path: folder ? `${folder.path}/${filename}` : d.path,
                  };
                });
                if (folder) showToast(`In Sammlung „${folder.name}“ verschoben.`);
              }}
              onCreateClipFromSelection={handleCreateClipFromSelection}
              onToggleBookmark={(lineNo) => {
                if (!activeDoc) return;
                persistDocUpdate(activeDoc.id, (d) => {
                  const exists = d.bookmarks.includes(lineNo);
                  const next = exists
                    ? d.bookmarks.filter((l) => l !== lineNo)
                    : [...d.bookmarks, lineNo].sort((a, b) => a - b);
                  return { ...d, bookmarks: next };
                });
              }}
              onTogglePinActive={() => {
                if (!activeDoc) return;
                persistDocUpdate(activeDoc.id, (d) => ({ ...d, pinned: !d.pinned }));
              }}
              onDuplicateActive={handleDuplicateActiveDoc}
              copyQueueCount={copyQueue.length}
              isDocInCopyQueue={Boolean(activeDoc && copyQueue.some((q) => q.docId === activeDoc.id))}
              onAddDocToCopyQueue={() => {
                if (activeDoc) handleAddToCopyQueue([activeDoc.id]);
              }}
              onAppendCopyToClipboard={handleAppendCopyText}
              onSaveToLibrary={handleSaveActiveToLibrary}
              viewMode={viewMode}
              onChangeViewMode={setViewMode}
              isDark={isDark}
              customTagRules={customTagRules}
              onUpdateTagRule={(rule) =>
                setCustomTagRules((prev) => ({ ...prev, [rule.tagName]: rule }))
              }
              onResetTagRule={(tagName) =>
                setCustomTagRules((prev) => {
                  const next = { ...prev };
                  delete next[tagName];
                  return next;
                })
              }
              onCopyToClipboard={handleCopyText}
              onRedactCurrentDoc={handleRedactCurrentDoc}
              onOpenDiffWithSecondary={() => {
                if (!activeDoc || !secondaryDoc) return;
                setDiffModalState({
                  open: true,
                  title: `Vergleich: ${activeDoc.title} ↔ ${secondaryDoc.title}`,
                  subtitle: 'Zeilenbasierter Myers-Diff zwischen aktivem Eintrag und Vergleich (B).',
                  reasons: [],
                  oldText: secondaryDoc.content,
                  newText: draftContent,
                });
              }}
              onOpenInspectorTab={(tab) => {
                setInspectorTab(tab);
                setInspectorOpen(true);
              }}
              onOpenWikiLink={handleOpenWikiLink}
              jumpLineRequest={jumpLineRequest}
              openFindNonce={openFindNonce}
              focusEditorNonce={focusEditorNonce}
              activeDocIndex={activeDocIndex}
              totalVisibleDocs={visibleDocuments.length}
              onStepDocument={(dir) => handleStepDocument(dir)}
              editorSplitRatio={paneLayout.editorSplitRatio}
              onResizeEditorSplit={(nextRatio) =>
                setPaneLayout((prev) => clampPaneLayout({ ...prev, editorSplitRatio: nextRatio }))
              }
              onResetEditorSplit={() =>
                setPaneLayout((prev) => ({
                  ...prev,
                  editorSplitRatio: DEFAULT_PANE_LAYOUT.editorSplitRatio,
                }))
              }
              comparePaneRatio={paneLayout.comparePaneRatio}
              onResizeComparePane={(nextRatio) =>
                setPaneLayout((prev) => clampPaneLayout({ ...prev, comparePaneRatio: nextRatio }))
              }
              onResetComparePane={() =>
                setPaneLayout((prev) => ({
                  ...prev,
                  comparePaneRatio: DEFAULT_PANE_LAYOUT.comparePaneRatio,
                }))
              }
            />
            </div>

            {/* RIGHT PANEL A: Dedicated Obsidian Knowledge Inspector (ONLY in Dokumente view) */}
            {activeSection === 'documents' && obsidianPanelOpen && (
              <>
                <div
                  className="fixed inset-0 top-9 z-30 bg-black/30 lg:hidden"
                  onClick={() => setObsidianPanelOpen(false)}
                  aria-hidden="true"
                />
                <div className="hidden lg:flex">
                  <ResizeHandle
                    orientation="vertical"
                    handleId="inspector"
                    label="Breite des Wissens-Panels anpassen (Doppelklick: Standard)"
                    tone="zone-a"
                    onResizeDelta={(delta) => handleResizeInspector(-delta)}
                    onReset={() =>
                      setPaneLayout((prev) => ({
                        ...prev,
                        inspectorWidth: DEFAULT_PANE_LAYOUT.inspectorWidth,
                      }))
                    }
                  />
                </div>
                <div
                  data-pane="inspector"
                  className="fixed inset-y-9 right-0 z-40 flex w-[304px] shrink-0 lg:static lg:inset-auto lg:z-10 lg:w-[var(--inspector-w)]"
                >
                  <ObsidianKnowledgePanel
                    doc={activeDoc}
                    draftContent={draftContent}
                    allDocs={clipboardDocs}
                    folders={folders}
                    onSelectDoc={selectDocument}
                    onOpenWikiLink={handleOpenWikiLink}
                    onInsertWikiLink={handleInsertWikiLink}
                    onAddFrontmatterProperty={handleAddFrontmatterProperty}
                    onJumpToLine={(line) => setJumpLineRequest({ line, nonce: Date.now() })}
                  />
                </div>
              </>
            )}

            {/* RIGHT PANEL B: Collapsible Utility Inspector (ONLY in Zwischenablage & LLM/Coding) */}
            {activeSection !== 'documents' && inspectorOpen && (
              <>
                <div
                  className="fixed inset-0 top-9 z-30 bg-black/30 2xl:hidden"
                  onClick={() => setInspectorOpen(false)}
                  aria-hidden="true"
                />
                <div className="hidden 2xl:flex">
                  <ResizeHandle
                    orientation="vertical"
                    handleId="inspector"
                    label="Breite des Werkzeug-Panels anpassen (Doppelklick: Standard)"
                    tone={activeZone === 'governance' ? 'zone-b' : 'zone-a'}
                    onResizeDelta={(delta) => handleResizeInspector(-delta)}
                    onReset={() =>
                      setPaneLayout((prev) => ({
                        ...prev,
                        inspectorWidth: DEFAULT_PANE_LAYOUT.inspectorWidth,
                      }))
                    }
                  />
                </div>
                <div
                  data-pane="inspector"
                  className="fixed inset-y-9 right-0 z-40 flex w-[304px] shrink-0 2xl:static 2xl:inset-auto 2xl:z-10 2xl:w-[var(--inspector-w)]"
                >
                  <InspectorPanel
                    doc={activeDoc}
                    draftContent={draftContent}
                    settings={settings}
                    activeTab={inspectorTab}
                    guidedMode={guidedMode}
                    onSelectTab={setInspectorTab}
                    onApplyDocumentPatch={(nextContent, desc) => {
                      handleDraftChange(nextContent);
                      showToast(desc);
                    }}
                    onRedactSecrets={handleRedactCurrentDoc}
                    snippets={snippets}
                    onInsertSnippet={(expanded) => {
                      if (!activeDoc) return;
                      const next = draftContent
                        ? `${draftContent.trimEnd()}\n\n${expanded}`
                        : expanded;
                      handleDraftChange(next);
                      showToast('Textbaustein eingefügt.');
                    }}
                    onAddSnippet={(snip) => {
                      const created: SnippetDefinition = {
                        ...snip,
                        id: `snip-${Date.now()}` as SnippetId,
                      };
                      setSnippets((prev) => [created, ...prev]);
                      showToast(`Baustein „${snip.title}“ gespeichert.`);
                    }}
                    clipboardRules={clipboardRules}
                    onToggleRule={(id: RuleId) =>
                      setClipboardRules((prev) =>
                        prev.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)),
                      )
                    }
                    onCopyText={handleCopyText}
                    onCreateConvertedDoc={(title, format: DocumentFormat, content) => {
                      const agentCheck = detectAgentConfig(title, content);
                      const zone: WorkspaceZone =
                        agentCheck.kind !== 'none' && settings.enableLlmCodingModule
                          ? 'governance'
                          : activeZone;
                      const id = `doc-${Date.now()}` as DocId;
                      const now = new Date().toISOString();
                      const doc: DocumentRecord = {
                        id,
                        title,
                        path:
                          zone === 'governance'
                            ? `~/Projects/contextdeck-app/${title}`
                            : `Zwischenablage/${title}`,
                        folderId: (zone === 'governance'
                          ? 'folder-gov-mcp'
                          : 'folder-snippets') as FolderId,
                        zone,
                        format,
                        agentKind: agentCheck.kind,
                        targetAgents: agentCheck.targetAgents,
                        content,
                        tags: ['konvertiert'],
                        pinned: false,
                        bookmarks: [],
                        createdAt: now,
                        updatedAt: now,
                      };
                      setDocuments((prev) => [doc, ...prev]);
                      setActiveSection(zone === 'governance' ? 'llm-coding' : 'clipboard');
                      setActiveDocId(id);
                      setDraftContent(content);
                      showToast(`Datei „${title}“ angelegt.`);
                    }}
                    onOpenLibrary={() => setActiveSection('library')}
                  />
                </div>
              </>
            )}
          </>
        )}
      </div>

      {/* Overlays & Modals */}
      <CommandPaletteModal
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        documents={settings.enableLlmCodingModule ? [...clipboardDocs, ...filteredGovDocs] : clipboardDocs}
        activeDoc={activeDoc}
        commands={paletteCommands}
        onSelectDoc={selectDocument}
        onJumpToLine={(line) => setJumpLineRequest({ line, nonce: Date.now() })}
      />

      <KeyboardShortcutsModal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />

      <PromptPackerDrawer
        open={packerOpen}
        onClose={() => setPackerOpen(false)}
        documents={settings.enableLlmCodingModule ? [...clipboardDocs, ...filteredGovDocs] : clipboardDocs}
        initialSelectedIds={Array.from(selectedIds)}
        onCopyResult={handleCopyText}
      />

      <DiffConfirmModal
        open={diffModalState.open}
        title={diffModalState.title}
        subtitle={diffModalState.subtitle}
        reasons={diffModalState.reasons}
        oldText={diffModalState.oldText}
        newText={diffModalState.newText}
        onCancel={() => setDiffModalState((s) => ({ ...s, open: false }))}
        onConfirm={diffModalState.onConfirm}
      />

      <MergeDocsModal
        open={mergeOpen}
        docs={selectedDocObjects}
        onClose={() => setMergeOpen(false)}
        onConfirmMerge={(title, format, content) => {
          const id = `doc-${Date.now()}` as DocId;
          const now = new Date().toISOString();
          const newDoc: DocumentRecord = {
            id,
            title,
            path: `Zwischenablage/${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}${FORMAT_META[format].extension}`,
            folderId: 'folder-inbox' as FolderId,
            zone: 'workspace',
            format,
            agentKind: 'none',
            targetAgents: [],
            content,
            tags: ['merge'],
            pinned: false,
            bookmarks: [],
            createdAt: now,
            updatedAt: now,
          };
          setDocuments((prev) => [newDoc, ...prev]);
          setActiveSection('clipboard');
          setActiveDocId(id);
          setDraftContent(content);
          setSelectedIds(new Set());
          showToast(`Zusammenführung „${title}“ erstellt.`);
        }}
      />

      {/* Clipboard Capture Paste Modal */}
      {captureDialogOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          onClick={() => setCaptureDialogOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Inhalt aus Zwischenablage erfassen"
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
              className="flex items-center justify-between border-b px-4 py-3"
              style={{ borderColor: 'var(--border-hairline)' }}
            >
              <div className="flex items-center gap-2">
                <ClipboardPaste className="h-4 w-4" style={{ color: 'var(--zone-a-accent-strong)' }} />
                <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                  Zwischenablage erfassen &amp; Format erkennen
                </h2>
              </div>
              <StudioTooltip title="Dialog schließen" shortcut="Esc">
                <button
                  type="button"
                  onClick={() => setCaptureDialogOpen(false)}
                  aria-label="Schließen"
                  className="rounded p-1 hover:bg-[var(--bg-surface-muted)]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="h-4 w-4" />
                </button>
              </StudioTooltip>
            </div>

            <div className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <label className="flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
                  <span>Quelle:</span>
                  <input
                    type="text"
                    value={captureSourceApp}
                    onChange={(e) => setCaptureSourceApp(e.target.value)}
                    className="rounded-md border px-2 py-1 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </label>
                {captureText.trim() && settings.autoDetectFormat && (
                  <span className="font-mono text-[11px]" style={{ color: 'var(--zone-a-accent-strong)' }}>
                    Erkannt: {FORMAT_META[detectDocumentFormat(captureText).format].label}
                  </span>
                )}
              </div>

              <textarea
                rows={8}
                autoFocus
                value={captureText}
                onChange={(e) => setCaptureText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setCaptureDialogOpen(false);
                  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && captureText.trim()) {
                    e.preventDefault();
                    ingestClipboardText(captureText, captureSourceApp);
                    setCaptureDialogOpen(false);
                    setCaptureText('');
                  }
                }}
                placeholder="Text, JSON, YAML, TOML, Markdown, XML-Prompts oder Agenten-Configs hier einfügen (Strg+V)..."
                className="w-full rounded-md border p-3 font-mono text-xs leading-relaxed outline-none"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-primary)',
                }}
              />

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Strg+Enter übernimmt sofort
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setCaptureDialogOpen(false)}
                    className="rounded-md border px-3 py-1.5 text-xs font-medium"
                    style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-secondary)' }}
                  >
                    Abbrechen
                  </button>
                  <StudioTooltip
                    title="Übernehmen & analysieren"
                    hint="Erkennt Format, scannt nach Secrets und speichert als neuen Clip"
                    shortcut="Strg+Enter"
                    disabled={!captureText.trim()}
                    disabledHint="Bitte zuerst Text in das Feld einfügen"
                  >
                    <button
                      type="button"
                      disabled={!captureText.trim()}
                      onClick={() => {
                        ingestClipboardText(captureText, captureSourceApp);
                        setCaptureDialogOpen(false);
                        setCaptureText('');
                      }}
                      className="rounded-md px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                      style={{ backgroundColor: 'var(--zone-a-accent)' }}
                    >
                      Übernehmen &amp; analysieren
                    </button>
                  </StudioTooltip>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Quiet Ephemeral Toast with Optional Undo Action */}
      {toastState && (
        <div
          role="status"
          aria-live="polite"
          className="studio-popover fixed bottom-5 right-5 z-50 flex items-center gap-3 rounded-lg border px-3.5 py-2 text-xs font-medium"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            color: 'var(--text-primary)',
          }}
        >
          <span>{toastState.msg}</span>
          {toastState.onAction && toastState.actionLabel && (
            <button
              type="button"
              onClick={toastState.onAction}
              className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold transition-colors hover:opacity-90"
              style={{
                backgroundColor: 'var(--zone-a-tint)',
                borderColor: 'var(--zone-a-accent)',
                color: 'var(--zone-a-accent-strong)',
              }}
            >
              <Undo2 className="h-3 w-3" />
              <span>{toastState.actionLabel}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
