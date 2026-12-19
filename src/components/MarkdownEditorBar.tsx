/**
 * @fileoverview Obsidian-Style Modular Markdown Editor-Bar Plugin (Editing Toolbar / cMenu).
 *
 * Provides a compact, plugin-configurable Markdown formatting & insertion toolbar
 * exclusively for Markdown documents:
 * - Placement modes: `docked` (compact top bar), `floating` (Obsidian cMenu bottom dock), or `hidden`
 * - Toggleable plugin modules: Formatting, Headings, Lists & Tasks, Obsidian Blocks
 *   (Callouts, Wiki-Link Vault Picker, Interactive Table Grid, Code Blocks, Math, Footnotes),
 *   and Document Helpers (TOC Generator, Frontmatter, Table Formatter, Date, Strip MD)
 * - Portal-rendered popovers so horizontal scrolling on compact viewports never clips menus
 * - Preserves `<textarea>` selection on click (`onMouseDown={(e) => e.preventDefault()}`)
 *
 * @module components/MarkdownEditorBar
 */

import {
  AlignLeft,
  Bold,
  Calendar,
  Check,
  CheckSquare,
  Code,
  Code2,
  EyeOff,
  FileCode2,
  Footprints,
  Heading,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Highlighter,
  Italic,
  Link2,
  Link as LinkIcon,
  List,
  ListChecks,
  ListOrdered,
  ListTree,
  MessageSquarePlus,
  Minus,
  PanelBottom,
  PanelTop,
  Puzzle,
  Quote,
  RemoveFormatting,
  Sigma,
  Strikethrough,
  Table2,
  TableProperties,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  OBSIDIAN_CALLOUTS,
  type MarkdownInlineKind,
  type MarkdownLineMode,
  type ObsidianCalloutType,
} from '../core/markdownEditing.ts';
import type { DocumentRecord } from '../core/types.ts';
import { StudioTooltip } from './StudioPrimitives.tsx';

export type MdToolbarPlacement = 'docked' | 'floating' | 'hidden';

export interface MdToolbarPluginConfig {
  placement: MdToolbarPlacement;
  modules: {
    formatting: boolean;
    headings: boolean;
    lists: boolean;
    obsidianBlocks: boolean;
    docTools: boolean;
  };
}

export const DEFAULT_MD_TOOLBAR_CONFIG: MdToolbarPluginConfig = {
  placement: 'docked',
  modules: {
    formatting: true,
    headings: true,
    lists: true,
    obsidianBlocks: true,
    docTools: true,
  },
};

export const MD_TOOLBAR_STORAGE_KEY = 'contextdeck_md_toolbar_plugin_v1';

export function loadMdToolbarConfig(): MdToolbarPluginConfig {
  try {
    const raw = localStorage.getItem(MD_TOOLBAR_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<MdToolbarPluginConfig>;
      return {
        placement: parsed.placement ?? DEFAULT_MD_TOOLBAR_CONFIG.placement,
        modules: {
          ...DEFAULT_MD_TOOLBAR_CONFIG.modules,
          ...(parsed.modules ?? {}),
        },
      };
    }
  } catch {
    // Fallback cleanly to defaults
  }
  return DEFAULT_MD_TOOLBAR_CONFIG;
}

type ActivePopoverId = 'headings' | 'callout' | 'table' | 'wikilink' | 'codeblock' | 'plugin' | null;

const CODE_LANGUAGES = [
  { id: 'ts', label: 'TypeScript', hint: '```ts' },
  { id: 'bash', label: 'Bash / Shell', hint: '```bash' },
  { id: 'json', label: 'JSON', hint: '```json' },
  { id: 'yaml', label: 'YAML', hint: '```yaml' },
  { id: 'python', label: 'Python', hint: '```python' },
  { id: 'sql', label: 'SQL', hint: '```sql' },
  { id: 'mermaid', label: 'Mermaid-Diagramm', hint: '```mermaid' },
];

interface MarkdownEditorBarProps {
  config: MdToolbarPluginConfig;
  onChangeConfig: (next: MdToolbarPluginConfig) => void;
  allDocs?: DocumentRecord[];
  activeDocId?: string | null;
  onInline: (kind: MarkdownInlineKind) => void;
  onHeading: (level: 1 | 2 | 3 | 4) => void;
  onLineMode: (mode: MarkdownLineMode) => void;
  onCycleTask: () => void;
  onInsertCallout: (type: ObsidianCalloutType, foldable?: '-' | '') => void;
  onInsertTable: (cols: number, rows: number) => void;
  onFormatTables: () => void;
  onInsertCodeBlock: (lang: string) => void;
  onInsertMathBlock: () => void;
  onInsertHorizontalRule: () => void;
  onInsertFootnote: () => void;
  onInsertToc: () => void;
  onEnsureFrontmatter: () => void;
  onInsertDate: () => void;
  onInsertWikiLinkTarget: (title: string) => void;
  onClearMarkdown: () => void;
}

interface BarButtonProps {
  icon: ReactNode;
  label: string;
  hint?: string;
  shortcut?: string;
  active?: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  testId?: string;
}

function BarButton({ icon, label, hint, shortcut, active, onClick, testId }: BarButtonProps) {
  return (
    <StudioTooltip title={label} hint={hint} shortcut={shortcut} side="bottom" delayMs={280}>
      <button
        type="button"
        data-md-action={testId}
        aria-label={label}
        aria-pressed={active}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClick}
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)]"
        style={{
          backgroundColor: active ? 'var(--zone-a-tint)' : 'transparent',
          color: active ? 'var(--zone-a-accent-strong)' : 'var(--text-secondary)',
        }}
      >
        {icon}
      </button>
    </StudioTooltip>
  );
}

export function MarkdownEditorBar({
  config,
  onChangeConfig,
  allDocs = [],
  activeDocId = null,
  onInline,
  onHeading,
  onLineMode,
  onCycleTask,
  onInsertCallout,
  onInsertTable,
  onFormatTables,
  onInsertCodeBlock,
  onInsertMathBlock,
  onInsertHorizontalRule,
  onInsertFootnote,
  onInsertToc,
  onEnsureFrontmatter,
  onInsertDate,
  onInsertWikiLinkTarget,
  onClearMarkdown,
}: MarkdownEditorBarProps) {
  const [openPopover, setOpenPopover] = useState<ActivePopoverId>(null);
  const [popoverPos, setPopoverPos] = useState<{
    top?: number;
    bottom?: number;
    left: number;
  }>({
    top: 0,
    left: 0,
  });
  const [hoverTable, setHoverTable] = useState<{ cols: number; rows: number }>({ cols: 3, rows: 2 });
  const [calloutFoldable, setCalloutFoldable] = useState(false);
  const [wikiFilter, setWikiFilter] = useState('');
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openPopover) return;
    const onPointerDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setOpenPopover(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenPopover(null);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openPopover]);

  if (config.placement === 'hidden') return null;

  const isFloating = config.placement === 'floating';
  const { modules } = config;

  const togglePopover = (
    id: Exclude<ActivePopoverId, null>,
    btnEl: HTMLButtonElement,
    estimatedWidth = 230,
  ) => {
    if (openPopover === id) {
      setOpenPopover(null);
      return;
    }
    const rect = btnEl.getBoundingClientRect();
    const openUp = isFloating || rect.bottom + 280 > window.innerHeight;
    const left = Math.max(8, Math.min(window.innerWidth - estimatedWidth - 8, rect.left));
    if (openUp) {
      const bottom = Math.max(8, window.innerHeight - rect.top + 6);
      setPopoverPos({ bottom, left });
    } else {
      const top = Math.max(8, rect.bottom + 6);
      setPopoverPos({ top, left });
    }
    setWikiFilter('');
    setOpenPopover(id);
  };

  const toggleModule = (key: keyof MdToolbarPluginConfig['modules']) => {
    onChangeConfig({
      ...config,
      modules: { ...config.modules, [key]: !config.modules[key] },
    });
  };

  const setPlacement = (placement: MdToolbarPlacement) => {
    onChangeConfig({ ...config, placement });
    setOpenPopover(null);
  };

  const wikiCandidates = allDocs
    .filter((d) => d.id !== activeDocId)
    .filter((d) =>
      wikiFilter.trim()
        ? d.title.toLowerCase().includes(wikiFilter.trim().toLowerCase())
        : true,
    )
    .slice(0, 8);

  const divider = (
    <span
      className="mx-0.5 h-3.5 w-px shrink-0"
      style={{ backgroundColor: 'var(--border-hairline)' }}
      aria-hidden="true"
    />
  );

  const popoverPortal =
    openPopover &&
    typeof document !== 'undefined' &&
    createPortal(
      <div
        ref={popoverRef}
        role="dialog"
        aria-label="Markdown-Werkzeugmenü"
        className="studio-popover fixed z-[200] rounded-lg border p-2 shadow-xl"
        style={{
          top: popoverPos.top,
          bottom: popoverPos.bottom,
          left: popoverPos.left,
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
          minWidth: openPopover === 'table' ? '186px' : '224px',
          maxWidth: '276px',
        }}
      >
        {openPopover === 'headings' && (
          <div className="space-y-0.5">
            <div className="px-2 py-1 text-[10px] font-semibold" style={{ color: 'var(--text-muted)' }}>
              Überschriften-Ebene
            </div>
            {(
              [
                { lvl: 1 as const, label: 'Überschrift 1', syntax: '# Titel', icon: Heading1 },
                { lvl: 2 as const, label: 'Überschrift 2', syntax: '## Abschnitt', icon: Heading2 },
                { lvl: 3 as const, label: 'Überschrift 3', syntax: '### Unterpunkt', icon: Heading3 },
                { lvl: 4 as const, label: 'Überschrift 4', syntax: '#### Detail', icon: Heading4 },
              ]
            ).map((h) => {
              const Icon = h.icon;
              return (
                <button
                  key={h.lvl}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onHeading(h.lvl);
                    setOpenPopover(null);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs transition-colors hover:bg-[var(--bg-surface-hover)]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <span className="flex items-center gap-2 font-medium">
                    <Icon className="h-3.5 w-3.5" style={{ color: 'var(--zone-a-accent-strong)' }} />
                    {h.label}
                  </span>
                  <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    {h.syntax}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {openPopover === 'callout' && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1.5">
              <span className="text-[10.5px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                Obsidian Callout einfügen
              </span>
              <label className="flex cursor-pointer items-center gap-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                <input
                  type="checkbox"
                  checked={calloutFoldable}
                  onChange={(e) => setCalloutFoldable(e.target.checked)}
                  className="accent-blue-500"
                />
                Klappbar
              </label>
            </div>
            <div className="grid grid-cols-2 gap-1">
              {OBSIDIAN_CALLOUTS.map((spec) => (
                <button
                  key={spec.type}
                  type="button"
                  data-callout-type={spec.type}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onInsertCallout(spec.type, calloutFoldable ? '-' : '');
                    setOpenPopover(null);
                  }}
                  className="flex flex-col rounded-md border px-2 py-1 text-left transition-colors hover:border-[var(--zone-a-accent)] hover:bg-[var(--bg-surface-hover)]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                  }}
                >
                  <span className="text-[11px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {spec.label}
                  </span>
                  <span className="font-mono text-[9.5px]" style={{ color: 'var(--text-muted)' }}>
                    [!{spec.type}]{calloutFoldable ? '-' : ''}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {openPopover === 'table' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[10.5px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                Tabelle einfügen
              </span>
              <span className="font-mono text-[10.5px] font-semibold tabular-nums" style={{ color: 'var(--zone-a-accent-strong)' }}>
                {hoverTable.cols} × {hoverTable.rows}
              </span>
            </div>
            <div className="grid grid-cols-5 gap-1">
              {Array.from({ length: 4 }).map((_, rIdx) =>
                Array.from({ length: 5 }).map((__, cIdx) => {
                  const c = cIdx + 1;
                  const r = rIdx + 1;
                  const effectiveCols = Math.max(2, c);
                  const active = c <= hoverTable.cols && r <= hoverTable.rows;
                  return (
                    <button
                      key={`${r}-${c}`}
                      type="button"
                      data-table-cell={`${effectiveCols}x${r}`}
                      aria-label={`Tabelle ${effectiveCols} Spalten mal ${r} Zeilen einfügen`}
                      onMouseEnter={() => setHoverTable({ cols: effectiveCols, rows: r })}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        onInsertTable(effectiveCols, r);
                        setOpenPopover(null);
                      }}
                      className="h-5 w-6 rounded border transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--zone-a-tint)' : 'var(--bg-canvas)',
                        borderColor: active ? 'var(--zone-a-accent)' : 'var(--border-hairline)',
                      }}
                    />
                  );
                }),
              )}
            </div>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onFormatTables();
                setOpenPopover(null);
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded border py-1 text-[11px] font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
              style={{
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-secondary)',
              }}
            >
              <AlignLeft className="h-3 w-3" />
              Vorhandene Tabellen ausrichten
            </button>
          </div>
        )}

        {openPopover === 'wikilink' && (
          <div className="space-y-1.5">
            <div className="text-[10.5px] font-semibold px-1" style={{ color: 'var(--text-primary)' }}>
              Obsidian [[Wiki-Link]] einfügen
            </div>
            <input
              type="text"
              value={wikiFilter}
              onChange={(e) => setWikiFilter(e.target.value)}
              placeholder="Notiz suchen..."
              aria-label="Zielnotiz für Wiki-Link filtern"
              autoFocus
              className="w-full rounded border px-2 py-1 text-[11px] outline-none"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-primary)',
              }}
            />
            <div className="max-h-40 space-y-0.5 overflow-y-auto">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onInline('wikilink');
                  setOpenPopover(null);
                }}
                className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-[11px] font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
                style={{ color: 'var(--zone-a-accent-strong)' }}
              >
                <Link2 className="h-3 w-3 shrink-0" />
                Auswahl als [[Link]] klammern
              </button>
              {wikiCandidates.map((cand) => (
                <button
                  key={cand.id}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onInsertWikiLinkTarget(cand.title);
                    setOpenPopover(null);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-[11px] transition-colors hover:bg-[var(--bg-surface-hover)]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <span className="truncate">{cand.title}</span>
                  <span className="shrink-0 font-mono text-[9.5px]" style={{ color: 'var(--text-muted)' }}>
                    [[…]]
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {openPopover === 'codeblock' && (
          <div className="space-y-0.5">
            <div className="px-2 py-1 text-[10px] font-semibold" style={{ color: 'var(--text-muted)' }}>
              Codeblock-Sprache wählen
            </div>
            {CODE_LANGUAGES.map((lang) => (
              <button
                key={lang.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onInsertCodeBlock(lang.id);
                  setOpenPopover(null);
                }}
                className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs transition-colors hover:bg-[var(--bg-surface-hover)]"
                style={{ color: 'var(--text-primary)' }}
              >
                <span className="font-medium">{lang.label}</span>
                <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  {lang.hint}
                </span>
              </button>
            ))}
          </div>
        )}

        {openPopover === 'plugin' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="flex items-center gap-1.5 text-[11px] font-bold" style={{ color: 'var(--text-primary)' }}>
                <Puzzle className="h-3.5 w-3.5" style={{ color: 'var(--zone-a-accent-strong)' }} />
                Editor-Bar Plugin
              </span>
            </div>

            {/* Placement selector (Obsidian Editing Toolbar / cMenu style) */}
            <div className="space-y-1">
              <div className="px-1 text-[10px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                Positionierung
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'docked' as const, label: 'Oben', icon: PanelTop },
                    { id: 'floating' as const, label: 'cMenu', icon: PanelBottom },
                    { id: 'hidden' as const, label: 'Aus', icon: EyeOff },
                  ]
                ).map((mode) => {
                  const Icon = mode.icon;
                  const active = config.placement === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      data-md-placement={mode.id}
                      onClick={() => setPlacement(mode.id)}
                      className="flex items-center justify-center gap-1 rounded border py-1 text-[10.5px] font-medium transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--zone-a-tint)' : 'var(--bg-canvas)',
                        borderColor: active ? 'var(--zone-a-accent)' : 'var(--border-hairline)',
                        color: active ? 'var(--zone-a-accent-strong)' : 'var(--text-secondary)',
                      }}
                    >
                      <Icon className="h-3 w-3" />
                      {mode.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Modular tool groups */}
            <div className="space-y-0.5 border-t pt-1.5" style={{ borderColor: 'var(--border-hairline)' }}>
              <div className="px-1 pb-0.5 text-[10px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                Aktive Werkzeug-Module
              </div>
              {(
                [
                  { key: 'formatting' as const, label: 'Formatierung (Fett, Highlight, Code)' },
                  { key: 'headings' as const, label: 'Überschriften (H1–H4)' },
                  { key: 'lists' as const, label: 'Listen, Aufgaben & Zitate' },
                  { key: 'obsidianBlocks' as const, label: 'Obsidian (Callouts, Wiki, Tabellen)' },
                  { key: 'docTools' as const, label: 'Dokument (TOC, Frontmatter, Datum)' },
                ]
              ).map((mod) => {
                const enabled = config.modules[mod.key];
                return (
                  <button
                    key={mod.key}
                    type="button"
                    data-md-module={mod.key}
                    aria-pressed={enabled}
                    onClick={() => toggleModule(mod.key)}
                    className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-1 text-left text-[11px] transition-colors hover:bg-[var(--bg-surface-hover)]"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    <span className="truncate">{mod.label}</span>
                    <span
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded border"
                      style={{
                        backgroundColor: enabled ? 'var(--zone-a-accent)' : 'transparent',
                        borderColor: enabled ? 'var(--zone-a-accent)' : 'var(--border-strong)',
                        color: '#ffffff',
                      }}
                    >
                      {enabled && <Check className="h-2.5 w-2.5" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>,
      document.body,
    );

  const barInner = (
    <div className="flex w-full items-center justify-between gap-1 overflow-x-auto">
      <div className="flex shrink-0 items-center gap-0.5">
        {/* Module 1: Text Formatting */}
        {modules.formatting && (
          <>
            <BarButton
              testId="bold"
              icon={<Bold className="h-3.5 w-3.5" />}
              label="Fett"
              hint="Markierten Text fett formatieren (**Text**)"
              shortcut="Strg+B"
              onClick={() => onInline('bold')}
            />
            <BarButton
              testId="italic"
              icon={<Italic className="h-3.5 w-3.5" />}
              label="Kursiv"
              hint="Markierten Text kursiv formatieren (*Text*)"
              shortcut="Strg+I"
              onClick={() => onInline('italic')}
            />
            <BarButton
              testId="strikethrough"
              icon={<Strikethrough className="h-3.5 w-3.5" />}
              label="Durchgestrichen"
              hint="Text durchstreichen (~~Text~~)"
              onClick={() => onInline('strikethrough')}
            />
            <BarButton
              testId="highlight"
              icon={<Highlighter className="h-3.5 w-3.5" />}
              label="Hervorheben (Obsidian)"
              hint="Obsidian-Markierung anwenden (==Text==)"
              shortcut="Alt+H"
              onClick={() => onInline('highlight')}
            />
            <BarButton
              testId="inline-code"
              icon={<Code className="h-3.5 w-3.5" />}
              label="Inline-Code"
              hint="Als Inline-Code markieren (`code`)"
              onClick={() => onInline('inline-code')}
            />
            <BarButton
              testId="comment"
              icon={<EyeOff className="h-3.5 w-3.5" />}
              label="Obsidian-Kommentar"
              hint="Im Lesemodus verborgenen Kommentar einfügen (%%…%%)"
              onClick={() => onInline('comment')}
            />
          </>
        )}

        {/* Module 2: Headings */}
        {modules.headings && (
          <>
            {modules.formatting && divider}
            <BarButton
              testId="headings-menu"
              icon={<Heading className="h-3.5 w-3.5" />}
              label="Überschrift (H1–H4)"
              hint="Überschriften-Ebene für aktive Zeile wählen"
              active={openPopover === 'headings'}
              onClick={(e) => togglePopover('headings', e.currentTarget, 224)}
            />
          </>
        )}

        {/* Module 3: Lists, Checklists & Blockquote */}
        {modules.lists && (
          <>
            {(modules.formatting || modules.headings) && divider}
            <BarButton
              testId="bullet-list"
              icon={<List className="h-3.5 w-3.5" />}
              label="Aufzählung"
              hint="Aufzählungsliste (- Punkt) umschalten"
              onClick={() => onLineMode('bullet')}
            />
            <BarButton
              testId="ordered-list"
              icon={<ListOrdered className="h-3.5 w-3.5" />}
              label="Nummerierte Liste"
              hint="Nummerierte Liste (1. Punkt) umschalten"
              onClick={() => onLineMode('ordered')}
            />
            <BarButton
              testId="task-list"
              icon={<CheckSquare className="h-3.5 w-3.5" />}
              label="Aufgabenliste"
              hint="Interaktive Checkbox (- [ ]) einfügen oder entfernen"
              onClick={() => onLineMode('task')}
            />
            <BarButton
              testId="task-cycle"
              icon={<ListChecks className="h-3.5 w-3.5" />}
              label="Aufgabe abhaken"
              hint="Wechselt Checkbox-Status (- [ ] ↔ - [x])"
              shortcut="Strg+L"
              onClick={onCycleTask}
            />
            <BarButton
              testId="blockquote"
              icon={<Quote className="h-3.5 w-3.5" />}
              label="Zitatblock"
              hint="Als Markdown-Zitat (> Text) formatieren"
              onClick={() => onLineMode('quote')}
            />
          </>
        )}

        {/* Module 4: Obsidian Power Blocks */}
        {modules.obsidianBlocks && (
          <>
            {(modules.formatting || modules.headings || modules.lists) && divider}
            <BarButton
              testId="callout-menu"
              icon={<MessageSquarePlus className="h-3.5 w-3.5" />}
              label="Obsidian Callout"
              hint="Hinweis-, Tipp- oder Warnungs-Callout ([!tip], [!warning] …) einfügen"
              active={openPopover === 'callout'}
              onClick={(e) => togglePopover('callout', e.currentTarget, 240)}
            />
            <BarButton
              testId="wikilink-menu"
              icon={<Link2 className="h-3.5 w-3.5" />}
              label="Wiki-Link [[Notiz]]"
              hint="Verknüpfung zu einer vorhandenen Vault-Notiz einfügen"
              active={openPopover === 'wikilink'}
              onClick={(e) => togglePopover('wikilink', e.currentTarget, 240)}
            />
            <BarButton
              testId="web-link"
              icon={<LinkIcon className="h-3.5 w-3.5" />}
              label="Markdown-Link"
              hint="Web-Link [Text](https://) einfügen"
              shortcut="Alt+L"
              onClick={() => onInline('link')}
            />
            <BarButton
              testId="table-menu"
              icon={<Table2 className="h-3.5 w-3.5" />}
              label="Tabelle einfügen & ausrichten"
              hint="Interaktives Tabellen-Raster (2×1 bis 5×4) oder Spalten ausrichten"
              active={openPopover === 'table'}
              onClick={(e) => togglePopover('table', e.currentTarget, 194)}
            />
            <BarButton
              testId="codeblock-menu"
              icon={<Code2 className="h-3.5 w-3.5" />}
              label="Codeblock"
              hint="Codeblock mit Sprachwahl (TypeScript, Bash, Mermaid …) einfügen"
              active={openPopover === 'codeblock'}
              onClick={(e) => togglePopover('codeblock', e.currentTarget, 224)}
            />
            <BarButton
              testId="math-block"
              icon={<Sigma className="h-3.5 w-3.5" />}
              label="LaTeX-Formel"
              hint="Mathematischen Formelblock ($$ … $$) einfügen"
              onClick={onInsertMathBlock}
            />
            <BarButton
              testId="footnote"
              icon={<Footprints className="h-3.5 w-3.5" />}
              label="Fußnote"
              hint="Nummerierte Fußnote [^1] samt Quellenzeile einfügen"
              onClick={onInsertFootnote}
            />
            <BarButton
              testId="hr"
              icon={<Minus className="h-3.5 w-3.5" />}
              label="Trennlinie"
              hint="Horizontale Trennlinie (---) einfügen"
              onClick={onInsertHorizontalRule}
            />
          </>
        )}

        {/* Module 5: Document Helpers */}
        {modules.docTools && (
          <>
            {(modules.formatting || modules.headings || modules.lists || modules.obsidianBlocks) &&
              divider}
            <BarButton
              testId="toc"
              icon={<ListTree className="h-3.5 w-3.5" />}
              label="Inhaltsverzeichnis (TOC)"
              hint="Erzeugt automatisch ein verlinktes Inhaltsverzeichnis aus allen Überschriften"
              onClick={onInsertToc}
            />
            <BarButton
              testId="frontmatter"
              icon={<FileCode2 className="h-3.5 w-3.5" />}
              label="YAML-Frontmatter"
              hint="Eigenschaften-Kopf (title, date, status, tags) am Dokumentanfang ergänzen"
              onClick={onEnsureFrontmatter}
            />
            <BarButton
              testId="align-tables"
              icon={<TableProperties className="h-3.5 w-3.5" />}
              label="Tabellen ausrichten"
              hint="Richtet alle Markdown-Tabellen im Dokument sauber aus"
              onClick={onFormatTables}
            />
            <BarButton
              testId="insert-date"
              icon={<Calendar className="h-3.5 w-3.5" />}
              label="Heutiges Datum"
              hint="Aktuelles Datum im ISO-Format (JJJJ-MM-TT) einfügen"
              onClick={onInsertDate}
            />
            <BarButton
              testId="clear-md"
              icon={<RemoveFormatting className="h-3.5 w-3.5" />}
              label="Formatierung entfernen"
              hint="Entfernt Markdown-Syntax aus Auswahl oder Dokument"
              onClick={onClearMarkdown}
            />
          </>
        )}
      </div>

      {/* Right Edge: Obsidian Plugin Customizer Toggle */}
      <div className="flex shrink-0 items-center pl-1">
        <StudioTooltip
          title="Editor-Bar Plugin anpassen"
          hint="Position (Oben / Schwebend cMenu / Aus) & Werkzeug-Module konfigurieren"
          side="bottom"
        >
          <button
            type="button"
            data-md-action="plugin-settings"
            aria-label="Editor-Bar Plugin konfigurieren"
            aria-expanded={openPopover === 'plugin'}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => togglePopover('plugin', e.currentTarget, 250)}
            className="flex h-6 items-center gap-1 rounded px-1.5 text-[10.5px] font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
            style={{
              backgroundColor: openPopover === 'plugin' ? 'var(--zone-a-tint)' : 'transparent',
              color:
                openPopover === 'plugin'
                  ? 'var(--zone-a-accent-strong)'
                  : 'var(--text-muted)',
            }}
          >
            <Puzzle className="h-3 w-3" />
            <span className="hidden sm:inline">MD-Bar</span>
          </button>
        </StudioTooltip>
      </div>
    </div>
  );

  if (isFloating) {
    return (
      <>
        <div
          role="toolbar"
          aria-label="Obsidian Markdown Editor-Bar (schwebend)"
          data-md-toolbar="floating"
          className="studio-popover pointer-events-auto absolute bottom-9 left-1/2 z-30 w-max max-w-[calc(100%-24px)] -translate-x-1/2 rounded-lg border px-1.5 py-1 shadow-xl backdrop-blur-md"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          {barInner}
        </div>
        {popoverPortal}
      </>
    );
  }

  return (
    <>
      <div
        role="toolbar"
        aria-label="Obsidian Markdown Editor-Bar"
        data-md-toolbar="docked"
        className="flex shrink-0 items-center border-b px-2 py-0.5"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-hairline)',
        }}
      >
        {barInner}
      </div>
      {popoverPortal}
    </>
  );
}
