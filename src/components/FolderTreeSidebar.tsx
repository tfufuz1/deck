/**
 * @fileoverview Permanent Dolphin (KDE) / VS Code-Style Hierarchical Folder & File Tree Sidebar.
 *
 * Designed to stay permanently active on the left side of the Studio Suite:
 * - Supports 2 unmistakable workspace modes:
 *   1. `collections` (Zwischenablage & LLM/Coding): Hierarchical folder/collection tree with
 *      recursive counts, Smart Filters (Alle, Angeheftet, Secrets), and 1-click / drag-and-drop
 *      grouping of selected clipboard entries into any folder.
 *   2. `obsidian-files` (Dokumente): Full Obsidian/VS Code file tree where folders expand to show
 *      nested subfolders AND individual documents directly, plus a clickable Vault Tag-Index.
 * - Full Dolphin / VS Code Tree Operations:
 *   - Expand All / Collapse All
 *   - Sort Tree (Standard, Name A–Z, Name Z–A, Meiste Einträge)
 *   - Create Root Folder or Nested Subfolder inline
 *   - Inline Rename Folder (Enter / Esc)
 *   - Delete Folder (safely re-homes documents back to Inbox with Undo)
 *
 * @module components/FolderTreeSidebar
 */

import {
  ArrowUpDown,
  BookMarked,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardList,
  Copy,
  Cpu,
  FilePlus2,
  FileText,
  Folder,
  FolderGit2,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderSync,
  GripVertical,
  HardDrive,
  Hash,
  History,
  Layers,
  Pencil,
  Pin,
  Settings,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { type DragEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { scanForSecrets } from '../core/aiAnalyzers.ts';
import type { DocumentTemplate } from '../core/seedData.ts';
import {
  buildFolderTree,
  computeVaultTagIndex,
  type FolderDropPlacement,
  formatExtensionsSummary,
  type FolderTreeItem,
  isValidParentMove,
  resolveMountedPathDocuments,
} from '../core/suiteHierarchy.ts';
import type {
  DocId,
  DocumentRecord,
  FolderId,
  FolderNode,
  FolderTreeSortMode,
  LeftSidebarTab,
  MountedPathConfig,
  SnippetDefinition,
  SnippetId,
  WorkspaceSettings,
  WorkspaceZone,
} from '../core/types.ts';
import type { SmartFilterId } from './ExplorerPane.tsx';
import { LeftLibraryPanel } from './LeftLibraryPanel.tsx';
import { ResizeHandle } from './ResizeHandle.tsx';
import { FormatGlyphSvg, StudioTooltip } from './StudioPrimitives.tsx';

export type FolderTreeMode = 'collections' | 'obsidian-files';

interface FolderTreeSidebarProps {
  /** Active icon tab in the permanent left sidebar */
  activeLeftTab: LeftSidebarTab;
  onSelectLeftTab: (tab: LeftSidebarTab) => void;
  clipboardCount: number;
  documentsCount: number;
  libraryCount: number;
  governanceCount: number;
  governanceIssueCount: number;

  mode: FolderTreeMode;
  activeZone: WorkspaceZone;
  settings: WorkspaceSettings;
  folders: FolderNode[];
  allZoneDocs: DocumentRecord[];
  selectedFolderId: FolderId | SmartFilterId;
  onSelectFolder: (id: FolderId | SmartFilterId) => void;

  /** Mounted Path selection & actions (bottom section of Zwischenablage + Dokumente) */
  selectedMountedPathId: string | null;
  onSelectMountedPath: (mountId: string | null) => void;
  onQuickCopyDoc?: (doc: DocumentRecord) => void;
  onOpenMountedPathsSettings?: () => void;
  onImportMountedDirectory?: (files: FileList, existingMount?: MountedPathConfig) => void;

  /** Used in `obsidian-files` mode & mounted paths to highlight & open documents directly from the tree. */
  activeDocId?: DocId | null;
  onSelectDoc?: (id: DocId) => void;
  /** Used in `obsidian-files` mode to create a new Markdown document directly inside a folder. */
  onCreateNoteInFolder?: (folderId: FolderId) => void;
  /** Active tag filter for Obsidian Vault Tag-Index. */
  activeTagFilter?: string | null;
  onToggleTagFilter?: (tag: string) => void;
  /** Folder management CRUD */
  onCreateFolder: (name: string, parentId: FolderId | null) => void;
  onRenameFolder: (id: FolderId, newName: string) => void;
  onDeleteFolder: (id: FolderId) => void;
  /** Grouping & Drag-and-Drop */
  selectedDocCount?: number;
  onMoveSelectedToFolder?: (folderId: FolderId) => void;
  onDropDocOnFolder?: (docIds: DocId[], folderId: FolderId) => void;
  onDropFolder?: (
    sourceFolderId: FolderId,
    targetFolderId: FolderId | null,
    placement: FolderDropPlacement,
  ) => void;
  onDropDocOnPinned?: (docIds: DocId[]) => void;
  onDropDocOnTag?: (docIds: DocId[], tag: string) => void;

  /** Embedded Left Library Panel props */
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

  /** Optional dynamic height and resize callbacks for the bottom Mounted Paths dock */
  mountedPathsHeight?: number;
  onResizeMountedPaths?: (deltaPx: number) => void;
  onResetMountedPathsHeight?: () => void;

  /** Optional mobile drawer close callback */
  onCloseMobile?: () => void;
}

const SORT_LABELS: Record<FolderTreeSortMode, string> = {
  default: 'Standard',
  'name-asc': 'Name A–Z',
  'name-desc': 'Name Z–A',
  'count-desc': 'Meiste Einträge',
};

const SORT_ORDER: FolderTreeSortMode[] = ['default', 'name-asc', 'name-desc', 'count-desc'];

function getFolderGlyph(folder: FolderNode, isExpanded: boolean) {
  if (folder.kind === 'clipboard') return <History className="h-3.5 w-3.5 shrink-0" />;
  if (folder.kind === 'mounted') return <FolderGit2 className="h-3.5 w-3.5 shrink-0" />;
  if (folder.kind === 'governance') {
    if (folder.id.includes('mcp')) return <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />;
    return <ShieldCheck className="h-3.5 w-3.5 shrink-0" />;
  }
  if (folder.id.includes('snippet') || folder.name.toLowerCase().includes('vorlag')) {
    return <BookMarked className="h-3.5 w-3.5 shrink-0" />;
  }
  if (folder.id.includes('prompt') && folder.parentId === null) {
    return <Sparkles className="h-3.5 w-3.5 shrink-0" />;
  }
  return isExpanded ? (
    <FolderOpen className="h-3.5 w-3.5 shrink-0" />
  ) : (
    <Folder className="h-3.5 w-3.5 shrink-0" />
  );
}

export function FolderTreeSidebar({
  activeLeftTab,
  onSelectLeftTab,
  clipboardCount,
  documentsCount,
  libraryCount,
  governanceCount,
  governanceIssueCount,
  mode,
  activeZone,
  settings,
  folders,
  allZoneDocs,
  selectedFolderId,
  onSelectFolder,
  selectedMountedPathId,
  onSelectMountedPath,
  onQuickCopyDoc,
  onOpenMountedPathsSettings,
  onImportMountedDirectory,
  activeDocId = null,
  onSelectDoc,
  onCreateNoteInFolder,
  activeTagFilter = null,
  onToggleTagFilter,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  selectedDocCount = 0,
  onMoveSelectedToFolder,
  onDropDocOnFolder,
  onDropFolder,
  onDropDocOnPinned,
  onDropDocOnTag,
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
  mountedPathsHeight = 184,
  onResizeMountedPaths,
  onResetMountedPathsHeight,
  onCloseMobile,
}: FolderTreeSidebarProps) {
  const isGov = activeLeftTab === 'llm-coding' || activeZone === 'governance';
  const isObsidian = activeLeftTab === 'documents' || mode === 'obsidian-files';
  const isLibraryTab = activeLeftTab === 'library';
  const isClipboardTab = activeLeftTab === 'clipboard';

  const mountedPaths = settings.mountedPaths ?? [];
  const showBottomMounts = isClipboardTab && settings.showMountedPathsInClipboard;
  const clipboardBottomMounts = useMemo(
    () => mountedPaths.filter((m) => m.enabled && m.showInClipboardBottom),
    [mountedPaths],
  );
  const documentMounts = useMemo(
    () => mountedPaths.filter((m) => m.enabled && m.showInDocuments),
    [mountedPaths],
  );

  // Exclude kind === 'mounted' from upper Collections tree when dedicated bottom Mounted Paths section is active
  const zoneFolders = useMemo(
    () =>
      folders.filter((f) => {
        if (f.zone !== activeZone) return false;
        if (showBottomMounts && f.kind === 'mounted') return false;
        return true;
      }),
    [folders, activeZone, showBottomMounts],
  );

  const [sortMode, setSortMode] = useState<FolderTreeSortMode>('default');
  const [expandedIds, setExpandedIds] = useState<Set<FolderId>>(
    () => new Set(folders.map((f) => f.id)),
  );
  const [tagsOpen, setTagsOpen] = useState(true);
  const [mountedSectionOpen, setMountedSectionOpen] = useState(true);
  const [expandedMountIds, setExpandedMountIds] = useState<Set<string>>(
    () => new Set(mountedPaths.slice(0, 1).map((m) => m.id)),
  );
  const dirInputRef = useRef<HTMLInputElement | null>(null);
  const [syncTargetMount, setSyncTargetMount] = useState<MountedPathConfig | undefined>(undefined);

  // Inline create state (root or nested subfolder)
  const [creatingParentId, setCreatingParentId] = useState<FolderId | 'root' | null>(null);
  const [newFolderName, setNewFolderName] = useState('');

  // Inline rename state
  const [renamingId, setRenamingId] = useState<FolderId | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  // Full Sidebar Drag-and-Drop State (Folders + Docs + Smart Targets)
  const [draggingItem, setDraggingItem] = useState<
    { kind: 'folder'; id: FolderId } | { kind: 'doc'; id: DocId } | null
  >(null);
  const [dropTarget, setDropTarget] = useState<{
    folderId: FolderId;
    placement: FolderDropPlacement;
  } | null>(null);
  const [dragOverRoot, setDragOverRoot] = useState(false);
  const [dragOverPinned, setDragOverPinned] = useState(false);
  const [dragOverTag, setDragOverTag] = useState<string | null>(null);
  const hoverExpandTimerRef = useRef<number | null>(null);

  const clearDragState = () => {
    setDraggingItem(null);
    setDropTarget(null);
    setDragOverRoot(false);
    setDragOverPinned(false);
    setDragOverTag(null);
    if (hoverExpandTimerRef.current !== null) {
      window.clearTimeout(hoverExpandTimerRef.current);
      hoverExpandTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      if (hoverExpandTimerRef.current !== null) {
        window.clearTimeout(hoverExpandTimerRef.current);
      }
    };
  }, []);

  // Auto-expand newly added folders so children appear immediately
  useEffect(() => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      for (const f of zoneFolders) {
        if (f.parentId && !next.has(f.parentId)) {
          next.add(f.parentId);
        }
      }
      return next;
    });
  }, [zoneFolders.length]);

  const tree = useMemo(
    () => buildFolderTree(zoneFolders, allZoneDocs, sortMode),
    [zoneFolders, allZoneDocs, sortMode],
  );

  const docsByFolder = useMemo(() => {
    const map = new Map<FolderId, DocumentRecord[]>();
    for (const d of allZoneDocs) {
      const list = map.get(d.folderId) ?? [];
      list.push(d);
      map.set(d.folderId, list);
    }
    for (const [, list] of map) {
      list.sort((a, b) => {
        if (sortMode === 'name-desc') return b.title.localeCompare(a.title, 'de');
        if (sortMode === 'name-asc') return a.title.localeCompare(b.title, 'de');
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
    }
    return map;
  }, [allZoneDocs, sortMode]);

  const tagIndex = useMemo(
    () => (isObsidian ? computeVaultTagIndex(allZoneDocs) : []),
    [isObsidian, allZoneDocs],
  );

  const pinnedCount = useMemo(
    () => allZoneDocs.filter((d) => d.pinned).length,
    [allZoneDocs],
  );

  const secretCount = useMemo(
    () =>
      settings.enableSecretScanner
        ? allZoneDocs.filter((d) => scanForSecrets(d.content).length > 0).length
        : 0,
    [allZoneDocs, settings.enableSecretScanner],
  );

  const accentBg = isGov ? 'var(--zone-b-tint)' : 'var(--zone-a-tint)';
  const accentColor = isGov ? 'var(--zone-b-accent-strong)' : 'var(--zone-a-accent-strong)';
  const accentBorder = isGov ? 'var(--zone-b-accent)' : 'var(--zone-a-accent)';

  const toggleExpanded = (id: FolderId) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const expandAll = () => {
    setExpandedIds(new Set(zoneFolders.map((f) => f.id)));
  };

  const collapseAll = () => {
    setExpandedIds(new Set());
  };

  const cycleSort = () => {
    const idx = SORT_ORDER.indexOf(sortMode);
    setSortMode(SORT_ORDER[(idx + 1) % SORT_ORDER.length]);
  };

  const startCreateFolder = (parent: FolderId | 'root') => {
    setRenamingId(null);
    setCreatingParentId(parent);
    setNewFolderName('');
    if (parent !== 'root') {
      setExpandedIds((prev) => new Set(prev).add(parent));
    }
  };

  const confirmCreateFolder = () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    onCreateFolder(trimmed, creatingParentId === 'root' ? null : creatingParentId);
    setCreatingParentId(null);
    setNewFolderName('');
  };

  const startRename = (folder: FolderNode) => {
    setCreatingParentId(null);
    setRenamingId(folder.id);
    setRenameDraft(folder.name);
  };

  const confirmRename = () => {
    if (!renamingId) return;
    const trimmed = renameDraft.trim();
    if (trimmed) {
      onRenameFolder(renamingId, trimmed);
    }
    setRenamingId(null);
    setRenameDraft('');
  };

  const extractDraggedDocIds = (e: DragEvent): DocId[] => {
    const multiRaw = e.dataTransfer.getData('text/contextdeck-doc-ids');
    if (multiRaw) {
      try {
        const parsed = JSON.parse(multiRaw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed as DocId[];
      } catch {
        // Fallback to single doc id
      }
    }
    const single = e.dataTransfer.getData('text/contextdeck-doc-id') as DocId;
    return single ? [single] : [];
  };

  const isFolderDragEvent = (e: DragEvent): boolean => {
    if (draggingItem?.kind === 'folder') return true;
    return Array.from(e.dataTransfer.types ?? []).includes('text/contextdeck-folder-id');
  };

  const scheduleAutoExpand = (folderId: FolderId) => {
    if (expandedIds.has(folderId)) return;
    if (hoverExpandTimerRef.current !== null) {
      window.clearTimeout(hoverExpandTimerRef.current);
    }
    hoverExpandTimerRef.current = window.setTimeout(() => {
      setExpandedIds((prev) => new Set(prev).add(folderId));
      hoverExpandTimerRef.current = null;
    }, 520);
  };

  const handleFolderDragStart = (e: DragEvent, folder: FolderNode) => {
    if (folder.kind === 'clipboard' || renamingId === folder.id) {
      e.preventDefault();
      return;
    }
    e.stopPropagation();
    e.dataTransfer.setData('text/contextdeck-folder-id', folder.id);
    e.dataTransfer.effectAllowed = 'move';
    setDraggingItem({ kind: 'folder', id: folder.id });
  };

  const handleDocDragStart = (e: DragEvent, doc: DocumentRecord) => {
    e.stopPropagation();
    e.dataTransfer.setData('text/contextdeck-doc-id', doc.id);
    e.dataTransfer.effectAllowed = 'move';
    setDraggingItem({ kind: 'doc', id: doc.id });
  };

  const handleFolderDragOver = (e: DragEvent, targetFolder: FolderNode) => {
    const draggingFolder = isFolderDragEvent(e);
    if (draggingFolder && !onDropFolder) return;
    if (!draggingFolder && !onDropDocOnFolder) return;

    if (draggingFolder) {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const relY = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
      let placement: FolderDropPlacement = 'inside';
      if (relY < 0.25 && targetFolder.kind !== 'clipboard') {
        placement = 'before';
      } else if (relY > 0.75) {
        placement = 'after';
      }

      const sourceId = draggingItem?.kind === 'folder' ? draggingItem.id : null;
      if (sourceId) {
        const candidateParent = placement === 'inside' ? targetFolder.id : targetFolder.parentId;
        if (sourceId === targetFolder.id || !isValidParentMove(folders, sourceId, candidateParent)) {
          e.dataTransfer.dropEffect = 'none';
          setDropTarget(null);
          return;
        }
      }

      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      if (
        !dropTarget ||
        dropTarget.folderId !== targetFolder.id ||
        dropTarget.placement !== placement
      ) {
        setDropTarget({ folderId: targetFolder.id, placement });
      }
      if (placement === 'inside') {
        scheduleAutoExpand(targetFolder.id);
      }
      return;
    }

    // Dragging document(s) onto a folder
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (!dropTarget || dropTarget.folderId !== targetFolder.id || dropTarget.placement !== 'inside') {
      setDropTarget({ folderId: targetFolder.id, placement: 'inside' });
    }
    scheduleAutoExpand(targetFolder.id);
  };

  const handleFolderDrop = (e: DragEvent, targetFolder: FolderNode) => {
    e.preventDefault();
    e.stopPropagation();
    const currentPlacement =
      dropTarget && dropTarget.folderId === targetFolder.id ? dropTarget.placement : 'inside';
    const draggedFolderId = e.dataTransfer.getData('text/contextdeck-folder-id') as FolderId;
    const draggedDocIds = extractDraggedDocIds(e);
    clearDragState();

    if (draggedFolderId && onDropFolder) {
      onDropFolder(draggedFolderId, targetFolder.id, currentPlacement);
      if (currentPlacement === 'inside') {
        setExpandedIds((prev) => new Set(prev).add(targetFolder.id));
      }
      return;
    }
    if (draggedDocIds.length > 0 && onDropDocOnFolder) {
      onDropDocOnFolder(draggedDocIds, targetFolder.id);
      setExpandedIds((prev) => new Set(prev).add(targetFolder.id));
    }
  };

  const handleRootDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const draggedFolderId = e.dataTransfer.getData('text/contextdeck-folder-id') as FolderId;
    clearDragState();
    if (draggedFolderId && onDropFolder) {
      onDropFolder(draggedFolderId, null, 'inside');
    }
  };

  const renderInlineCreator = (depth: number) => (
    <div
      className="my-1 flex items-center gap-1 pr-2"
      style={{ paddingLeft: `${depth * 14 + 12}px` }}
    >
      <FolderPlus className="h-3.5 w-3.5 shrink-0" style={{ color: accentColor }} />
      <input
        type="text"
        value={newFolderName}
        onChange={(e) => setNewFolderName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') confirmCreateFolder();
          if (e.key === 'Escape') {
            setCreatingParentId(null);
            setNewFolderName('');
          }
        }}
        placeholder={creatingParentId === 'root' ? 'Neuer Ordner...' : 'Unterordner...'}
        aria-label="Name des neuen Ordners"
        autoFocus
        className="h-6 min-w-0 flex-1 rounded border px-1.5 text-[11.5px] outline-none"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: accentBorder,
          color: 'var(--text-primary)',
        }}
      />
      <StudioTooltip title="Ordner anlegen" shortcut="Enter" side="right">
        <button
          type="button"
          onClick={confirmCreateFolder}
          disabled={!newFolderName.trim()}
          aria-label="Ordner speichern"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-white disabled:opacity-40"
          style={{ backgroundColor: accentBorder }}
        >
          <Check className="h-3 w-3" />
        </button>
      </StudioTooltip>
      <StudioTooltip title="Abbrechen" shortcut="Esc" side="right">
        <button
          type="button"
          onClick={() => {
            setCreatingParentId(null);
            setNewFolderName('');
          }}
          aria-label="Ordner-Erstellung abbrechen"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-[var(--bg-surface-hover)]"
          style={{ color: 'var(--text-muted)' }}
        >
          <X className="h-3 w-3" />
        </button>
      </StudioTooltip>
    </div>
  );

  const renderTreeNode = (item: FolderTreeItem) => {
    const { folder, depth, totalDocCount, children } = item;
    const folderDocs = isObsidian ? docsByFolder.get(folder.id) ?? [] : [];
    const hasExpandable = children.length > 0 || (isObsidian && folderDocs.length > 0);
    const isExpanded = expandedIds.has(folder.id);
    const isSelected = selectedFolderId === folder.id;
    const isDropInside = dropTarget?.folderId === folder.id && dropTarget.placement === 'inside';
    const isDropBefore = dropTarget?.folderId === folder.id && dropTarget.placement === 'before';
    const isDropAfter = dropTarget?.folderId === folder.id && dropTarget.placement === 'after';
    const isBeingDragged = draggingItem?.kind === 'folder' && draggingItem.id === folder.id;
    const isPrimaryInbox = folder.kind === 'clipboard';
    const isRenaming = renamingId === folder.id;

    return (
      <div
        key={folder.id}
        role="treeitem"
        data-folder-id={folder.id}
        aria-expanded={hasExpandable ? isExpanded : undefined}
      >
        <div
          draggable={!isPrimaryInbox && !isRenaming}
          onDragStart={(e) => handleFolderDragStart(e, folder)}
          onDragEnd={clearDragState}
          onDragOver={(e) => handleFolderDragOver(e, folder)}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDropTarget((cur) => (cur?.folderId === folder.id ? null : cur));
            }
          }}
          onDrop={(e) => handleFolderDrop(e, folder)}
          className={`group relative flex h-7 items-center gap-1 rounded-md pr-1.5 transition-all ${
            isBeingDragged ? 'opacity-40' : ''
          }`}
          style={{
            paddingLeft: `${depth * 14 + 6}px`,
            backgroundColor: isDropInside
              ? accentBg
              : isSelected
                ? accentBg
                : 'transparent',
            boxShadow: isDropInside ? `inset 0 0 0 1px ${accentBorder}` : undefined,
          }}
        >
          {/* Crisp Horizontal Reorder Indicator Line (Before / After) */}
          {isDropBefore && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-1.5 right-1.5 top-0 h-0.5 rounded-full"
              style={{ backgroundColor: accentBorder }}
            />
          )}
          {isDropAfter && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 left-1.5 right-1.5 h-0.5 rounded-full"
              style={{ backgroundColor: accentBorder }}
            />
          )}
          {/* VS Code-style vertical indentation guide lines */}
          {depth > 0 &&
            Array.from({ length: depth }).map((_, idx) => (
              <span
                key={idx}
                aria-hidden="true"
                className="pointer-events-none absolute bottom-0 top-0 w-px opacity-50"
                style={{
                  left: `${idx * 14 + 13}px`,
                  backgroundColor: 'var(--border-hairline)',
                }}
              />
            ))}

          {/* Expand / Collapse Chevron */}
          {hasExpandable ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleExpanded(folder.id);
              }}
              aria-label={isExpanded ? `${folder.name} zuklappen` : `${folder.name} aufklappen`}
              className="flex h-5 w-4 shrink-0 items-center justify-center rounded transition-colors hover:bg-black/10 dark:hover:bg-white/10"
              style={{ color: 'var(--text-muted)' }}
            >
              {isExpanded ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
            </button>
          ) : (
            <span className="inline-block h-5 w-4 shrink-0" aria-hidden="true" />
          )}

          {/* Folder Label or Inline Rename Input */}
          {isRenaming ? (
            <div className="flex min-w-0 flex-1 items-center gap-1">
              <input
                type="text"
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') confirmRename();
                  if (e.key === 'Escape') setRenamingId(null);
                }}
                aria-label="Ordner umbenennen"
                autoFocus
                className="h-5 min-w-0 flex-1 rounded border px-1 text-[11.5px] outline-none"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: accentBorder,
                  color: 'var(--text-primary)',
                }}
              />
              <button
                type="button"
                onClick={confirmRename}
                aria-label="Neuen Namen speichern"
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-white"
                style={{ backgroundColor: accentBorder }}
              >
                <Check className="h-3 w-3" />
              </button>
            </div>
          ) : (
            <StudioTooltip
              title={folder.name}
              hint={folder.description ?? `Pfad: ${folder.path}`}
              status={`${totalDocCount} ${totalDocCount === 1 ? 'Eintrag' : 'Einträge'}`}
              side="right"
              className="flex min-w-0 flex-1"
            >
              <button
                type="button"
                onClick={() => {
                  onSelectFolder(folder.id);
                  if (hasExpandable && !isExpanded) {
                    toggleExpanded(folder.id);
                  }
                  onCloseMobile?.();
                }}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[12px] transition-colors"
                style={{
                  color: isSelected ? accentColor : 'var(--text-primary)',
                  fontWeight: isSelected ? 600 : 500,
                }}
              >
                <span style={{ color: isSelected ? accentColor : 'var(--text-muted)' }}>
                  {getFolderGlyph(folder, isExpanded)}
                </span>
                <span className="truncate">{folder.name}</span>
              </button>
            </StudioTooltip>
          )}

          {/* Contextual Actions on Hover/Focus (or 1-Click Bulk Move when clips selected!) */}
          {!isRenaming && (
            <>
              {selectedDocCount > 0 && onMoveSelectedToFolder ? (
                <StudioTooltip
                  title={`Auswahl nach „${folder.name}“ verschieben`}
                  hint={`Gruppiert alle ${selectedDocCount} markierten Einträge sofort in diesen Ordner`}
                  side="right"
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onMoveSelectedToFolder(folder.id);
                    }}
                    aria-label={`${selectedDocCount} markierte Einträge in ${folder.name} verschieben`}
                    className="flex h-5 shrink-0 items-center gap-0.5 rounded px-1.5 text-[10px] font-semibold text-white transition-opacity hover:opacity-95"
                    style={{ backgroundColor: accentBorder }}
                  >
                    <FolderInput className="h-2.5 w-2.5" />
                    <span className="tabular-nums">{selectedDocCount}</span>
                  </button>
                </StudioTooltip>
              ) : (
                <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex group-focus-within:flex">
                  {isObsidian && onCreateNoteInFolder && (
                    <StudioTooltip
                      title="Neue Notiz in diesem Ordner"
                      hint={`Erstellt ein neues Markdown-Dokument in „${folder.name}“`}
                      side="right"
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCreateNoteInFolder(folder.id);
                        }}
                        aria-label={`Neue Notiz in ${folder.name}`}
                        className="flex h-5 w-5 items-center justify-center rounded hover:bg-black/10 dark:hover:bg-white/10"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <FilePlus2 className="h-3 w-3" />
                      </button>
                    </StudioTooltip>
                  )}

                  <StudioTooltip
                    title="Unterordner anlegen"
                    hint={`Neuen Unterordner innerhalb von „${folder.name}“ erstellen`}
                    side="right"
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        startCreateFolder(folder.id);
                      }}
                      aria-label={`Unterordner in ${folder.name} anlegen`}
                      className="flex h-5 w-5 items-center justify-center rounded hover:bg-black/10 dark:hover:bg-white/10"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <FolderPlus className="h-3 w-3" />
                    </button>
                  </StudioTooltip>

                  {!isPrimaryInbox && (
                    <StudioTooltip
                      title="Ordner umbenennen"
                      hint="Direkt im Baum umbenennen (Enter speichert)"
                      side="right"
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          startRename(folder);
                        }}
                        aria-label={`${folder.name} umbenennen`}
                        className="flex h-5 w-5 items-center justify-center rounded hover:bg-black/10 dark:hover:bg-white/10"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                    </StudioTooltip>
                  )}

                  {!isPrimaryInbox && (
                    <StudioTooltip
                      title="Ordner entfernen"
                      hint="Entfernt den Ordner; enthaltene Einträge bleiben sicher in der Zwischenablage erhalten"
                      side="right"
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteFolder(folder.id);
                        }}
                        aria-label={`${folder.name} löschen`}
                        className="flex h-5 w-5 items-center justify-center rounded hover:bg-black/10 dark:hover:bg-white/10"
                        style={{ color: 'var(--status-err)' }}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </StudioTooltip>
                  )}
                </div>
              )}

              {/* Recursive Item Count (hidden on hover when actions show, unless bulk-move active) */}
              {selectedDocCount === 0 && (
                <span
                  className="shrink-0 pr-1 font-mono text-[10px] tabular-nums group-hover:hidden group-focus-within:hidden"
                  style={{ color: isSelected ? accentColor : 'var(--text-muted)' }}
                >
                  {totalDocCount}
                </span>
              )}
            </>
          )}
        </div>

        {/* Inline Subfolder Creator right inside this folder */}
        {creatingParentId === folder.id && renderInlineCreator(depth + 1)}

        {/* Expanded Children: Nested Subfolders + (in Obsidian mode) Nested Files */}
        {isExpanded && (
          <div role="group">
            {children.map((child) => renderTreeNode(child))}

            {isObsidian &&
              folderDocs.map((doc) => {
                const docActive = doc.id === activeDocId;
                const isDocDragging = draggingItem?.kind === 'doc' && draggingItem.id === doc.id;
                return (
                  <button
                    key={doc.id}
                    type="button"
                    draggable
                    data-tree-doc-id={doc.id}
                    onDragStart={(e) => handleDocDragStart(e, doc)}
                    onDragEnd={clearDragState}
                    onClick={() => {
                      onSelectDoc?.(doc.id);
                      onCloseMobile?.();
                    }}
                    className={`group/doc relative flex h-6.5 w-full cursor-grab items-center gap-1.5 rounded-md pr-2 text-left text-[11.5px] transition-colors active:cursor-grabbing hover:bg-[var(--bg-surface-hover)] ${
                      isDocDragging ? 'opacity-40' : ''
                    }`}
                    style={{
                      paddingLeft: `${(depth + 1) * 14 + 16}px`,
                      backgroundColor: docActive ? 'var(--bg-surface-muted)' : 'transparent',
                      color: docActive ? accentColor : 'var(--text-secondary)',
                      fontWeight: docActive ? 600 : 400,
                    }}
                  >
                    {Array.from({ length: depth + 1 }).map((_, idx) => (
                      <span
                        key={idx}
                        aria-hidden="true"
                        className="pointer-events-none absolute bottom-0 top-0 w-px opacity-45"
                        style={{
                          left: `${idx * 14 + 13}px`,
                          backgroundColor: 'var(--border-hairline)',
                        }}
                      />
                    ))}
                    <GripVertical
                      className="h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover/doc:opacity-50"
                      aria-hidden="true"
                    />
                    <FormatGlyphSvg format={doc.format} size={13} />
                    <span className="min-w-0 flex-1 truncate">{doc.title}</span>
                    {doc.pinned && (
                      <Pin
                        className="h-2.5 w-2.5 shrink-0 opacity-75"
                        style={{ color: accentColor }}
                      />
                    )}
                  </button>
                );
              })}
          </div>
        )}
      </div>
    );
  };

  const toggleMountExpanded = (mountId: string) => {
    setExpandedMountIds((prev) => {
      const next = new Set(prev);
      if (next.has(mountId)) next.delete(mountId);
      else next.add(mountId);
      return next;
    });
  };

  const triggerDirectoryPicker = (targetMount?: MountedPathConfig) => {
    setSyncTargetMount(targetMount);
    dirInputRef.current?.click();
  };

  const leftTabs: Array<{
    id: LeftSidebarTab;
    label: string;
    hint: string;
    shortcut: string;
    count: number;
    icon: ReactNode;
    amber?: boolean;
    warn?: boolean;
  }> = [
    {
      id: 'clipboard',
      label: 'Zwischenablage',
      hint: 'Sammlungen, Schnell-Kopieren (#1–#9), Gruppieren & eingebundene Pfade',
      shortcut: 'Alt+Shift+1',
      count: clipboardCount,
      icon: <ClipboardList className="h-4 w-4" />,
    },
    {
      id: 'documents',
      label: 'Dokumente & Vault',
      hint: 'Obsidian-Dateibaum, [[Wiki-Links]], Backlinks, Gliederung & Tags',
      shortcut: 'Alt+Shift+2',
      count: documentsCount,
      icon: <FileText className="h-4 w-4" />,
    },
    {
      id: 'library',
      label: 'Bibliothek',
      hint: 'Textbausteine, Code-Snippets & Vorlagen direkt neben dem Editor',
      shortcut: 'Alt+Shift+3',
      count: libraryCount,
      icon: <BookMarked className="h-4 w-4" />,
    },
    ...(settings.enableLlmCodingModule
      ? [
          {
            id: 'llm-coding' as const,
            label: 'LLM & Coding',
            hint: 'Agenten-Governance, Config-Audit & MCP-Transpiler',
            shortcut: 'Strg+Alt+A',
            count: governanceCount,
            icon: <Cpu className="h-4 w-4" />,
            amber: true,
            warn: governanceIssueCount > 0,
          },
        ]
      : []),
  ];

  return (
    <aside
      aria-label={
        isLibraryTab
          ? 'Bibliothek Seitenleiste'
          : isObsidian
            ? 'Vault-Dateibaum und Ordner'
            : 'Sammlungen und Ordnerbaum'
      }
      className="studio-panel flex h-full w-full shrink-0 flex-col border-r select-none"
      style={{
        backgroundColor: 'var(--bg-canvas)',
        borderColor: isGov ? 'var(--zone-b-border)' : 'var(--border-hairline)',
      }}
    >
      {/* Hidden browser directory picker for mounting local folders (works in iframes too) */}
      <input
        ref={dirInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0 && onImportMountedDirectory) {
            onImportMountedDirectory(e.target.files, syncTargetMount);
          }
          e.target.value = '';
          setSyncTargetMount(undefined);
        }}
      />

      {/* PERMANENT LEFT SIDEBAR ICON TABS (Replaces TopBar module nav tabs) */}
      <div
        role="tablist"
        aria-label="Suite-Hauptbereiche"
        className="grid h-8 shrink-0 border-b"
        style={{
          gridTemplateColumns: `repeat(${leftTabs.length}, minmax(0, 1fr))`,
          backgroundColor: 'var(--bg-surface)',
          borderColor: isGov ? 'var(--zone-b-border)' : 'var(--border-hairline)',
        }}
      >
        {leftTabs.map((tab) => {
          const active = activeLeftTab === tab.id;
          const activeColor = tab.amber ? 'var(--zone-b-accent)' : 'var(--zone-a-accent)';
          const activeTint = tab.amber ? 'var(--zone-b-tint)' : 'var(--zone-a-tint)';
          return (
            <StudioTooltip
              key={tab.id}
              title={tab.label}
              hint={tab.hint}
              shortcut={tab.shortcut}
              status={`${tab.count} Einträge`}
              side="bottom"
              className="flex w-full"
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={tab.label}
                onClick={() => onSelectLeftTab(tab.id)}
                className="relative flex h-full w-full items-center justify-center gap-1 border-b-2 transition-colors hover:bg-[var(--bg-surface-hover)]"
                style={{
                  borderBottomColor: active ? activeColor : 'transparent',
                  backgroundColor: active ? activeTint : 'transparent',
                  color: active ? activeColor : 'var(--text-secondary)',
                }}
              >
                {tab.icon}
                <span className="font-mono text-[10px] font-semibold opacity-80 tabular-nums">
                  {tab.count}
                </span>
                {tab.warn && !active && (
                  <span
                    className="sr-only"
                  >
                    Hinweise vorhanden
                  </span>
                )}
              </button>
            </StudioTooltip>
          );
        })}
      </div>

      {/* BRANCH A: Embedded Library Panel right inside the Permanent Left Sidebar */}
      {isLibraryTab ? (
        <LeftLibraryPanel
          settings={settings}
          snippets={snippets}
          activeDoc={activeDoc}
          activeDraftContent={activeDraftContent}
          libraryFullViewOpen={libraryFullViewOpen}
          onToggleLibraryFullView={onToggleLibraryFullView}
          onAddSnippet={onAddSnippet}
          onUpdateSnippet={onUpdateSnippet}
          onDeleteSnippet={onDeleteSnippet}
          onCopyText={onCopyText}
          onInsertSnippetIntoActive={onInsertSnippetIntoActive}
          onCreateClipFromSnippet={onCreateClipFromSnippet}
          onCreateFromTemplate={onCreateFromTemplate}
          onCloseMobile={onCloseMobile}
        />
      ) : (
        <>
          {/* Dolphin / VS Code Tree Header & Permanent Action Toolbar */}
          <div
            className="flex h-9 shrink-0 items-center justify-between gap-1 border-b px-2.5"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: isGov ? 'var(--zone-b-border)' : 'var(--border-hairline)',
            }}
          >
            <span
              className="truncate text-[11.5px] font-bold tracking-tight"
              style={{ color: 'var(--text-primary)' }}
            >
              {isObsidian ? 'Vault' : isGov ? 'Governance' : 'Sammlungen'}
            </span>

        <div className="flex shrink-0 items-center gap-0.5">
          {isObsidian && onCreateNoteInFolder && (
            <StudioTooltip
              title="Neue Notiz anlegen"
              hint="Erstellt ein neues Markdown-Dokument im aktiven Ordner"
              side="bottom"
            >
              <button
                type="button"
                onClick={() => {
                  const target =
                    typeof selectedFolderId === 'string' &&
                    zoneFolders.some((f) => f.id === selectedFolderId)
                      ? (selectedFolderId as FolderId)
                      : (zoneFolders.find((f) => f.id === 'folder-notes')?.id ??
                        zoneFolders[0]?.id);
                  if (target) onCreateNoteInFolder(target);
                }}
                aria-label="Neue Notiz im Baum anlegen"
                className="flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)]"
                style={{ color: 'var(--text-secondary)' }}
              >
                <FilePlus2 className="h-3.5 w-3.5" />
              </button>
            </StudioTooltip>
          )}

          <StudioTooltip
            title="Neuen Ordner anlegen"
            hint="Erstellt eine neue Sammlung oder Ordner-Ebene im Baum"
            side="bottom"
          >
            <button
              type="button"
              onClick={() => startCreateFolder('root')}
              aria-label="Neuen Ordner anlegen"
              className="flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
          </StudioTooltip>

          <StudioTooltip
            title={`Sortierung: ${SORT_LABELS[sortMode]}`}
            hint="Wechselt zwischen Standard, A–Z, Z–A und Meiste Einträge"
            side="bottom"
          >
            <button
              type="button"
              onClick={cycleSort}
              aria-label={`Ordnerbaum sortieren (${SORT_LABELS[sortMode]})`}
              className="flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)]"
              style={{
                color: sortMode !== 'default' ? accentColor : 'var(--text-secondary)',
              }}
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
            </button>
          </StudioTooltip>

          <StudioTooltip
            title="Alle Ordner aufklappen"
            hint="Zeigt alle verschachtelten Unterordner im Baum an"
            side="bottom"
          >
            <button
              type="button"
              onClick={expandAll}
              aria-label="Alle Ordner aufklappen"
              className="flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <ChevronsUpDown className="h-3.5 w-3.5" />
            </button>
          </StudioTooltip>

          <StudioTooltip
            title="Alle Ordner zuklappen"
            hint="Reduziert den Baum auf die oberste Ebene"
            side="bottom"
          >
            <button
              type="button"
              onClick={collapseAll}
              aria-label="Alle Ordner zuklappen"
              className="flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <ChevronsDownUp className="h-3.5 w-3.5" />
            </button>
          </StudioTooltip>
        </div>
      </div>

      {/* Subtle Contextual Sort / Bulk-Move Indicator Strip */}
      {(sortMode !== 'default' || selectedDocCount > 0) && (
        <div
          className="flex items-center justify-between gap-1 border-b px-2.5 py-1 text-[10.5px]"
          style={{
            backgroundColor: selectedDocCount > 0 ? accentBg : 'var(--bg-surface-muted)',
            borderColor: 'var(--border-hairline)',
            color: selectedDocCount > 0 ? accentColor : 'var(--text-secondary)',
          }}
        >
          {selectedDocCount > 0 ? (
            <span className="truncate font-semibold">
              {selectedDocCount} markiert — Zielordner klicken
            </span>
          ) : (
            <span className="truncate">Sortiert: {SORT_LABELS[sortMode]}</span>
          )}
          {sortMode !== 'default' && selectedDocCount === 0 && (
            <button
              type="button"
              onClick={() => setSortMode('default')}
              className="shrink-0 font-medium underline opacity-80 hover:opacity-100"
            >
              Zurück
            </button>
          )}
        </div>
      )}

      {/* Scrollable Tree Content */}
      <div className="flex-1 overflow-y-auto px-1.5 py-2 space-y-2.5">
        {/* Quick Access Smart Views (clean unboxed rows) */}
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => {
              onSelectMountedPath(null);
              onSelectFolder('all');
              onCloseMobile?.();
            }}
            className="flex h-7 w-full items-center justify-between rounded-md px-2 text-[12px] transition-colors hover:bg-[var(--bg-surface-hover)]"
            style={{
              backgroundColor:
                selectedFolderId === 'all' && !selectedMountedPathId ? accentBg : 'transparent',
              color:
                selectedFolderId === 'all' && !selectedMountedPathId
                  ? accentColor
                  : 'var(--text-primary)',
              fontWeight: selectedFolderId === 'all' && !selectedMountedPathId ? 600 : 500,
            }}
          >
            <span className="flex items-center gap-2 truncate">
              <Layers className="h-3.5 w-3.5 shrink-0 opacity-80" />
              <span className="truncate">
                {isGov ? 'Alle Agenten-Configs' : isObsidian ? 'Alle Dokumente' : 'Alle Einträge'}
              </span>
            </span>
            <span className="font-mono text-[10px] opacity-75 tabular-nums">
              {allZoneDocs.length}
            </span>
          </button>

          <button
            type="button"
            data-drop-pinned="true"
            onDragOver={(e) => {
              if (!onDropDocOnPinned || isFolderDragEvent(e)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (!dragOverPinned) setDragOverPinned(true);
            }}
            onDragLeave={() => setDragOverPinned(false)}
            onDrop={(e) => {
              if (!onDropDocOnPinned || isFolderDragEvent(e)) return;
              e.preventDefault();
              const ids = extractDraggedDocIds(e);
              clearDragState();
              if (ids.length > 0) onDropDocOnPinned(ids);
            }}
            onClick={() => {
              onSelectMountedPath(null);
              onSelectFolder(selectedFolderId === 'pinned' ? 'all' : 'pinned');
              onCloseMobile?.();
            }}
            className="flex h-7 w-full items-center justify-between rounded-md px-2 text-[12px] transition-colors hover:bg-[var(--bg-surface-hover)]"
            style={{
              backgroundColor:
                dragOverPinned || selectedFolderId === 'pinned' ? accentBg : 'transparent',
              color:
                dragOverPinned || selectedFolderId === 'pinned'
                  ? accentColor
                  : 'var(--text-secondary)',
              fontWeight: dragOverPinned || selectedFolderId === 'pinned' ? 600 : 500,
              boxShadow: dragOverPinned ? `inset 0 0 0 1px ${accentBorder}` : undefined,
            }}
          >
            <span className="flex items-center gap-2 truncate">
              <Pin className="h-3.5 w-3.5 shrink-0 opacity-80" />
              <span className="truncate">{dragOverPinned ? 'Hier anheften' : 'Angeheftet'}</span>
            </span>
            <span className="font-mono text-[10px] opacity-75 tabular-nums">{pinnedCount}</span>
          </button>

          {secretCount > 0 && !isObsidian && (
            <button
              type="button"
              onClick={() => {
                onSelectFolder(selectedFolderId === 'secrets' ? 'all' : 'secrets');
                onCloseMobile?.();
              }}
              className="flex h-7 w-full items-center justify-between rounded-md px-2 text-[12px] font-medium transition-colors"
              style={{
                backgroundColor:
                  selectedFolderId === 'secrets' ? 'oklch(0.56 0.21 25 / 0.16)' : 'transparent',
                color: 'var(--status-err)',
              }}
            >
              <span className="flex items-center gap-2 truncate">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Secret-Warnungen</span>
              </span>
              <span className="font-mono text-[10px] tabular-nums">{secretCount}</span>
            </button>
          )}
        </div>

        {/* Hairline Divider */}
        <div className="mx-1 h-px" style={{ backgroundColor: 'var(--border-hairline)' }} />

        {/* Hierarchical Folder Tree (Dolphin / VS Code) with Root Drop Zone */}
        <div role="tree" aria-label="Ordnerstruktur" className="space-y-0.5">
          {creatingParentId === 'root' && renderInlineCreator(0)}
          {tree.map((node) => renderTreeNode(node))}

          {/* Contextual Root-Level Drop Zone (only appears while dragging a folder to un-nest it) */}
          {draggingItem?.kind === 'folder' && onDropFolder && (
            <div
              data-drop-root="true"
              onDragOver={(e) => {
                if (!isFolderDragEvent(e)) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (!dragOverRoot) setDragOverRoot(true);
              }}
              onDragLeave={() => setDragOverRoot(false)}
              onDrop={handleRootDrop}
              className="mt-1 flex h-7 items-center justify-center rounded-md border border-dashed text-[10.5px] font-medium transition-colors"
              style={{
                borderColor: dragOverRoot ? accentBorder : 'var(--border-strong)',
                backgroundColor: dragOverRoot ? accentBg : 'transparent',
                color: dragOverRoot ? accentColor : 'var(--text-muted)',
              }}
            >
              Auf oberste Ebene ablegen
            </div>
          )}
        </div>

        {/* Obsidian Mode: Mounted Paths Section inside Vault */}
        {isObsidian && documentMounts.length > 0 && (
          <>
            <div className="mx-1 h-px" style={{ backgroundColor: 'var(--border-hairline)' }} />
            <div className="space-y-1">
              <div
                className="flex h-6 items-center justify-between px-2 text-[11px] font-semibold"
                style={{ color: 'var(--text-muted)' }}
              >
                <span className="flex items-center gap-1.5">
                  <HardDrive className="h-3 w-3" />
                  <span>Eingebundene Pfade</span>
                </span>
                <span className="font-mono text-[10px] tabular-nums">{documentMounts.length}</span>
              </div>
              {documentMounts.map((mount) => {
                const matchedDocs = resolveMountedPathDocuments(mount, allZoneDocs);
                const isExpanded = expandedMountIds.has(mount.id);
                return (
                  <div key={mount.id}>
                    <button
                      type="button"
                      onClick={() => toggleMountExpanded(mount.id)}
                      className="flex h-7 w-full items-center justify-between gap-1 rounded-md px-2 text-[11.5px] transition-colors hover:bg-[var(--bg-surface-hover)]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <span className="flex min-w-0 items-center gap-1.5 truncate">
                        {isExpanded ? (
                          <ChevronDown className="h-3 w-3 shrink-0 opacity-75" />
                        ) : (
                          <ChevronRight className="h-3 w-3 shrink-0 opacity-75" />
                        )}
                        <FolderGit2 className="h-3.5 w-3.5 shrink-0" style={{ color: accentColor }} />
                        <span className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                          {mount.label}
                        </span>
                      </span>
                      <span className="font-mono text-[10px] opacity-70 tabular-nums">
                        {matchedDocs.length}
                      </span>
                    </button>
                    {isExpanded && matchedDocs.length > 0 && (
                      <div className="mt-0.5 space-y-0.5 pl-4">
                        {matchedDocs.map((doc) => {
                          const isActive = activeDocId === doc.id;
                          return (
                            <button
                              key={doc.id}
                              type="button"
                              onClick={() => {
                                onSelectDoc?.(doc.id);
                                onCloseMobile?.();
                              }}
                              className="flex h-6 w-full items-center gap-1.5 rounded-md px-2 text-left text-[11.5px] transition-colors hover:bg-[var(--bg-surface-hover)]"
                              style={{
                                backgroundColor: isActive ? accentBg : 'transparent',
                                color: isActive ? accentColor : 'var(--text-secondary)',
                                fontWeight: isActive ? 600 : 400,
                              }}
                            >
                              <FormatGlyphSvg format={doc.format} size={13} />
                              <span className="truncate">{doc.title}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* Obsidian Mode: Vault Tag Explorer at Bottom of Tree */}
        {isObsidian && tagIndex.length > 0 && (
          <>
            <div className="mx-1 h-px" style={{ backgroundColor: 'var(--border-hairline)' }} />
            <div>
              <button
                type="button"
                onClick={() => setTagsOpen((v) => !v)}
                className="flex h-6 w-full items-center justify-between px-2 text-[11px] font-semibold"
                style={{ color: 'var(--text-muted)' }}
              >
                <span className="flex items-center gap-1.5">
                  {tagsOpen ? (
                    <ChevronDown className="h-3 w-3" />
                  ) : (
                    <ChevronRight className="h-3 w-3" />
                  )}
                  <span>Schlagwörter (Tags)</span>
                </span>
                <span className="font-mono text-[10px] tabular-nums">{tagIndex.length}</span>
              </button>

              {tagsOpen && (
                <div className="mt-1 space-y-0.5">
                  {tagIndex.map(({ tag, count }) => {
                    const isTagActive = activeTagFilter === tag;
                    const isTagDrop = dragOverTag === tag;
                    return (
                      <button
                        key={tag}
                        type="button"
                        data-drop-tag={tag}
                        onDragOver={(e) => {
                          if (!onDropDocOnTag || isFolderDragEvent(e)) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'copy';
                          if (dragOverTag !== tag) setDragOverTag(tag);
                        }}
                        onDragLeave={() => setDragOverTag((cur) => (cur === tag ? null : cur))}
                        onDrop={(e) => {
                          if (!onDropDocOnTag || isFolderDragEvent(e)) return;
                          e.preventDefault();
                          const ids = extractDraggedDocIds(e);
                          clearDragState();
                          if (ids.length > 0) onDropDocOnTag(ids, tag);
                        }}
                        onClick={() => onToggleTagFilter?.(tag)}
                        className="flex h-6 w-full items-center justify-between rounded-md px-2.5 text-[11.5px] transition-colors hover:bg-[var(--bg-surface-hover)]"
                        style={{
                          backgroundColor: isTagDrop || isTagActive ? accentBg : 'transparent',
                          color: isTagDrop || isTagActive ? accentColor : 'var(--text-secondary)',
                          fontWeight: isTagDrop || isTagActive ? 600 : 400,
                          boxShadow: isTagDrop ? `inset 0 0 0 1px ${accentBorder}` : undefined,
                        }}
                      >
                        <span className="flex min-w-0 items-center gap-1.5 truncate">
                          <Hash className="h-3 w-3 shrink-0 opacity-65" />
                          <span className="truncate">{tag}</span>
                        </span>
                        <span className="font-mono text-[10px] opacity-70 tabular-nums">
                          {isTagDrop ? '+Tag' : count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* BOTTOM DOCKED SECTION IN ZWISCHENABLAGE: Eingebundene Pfade (Configurable & Edge-Resizable) */}
      {showBottomMounts && (
        <>
          {mountedSectionOpen && onResizeMountedPaths && (
            <ResizeHandle
              orientation="horizontal"
              handleId="mounted-paths"
              label="Höhe von Eingebundene Pfade anpassen (Doppelklick zum Zurücksetzen)"
              tone={isGov ? 'zone-b' : 'zone-a'}
              onResizeDelta={(delta) => onResizeMountedPaths(-delta)}
              onReset={onResetMountedPathsHeight}
            />
          )}
          <section
            aria-label="Eingebundene Pfade"
            className="flex shrink-0 flex-col border-t"
            style={{
              height: mountedSectionOpen ? `${mountedPathsHeight}px` : undefined,
              maxHeight: mountedSectionOpen ? '58%' : undefined,
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
            }}
          >
          {/* Section Header Bar */}
          <div
            className="flex h-8 shrink-0 items-center justify-between gap-1 border-b px-2"
            style={{ borderColor: 'var(--border-hairline)' }}
          >
            <button
              type="button"
              onClick={() => setMountedSectionOpen((v) => !v)}
              aria-expanded={mountedSectionOpen}
              className="flex min-w-0 items-center gap-1.5 text-[11px] font-bold tracking-tight"
              style={{ color: 'var(--text-primary)' }}
            >
              {mountedSectionOpen ? (
                <ChevronDown className="h-3 w-3 shrink-0 opacity-75" />
              ) : (
                <ChevronRight className="h-3 w-3 shrink-0 opacity-75" />
              )}
              <HardDrive className="h-3.5 w-3.5 shrink-0" style={{ color: accentColor }} />
              <span className="truncate">Eingebundene Pfade</span>
              <span className="font-mono text-[10px] opacity-70 tabular-nums">
                {clipboardBottomMounts.length}
              </span>
            </button>

            <div className="flex shrink-0 items-center gap-0.5">
              {onImportMountedDirectory && (
                <StudioTooltip
                  title="Lokalen Ordner einbinden"
                  hint="Wählt einen lokalen Ordner vom Dateisystem aus und liest passende Dateien (z. B. .md) ein"
                  side="top"
                >
                  <button
                    type="button"
                    onClick={() => triggerDirectoryPicker(undefined)}
                    aria-label="Lokalen Ordner einbinden"
                    className="flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <FolderSync className="h-3.5 w-3.5" />
                  </button>
                </StudioTooltip>
              )}
              {onOpenMountedPathsSettings && (
                <StudioTooltip
                  title="Eingebundene Pfade konfigurieren"
                  hint="Pfade, Datei-Filter (z. B. *.md) und Sichtbarkeit in den Einstellungen verwalten"
                  side="top"
                >
                  <button
                    type="button"
                    onClick={onOpenMountedPathsSettings}
                    aria-label="Eingebundene Pfade in Einstellungen konfigurieren"
                    className="flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <Settings className="h-3.5 w-3.5" />
                  </button>
                </StudioTooltip>
              )}
            </div>
          </div>

          {mountedSectionOpen && (
            <div className="flex-1 overflow-y-auto px-1.5 py-1.5 space-y-1">
              {clipboardBottomMounts.length === 0 ? (
                <div className="px-2 py-2.5 text-center space-y-1.5">
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Keine Pfade für die Zwischenablage aktiviert.
                  </p>
                  {onOpenMountedPathsSettings && (
                    <button
                      type="button"
                      onClick={onOpenMountedPathsSettings}
                      className="rounded border px-2 py-1 text-[11px] font-semibold transition-colors hover:bg-[var(--bg-surface-hover)]"
                      style={{
                        borderColor: 'var(--border-hairline)',
                        color: accentColor,
                      }}
                    >
                      Pfade einrichten
                    </button>
                  )}
                </div>
              ) : (
                clipboardBottomMounts.map((mount) => {
                  const matchedDocs = resolveMountedPathDocuments(mount, allZoneDocs);
                  const isSelected = selectedMountedPathId === mount.id;
                  const isExpanded = expandedMountIds.has(mount.id);
                  const extSummary = formatExtensionsSummary(mount.extensions);

                  return (
                    <div key={mount.id} className="space-y-0.5">
                      <div
                        className="group flex items-center gap-0.5 rounded-md px-1 py-1 transition-colors hover:bg-[var(--bg-surface-hover)]"
                        style={{
                          backgroundColor: isSelected ? accentBg : 'transparent',
                          color: isSelected ? accentColor : 'var(--text-primary)',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => toggleMountExpanded(mount.id)}
                          aria-label={isExpanded ? `${mount.label} zuklappen` : `${mount.label} aufklappen`}
                          className="flex h-5 w-4 shrink-0 items-center justify-center rounded opacity-70 hover:opacity-100"
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-3 w-3" />
                          ) : (
                            <ChevronRight className="h-3 w-3" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            onSelectMountedPath(isSelected ? null : mount.id);
                            onCloseMobile?.();
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="flex min-w-0 items-center gap-1.5 truncate text-[11.5px] font-semibold">
                              <FolderGit2 className="h-3.5 w-3.5 shrink-0 opacity-85" />
                              <span className="truncate">{mount.label}</span>
                            </span>
                            <span className="shrink-0 font-mono text-[10px] opacity-75 tabular-nums">
                              {matchedDocs.length}
                            </span>
                          </div>
                          <div
                            className="truncate pl-5 font-mono text-[9.5px]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {extSummary} · {mount.path}
                          </div>
                        </button>

                        {onImportMountedDirectory && (
                          <StudioTooltip
                            title="Lokale Dateien in diesen Pfad laden"
                            hint={`Wählt einen Ordner vom PC und übernimmt Dateien passend zu ${extSummary}`}
                            side="right"
                          >
                            <button
                              type="button"
                              onClick={() => triggerDirectoryPicker(mount)}
                              aria-label={`Ordner für ${mount.label} synchronisieren`}
                              className="flex h-5 w-5 shrink-0 items-center justify-center rounded opacity-0 transition-opacity hover:bg-[var(--bg-canvas)] group-hover:opacity-100 focus:opacity-100"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              <FolderSync className="h-3 w-3" />
                            </button>
                          </StudioTooltip>
                        )}
                      </div>

                      {/* Expanded Matching Files (e.g. all *.md files from the folder) */}
                      {isExpanded && (
                        <div
                          className="ml-3.5 space-y-0.5 border-l pl-2"
                          style={{ borderColor: 'var(--border-hairline)' }}
                        >
                          {matchedDocs.length === 0 ? (
                            <div
                              className="px-1.5 py-1 text-[10.5px]"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              Keine {extSummary}-Dateien im Pfad
                            </div>
                          ) : (
                            matchedDocs.map((doc) => {
                              const isDocActive = activeDocId === doc.id;
                              return (
                                <div
                                  key={doc.id}
                                  draggable
                                  onDragStart={(e) => handleDocDragStart(e, doc)}
                                  onDragEnd={clearDragState}
                                  className="group/file flex h-6 cursor-grab items-center gap-1 rounded px-1.5 transition-colors active:cursor-grabbing hover:bg-[var(--bg-surface-hover)]"
                                  style={{
                                    backgroundColor: isDocActive ? accentBg : 'transparent',
                                    color: isDocActive ? accentColor : 'var(--text-secondary)',
                                  }}
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onSelectDoc?.(doc.id);
                                      onCloseMobile?.();
                                    }}
                                    className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-left text-[11px]"
                                    style={{ fontWeight: isDocActive ? 600 : 400 }}
                                  >
                                    <FormatGlyphSvg format={doc.format} size={12} />
                                    <span className="truncate">{doc.title}</span>
                                  </button>
                                  {onQuickCopyDoc && (
                                    <StudioTooltip title="Datei-Inhalt kopieren" side="right">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onQuickCopyDoc(doc);
                                        }}
                                        aria-label={`${doc.title} kopieren`}
                                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded opacity-0 transition-opacity hover:bg-[var(--bg-canvas)] group-hover/file:opacity-100 focus:opacity-100"
                                        style={{ color: 'var(--text-secondary)' }}
                                      >
                                        <Copy className="h-3 w-3" />
                                      </button>
                                    </StudioTooltip>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </section>
        </>
      )}

      {/* Quiet Footer Hint */}
      <div
        className="flex h-6 shrink-0 items-center justify-between border-t px-2 text-[10px]"
        style={{
          borderColor: 'var(--border-hairline)',
          color: 'var(--text-muted)',
        }}
      >
        <span className="truncate">
          {zoneFolders.length} Ordner
        </span>
        <span className="truncate opacity-80">
          Drag &amp; Drop aktiv
        </span>
      </div>
        </>
      )}
    </aside>
  );
}
