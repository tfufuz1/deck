/**
 * @fileoverview Context-Reactive Multi-Mode Studio Editor Workspace.
 *
 * Ergonomic UX & Fast-Editing features:
 * - Per-document Undo/Redo history (`Strg+Z` / `Strg+Y`) so all transforms & edits are 1-click reversible
 * - Toggleable inline Find & Replace bar (`Strg+H`) with live hit counter, Case-Sensitive, Whole-Word,
 *   Next/Prev navigation, Replace, and Replace All
 * - Code-editor power keys: `Tab`/`Shift+Tab` indent, `Strg+D` duplicate line, `Alt+↑`/`Alt+↓` move line
 * - Scroll-synced line-number gutter with active line highlight and accessible bookmark buttons
 * - Contextual Selection Quick-Action bar (Copy selection, Clean selection, Create clip, XML wrap)
 * - Inline header metadata quick-edit (editable title cue, folder selector, inline tag chips + add)
 * - Double-click on Live Preview to jump immediately into Split editing
 * - 100% unified `StudioTooltip` coverage including `disabledHint` on disabled actions
 *
 * @module components/EditorWorkspace
 */

import {
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  Bookmark,
  BookOpen,
  BookPlus,
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardPlus,
  Code2,
  CodeXml,
  Copy,
  CopyPlus,
  Download,
  Eye,
  FilePlus2,
  FolderOpen,
  GitCompareArrows,
  Link2,
  ListOrdered,
  Lock,
  MoreHorizontal,
  Pencil,
  Pin,
  Puzzle,
  Quote,
  Redo2,
  RemoveFormatting,
  Replace,
  ReplaceAll,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  SplitSquareHorizontal,
  StickyNote,
  Tag,
  Undo2,
  Unlock,
  Wand2,
  Wrench,
  X,
} from 'lucide-react';
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  CODEX_32KIB_BYTES,
  estimateTokensO200k,
  redactSecrets,
  scanForSecrets,
  utf8ByteLength,
} from '../core/aiAnalyzers.ts';
import { stripUrlTrackingParams } from '../core/clipboardQueue.ts';
import {
  adjustSelectionIndent,
  createTextHistory,
  duplicateCurrentLine,
  findTextMatches,
  moveCurrentLine,
  pushTextHistory,
  redoTextHistory,
  replaceAllMatches,
  replaceSingleMatch,
  type TextHistoryState,
  undoTextHistory,
} from '../core/editorEditing.ts';
import {
  detectDocumentFormat,
  extractOutlineSymbols,
  FORMAT_META,
} from '../core/formatEngine.ts';
import {
  buildMarkdownToc,
  cycleMarkdownTaskState,
  ensureMarkdownFrontmatter,
  formatMarkdownTables,
  handleMarkdownSmartEnter,
  insertFencedBlock,
  insertHorizontalRule,
  insertMarkdownFootnote,
  insertMarkdownTable,
  insertObsidianCallout,
  insertWikiLinkAtSelection,
  type MarkdownInlineKind,
  type MarkdownLineMode,
  type ObsidianCalloutType,
  toggleMarkdownHeading,
  toggleMarkdownInline,
  toggleMarkdownLinePrefix,
} from '../core/markdownEditing.ts';
import type {
  DocumentFormat,
  DocumentRecord,
  EditorViewMode,
  FolderId,
  FolderNode,
  TagStyleRule,
  WorkspaceSettings,
} from '../core/types.ts';
import { applyTextTransform, type TextTransformId } from '../core/workspaceTools.ts';
import { LivePreviewRenderer } from './LivePreviewRenderer.tsx';
import {
  loadMdToolbarConfig,
  MarkdownEditorBar,
  MD_TOOLBAR_STORAGE_KEY,
  type MdToolbarPluginConfig,
} from './MarkdownEditorBar.tsx';
import { ObsidianLiveEditor, type ObsidianLiveEditorHandle } from './ObsidianLiveEditor.tsx';
import { ResizeHandle } from './ResizeHandle.tsx';
import {
  type DropdownSection,
  FormatGlyphSvg,
  StudioCollapsibleGroup,
  StudioDropdown,
  StudioIconButton,
  StudioTooltip,
  TokenRingSvg,
} from './StudioPrimitives.tsx';

interface EditorWorkspaceProps {
  doc: DocumentRecord | null;
  secondaryDoc: DocumentRecord | null;
  allDocs?: DocumentRecord[];
  folders?: FolderNode[];
  settings: WorkspaceSettings;
  splitCompareOpen: boolean;
  draftContent: string;
  isDirty: boolean;
  schreibschutzEnabled: boolean;
  guidedMode: boolean;
  onToggleSchreibschutz: () => void;
  onChangeDraftContent: (next: string) => void;
  onCommitZoneBSave: () => void;
  onDiscardDraft: () => void;
  onChangeFormat: (fmt: DocumentFormat, locked: boolean) => void;
  onChangeTitle: (title: string) => void;
  onUpdateTags?: (tags: string[]) => void;
  onUpdateNote?: (note: string) => void;
  onChangeFolder?: (folderId: FolderId) => void;
  onCreateClipFromSelection?: (selectionText: string) => void;
  onToggleBookmark: (lineNumber: number) => void;
  onTogglePinActive: () => void;
  onDuplicateActive: () => void;
  copyQueueCount?: number;
  isDocInCopyQueue?: boolean;
  onAddDocToCopyQueue?: () => void;
  onAppendCopyToClipboard?: (text: string, label: string) => void;
  onSaveToLibrary: () => void;
  viewMode: EditorViewMode;
  onChangeViewMode: (mode: EditorViewMode) => void;
  isDark: boolean;
  customTagRules: Record<string, TagStyleRule>;
  onUpdateTagRule: (rule: TagStyleRule) => void;
  onResetTagRule: (tagName: string) => void;
  onCopyToClipboard: (text: string, label: string) => void;
  onRedactCurrentDoc: () => void;
  onOpenDiffWithSecondary: () => void;
  onOpenInspectorTab: (tab: 'governance' | 'tokens' | 'secrets' | 'snippets' | 'converter') => void;
  onOpenWikiLink?: (target: string) => void;
  jumpLineRequest?: { line: number; nonce: number } | null;
  openFindNonce?: number;
  focusEditorNonce?: number;
  activeDocIndex?: number;
  totalVisibleDocs?: number;
  onStepDocument?: (dir: 'prev' | 'next') => void;
  /** Dynamic edge-resize ratios for Split Mode and F3 Compare Pane */
  editorSplitRatio?: number;
  onResizeEditorSplit?: (nextRatio: number) => void;
  onResetEditorSplit?: () => void;
  comparePaneRatio?: number;
  onResizeComparePane?: (nextRatio: number) => void;
  onResetComparePane?: () => void;
}

const PROMPT_XML_TAGS = [
  { tag: 'system', desc: 'Systemrolle & Grundverhalten' },
  { tag: 'instructions', desc: 'Schrittweise Aufgabenstellung' },
  { tag: 'constraints', desc: 'Regeln, Grenzen & Verbote' },
  { tag: 'context', desc: 'Hintergrundwissen & Projektkontext' },
  { tag: 'examples', desc: 'Few-Shot Ein-/Ausgabebeispiele' },
  { tag: 'documents', desc: 'Referenzdokumente & Quellen' },
  { tag: 'output_format', desc: 'Gewünschte Antwortstruktur' },
];

export function EditorWorkspace({
  doc,
  secondaryDoc,
  allDocs = [],
  folders = [],
  settings,
  splitCompareOpen,
  draftContent,
  isDirty,
  schreibschutzEnabled,
  guidedMode,
  onToggleSchreibschutz,
  onChangeDraftContent,
  onCommitZoneBSave,
  onDiscardDraft,
  onChangeFormat,
  onChangeTitle,
  onUpdateTags,
  onUpdateNote,
  onChangeFolder,
  onCreateClipFromSelection,
  onToggleBookmark,
  onTogglePinActive,
  onDuplicateActive,
  copyQueueCount = 0,
  isDocInCopyQueue = false,
  onAddDocToCopyQueue,
  onAppendCopyToClipboard,
  onSaveToLibrary,
  viewMode,
  onChangeViewMode,
  isDark,
  customTagRules,
  onUpdateTagRule,
  onResetTagRule,
  onCopyToClipboard,
  onRedactCurrentDoc,
  onOpenDiffWithSecondary,
  onOpenInspectorTab,
  onOpenWikiLink,
  jumpLineRequest,
  openFindNonce = 0,
  focusEditorNonce = 0,
  activeDocIndex = -1,
  totalVisibleDocs = 0,
  onStepDocument,
  editorSplitRatio = 0.5,
  onResizeEditorSplit,
  onResetEditorSplit,
  comparePaneRatio = 0.4,
  onResizeComparePane,
  onResetComparePane,
}: EditorWorkspaceProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const liveEditorRef = useRef<ObsidianLiveEditorHandle | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const canvasContainerRef = useRef<HTMLDivElement | null>(null);
  const primaryEditorAreaRef = useRef<HTMLDivElement | null>(null);

  const [cursorLine, setCursorLine] = useState(1);
  const [copiedState, setCopiedState] = useState(false);
  const [selectionRange, setSelectionRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: 0,
  });

  // Compact collapsible inline Werkzeuge cluster (collapsed by default for clean focus)
  const [toolsExpanded, setToolsExpanded] = useState<boolean>(() => {
    try {
      return localStorage.getItem('contextdeck_editor_tools_expanded_v1') === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('contextdeck_editor_tools_expanded_v1', toolsExpanded ? '1' : '0');
    } catch {
      // ignore
    }
  }, [toolsExpanded]);

  // CopyQ inline Clip-Notiz editing state
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState(doc?.note ?? '');
  useEffect(() => {
    setNoteDraft(doc?.note ?? '');
    setEditingNote(false);
  }, [doc?.id, doc?.note]);

  // Per-document Undo/Redo history
  const [history, setHistory] = useState<TextHistoryState>(() => createTextHistory(draftContent));
  const lastDocIdRef = useRef<string | null>(doc?.id ?? null);

  // Inline Find & Replace state
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  // Inline header Tag adder
  const [addingTag, setAddingTag] = useState(false);
  const [tagDraft, setTagDraft] = useState('');

  // Obsidian-style Markdown Editor-Bar Plugin configuration
  const [mdToolbarConfig, setMdToolbarConfig] = useState<MdToolbarPluginConfig>(() =>
    loadMdToolbarConfig(),
  );

  useEffect(() => {
    try {
      localStorage.setItem(MD_TOOLBAR_STORAGE_KEY, JSON.stringify(mdToolbarConfig));
    } catch {
      // Ignore storage quota issues
    }
  }, [mdToolbarConfig]);

  // Reset history & selection cleanly when switching documents
  useEffect(() => {
    const nextDocId = doc?.id ?? null;
    if (lastDocIdRef.current !== nextDocId) {
      lastDocIdRef.current = nextDocId;
      setHistory(createTextHistory(draftContent));
      setSelectionRange({ start: 0, end: 0 });
      setCursorLine(1);
      setAddingTag(false);
      setTagDraft('');
    }
  }, [doc?.id, draftContent]);

  // Keep history synchronized when content changes externally (e.g., Quick-Fix, Snippet insert, Redact)
  useEffect(() => {
    if (lastDocIdRef.current !== (doc?.id ?? null)) return;
    setHistory((prev) => (prev.present === draftContent ? prev : pushTextHistory(prev, draftContent)));
  }, [doc?.id, draftContent]);

  // External Find & Replace trigger (e.g. global Strg+H)
  useEffect(() => {
    if (openFindNonce > 0) {
      setFindOpen(true);
      if (viewMode === 'reading') {
        onChangeViewMode('live-preview');
      }
      requestAnimationFrame(() => {
        findInputRef.current?.focus();
        findInputRef.current?.select();
      });
    }
  }, [openFindNonce]);

  // External Focus-Editor trigger (e.g. pressing 'e' in clipboard browsing mode or Shift+Enter in search)
  const pendingFocusEditorRef = useRef(false);
  useEffect(() => {
    if (focusEditorNonce > 0) {
      if (viewMode === 'live-preview') {
        liveEditorRef.current?.focusCurrentOrFirst();
      } else if (viewMode === 'reading') {
        pendingFocusEditorRef.current = true;
        onChangeViewMode('live-preview');
      } else if (textareaRef.current) {
        pendingFocusEditorRef.current = false;
        textareaRef.current.focus();
      }
    }
  }, [focusEditorNonce]);

  useEffect(() => {
    if (pendingFocusEditorRef.current) {
      if (viewMode === 'live-preview') {
        pendingFocusEditorRef.current = false;
        requestAnimationFrame(() => {
          liveEditorRef.current?.focusCurrentOrFirst();
        });
      } else if (viewMode === 'split' || viewMode === 'source') {
        pendingFocusEditorRef.current = false;
        requestAnimationFrame(() => {
          textareaRef.current?.focus();
        });
      }
    }
  }, [viewMode]);

  const outline = useMemo(
    () => (doc ? extractOutlineSymbols(draftContent, doc.format) : []),
    [doc, draftContent],
  );
  const detection = useMemo(
    () => (doc ? detectDocumentFormat(draftContent, doc.path) : null),
    [doc, draftContent],
  );
  const secretCount = useMemo(
    () => (settings.enableSecretScanner ? scanForSecrets(draftContent).length : 0),
    [draftContent, settings.enableSecretScanner],
  );
  const tokens = useMemo(() => estimateTokensO200k(draftContent), [draftContent]);
  const bytesUtf8 = useMemo(() => utf8ByteLength(draftContent), [draftContent]);

  const matches = useMemo(
    () =>
      findOpen && findQuery
        ? findTextMatches(draftContent, findQuery, { caseSensitive, wholeWord })
        : [],
    [findOpen, findQuery, draftContent, caseSensitive, wholeWord],
  );

  const clampedMatchIdx = matches.length > 0 ? Math.min(activeMatchIdx, matches.length - 1) : 0;

  const workspaceFolders = useMemo(
    () => folders.filter((f) => f.zone === 'workspace'),
    [folders],
  );

  const lines = useMemo(() => draftContent.split(/\r?\n/), [draftContent]);

  const jumpToLine = (lineNo: number) => {
    setCursorLine(lineNo);
    if (viewMode === 'live-preview') {
      liveEditorRef.current?.focusLine(lineNo);
      return;
    }
    if (viewMode === 'reading') {
      onChangeViewMode('live-preview');
      requestAnimationFrame(() => {
        liveEditorRef.current?.focusLine(lineNo);
      });
      return;
    }
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      const before = lines.slice(0, Math.max(0, lineNo - 1)).join('\n');
      const pos = before.length + (lineNo > 1 ? 1 : 0);
      ta.focus();
      ta.setSelectionRange(pos, pos);
      const approxScroll = Math.max(0, (lineNo - 4) * 20);
      ta.scrollTop = approxScroll;
      if (gutterRef.current) gutterRef.current.scrollTop = approxScroll;
    });
  };

  // External Jump-to-Line request (e.g., from Command Palette @ symbol)
  useEffect(() => {
    if (!jumpLineRequest || !doc) return;
    jumpToLine(jumpLineRequest.line);
  }, [jumpLineRequest?.nonce]);

  if (!doc) {
    return (
      <main className="studio-panel flex flex-1 flex-col items-center justify-center p-8 text-center">
        <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          Kein Eintrag ausgewählt
        </p>
        <p className="mt-1 max-w-xs text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
          Wähle links einen Eintrag aus oder erfasse oben rechts einen neuen Inhalt aus der Zwischenablage.
        </p>
      </main>
    );
  }

  const isGov = doc.zone === 'governance';
  const isMarkdownDoc = doc.format === 'markdown';
  const isEditableView = viewMode === 'live-preview' || viewMode === 'source' || viewMode === 'split';
  const isPromptFormat =
    settings.enableXmlPromptTools && (doc.format === 'xml' || doc.format === 'markdown');
  const isStructuredFormat =
    doc.format === 'json' ||
    doc.format === 'jsonc' ||
    doc.format === 'yaml' ||
    doc.format === 'toml';
  const isJsonLike = doc.format === 'json' || doc.format === 'jsonc';

  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;
  const hasSelection = selectionRange.end > selectionRange.start;
  const selectedText = hasSelection
    ? draftContent.slice(selectionRange.start, selectionRange.end)
    : '';

  const activeSymbol =
    [...outline].reverse().find((s) => s.line <= cursorLine) ?? outline[0] ?? null;

  // Token Ring calibration: 32-KiB Codex cap for AGENTS.md, 200K pricing cliff otherwise
  const ringRatio =
    doc.agentKind === 'agents-md'
      ? bytesUtf8 / CODEX_32KIB_BYTES
      : Math.min(1, tokens / 200_000);
  const ringStatus: 'ok' | 'warn' | 'err' =
    doc.agentKind === 'agents-md'
      ? bytesUtf8 > CODEX_32KIB_BYTES
        ? 'err'
        : bytesUtf8 > CODEX_32KIB_BYTES * 0.8
          ? 'warn'
          : 'ok'
      : tokens > 200_000
        ? 'err'
        : tokens > 150_000
          ? 'warn'
          : 'ok';

  const applyEdit = (nextText: string, nextSelection?: { start: number; end: number }) => {
    setHistory((prev) => pushTextHistory(prev, nextText));
    onChangeDraftContent(nextText);
    if (nextSelection) {
      requestAnimationFrame(() => {
        if (viewMode === 'live-preview') {
          liveEditorRef.current?.focusGlobalRange(nextSelection.start, nextSelection.end);
          setSelectionRange(nextSelection);
          setCursorLine(nextText.slice(0, nextSelection.start).split(/\r?\n/).length);
          return;
        }
        const ta = textareaRef.current;
        if (!ta) return;
        ta.focus();
        ta.setSelectionRange(nextSelection.start, nextSelection.end);
        setSelectionRange(nextSelection);
        setCursorLine(nextText.slice(0, nextSelection.start).split(/\r?\n/).length);
      });
    }
  };

  const handleLiveEditorContentChange = (
    nextText: string,
    nextGlobalSelection?: { start: number; end: number },
  ) => {
    setHistory((prev) => pushTextHistory(prev, nextText));
    onChangeDraftContent(nextText);
    if (nextGlobalSelection) {
      setSelectionRange(nextGlobalSelection);
      setCursorLine(nextText.slice(0, nextGlobalSelection.start).split(/\r?\n/).length);
    }
  };

  const handleUndo = () => {
    if (!canUndo) return;
    const next = undoTextHistory(history);
    setHistory(next);
    onChangeDraftContent(next.present);
  };

  const handleRedo = () => {
    if (!canRedo) return;
    const next = redoTextHistory(history);
    setHistory(next);
    onChangeDraftContent(next.present);
  };

  const focusMatchAt = (idx: number) => {
    if (matches.length === 0) return;
    const wrapped = ((idx % matches.length) + matches.length) % matches.length;
    setActiveMatchIdx(wrapped);
    const hit = matches[wrapped];
    if (viewMode === 'live-preview') {
      liveEditorRef.current?.focusGlobalRange(hit.start, hit.end);
      setSelectionRange({ start: hit.start, end: hit.end });
      setCursorLine(draftContent.slice(0, hit.start).split(/\r?\n/).length);
      return;
    }
    if (viewMode === 'reading') {
      onChangeViewMode('live-preview');
      requestAnimationFrame(() => {
        liveEditorRef.current?.focusGlobalRange(hit.start, hit.end);
      });
      return;
    }
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(hit.start, hit.end);
      setSelectionRange({ start: hit.start, end: hit.end });
      const lineNo = draftContent.slice(0, hit.start).split(/\r?\n/).length;
      setCursorLine(lineNo);
      const approxScroll = Math.max(0, (lineNo - 4) * 20);
      ta.scrollTop = approxScroll;
      if (gutterRef.current) gutterRef.current.scrollTop = approxScroll;
    });
  };

  const handleReplaceCurrent = () => {
    const hit = matches[clampedMatchIdx];
    if (!hit) return;
    const nextText = replaceSingleMatch(draftContent, hit, replaceQuery);
    applyEdit(nextText, {
      start: hit.start,
      end: hit.start + replaceQuery.length,
    });
  };

  const handleReplaceAll = () => {
    if (!findQuery || matches.length === 0) return;
    const { text } = replaceAllMatches(draftContent, findQuery, replaceQuery, {
      caseSensitive,
      wholeWord,
    });
    applyEdit(text);
    setActiveMatchIdx(0);
  };

  const openFindBar = (seedFromSelection = true) => {
    if (seedFromSelection && hasSelection && !selectedText.includes('\n')) {
      setFindQuery(selectedText);
    }
    setFindOpen(true);
    if (viewMode === 'reading') {
      onChangeViewMode('live-preview');
    }
    requestAnimationFrame(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    });
  };

  const updateCursorFromTextarea = (ta: HTMLTextAreaElement) => {
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    setSelectionRange({ start, end });
    setCursorLine(ta.value.slice(0, start).split(/\r?\n/).length);
  };

  const getCaretRange = () => {
    if (viewMode === 'live-preview') {
      const liveSel = liveEditorRef.current?.getGlobalSelection();
      if (liveSel) return liveSel;
    }
    const ta = textareaRef.current;
    if (ta) {
      return { start: ta.selectionStart, end: ta.selectionEnd };
    }
    return { start: draftContent.length, end: draftContent.length };
  };

  const applyMdSelectionEdit = (
    fn: (text: string, start: number, end: number) => {
      text: string;
      selectionStart: number;
      selectionEnd: number;
    },
  ) => {
    if (!isEditableView) {
      onChangeViewMode('live-preview');
    }
    const { start, end } = getCaretRange();
    const res = fn(draftContent, start, end);
    applyEdit(res.text, { start: res.selectionStart, end: res.selectionEnd });
  };

  const handleMdInline = (kind: MarkdownInlineKind) =>
    applyMdSelectionEdit((t, s, e) => toggleMarkdownInline(t, s, e, kind));

  const handleMdHeading = (level: 1 | 2 | 3 | 4) =>
    applyMdSelectionEdit((t, s, e) => toggleMarkdownHeading(t, s, e, level));

  const handleMdLineMode = (mode: MarkdownLineMode) =>
    applyMdSelectionEdit((t, s, e) => toggleMarkdownLinePrefix(t, s, e, mode));

  const handleMdCycleTask = () =>
    applyMdSelectionEdit((t, s, e) => cycleMarkdownTaskState(t, s, e));

  const handleMdInsertCallout = (type: ObsidianCalloutType, foldable: '-' | '' = '') =>
    applyMdSelectionEdit((t, s, e) => insertObsidianCallout(t, s, e, type, { foldable }));

  const handleMdInsertTable = (cols: number, rows: number) =>
    applyMdSelectionEdit((t, s, e) => insertMarkdownTable(t, s, e, cols, rows));

  const handleMdFormatTables = () => {
    const aligned = formatMarkdownTables(draftContent);
    if (aligned !== draftContent) applyEdit(aligned);
  };

  const handleMdInsertCodeBlock = (lang: string) =>
    applyMdSelectionEdit((t, s, e) => insertFencedBlock(t, s, e, lang, false));

  const handleMdInsertMathBlock = () =>
    applyMdSelectionEdit((t, s, e) => insertFencedBlock(t, s, e, '', true));

  const handleMdInsertHr = () =>
    applyMdSelectionEdit((t, s, e) => insertHorizontalRule(t, s, e));

  const handleMdInsertFootnote = () =>
    applyMdSelectionEdit((t, s, e) => insertMarkdownFootnote(t, s, e));

  const handleMdInsertToc = () => {
    const toc = buildMarkdownToc(draftContent);
    applyMdSelectionEdit((t, s, e) => {
      const lead = s > 0 && t[s - 1] !== '\n' ? '\n\n' : '';
      const inserted = `${lead}${toc}\n`;
      const next = t.slice(0, s) + inserted + t.slice(e);
      const pos = s + inserted.length;
      return { text: next, selectionStart: pos, selectionEnd: pos };
    });
  };

  const handleMdEnsureFrontmatter = () => {
    const res = ensureMarkdownFrontmatter(draftContent, doc.title);
    applyEdit(res.text, { start: res.selectionStart, end: res.selectionEnd });
  };

  const handleMdInsertDate = () => {
    const today = new Date().toISOString().slice(0, 10);
    applyMdSelectionEdit((t, s, e) => {
      const next = t.slice(0, s) + today + t.slice(e);
      const pos = s + today.length;
      return { text: next, selectionStart: pos, selectionEnd: pos };
    });
  };

  const handleMdInsertWikiLinkTarget = (title: string) =>
    applyMdSelectionEdit((t, s, e) => insertWikiLinkAtSelection(t, s, e, title));

  const handleTextareaKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget;
    const mod = e.ctrlKey || e.metaKey;
    const keyLower = e.key.toLowerCase();

    if (e.key === 'Escape') {
      e.preventDefault();
      ta.blur();
      return;
    }

    // Obsidian-style Markdown formatting shortcuts when editing Markdown
    if (isMarkdownDoc) {
      if (mod && !e.shiftKey && !e.altKey && keyLower === 'b') {
        e.preventDefault();
        e.stopPropagation();
        handleMdInline('bold');
        return;
      }
      if (mod && !e.shiftKey && !e.altKey && keyLower === 'i') {
        e.preventDefault();
        e.stopPropagation();
        handleMdInline('italic');
        return;
      }
      if (mod && !e.shiftKey && !e.altKey && keyLower === 'l') {
        e.preventDefault();
        e.stopPropagation();
        handleMdCycleTask();
        return;
      }
      if (e.altKey && !mod && !e.shiftKey && keyLower === 'h') {
        e.preventDefault();
        e.stopPropagation();
        handleMdInline('highlight');
        return;
      }
      if (e.altKey && !mod && !e.shiftKey && keyLower === 'l') {
        e.preventDefault();
        e.stopPropagation();
        handleMdInline('link');
        return;
      }
      if (e.key === 'Enter' && !mod && !e.altKey && !e.shiftKey) {
        const smart = handleMarkdownSmartEnter(draftContent, ta.selectionStart, ta.selectionEnd);
        if (smart) {
          e.preventDefault();
          applyEdit(smart.text, { start: smart.selectionStart, end: smart.selectionEnd });
          return;
        }
      }
    }

    if (mod && keyLower === 'z' && !e.shiftKey) {
      e.preventDefault();
      handleUndo();
      return;
    }
    if (mod && (keyLower === 'y' || (e.shiftKey && keyLower === 'z'))) {
      e.preventDefault();
      handleRedo();
      return;
    }
    if (mod && keyLower === 'h') {
      e.preventDefault();
      openFindBar(true);
      return;
    }
    if (mod && keyLower === 'd') {
      e.preventDefault();
      const res = duplicateCurrentLine(draftContent, ta.selectionStart);
      applyEdit(res.text, { start: res.selectionStart, end: res.selectionEnd });
      return;
    }
    if (e.altKey && !mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const res = moveCurrentLine(
        draftContent,
        ta.selectionStart,
        e.key === 'ArrowUp' ? 'up' : 'down',
      );
      if (res.text !== draftContent) {
        applyEdit(res.text, { start: res.selectionStart, end: res.selectionEnd });
      }
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const res = adjustSelectionIndent(
        draftContent,
        ta.selectionStart,
        ta.selectionEnd,
        e.shiftKey,
      );
      applyEdit(res.text, { start: res.selectionStart, end: res.selectionEnd });
    }
  };

  const handleToggleMarkdownTask = (lineIdx: number) => {
    const nextLines = [...lines];
    const target = nextLines[lineIdx];
    if (!target) return;
    if (/\[ \]/.test(target)) {
      nextLines[lineIdx] = target.replace('[ ]', '[x]');
    } else if (/\[[xX]\]/.test(target)) {
      nextLines[lineIdx] = target.replace(/\[[xX]\]/, '[ ]');
    }
    applyEdit(nextLines.join('\n'));
  };

  const handleApplyTransform = (id: TextTransformId, tag = 'context') => {
    const { start, end } = getCaretRange();
    if (end > start) {
      const selected = draftContent.slice(start, end);
      const transformed = applyTextTransform(selected, id, tag);
      applyEdit(draftContent.slice(0, start) + transformed + draftContent.slice(end), {
        start,
        end: start + transformed.length,
      });
    } else {
      applyEdit(applyTextTransform(draftContent, id, tag));
    }
  };

  const handleWrapSelectionXml = (tag: string) => {
    const { start, end } = getCaretRange();
    if (end > start) {
      const selected = draftContent.slice(start, end);
      const wrapped = `<${tag}>\n${selected}\n</${tag}>`;
      applyEdit(draftContent.slice(0, start) + wrapped + draftContent.slice(end), {
        start,
        end: start + wrapped.length,
      });
    } else {
      applyEdit(`${draftContent.trimEnd()}\n\n<${tag}>\n\n</${tag}>`);
    }
  };

  const handleDownloadFile = () => {
    const filename =
      doc.path.split('/').pop() || `${doc.title}${FORMAT_META[doc.format].extension}`;
    const blob = new Blob([draftContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyDoc = () => {
    onCopyToClipboard(draftContent, doc.title);
    setCopiedState(true);
    setTimeout(() => setCopiedState(false), 1500);
  };

  const commitHeaderTag = () => {
    if (!onUpdateTags) return;
    const clean = tagDraft
      .trim()
      .toLowerCase()
      .replace(/^#/, '')
      .replace(/\s+/g, '-');
    if (clean && !doc.tags.includes(clean)) {
      onUpdateTags([...doc.tags, clean]);
    }
    setTagDraft('');
    setAddingTag(false);
  };

  // Format Switcher Dropdown Sections
  const formatSections: DropdownSection[] = [
    {
      title:
        detection && !doc.formatLocked
          ? `Automatisch erkannt (${Math.round(detection.confidence * 100)}%)`
          : 'Format manuell gewählt',
      items: (Object.keys(FORMAT_META) as DocumentFormat[]).map((fmt) => ({
        id: `fmt-${fmt}`,
        label: FORMAT_META[fmt].label,
        icon: <FormatGlyphSvg format={fmt} size={16} />,
        active: doc.format === fmt,
        onSelect: () => onChangeFormat(fmt, true),
      })),
    },
    ...(doc.formatLocked
      ? [
          {
            items: [
              {
                id: 'fmt-auto',
                label: 'Auto-Erkennung reaktivieren',
                icon: <Sparkles className="h-3.5 w-3.5" />,
                onSelect: () =>
                  onChangeFormat(detectDocumentFormat(draftContent, doc.path).format, false),
              },
            ],
          },
        ]
      : []),
  ];

  // Context-filtered XML Tag Dropdown (ONLY rendered for XML & Markdown)
  const xmlTagSections: DropdownSection[] = [
    {
      title: 'Prompt-XML Sektion einfügen',
      items: PROMPT_XML_TAGS.map((entry) => ({
        id: `xml-${entry.tag}`,
        label: `<${entry.tag}>`,
        description: entry.desc,
        icon: <CodeXml className="h-3.5 w-3.5" />,
        onSelect: () => handleWrapSelectionXml(entry.tag),
      })),
    },
  ];

  // Context-filtered Transform Dropdown (tailored to active format!)
  const transformSections: DropdownSection[] = [
    ...(isJsonLike
      ? [
          {
            title: 'JSON Struktur',
            items: [
              {
                id: 'tr-pretty',
                label: 'Schön formatieren (Pretty-Print)',
                icon: <Braces className="h-3.5 w-3.5" />,
                onSelect: () => handleApplyTransform('pretty-json'),
              },
              {
                id: 'tr-minify',
                label: 'Komprimieren (Minify)',
                icon: <Code2 className="h-3.5 w-3.5" />,
                onSelect: () => handleApplyTransform('minify-json'),
              },
            ],
          },
        ]
      : []),
    ...(isPromptFormat
      ? [
          {
            title: 'Prompt & Markdown',
            items: [
              {
                id: 'tr-unwrap',
                label: 'Äußeren XML-Tag entfernen',
                onSelect: () => handleApplyTransform('unwrap-xml'),
              },
              {
                id: 'tr-strip-md',
                label: 'Markdown-Formatierung entfernen',
                onSelect: () => handleApplyTransform('strip-markdown'),
              },
            ],
          },
        ]
      : []),
    {
      title: 'Zeilen & Text',
      items: [
        {
          id: 'tr-sort',
          label: 'Zeilen aufsteigend sortieren',
          onSelect: () => handleApplyTransform('sort-asc'),
        },
        {
          id: 'tr-dedupe',
          label: 'Doppelte Zeilen entfernen',
          onSelect: () => handleApplyTransform('dedupe-lines'),
        },
        {
          id: 'tr-trim',
          label: 'Überflüssige Leerzeichen bereinigen',
          onSelect: () => handleApplyTransform('trim-whitespace'),
        },
        {
          id: 'tr-kebab',
          label: 'In kebab-case umwandeln',
          onSelect: () => handleApplyTransform('kebab-case'),
        },
        {
          id: 'tr-snake',
          label: 'In snake_case umwandeln',
          onSelect: () => handleApplyTransform('snake-case'),
        },
      ],
    },
  ];

  // CopyQ / Pastebot Split-Copy Filter Menu (attached chevron right next to instant "Kopieren")
  const splitCopySections: DropdownSection[] = [
    {
      title: 'CopyQ & Pastebot Kopier-Filter',
      items: [
        {
          id: 'copy-plain',
          label: 'Als Klartext kopieren',
          description: 'Ohne Markdown-Syntax & Formatierung',
          icon: <RemoveFormatting className="h-3.5 w-3.5" />,
          onSelect: () =>
            onCopyToClipboard(
              applyTextTransform(draftContent, 'strip-markdown'),
              `${doc.title} (Klartext)`,
            ),
        },
        ...(onAppendCopyToClipboard
          ? [
              {
                id: 'copy-append',
                label: 'An Zwischenablage anhängen',
                description: 'CopyQ Append-Copy an letzten kopierten Text',
                icon: <ClipboardPlus className="h-3.5 w-3.5" />,
                onSelect: () => onAppendCopyToClipboard(draftContent, doc.title),
              },
            ]
          : []),
        {
          id: 'copy-trim',
          label: 'Bereinigt kopieren',
          description: 'Überflüssige Leerzeichen & Leerzeilen entfernen',
          icon: <Sparkles className="h-3.5 w-3.5" />,
          onSelect: () =>
            onCopyToClipboard(
              applyTextTransform(draftContent, 'trim-whitespace'),
              `${doc.title} (Bereinigt)`,
            ),
        },
        {
          id: 'copy-clean-urls',
          label: 'URL-Tracker entfernen & kopieren',
          description: 'Entfernt utm_*, fbclid, gclid aus allen Links',
          icon: <Link2 className="h-3.5 w-3.5" />,
          onSelect: () => {
            const { cleaned, removedCount } = stripUrlTrackingParams(draftContent);
            onCopyToClipboard(
              cleaned,
              removedCount > 0
                ? `${doc.title} (${removedCount} URL-Tracker entfernt)`
                : `${doc.title} (Links sauber)`,
            );
          },
        },
        ...(secretCount > 0
          ? [
              {
                id: 'copy-safe-redacted',
                label: 'Sicher ohne Secrets kopieren',
                description: `${secretCount} Geheimnisse beim Kopieren schwärzen`,
                icon: <ShieldCheck className="h-3.5 w-3.5" />,
                tone: 'accent' as const,
                onSelect: () => {
                  const safe = redactSecrets(draftContent).redactedText;
                  onCopyToClipboard(safe, `${doc.title} (Secrets geschwärzt)`);
                },
              },
            ]
          : []),
      ],
    },
    {
      title: 'Formatieren & Gruppieren',
      items: [
        {
          id: 'copy-codeblock',
          label: 'Als Codeblock kopieren',
          description: `In \`\`\`${doc.format === 'plaintext' ? '' : doc.format} ... \`\`\` einbetten`,
          icon: <Code2 className="h-3.5 w-3.5" />,
          onSelect: () => {
            const lang = doc.format === 'plaintext' ? '' : doc.format;
            onCopyToClipboard(`\`\`\`${lang}\n${draftContent}\n\`\`\``, `${doc.title} (Codeblock)`);
          },
        },
        {
          id: 'copy-quote',
          label: 'Als Zitat kopieren (> ...)',
          icon: <Quote className="h-3.5 w-3.5" />,
          onSelect: () => {
            const quoted = draftContent
              .split('\n')
              .map((line) => (line ? `> ${line}` : '>'))
              .join('\n');
            onCopyToClipboard(quoted, `${doc.title} (Zitat)`);
          },
        },
        ...(!isGov && onAddDocToCopyQueue
          ? [
              {
                id: 'copy-add-group',
                label: 'In Kopier-Gruppe aufnehmen',
                description: 'Mit weiteren Clips sortieren & gesammelt kopieren',
                icon: <ListOrdered className="h-3.5 w-3.5" />,
                shortcut: 'Strg+⇧+G',
                onSelect: onAddDocToCopyQueue,
              },
            ]
          : []),
      ],
    },
  ];

  // Secondary Overflow Menu ("⋯ Menü") — keeps the primary action bar calm and fast
  const moreSections: DropdownSection[] = [
    {
      title: 'Clip & Bibliothek',
      items: [
        {
          id: 'more-dup',
          label: 'Eintrag duplizieren',
          description: 'Sofort eine bearbeitbare Kopie anlegen',
          icon: <CopyPlus className="h-3.5 w-3.5" />,
          onSelect: onDuplicateActive,
        },
        {
          id: 'more-library',
          label: 'Als Vorlage / Snippet speichern',
          description: 'In die wiederverwendbare Bibliothek übernehmen',
          icon: <BookPlus className="h-3.5 w-3.5" />,
          onSelect: onSaveToLibrary,
        },
        ...(onUpdateNote
          ? [
              {
                id: 'more-note',
                label: doc.note ? 'Clip-Notiz bearbeiten' : 'CopyQ-Notiz hinzufügen',
                description: 'Kurze Notiz direkt am Clip anheften',
                icon: <StickyNote className="h-3.5 w-3.5" />,
                onSelect: () => setEditingNote(true),
              },
            ]
          : []),
      ],
    },
    {
      title: 'Export & Ansicht',
      items: [
        {
          id: 'more-download',
          label: 'Als lokale Datei herunterladen',
          icon: <Download className="h-3.5 w-3.5" />,
          onSelect: handleDownloadFile,
        },
        ...(splitCompareOpen && secondaryDoc
          ? [
              {
                id: 'more-diff',
                label: `Diff mit „${secondaryDoc.title}“`,
                icon: <GitCompareArrows className="h-3.5 w-3.5" />,
                onSelect: onOpenDiffWithSecondary,
              },
            ]
          : []),
        ...(viewMode === 'split' && onResetEditorSplit
          ? [
              {
                id: 'more-reset-split',
                label: 'Split-Breite zurücksetzen (50/50)',
                icon: <SplitSquareHorizontal className="h-3.5 w-3.5" />,
                onSelect: onResetEditorSplit,
              },
            ]
          : []),
      ],
    },
  ];

  const activeToolsCount =
    (findOpen ? 1 : 0) +
    (isMarkdownDoc && mdToolbarConfig.placement !== 'hidden' ? 1 : 0) +
    (doc.bookmarks.includes(cursorLine) ? 1 : 0);

  const commitNote = () => {
    if (onUpdateNote) {
      onUpdateNote(noteDraft.trim());
    }
    setEditingNote(false);
  };

  return (
    <main className="studio-panel relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
      {/* Zone B Contextual Governance Header (ONLY rendered in LLM & Coding section) */}
      {isGov && (
        <div
          className="flex items-center justify-between gap-2 border-b px-2.5 py-1"
          style={{
            backgroundColor: 'var(--zone-b-tint)',
            borderColor: 'var(--zone-b-border)',
          }}
        >
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <ShieldAlert
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: 'var(--zone-b-accent-strong)' }}
            />
            <span
              className="shrink-0 font-semibold"
              style={{ color: 'var(--zone-b-accent-strong)' }}
            >
              Governance-Tresor
            </span>
            {doc.targetAgents.length > 0 && (
              <span
                className="truncate font-mono text-[11px]"
                style={{ color: 'var(--text-secondary)' }}
              >
                · {doc.targetAgents.join(' · ')}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <StudioIconButton
              icon={
                schreibschutzEnabled ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />
              }
              label={schreibschutzEnabled ? 'Schreibschutz aktiv' : 'Schreibschutz aus'}
              hint="Erfordert Myers-Diff-Prüfung vor dem Speichern sicherheitskritischer Agenten-Felder"
              status={schreibschutzEnabled ? 'Geschützt' : 'Direkt-Speichern'}
              tone="zone-b"
              active={false}
              showLabel
              size="sm"
              onClick={onToggleSchreibschutz}
            />

            {isDirty && (
              <>
                <StudioIconButton
                  icon={<RotateCcw className="h-3.5 w-3.5" />}
                  label="Verwerfen"
                  hint="Ungespeicherte Entwurfsänderungen zurücksetzen"
                  size="sm"
                  showLabel={guidedMode}
                  onClick={onDiscardDraft}
                />
                <StudioIconButton
                  icon={<Save className="h-3.5 w-3.5" />}
                  label="Prüfen & Speichern"
                  hint="Änderungen im Myers-Diff prüfen und freigeben"
                  tone="zone-b"
                  active
                  showLabel
                  size="sm"
                  onClick={onCommitZoneBSave}
                />
              </>
            )}
          </div>
        </div>
      )}

      {/* Compact Primary Document Header with Editable Title, Breadcrumb, Folder & Inline Tags */}
      <div
        className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b px-2.5 py-1"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <div className="flex min-w-[200px] flex-1 items-center gap-2">
          {/* Clickable SVG Format Glyph Dropdown */}
          <StudioDropdown
            icon={<FormatGlyphSvg format={doc.format} size={17} />}
            label={FORMAT_META[doc.format].short}
            hint={`Format: ${FORMAT_META[doc.format].label} — klicken zum Wechseln`}
            showLabel={guidedMode}
            showChevron={false}
            size="sm"
            sections={formatSections}
          />

          <div className="min-w-0 flex-1">
            <StudioTooltip
              title="Dokumenttitel bearbeiten"
              hint="Direkt hineinklicken, um diesen Eintrag umzubenennen"
              side="bottom"
              className="block w-full"
            >
              <input
                type="text"
                value={doc.title}
                onChange={(e) => onChangeTitle(e.target.value)}
                aria-label="Dokumenttitel"
                className="w-full rounded border border-transparent bg-transparent px-1 -mx-1 text-[13px] font-bold leading-tight tracking-tight outline-none transition-colors hover:border-[var(--border-hairline)] focus:border-[var(--zone-a-accent)] focus:bg-[var(--bg-canvas)]"
                style={{ color: 'var(--text-primary)' }}
              />
            </StudioTooltip>

            <div
              className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[10.5px]"
              style={{ color: 'var(--text-muted)' }}
            >
              {/* Quick Folder Switcher for Workspace Docs */}
              {!isGov && onChangeFolder && workspaceFolders.length > 0 ? (
                <StudioTooltip
                  title="Sammlung wechseln"
                  hint="Verschiebt diesen Clip sofort in eine andere Sammlung"
                >
                  <label className="inline-flex items-center gap-1">
                    <FolderOpen className="h-3 w-3 shrink-0 opacity-75" />
                    <select
                      aria-label="Sammlung des aktiven Dokuments"
                      value={doc.folderId}
                      onChange={(e) => onChangeFolder(e.target.value as FolderId)}
                      className="cursor-pointer rounded bg-transparent pr-1 text-[10.5px] font-medium outline-none hover:text-[var(--text-primary)]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {workspaceFolders.map((f) => (
                        <option
                          key={f.id}
                          value={f.id}
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </StudioTooltip>
              ) : (
                <span className="truncate">{doc.path}</span>
              )}

              {activeSymbol && (
                <>
                  <ChevronRight className="h-3 w-3 shrink-0 opacity-60" />
                  <StudioTooltip
                    title="Zur Sektion springen"
                    hint={`Springt direkt zu Zeile ${activeSymbol.line} im Quelltext`}
                  >
                    <button
                      type="button"
                      onClick={() => jumpToLine(activeSymbol.line)}
                      className="shrink-0 hover:underline"
                      style={{
                        color: isGov ? 'var(--zone-b-accent-strong)' : 'var(--zone-a-accent-strong)',
                      }}
                    >
                      {activeSymbol.label}
                    </button>
                  </StudioTooltip>
                </>
              )}

              {/* Compact Inline Tags Editor */}
              {!isGov && onUpdateTags && (
                <div className="flex flex-wrap items-center gap-1 pl-1">
                  {doc.tags.slice(0, 4).map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-0.5 rounded border px-1 py-0 font-mono text-[9.5px]"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-hairline)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      #{tag}
                      <StudioTooltip title={`Tag #${tag} entfernen`}>
                        <button
                          type="button"
                          onClick={() => onUpdateTags(doc.tags.filter((t) => t !== tag))}
                          aria-label={`Tag ${tag} entfernen`}
                          className="opacity-60 hover:opacity-100"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </StudioTooltip>
                    </span>
                  ))}
                  {addingTag ? (
                    <input
                      type="text"
                      autoFocus
                      value={tagDraft}
                      onChange={(e) => setTagDraft(e.target.value)}
                      onBlur={commitHeaderTag}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitHeaderTag();
                        } else if (e.key === 'Escape') {
                          setAddingTag(false);
                          setTagDraft('');
                        }
                      }}
                      placeholder="tag..."
                      aria-label="Neuen Tag eingeben"
                      className="w-16 rounded border px-1 py-0 font-mono text-[9.5px] outline-none"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--zone-a-accent)',
                        color: 'var(--text-primary)',
                      }}
                    />
                  ) : (
                    <StudioTooltip title="Tag hinzufügen" hint="Schlagwort für schnelle Suche ergänzen">
                      <button
                        type="button"
                        onClick={() => setAddingTag(true)}
                        aria-label="Tag hinzufügen"
                        className="inline-flex items-center gap-0.5 rounded border border-dashed px-1 py-0 text-[9.5px] opacity-70 transition-opacity hover:opacity-100"
                        style={{
                          borderColor: 'var(--border-strong)',
                          color: 'var(--text-muted)',
                        }}
                      >
                        <Tag className="h-2.5 w-2.5" />
                        <span>+</span>
                      </button>
                    </StudioTooltip>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right: Prev/Next Element Stepper + Compact View Mode Switcher + Token Ring */}
        <div className="flex shrink-0 items-center gap-1.5">
          {onStepDocument && totalVisibleDocs > 1 && (
            <div
              className="flex items-center rounded-md border p-0.5"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
              }}
            >
              <StudioIconButton
                icon={<ArrowUp className="h-3 w-3" />}
                label="Vorheriges Element"
                hint="Zum vorherigen Eintrag in der Liste springen"
                shortcut="Strg+↑"
                size="sm"
                onClick={() => onStepDocument('prev')}
              />
              <span
                className="px-1 font-mono text-[10px] font-semibold tabular-nums"
                style={{ color: 'var(--text-muted)' }}
                aria-label={`Eintrag ${activeDocIndex + 1} von ${totalVisibleDocs}`}
              >
                {activeDocIndex >= 0 ? `${activeDocIndex + 1}/${totalVisibleDocs}` : `–/${totalVisibleDocs}`}
              </span>
              <StudioIconButton
                icon={<ArrowDown className="h-3 w-3" />}
                label="Nächstes Element"
                hint="Zum nächsten Eintrag in der Liste springen"
                shortcut="Strg+↓"
                size="sm"
                onClick={() => onStepDocument('next')}
              />
            </div>
          )}

          <div
            className="flex items-center rounded-md border p-0.5"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
            }}
          >
            {(
              [
                {
                  id: 'live-preview',
                  label: 'Vorschau',
                  hint: 'Obsidian Live-Vorschau: Nur der angeklickte Abschnitt zeigt das Originalformat, der Rest bleibt formatierte Vorschau',
                  icon: Eye,
                },
                {
                  id: 'split',
                  label: 'Split',
                  hint: 'Quelltext & Live-Vorschau nebeneinander bearbeiten',
                  icon: SplitSquareHorizontal,
                },
                {
                  id: 'source',
                  label: 'Quelltext',
                  hint: 'Reiner Code-Editor mit Zeilennummern & Shortcuts',
                  icon: Code2,
                },
                {
                  id: 'reading',
                  label: 'Lesen',
                  hint: 'Ablenkungsfreier, schreibgeschützter Lesemodus',
                  icon: BookOpen,
                },
              ] as const
            ).map((mode) => {
              const Icon = mode.icon;
              const active = viewMode === mode.id;
              return (
                <StudioIconButton
                  key={mode.id}
                  icon={<Icon className="h-3.5 w-3.5" />}
                  label={mode.label}
                  hint={mode.hint}
                  shortcut={mode.id === 'split' ? 'Strg+E' : undefined}
                  active={active}
                  showLabel={guidedMode}
                  size="sm"
                  onClick={() => onChangeViewMode(mode.id)}
                />
              );
            })}
          </div>

          {/* Radial SVG Token Capacity Micro-Gauge (only when Token Budget enabled) */}
          {settings.enableTokenBudget && (
            <StudioIconButton
              icon={<TokenRingSvg ratio={ringRatio} status={ringStatus} zone={doc.zone} size={19} />}
              label={`${tokens.toLocaleString('de-DE')} Tokens`}
              hint={
                doc.agentKind === 'agents-md'
                  ? `Codex 32-KiB Limit: ${bytesUtf8} / ${CODEX_32KIB_BYTES} Bytes — klicken für Details`
                  : 'Live Token-Budget & Prompt-Caching im Werkzeug-Panel öffnen'
              }
              size="sm"
              onClick={() => onOpenInspectorTab('tokens')}
            />
          )}
        </div>
      </div>

      {/* Optional CopyQ Clip-Notiz Strip (only rendered when note is present or being edited) */}
      {(doc.note || editingNote) && (
        <div
          className="flex items-center justify-between gap-2 border-b px-2.5 py-1 text-[11px]"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-hairline)',
          }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <StickyNote
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: isGov ? 'var(--zone-b-accent-strong)' : 'var(--zone-a-accent-strong)' }}
            />
            {editingNote ? (
              <input
                type="text"
                autoFocus
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                onBlur={commitNote}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitNote();
                  } else if (e.key === 'Escape') {
                    setNoteDraft(doc.note ?? '');
                    setEditingNote(false);
                  }
                }}
                placeholder="Notiz zu diesem Clip eingeben (Enter speichert)..."
                aria-label="Clip-Notiz bearbeiten"
                className="w-full rounded border px-1.5 py-0.5 text-[11px] outline-none"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--zone-a-accent)',
                  color: 'var(--text-primary)',
                }}
              />
            ) : (
              <button
                type="button"
                onClick={() => onUpdateNote && setEditingNote(true)}
                className="min-w-0 flex-1 truncate text-left italic hover:underline"
                style={{ color: 'var(--text-secondary)' }}
              >
                {doc.note}
              </button>
            )}
          </div>
          {!editingNote && onUpdateNote && (
            <button
              type="button"
              onClick={() => onUpdateNote('')}
              aria-label="Clip-Notiz entfernen"
              className="rounded p-0.5 opacity-60 hover:opacity-100"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

      {/* Streamlined Compact Action Strip: Instant Split-Copy + Essential Controls + Collapsible Werkzeuge + ⋯ Menü */}
      <div
        className="flex items-center justify-between gap-1 overflow-x-auto border-b px-2.5 py-1"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-hairline)',
        }}
      >
        <div className="flex shrink-0 items-center gap-1">
          {/* PRIMARY SPLIT-COPY BUTTON: Instant 1-Click Copy + Attached CopyQ/Pastebot Filter Menu */}
          <div className="inline-flex shrink-0 items-center">
            <StudioTooltip
              title={copiedState ? 'Kopiert!' : 'Sofort kopieren'}
              hint="Gesamten Inhalt direkt in die Zwischenablage kopieren"
              shortcut="Strg+⇧+C"
              side="bottom"
            >
              <button
                type="button"
                data-testid="primary-copy-btn"
                onClick={handleCopyDoc}
                aria-label={copiedState ? 'Kopiert' : 'Kopieren'}
                className="studio-icon-btn inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-l-md border px-2 text-[11px] font-semibold text-white transition-opacity hover:opacity-95"
                style={{
                  backgroundColor: copiedState
                    ? 'var(--status-ok)'
                    : isGov
                      ? 'var(--zone-b-accent)'
                      : 'var(--zone-a-accent)',
                  borderColor: copiedState
                    ? 'var(--status-ok)'
                    : isGov
                      ? 'var(--zone-b-accent)'
                      : 'var(--zone-a-accent)',
                }}
              >
                {copiedState ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedState ? 'Kopiert' : 'Kopieren'}</span>
              </button>
            </StudioTooltip>
            <div className="-ml-px">
              <StudioDropdown
                icon={<ChevronDown className="h-3 w-3" />}
                label="Kopier-Optionen"
                hint="Klartext, Anhängen (CopyQ), URL-Tracker entfernen, Codeblock, Zitat"
                showChevron={false}
                tone={isGov ? 'zone-b' : 'zone-a'}
                align="left"
                size="sm"
                dataTestId="split-copy-menu"
                triggerClassName="rounded-l-none rounded-r-md border-l-white/25"
                sections={splitCopySections}
              />
            </div>
          </div>

          {/* 1-Click Add to Copy Group (Grouped Multi-Copy) */}
          {!isGov && onAddDocToCopyQueue && (
            <StudioIconButton
              icon={<ListOrdered className="h-3.5 w-3.5" />}
              label={isDocInCopyQueue ? 'In Gruppe' : '+ Gruppe'}
              hint="Diesen Clip zur Kopier-Gruppe hinzufügen (Reihenfolge ändern & alle zusammen kopieren)"
              shortcut="Strg+⇧+G"
              active={isDocInCopyQueue}
              badgeCount={copyQueueCount > 0 ? copyQueueCount : undefined}
              showLabel
              size="sm"
              onClick={onAddDocToCopyQueue}
            />
          )}

          {/* Fast Pin Toggle */}
          <StudioIconButton
            icon={<Pin className="h-3.5 w-3.5" />}
            label={doc.pinned ? 'Lösen' : 'Anheften'}
            hint={doc.pinned ? 'Fixierung oben in der Liste aufheben' : 'Eintrag dauerhaft oben in der Liste anheften'}
            status={doc.pinned ? 'Angeheftet' : undefined}
            active={doc.pinned}
            size="sm"
            onClick={onTogglePinActive}
          />

          {/* Contextual Undo / Redo (only shown in edit views or when history exists) */}
          {(isEditableView || canUndo || canRedo) && (
            <>
              <span
                className="mx-0.5 h-4 w-px shrink-0"
                style={{ backgroundColor: 'var(--border-hairline)' }}
                aria-hidden="true"
              />
              <StudioIconButton
                icon={<Undo2 className="h-3.5 w-3.5" />}
                label="Rückgängig"
                hint="Letzte Bearbeitung oder Transformation rückgängig machen"
                shortcut="Strg+Z"
                disabled={!canUndo}
                disabledHint="Keine Änderungen zum Rückgängig machen"
                size="sm"
                onClick={handleUndo}
              />
              <StudioIconButton
                icon={<Redo2 className="h-3.5 w-3.5" />}
                label="Wiederholen"
                hint="Rückgängig gemachte Änderung erneut anwenden"
                shortcut="Strg+Y"
                disabled={!canRedo}
                disabledHint="Keine Schritte zum Wiederholen"
                size="sm"
                onClick={handleRedo}
              />
            </>
          )}

          <span
            className="mx-0.5 h-4 w-px shrink-0"
            style={{ backgroundColor: 'var(--border-hairline)' }}
            aria-hidden="true"
          />

          {/* COLLAPSIBLE INLINE WERKZEUGE CLUSTER: Keeps toolbar calm; expands all secondary tools on 1 click */}
          <StudioCollapsibleGroup
            id="editor-tools"
            label="Werkzeuge"
            hint="Suchen & Ersetzen, Transformieren, XML/JSON-Werkzeuge, Markdown-Bar & Lesezeichen ein-/ausklappen"
            icon={<Wrench className="h-3 w-3" />}
            expanded={toolsExpanded}
            onToggle={() => setToolsExpanded((v) => !v)}
            activeCount={activeToolsCount}
            tone={isGov ? 'zone-b' : 'zone-a'}
            showLabel
          >
            <StudioIconButton
              icon={<Search className="h-3.5 w-3.5" />}
              label="Suchen & Ersetzen"
              hint="Im aktiven Dokument suchen, springen und gezielt ersetzen"
              shortcut="Strg+H"
              active={findOpen}
              showLabel={guidedMode}
              size="sm"
              onClick={() => (findOpen ? setFindOpen(false) : openFindBar(true))}
            />

            {isPromptFormat && (
              <StudioDropdown
                icon={<CodeXml className="h-3.5 w-3.5" />}
                label="XML-Tag"
                hint="Auswahl oder Block in farbcodierten Prompt-XML-Tag einbetten"
                showLabel={guidedMode}
                size="sm"
                sections={xmlTagSections}
              />
            )}

            {isStructuredFormat && (
              <>
                {isJsonLike && (
                  <StudioIconButton
                    icon={<Braces className="h-3.5 w-3.5" />}
                    label="Formatieren"
                    hint="JSON sauber einrücken (Pretty-Print, per Strg+Z umkehrbar)"
                    size="sm"
                    showLabel={guidedMode}
                    onClick={() => handleApplyTransform('pretty-json')}
                  />
                )}
                <StudioIconButton
                  icon={<ArrowRightLeft className="h-3.5 w-3.5" />}
                  label="Konvertieren"
                  hint="Verlustbewusst nach JSON / JSONC / YAML / TOML umwandeln"
                  size="sm"
                  showLabel={guidedMode}
                  onClick={() => onOpenInspectorTab('converter')}
                />
              </>
            )}

            <StudioDropdown
              icon={<Wand2 className="h-3.5 w-3.5" />}
              label="Transformieren"
              hint="Format-spezifische Text- & Struktur-Transformationen"
              showLabel={guidedMode}
              size="sm"
              sections={transformSections}
            />

            {isMarkdownDoc && (
              <StudioIconButton
                icon={<Puzzle className="h-3.5 w-3.5" />}
                label="MD Editor-Bar"
                hint={
                  mdToolbarConfig.placement === 'hidden'
                    ? 'Obsidian-artige Markdown-Bearbeitungsleiste einblenden'
                    : `MD-Bar aktiv (${mdToolbarConfig.placement === 'floating' ? 'Schwebend cMenu' : 'Oben angedockt'}) — klicken zum Umschalten`
                }
                status={
                  mdToolbarConfig.placement === 'hidden'
                    ? 'Ausgeblendet'
                    : mdToolbarConfig.placement === 'floating'
                      ? 'cMenu'
                      : 'Angedockt'
                }
                active={mdToolbarConfig.placement !== 'hidden'}
                showLabel={guidedMode}
                size="sm"
                onClick={() => {
                  setMdToolbarConfig((prev) => ({
                    ...prev,
                    placement: prev.placement === 'hidden' ? 'docked' : 'hidden',
                  }));
                  if (!isEditableView) onChangeViewMode('split');
                }}
              />
            )}

            <StudioIconButton
              icon={<Bookmark className="h-3.5 w-3.5" />}
              label={`Lesezeichen Z.${cursorLine}`}
              hint="Aktuelle Cursor-Zeile als Lesezeichen markieren oder lösen"
              status={doc.bookmarks.includes(cursorLine) ? 'Markiert' : undefined}
              active={doc.bookmarks.includes(cursorLine)}
              size="sm"
              onClick={() => onToggleBookmark(cursorLine)}
            />
          </StudioCollapsibleGroup>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {/* Quick Edit switch only when user is in read-only Reading mode (Live-Preview is directly editable!) */}
          {viewMode === 'reading' && (
            <StudioIconButton
              icon={<Pencil className="h-3.5 w-3.5" />}
              label="Bearbeiten"
              hint="In die Obsidian Live-Vorschau wechseln (Abschnitte per Klick direkt bearbeiten)"
              shortcut="Strg+E"
              tone={isGov ? 'zone-b' : 'zone-a'}
              showLabel
              size="sm"
              onClick={() => {
                onChangeViewMode('live-preview');
                requestAnimationFrame(() => liveEditorRef.current?.focusCurrentOrFirst());
              }}
            />
          )}

          {/* CONTEXTUAL ALERT: Only appears if secrets exist AND Secret Scanner enabled */}
          {secretCount > 0 && (
            <StudioIconButton
              icon={<ShieldAlert className="h-3.5 w-3.5" />}
              label="Secrets schwärzen"
              hint={`${secretCount} erkannte Geheimnisse sofort sicher durch Platzhalter ersetzen`}
              tone="danger"
              badgeCount={secretCount}
              showLabel
              size="sm"
              onClick={onRedactCurrentDoc}
            />
          )}

          <StudioDropdown
            icon={<MoreHorizontal className="h-3.5 w-3.5" />}
            label="Weitere Optionen"
            hint="Duplizieren, Als Vorlage, Clip-Notiz, Herunterladen & Diff"
            showChevron={false}
            align="right"
            size="sm"
            dataTestId="editor-more-menu"
            sections={moreSections}
          />
        </div>
      </div>

      {/* Obsidian-Style Modular Markdown Editor-Bar Plugin (Docked Mode) */}
      {isMarkdownDoc && isEditableView && mdToolbarConfig.placement === 'docked' && (
        <MarkdownEditorBar
          config={mdToolbarConfig}
          onChangeConfig={setMdToolbarConfig}
          allDocs={allDocs}
          activeDocId={doc.id}
          onInline={handleMdInline}
          onHeading={handleMdHeading}
          onLineMode={handleMdLineMode}
          onCycleTask={handleMdCycleTask}
          onInsertCallout={handleMdInsertCallout}
          onInsertTable={handleMdInsertTable}
          onFormatTables={handleMdFormatTables}
          onInsertCodeBlock={handleMdInsertCodeBlock}
          onInsertMathBlock={handleMdInsertMathBlock}
          onInsertHorizontalRule={handleMdInsertHr}
          onInsertFootnote={handleMdInsertFootnote}
          onInsertToc={handleMdInsertToc}
          onEnsureFrontmatter={handleMdEnsureFrontmatter}
          onInsertDate={handleMdInsertDate}
          onInsertWikiLinkTarget={handleMdInsertWikiLinkTarget}
          onClearMarkdown={() => handleApplyTransform('strip-markdown')}
        />
      )}

      {/* Inline Find & Replace Bar (Strg+H) */}
      {findOpen && (
        <div
          role="region"
          aria-label="Suchen und Ersetzen im Dokument"
          className="flex flex-wrap items-center gap-1 border-b px-2.5 py-1"
          style={{
            backgroundColor: 'var(--bg-surface-muted)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div
            className="flex min-w-[160px] flex-1 max-w-xs items-center gap-1.5 rounded-md border px-2 py-1"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: findQuery ? 'var(--zone-a-accent)' : 'var(--border-hairline)',
            }}
          >
            <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
            <input
              ref={findInputRef}
              type="text"
              value={findQuery}
              onChange={(e) => {
                setFindQuery(e.target.value);
                setActiveMatchIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setFindOpen(false);
                  if (viewMode === 'live-preview') liveEditorRef.current?.focusCurrentOrFirst();
                  else textareaRef.current?.focus();
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  focusMatchAt(e.shiftKey ? clampedMatchIdx - 1 : clampedMatchIdx + 1);
                }
              }}
              placeholder="Suchen..."
              aria-label="Suchbegriff im Dokument"
              className="w-full bg-transparent font-mono text-xs outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
            <span
              className="shrink-0 font-mono text-[10px] tabular-nums"
              style={{
                color:
                  findQuery && matches.length === 0 ? 'var(--status-err)' : 'var(--text-muted)',
              }}
            >
              {findQuery
                ? matches.length > 0
                  ? `${clampedMatchIdx + 1}/${matches.length}`
                  : '0 Treffer'
                : ''}
            </span>
          </div>

          <div className="flex items-center gap-0.5">
            <StudioTooltip
              title="Groß-/Kleinschreibung beachten"
              status={caseSensitive ? 'Aktiv' : 'Aus'}
            >
              <button
                type="button"
                aria-label="Groß-/Kleinschreibung beachten"
                aria-pressed={caseSensitive}
                onClick={() => setCaseSensitive((v) => !v)}
                className="flex h-6 items-center justify-center rounded border px-1.5 font-mono text-[10.5px] font-bold transition-colors"
                style={{
                  backgroundColor: caseSensitive ? 'var(--zone-a-tint)' : 'var(--bg-canvas)',
                  borderColor: caseSensitive ? 'var(--zone-a-accent)' : 'var(--border-hairline)',
                  color: caseSensitive ? 'var(--zone-a-accent-strong)' : 'var(--text-secondary)',
                }}
              >
                Aa
              </button>
            </StudioTooltip>

            <StudioTooltip title="Nur ganze Wörter" status={wholeWord ? 'Aktiv' : 'Aus'}>
              <button
                type="button"
                aria-label="Nur ganze Wörter suchen"
                aria-pressed={wholeWord}
                onClick={() => setWholeWord((v) => !v)}
                className="flex h-6 items-center justify-center rounded border px-1.5 font-mono text-[10.5px] font-bold transition-colors"
                style={{
                  backgroundColor: wholeWord ? 'var(--zone-a-tint)' : 'var(--bg-canvas)',
                  borderColor: wholeWord ? 'var(--zone-a-accent)' : 'var(--border-hairline)',
                  color: wholeWord ? 'var(--zone-a-accent-strong)' : 'var(--text-secondary)',
                }}
              >
                ab
              </button>
            </StudioTooltip>

            <StudioIconButton
              icon={<ArrowUp className="h-3.5 w-3.5" />}
              label="Vorheriger Treffer"
              shortcut="⇧+Enter"
              disabled={matches.length === 0}
              disabledHint="Keine Treffer zum Anspringen"
              size="sm"
              onClick={() => focusMatchAt(clampedMatchIdx - 1)}
            />
            <StudioIconButton
              icon={<ArrowDown className="h-3.5 w-3.5" />}
              label="Nächster Treffer"
              shortcut="Enter"
              disabled={matches.length === 0}
              disabledHint="Keine Treffer zum Anspringen"
              size="sm"
              onClick={() => focusMatchAt(clampedMatchIdx + 1)}
            />
          </div>

          <div
            className="flex min-w-[140px] flex-1 max-w-[220px] items-center gap-1.5 rounded-md border px-2 py-1"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
            }}
          >
            <Replace className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
            <input
              type="text"
              value={replaceQuery}
              onChange={(e) => setReplaceQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setFindOpen(false);
                } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  handleReplaceAll();
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  handleReplaceCurrent();
                }
              }}
              placeholder="Ersetzen durch..."
              aria-label="Ersetzungstext"
              className="w-full bg-transparent font-mono text-xs outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
          </div>

          <div className="flex items-center gap-1">
            <StudioIconButton
              icon={<Replace className="h-3.5 w-3.5" />}
              label="Ersetzen"
              hint="Aktuellen Treffer durch den neuen Text ersetzen"
              disabled={matches.length === 0}
              disabledHint="Kein Treffer ausgewählt"
              showLabel
              size="sm"
              onClick={handleReplaceCurrent}
            />
            <StudioIconButton
              icon={<ReplaceAll className="h-3.5 w-3.5" />}
              label="Alle"
              hint={`Alle ${matches.length} Treffer auf einmal ersetzen (per Strg+Z umkehrbar)`}
              disabled={matches.length === 0}
              disabledHint="Keine Treffer zum Ersetzen gefunden"
              tone="zone-a"
              showLabel
              size="sm"
              onClick={handleReplaceAll}
            />
            <StudioIconButton
              icon={<X className="h-3.5 w-3.5" />}
              label="Suchleiste schließen"
              shortcut="Esc"
              size="sm"
              onClick={() => {
                setFindOpen(false);
                if (viewMode === 'live-preview') liveEditorRef.current?.focusCurrentOrFirst();
                else textareaRef.current?.focus();
              }}
            />
          </div>
        </div>
      )}

      {/* Contextual Selection Quick-Action Bar (appears only when text is selected in editor) */}
      {hasSelection && isEditableView && (
        <div
          role="region"
          aria-label="Schnellaktionen für Textauswahl"
          className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1"
          style={{
            backgroundColor: isGov ? 'var(--zone-b-tint)' : 'var(--zone-a-tint)',
            borderColor: isGov ? 'var(--zone-b-border)' : 'var(--zone-a-border)',
          }}
        >
          <span
            className="font-mono text-[10.5px] font-semibold tabular-nums"
            style={{ color: isGov ? 'var(--zone-b-accent-strong)' : 'var(--zone-a-accent-strong)' }}
          >
            {selectedText.length} Zeichen markiert
          </span>
          <div className="flex flex-wrap items-center gap-1">
            <StudioIconButton
              icon={<Copy className="h-3 w-3" />}
              label="Auswahl kopieren"
              hint="Nur den markierten Textabschnitt kopieren"
              showLabel
              size="sm"
              onClick={() => onCopyToClipboard(selectedText, `${doc.title} (Auswahl)`)}
            />
            <StudioIconButton
              icon={<Sparkles className="h-3 w-3" />}
              label="Bereinigen"
              hint="Überflüssige Leerzeichen in der Markierung entfernen"
              showLabel
              size="sm"
              onClick={() => handleApplyTransform('trim-whitespace')}
            />
            {isPromptFormat && (
              <StudioIconButton
                icon={<CodeXml className="h-3 w-3" />}
                label="<context>"
                hint="Markierung direkt in <context>-Tag einbetten"
                showLabel
                size="sm"
                onClick={() => handleWrapSelectionXml('context')}
              />
            )}
            {onCreateClipFromSelection && (
              <StudioIconButton
                icon={<FilePlus2 className="h-3 w-3" />}
                label="Als neuer Clip"
                hint="Markierten Abschnitt als eigenständigen Eintrag speichern"
                showLabel
                size="sm"
                onClick={() => onCreateClipFromSelection(selectedText)}
              />
            )}
          </div>
        </div>
      )}

      {/* Main Canvas (Source / Live Preview / Split with Edge-Resize / Optional F3 Compare with Edge-Resize) */}
      <div ref={canvasContainerRef} className="flex min-h-0 flex-1 overflow-hidden">
        <div ref={primaryEditorAreaRef} className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {(viewMode === 'source' || viewMode === 'split') && (
            <div
              className={`flex min-h-0 overflow-hidden ${
                viewMode === 'split' ? 'shrink-0 border-r' : 'flex-1'
              }`}
              style={{
                width: viewMode === 'split' ? `${Math.round(editorSplitRatio * 1000) / 10}%` : undefined,
                borderColor: 'var(--border-hairline)',
              }}
            >
              {/* Compact Scroll-Synced Line Number Gutter */}
              <div
                ref={gutterRef}
                className="w-9 shrink-0 select-none overflow-hidden border-r py-2 pr-1 text-right font-mono text-[10.5px] leading-5 tabular-nums"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-muted)',
                }}
              >
                {lines.map((_, idx) => {
                  const ln = idx + 1;
                  const bookmarked = doc.bookmarks.includes(ln);
                  const isCurrentLine = ln === cursorLine;
                  return (
                    <StudioTooltip
                      key={ln}
                      title={bookmarked ? `Lesezeichen Zeile ${ln} entfernen` : `Zeile ${ln} als Lesezeichen merken`}
                      side="right"
                      delayMs={420}
                      className="block w-full"
                    >
                      <button
                        type="button"
                        onClick={() => onToggleBookmark(ln)}
                        aria-label={
                          bookmarked ? `Lesezeichen Zeile ${ln} entfernen` : `Zeile ${ln} merken`
                        }
                        className="block h-5 w-full rounded-l px-1 text-right leading-5 transition-colors hover:bg-[var(--bg-surface-muted)]"
                        style={{
                          backgroundColor: isCurrentLine
                            ? isGov
                              ? 'var(--zone-b-tint)'
                              : 'var(--zone-a-tint)'
                            : 'transparent',
                          color: bookmarked
                            ? isGov
                              ? 'var(--zone-b-accent-strong)'
                              : 'var(--zone-a-accent-strong)'
                            : isCurrentLine
                              ? 'var(--text-primary)'
                              : undefined,
                          fontWeight: bookmarked || isCurrentLine ? 700 : 400,
                        }}
                      >
                        {bookmarked ? '●' : ''}
                        {ln}
                      </button>
                    </StudioTooltip>
                  );
                })}
              </div>

              <textarea
                ref={textareaRef}
                value={draftContent}
                onChange={(e) => {
                  applyEdit(e.target.value);
                  updateCursorFromTextarea(e.currentTarget);
                }}
                onScroll={(e) => {
                  if (gutterRef.current) {
                    gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                  }
                }}
                onClick={(e) => updateCursorFromTextarea(e.currentTarget)}
                onKeyUp={(e) => updateCursorFromTextarea(e.currentTarget)}
                onSelect={(e) => updateCursorFromTextarea(e.currentTarget)}
                onKeyDown={handleTextareaKeyDown}
                spellCheck={false}
                aria-label="Quelltext-Editor"
                className="code-editor h-full w-full resize-none bg-transparent px-2.5 py-2 font-mono text-[12px] leading-5 outline-none"
                style={{ color: 'var(--text-primary)' }}
              />
            </div>
          )}

          {/* Interactive Edge-Resize Splitter between Quelltext & Live-Vorschau in Split Mode */}
          {viewMode === 'split' && onResizeEditorSplit && (
            <ResizeHandle
              orientation="vertical"
              handleId="editor-split"
              label="Verhältnis zwischen Quelltext und Vorschau anpassen (Doppelklick: 50/50)"
              tone={isGov ? 'zone-b' : 'zone-a'}
              onResizeDelta={(deltaPx) => {
                const totalW = primaryEditorAreaRef.current?.clientWidth || 720;
                onResizeEditorSplit(editorSplitRatio + deltaPx / totalW);
              }}
              onReset={onResetEditorSplit}
            />
          )}

          {viewMode === 'live-preview' && (
            <div
              className="min-h-0 min-w-0 flex-1 overflow-y-auto"
              style={{ backgroundColor: 'var(--bg-canvas)' }}
            >
              <ObsidianLiveEditor
                ref={liveEditorRef}
                docId={doc.id}
                content={draftContent}
                format={doc.format}
                isDark={isDark}
                isGov={isGov}
                customTagRules={customTagRules}
                onUpdateTagRule={onUpdateTagRule}
                onResetTagRule={onResetTagRule}
                onApplyContent={handleLiveEditorContentChange}
                onUndo={handleUndo}
                onRedo={handleRedo}
                onToggleMarkdownTask={handleToggleMarkdownTask}
                onOpenWikiLink={onOpenWikiLink}
                onCursorStateChange={(lineNo, sel) => {
                  setCursorLine(lineNo);
                  setSelectionRange(sel);
                }}
                onTriggerMarkdownInline={handleMdInline}
                onTriggerMarkdownCycleTask={handleMdCycleTask}
              />
            </div>
          )}

          {(viewMode === 'split' || viewMode === 'reading') && (
            <div
              className="min-h-0 min-w-0 flex-1 overflow-y-auto"
              style={{ backgroundColor: 'var(--bg-canvas)' }}
            >
              <LivePreviewRenderer
                content={draftContent}
                format={doc.format}
                isDark={isDark}
                readOnly={viewMode === 'reading'}
                customTagRules={customTagRules}
                onUpdateTagRule={onUpdateTagRule}
                onResetTagRule={onResetTagRule}
                onToggleMarkdownTask={handleToggleMarkdownTask}
                onJumpToLine={jumpToLine}
                onOpenWikiLink={onOpenWikiLink}
              />
            </div>
          )}
        </div>

        {/* Interactive Edge-Resize Splitter before F3 Compare Pane */}
        {splitCompareOpen && secondaryDoc && onResizeComparePane && (
          <div className="hidden xl:flex">
            <ResizeHandle
              orientation="vertical"
              handleId="compare"
              label="Breite der Vergleichsansicht (F3) anpassen (Doppelklick zum Zurücksetzen)"
              tone={isGov ? 'zone-b' : 'zone-a'}
              onResizeDelta={(deltaPx) => {
                const totalW = canvasContainerRef.current?.clientWidth || 960;
                onResizeComparePane(comparePaneRatio - deltaPx / totalW);
              }}
              onReset={onResetComparePane}
            />
          </div>
        )}

        {splitCompareOpen && secondaryDoc && (
          <div
            className="hidden min-h-0 shrink-0 flex-col border-l xl:flex"
            style={{
              width: `${Math.round(comparePaneRatio * 1000) / 10}%`,
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <div
              className="flex items-center justify-between border-b px-3 py-2 text-xs"
              style={{ borderColor: 'var(--border-hairline)' }}
            >
              <span
                className="flex min-w-0 items-center gap-2 font-semibold"
                style={{ color: 'var(--text-primary)' }}
              >
                <FormatGlyphSvg format={secondaryDoc.format} size={15} />
                <span className="truncate">{secondaryDoc.title}</span>
              </span>
              <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                Vergleich B
              </span>
            </div>
            <div className="flex-1 overflow-y-auto">
              <LivePreviewRenderer
                content={secondaryDoc.content}
                format={secondaryDoc.format}
                isDark={isDark}
                readOnly
                customTagRules={customTagRules}
                onUpdateTagRule={onUpdateTagRule}
                onResetTagRule={onResetTagRule}
              />
            </div>
          </div>
        )}
      </div>

      {/* Obsidian-Style Modular Markdown Editor-Bar Plugin (Floating cMenu Mode) */}
      {isMarkdownDoc && isEditableView && mdToolbarConfig.placement === 'floating' && (
        <MarkdownEditorBar
          config={mdToolbarConfig}
          onChangeConfig={setMdToolbarConfig}
          allDocs={allDocs}
          activeDocId={doc.id}
          onInline={handleMdInline}
          onHeading={handleMdHeading}
          onLineMode={handleMdLineMode}
          onCycleTask={handleMdCycleTask}
          onInsertCallout={handleMdInsertCallout}
          onInsertTable={handleMdInsertTable}
          onFormatTables={handleMdFormatTables}
          onInsertCodeBlock={handleMdInsertCodeBlock}
          onInsertMathBlock={handleMdInsertMathBlock}
          onInsertHorizontalRule={handleMdInsertHr}
          onInsertFootnote={handleMdInsertFootnote}
          onInsertToc={handleMdInsertToc}
          onEnsureFrontmatter={handleMdEnsureFrontmatter}
          onInsertDate={handleMdInsertDate}
          onInsertWikiLinkTarget={handleMdInsertWikiLinkTarget}
          onClearMarkdown={() => handleApplyTransform('strip-markdown')}
        />
      )}

      {/* Whisper-Quiet Ultra-Compact Studio Footer with Clipboard & Editor Quick-Key Cue */}
      <div
        className="flex h-6 shrink-0 items-center justify-between gap-2 overflow-hidden border-t px-2.5 font-mono text-[10px] whitespace-nowrap tabular-nums"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-hairline)',
          color: 'var(--text-muted)',
        }}
      >
        <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
          <span>
            Z. {cursorLine}/{lines.length}
          </span>
          <span>·</span>
          <span>{tokens} Tok</span>
          <span>·</span>
          <span>{(bytesUtf8 / 1024).toFixed(1)} KB</span>
          {doc.bookmarks.length > 0 && (
            <>
              <span>·</span>
              <span className="truncate">Lesezeichen {doc.bookmarks.join(', ')}</span>
            </>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5 text-[10px]">
          <span className="hidden lg:inline opacity-75">
            Strg+↑/↓ Element · Strg+⇧+C Kopieren · Strg+H Suchen · Esc Liste
          </span>
          <span>·</span>
          <span>
            {isGov ? (isDirty ? 'Entwurf ungespeichert' : 'Tresor synchron') : 'Lokal gesichert'}
          </span>
        </div>
      </div>
    </main>
  );
}
