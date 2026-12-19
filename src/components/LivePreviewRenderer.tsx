/**
 * @fileoverview XSS-Safe Multi-Format Live Preview Renderer for ContextDeck Studio.
 *
 * Renders all 6+1 LLM formats directly as React elements (zero `dangerouslySetInnerHTML`):
 * - **XML**: OKLCH-differentiated semantic section cards/tints per tag with collapse toggles
 *   and an inline **OKLCH Tag Style Customizer Popover** (hue slider, render style, WCAG contrast).
 * - **Markdown**: YAML frontmatter summary, headings, interactive task checkboxes, callouts,
 *   fenced code blocks, inline formatting, and embedded OKLCH-colored XML prompt tags.
 * - **JSON / JSONC / YAML / TOML**: Structural OKLCH syntax coloring for keys, tables, strings,
 *   numbers, booleans, comments, and environment variable placeholders (`${VAR}`).
 *
 * @module components/LivePreviewRenderer
 */

import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Flame,
  HelpCircle,
  Info,
  Lightbulb,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
} from 'lucide-react';
import { useState } from 'react';
import {
  evaluateTagContrast,
  getTagOklchPalette,
  resolveTagStyle,
} from '../core/formatEngine.ts';
import type { DocumentFormat, TagRenderStyle, TagStyleRule } from '../core/types.ts';
import { StudioTooltip } from './StudioPrimitives.tsx';

interface LivePreviewRendererProps {
  content: string;
  format: DocumentFormat;
  isDark: boolean;
  readOnly?: boolean;
  customTagRules: Record<string, TagStyleRule>;
  onUpdateTagRule: (rule: TagStyleRule) => void;
  onResetTagRule: (tagName: string) => void;
  onToggleMarkdownTask?: (lineIndex: number) => void;
  onJumpToLine?: (lineNumber: number) => void;
  onOpenWikiLink?: (target: string) => void;
  /** Compact block-embedding mode used by ObsidianLiveEditor (removes outer canvas padding). */
  embeddedBlock?: boolean;
  /** 0-based line offset of this block inside the full document (preserves exact line numbers & task toggles). */
  lineOffset?: number;
}

interface XmlBlock {
  type: 'xml' | 'text';
  tagName?: string;
  attrs?: string;
  body: string;
  startLine: number;
}

/**
 * Splits a document into top-level XML blocks (`<tag>...</tag>`) and surrounding prose/text
 * so both pure XML prompts and Markdown documents with embedded XML tags receive OKLCH coloring.
 */
function splitXmlBlocks(source: string): XmlBlock[] {
  const blocks: XmlBlock[] = [];
  const regex = /<([a-zA-Z_][\w:-]*)(\s[^>]*)?>([\s\S]*?)<\/\1>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(source)) !== null) {
    if (match.index > lastIndex) {
      const before = source.slice(lastIndex, match.index);
      if (before.trim()) {
        const startLine = source.slice(0, lastIndex).split(/\r?\n/).length;
        blocks.push({ type: 'text', body: before, startLine });
      }
    }
    const startLine = source.slice(0, match.index).split(/\r?\n/).length;
    blocks.push({
      type: 'xml',
      tagName: match[1],
      attrs: match[2]?.trim(),
      body: match[3],
      startLine,
    });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < source.length) {
    const rest = source.slice(lastIndex);
    if (rest.trim()) {
      const startLine = source.slice(0, lastIndex).split(/\r?\n/).length;
      blocks.push({ type: 'text', body: rest, startLine });
    }
  }
  return blocks;
}

export function LivePreviewRenderer({
  content,
  format,
  isDark,
  readOnly = false,
  customTagRules,
  onUpdateTagRule,
  onResetTagRule,
  onToggleMarkdownTask,
  onJumpToLine,
  onOpenWikiLink,
  embeddedBlock = false,
  lineOffset = 0,
}: LivePreviewRendererProps) {
  const [collapsedTags, setCollapsedTags] = useState<Record<string, boolean>>({});
  const [collapsedCallouts, setCollapsedCallouts] = useState<Record<string, boolean>>({});
  const [editingTag, setEditingTag] = useState<string | null>(null);

  const toggleCollapse = (key: string) =>
    setCollapsedTags((prev) => ({ ...prev, [key]: !prev[key] }));
  const toggleCallout = (key: string, defaultCollapsed: boolean) =>
    setCollapsedCallouts((prev) => ({
      ...prev,
      [key]: prev[key] !== undefined ? !prev[key] : !defaultCollapsed,
    }));

  if (!content.trim()) {
    return (
      <div className="p-6 text-xs" style={{ color: 'var(--text-muted)' }}>
        Leeres Dokument. Beginne im Quelltext-Modus zu tippen oder füge einen Baustein ein.
      </div>
    );
  }

  // Inline OKLCH Tag Style Customizer Popover
  const renderTagCustomizer = (tagName: string) => {
    const rule = resolveTagStyle(tagName, customTagRules);
    const palette = getTagOklchPalette(rule, isDark);
    const contrast = evaluateTagContrast(rule, isDark);

    return (
      <div
        className="mt-2 rounded-md border p-3 shadow-md space-y-2.5"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Palette className="h-3.5 w-3.5" style={{ color: palette.text }} />
            <span className="font-mono text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              &lt;{rule.tagName}&gt; Farbstil (OKLCH)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span
              className="font-mono text-[11px] tabular-nums"
              style={{
                color: contrast.level === 'Warnung' ? 'var(--status-warn)' : 'var(--status-ok)',
              }}
            >
              Kontrast {contrast.ratio}:1 ({contrast.level})
            </span>
            <StudioTooltip title="Standardfarbe wiederherstellen" hint="OKLCH-Farbton und Stil auf Werkseinstellung zurücksetzen">
              <button
                type="button"
                onClick={() => onResetTagRule(rule.tagName)}
                aria-label="Standardfarbe wiederherstellen"
                className="rounded p-1 hover:bg-black/5 dark:hover:bg-white/5"
                style={{ color: 'var(--text-muted)' }}
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            </StudioTooltip>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            <span>Farbton (Hue): <strong className="font-mono tabular-nums">{Math.round(rule.hueDeg)}°</strong></span>
            <input
              type="range"
              min={0}
              max={359}
              value={Math.round(rule.hueDeg)}
              onChange={(e) =>
                onUpdateTagRule({ ...rule, hueDeg: Number(e.target.value) })
              }
              className="accent-blue-500"
            />
          </label>

          <label className="flex flex-col gap-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            <span>Darstellung</span>
            <select
              value={rule.renderStyle}
              onChange={(e) =>
                onUpdateTagRule({ ...rule, renderStyle: e.target.value as TagRenderStyle })
              }
              className="rounded border px-2 py-1 text-xs"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="outline-card">Rahmen-Block (Outline)</option>
              <option value="accent-tint">Farbfläche (Tint)</option>
              <option value="text-only">Nur Tag-Farbe (Minimal)</option>
            </select>
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setEditingTag(null)}
            className="rounded border px-2.5 py-1 text-[11px] font-semibold"
            style={{
              backgroundColor: 'var(--bg-surface-muted)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)',
            }}
          >
            Fertig
          </button>
        </div>
      </div>
    );
  };

  /* ------------------------------------------------------------------------ */
  /* 1. XML Mode (OKLCH Semantic Sections + Inline Tag Customizer)            */
  /* ------------------------------------------------------------------------ */
  if (format === 'xml') {
    const blocks = splitXmlBlocks(content);
    return (
      <div className={embeddedBlock ? 'space-y-1.5' : 'space-y-2 p-3'}>
        {blocks.map((block, idx) => {
          if (block.type === 'text') {
            return (
              <pre
                key={`txt-${idx}`}
                className="whitespace-pre-wrap font-mono text-xs leading-relaxed"
                style={{ color: 'var(--text-secondary)' }}
              >
                {block.body.trim()}
              </pre>
            );
          }

          const tagName = block.tagName ?? 'section';
          const rule = resolveTagStyle(tagName, customTagRules);
          const palette = getTagOklchPalette(rule, isDark);
          const collapseKey = `${tagName}-${idx}`;
          const isCollapsed = Boolean(collapsedTags[collapseKey]);
          const isCustomizing = editingTag === collapseKey;

          const containerStyle =
            rule.renderStyle === 'outline-card'
              ? {
                  backgroundColor: palette.surfaceBg,
                  borderColor: palette.border,
                  borderWidth: '1px',
                  borderStyle: 'solid',
                }
              : rule.renderStyle === 'accent-tint'
                ? {
                    backgroundColor: palette.surfaceBg,
                    borderColor: 'transparent',
                    borderWidth: '1px',
                    borderStyle: 'solid',
                  }
                : {
                    backgroundColor: 'transparent',
                    borderColor: 'var(--border-hairline)',
                    borderBottomWidth: '1px',
                    borderBottomStyle: 'solid' as const,
                  };

          return (
            <div key={collapseKey} className="rounded-md px-2.5 py-2 transition-colors" style={containerStyle}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <StudioTooltip title={isCollapsed ? 'Abschnitt aufklappen' : 'Abschnitt einklappen'}>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleCollapse(collapseKey);
                      }}
                      aria-label={`Abschnitt ${tagName} ein- oder ausklappen`}
                      className="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                      style={{ color: palette.text }}
                    >
                      {isCollapsed ? (
                        <ChevronRight className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </StudioTooltip>
                  <span className="font-mono text-xs font-semibold" style={{ color: palette.text }}>
                    &lt;{tagName}
                    {block.attrs ? ` ${block.attrs}` : ''}&gt;
                  </span>
                  {rule.label && (
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      · {rule.label}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {onJumpToLine && !readOnly && (
                    <StudioTooltip
                      title={`Zu Zeile ${block.startLine + lineOffset} springen`}
                      hint="Bearbeitet diese XML-Sektion im Originalformat"
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onJumpToLine(block.startLine + lineOffset);
                        }}
                        className="rounded px-1 font-mono text-[11px] hover:underline tabular-nums"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        Z.{block.startLine + lineOffset}
                      </button>
                    </StudioTooltip>
                  )}
                  <StudioTooltip
                    title={`Farbe & Stil für <${tagName}>`}
                    hint="OKLCH-Farbton und Rahmen-Darstellung individuell anpassen"
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingTag(isCustomizing ? null : collapseKey);
                      }}
                      aria-label={`Farbstil für ${tagName} anpassen`}
                      className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] hover:bg-black/10 dark:hover:bg-white/10"
                      style={{ color: palette.text }}
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      <span className="hidden sm:inline">Farbe</span>
                    </button>
                  </StudioTooltip>
                </div>
              </div>

              {isCustomizing && renderTagCustomizer(tagName)}

              {!isCollapsed && (
                <div
                  className="mt-1.5 whitespace-pre-wrap pl-4 text-[12.5px] leading-snug"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {block.body.trim()}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  /* ------------------------------------------------------------------------ */
  /* 2. Markdown Mode (Obsidian Live Preview + Frontmatter + Embedded XML)    */
  /* ------------------------------------------------------------------------ */
  if (format === 'markdown') {
    const lines = content.split(/\r?\n/);
    const elements: React.ReactNode[] = [];
    let i = 0;

    // YAML Frontmatter card
    if (lines[0]?.trim() === '---') {
      const endIdx = lines.slice(1).findIndex((l) => l.trim() === '---');
      if (endIdx !== -1) {
        const fmLines = lines.slice(1, endIdx + 1);
        elements.push(
          <div
            key="frontmatter"
            className={`${embeddedBlock ? 'my-0.5' : 'mb-4'} rounded-md border p-2.5`}
            style={{
              backgroundColor: 'var(--bg-surface-muted)',
              borderColor: 'var(--border-hairline)',
            }}
          >
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
              YAML-Frontmatter
            </div>
            <div className="grid grid-cols-1 gap-1 font-mono text-xs sm:grid-cols-2">
              {fmLines.map((fl, fi) => {
                const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(fl.trim());
                if (!kv) return null;
                return (
                  <div key={fi} className="flex gap-1.5 truncate">
                    <span style={{ color: 'oklch(0.75 0.14 45)' }}>{kv[1]}:</span>
                    <span className="truncate" style={{ color: 'var(--text-primary)' }}>
                      {kv[2]}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>,
        );
        i = endIdx + 2;
      }
    }

    while (i < lines.length) {
      const line = lines[i];

      // Fenced Code Block
      if (/^\s*```/.test(line)) {
        const lang = line.trim().slice(3).trim() || 'code';
        const codeLines: string[] = [];
        const startLineNo = i + 1;
        i += 1;
        while (i < lines.length && !/^\s*```/.test(lines[i])) {
          codeLines.push(lines[i]);
          i += 1;
        }
        i += 1;
        elements.push(
          <div
            key={`fence-${startLineNo}`}
            className={`${embeddedBlock ? 'my-0.5' : 'my-3'} overflow-hidden rounded-md border`}
            style={{
              backgroundColor: 'var(--bg-surface-muted)',
              borderColor: 'var(--border-hairline)',
            }}
          >
            <div
              className="flex items-center justify-between border-b px-3 py-1 font-mono text-[11px]"
              style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-muted)' }}
            >
              <span>{lang}</span>
              <span>Z.{startLineNo + lineOffset}</span>
            </div>
            <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed" style={{ color: 'var(--text-primary)' }}>
              {codeLines.join('\n')}
            </pre>
          </div>,
        );
        continue;
      }

      // Embedded XML Tag Block inside Markdown
      const xmlOpen = /^\s*<([a-zA-Z_][\w:-]*)>\s*$/.exec(line);
      if (xmlOpen) {
        const tag = xmlOpen[1];
        const closeIdx = lines.slice(i + 1).findIndex((l) => l.trim() === `</${tag}>`);
        if (closeIdx !== -1) {
          const inner = lines.slice(i + 1, i + 1 + closeIdx).join('\n');
          const rule = resolveTagStyle(tag, customTagRules);
          const palette = getTagOklchPalette(rule, isDark);
          const key = `md-xml-${tag}-${i}`;
          elements.push(
            <div
              key={key}
              className="my-3 rounded-md border p-3"
              style={{
                backgroundColor: palette.surfaceBg,
                borderColor: palette.border,
              }}
            >
              <div className="mb-1 flex items-center justify-between">
                <span className="font-mono text-xs font-semibold" style={{ color: palette.text }}>
                  &lt;{tag}&gt; {rule.label ? `· ${rule.label}` : ''}
                </span>
                <StudioTooltip
                  title={`Farbe für <${tag}> anpassen`}
                  hint="OKLCH-Farbton und Darstellung für diesen Tag konfigurieren"
                >
                  <button
                    type="button"
                    onClick={() => setEditingTag(editingTag === key ? null : key)}
                    className="text-[11px] hover:underline"
                    style={{ color: palette.text }}
                  >
                    Farbe anpassen
                  </button>
                </StudioTooltip>
              </div>
              {editingTag === key && renderTagCustomizer(tag)}
              <div className="whitespace-pre-wrap text-[13px] leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                {inner}
              </div>
            </div>,
          );
          i = i + closeIdx + 2;
          continue;
        }
      }

      // Fenced Math Block ($$ ... $$)
      if (line.trim() === '$$') {
        const mathLines: string[] = [];
        const startLineNo = i + 1;
        i += 1;
        while (i < lines.length && lines[i].trim() !== '$$') {
          mathLines.push(lines[i]);
          i += 1;
        }
        i += 1;
        elements.push(
          <div
            key={`math-${startLineNo}`}
            className="my-2.5 overflow-x-auto rounded-md border px-3 py-2 text-center font-mono text-[12.5px]"
            style={{
              backgroundColor: 'var(--bg-surface-muted)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--zone-a-accent-strong)',
            }}
          >
            {mathLines.join('\n')}
          </div>,
        );
        continue;
      }

      // Horizontal Rule (--- or ***)
      if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
        elements.push(
          <hr
            key={`hr-${i}`}
            className="my-3 border-0 border-t"
            style={{ borderColor: 'var(--border-strong)' }}
          />,
        );
        i += 1;
        continue;
      }

      // Markdown Pipe Table
      const isTableRow = (l: string) => {
        const t = l.trim();
        return t.startsWith('|') && t.endsWith('|') && t.length > 2;
      };
      const isSepRow = (l: string) => /^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/.test(l);
      if (isTableRow(line) && i + 1 < lines.length && isSepRow(lines[i + 1])) {
        const tableKey = `tbl-${i}`;
        const headerCells = line
          .trim()
          .slice(1, -1)
          .split('|')
          .map((c) => c.trim());
        i += 2;
        const bodyRows: string[][] = [];
        while (i < lines.length && isTableRow(lines[i])) {
          bodyRows.push(
            lines[i]
              .trim()
              .slice(1, -1)
              .split('|')
              .map((c) => c.trim()),
          );
          i += 1;
        }
        elements.push(
          <div
            key={tableKey}
            className="my-2.5 overflow-x-auto rounded-md border"
            style={{ borderColor: 'var(--border-hairline)' }}
          >
            <table className="w-full border-collapse text-left text-[12px] tabular-nums">
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-surface-muted)' }}>
                  {headerCells.map((cell, ci) => (
                    <th
                      key={ci}
                      className="border-b px-2.5 py-1.5 font-semibold"
                      style={{
                        borderColor: 'var(--border-hairline)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {renderInlineMarkdown(cell, onOpenWikiLink, readOnly)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {bodyRows.map((row, ri) => (
                  <tr
                    key={ri}
                    className="border-b last:border-b-0"
                    style={{ borderColor: 'var(--border-hairline)' }}
                  >
                    {headerCells.map((_, ci) => (
                      <td
                        key={ci}
                        className="px-2.5 py-1.5"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {renderInlineMarkdown(row[ci] ?? '', onOpenWikiLink, readOnly)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        continue;
      }

      // Headings
      const heading = /^(#{1,6})\s+(.+)$/.exec(line);
      if (heading) {
        const lvl = heading[1].length;
        const sizeClass = embeddedBlock
          ? lvl === 1
            ? 'text-lg font-bold leading-snug'
            : lvl === 2
              ? 'text-base font-bold leading-snug'
              : 'text-sm font-semibold leading-snug'
          : lvl === 1
            ? 'text-lg font-bold mt-4 mb-2'
            : lvl === 2
              ? 'text-base font-bold mt-4 mb-1.5'
              : 'text-sm font-semibold mt-3 mb-1';
        elements.push(
          <div
            key={`h-${i}`}
            className={sizeClass}
            style={{ color: `oklch(${isDark ? 0.88 : 0.34} 0.12 ${215 + lvl * 18})` }}
          >
            {renderInlineMarkdown(heading[2], onOpenWikiLink, readOnly)}
          </div>,
        );
        i += 1;
        continue;
      }

      // Interactive Task Checkbox (clicking checkbox toggles directly; clicking label text opens inline editor)
      const task = /^\s*[-*+]\s+\[([ xX])\]\s+(.+)$/.exec(line);
      if (task) {
        const checked = task[1].toLowerCase() === 'x';
        const globalLineIdx = i + lineOffset;
        elements.push(
          <div
            key={`task-${i}`}
            className={`${embeddedBlock ? 'my-0' : 'my-1'} flex items-start gap-2 text-[13px] leading-relaxed`}
            style={{ color: checked ? 'var(--text-muted)' : 'var(--text-primary)' }}
          >
            <input
              type="checkbox"
              checked={checked}
              disabled={readOnly}
              aria-label={`Aufgabe: ${task[2]}`}
              onClick={(e) => e.stopPropagation()}
              onChange={() => onToggleMarkdownTask?.(globalLineIdx)}
              className="mt-1 cursor-pointer accent-blue-500"
            />
            <span className={checked ? 'line-through' : ''}>
              {renderInlineMarkdown(task[2], onOpenWikiLink, readOnly)}
            </span>
          </div>,
        );
        i += 1;
        continue;
      }

      // Ordered list item
      const ordered = /^\s*(\d+)\.\s+(.+)$/.exec(line);
      if (ordered) {
        elements.push(
          <div
            key={`ol-${i}`}
            className="my-1 flex items-start gap-2 pl-2 text-[13px]"
            style={{ color: 'var(--text-primary)' }}
          >
            <span className="font-mono text-[12px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {ordered[1]}.
            </span>
            <span>{renderInlineMarkdown(ordered[2], onOpenWikiLink, readOnly)}</span>
          </div>,
        );
        i += 1;
        continue;
      }

      // Bullet list item
      const bullet = /^\s*[-*+]\s+(.+)$/.exec(line);
      if (bullet) {
        elements.push(
          <div key={`li-${i}`} className="my-1 flex items-start gap-2 pl-2 text-[13px]" style={{ color: 'var(--text-primary)' }}>
            <span style={{ color: 'var(--text-muted)' }}>•</span>
            <span>{renderInlineMarkdown(bullet[1], onOpenWikiLink, readOnly)}</span>
          </div>,
        );
        i += 1;
        continue;
      }

      // Obsidian Callout Block (`> [!type](-|+)? Title` followed by `> body` lines)
      const calloutStart = /^\s*>\s*\[!([a-zA-Z]+)\]([-+])?\s*(.*)$/.exec(line);
      if (calloutStart) {
        const calloutType = calloutStart[1].toLowerCase();
        const foldFlag = calloutStart[2] ?? '';
        const title = calloutStart[3].trim() || calloutType.toUpperCase();
        const calloutKey = `callout-${i}-${calloutType}`;
        const bodyLines: string[] = [];
        i += 1;
        while (i < lines.length && /^\s*>\s?(.*)$/.test(lines[i])) {
          const m = /^\s*>\s?(.*)$/.exec(lines[i]);
          bodyLines.push(m ? m[1] : '');
          i += 1;
        }
        const defaultCollapsed = foldFlag === '-';
        const isFoldable = foldFlag === '-' || foldFlag === '+';
        const isCollapsed =
          collapsedCallouts[calloutKey] !== undefined
            ? collapsedCallouts[calloutKey]
            : defaultCollapsed;
        const styleSpec = getCalloutVisualSpec(calloutType, isDark);

        elements.push(
          <div
            key={calloutKey}
            data-obsidian-callout={calloutType}
            className={`${embeddedBlock ? 'my-0.5' : 'my-2.5'} rounded-md border px-3 py-2`}
            style={{
              backgroundColor: styleSpec.bg,
              borderColor: styleSpec.border,
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div
                className="flex items-center gap-1.5 text-[12.5px] font-semibold"
                style={{ color: styleSpec.accent }}
              >
                {styleSpec.icon}
                <span>{renderInlineMarkdown(title, onOpenWikiLink, readOnly)}</span>
              </div>
              {isFoldable && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleCallout(calloutKey, defaultCollapsed);
                  }}
                  aria-label={isCollapsed ? `${title} aufklappen` : `${title} zuklappen`}
                  className="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                  style={{ color: styleSpec.accent }}
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
            </div>
            {!isCollapsed && bodyLines.length > 0 && (
              <div
                className="mt-1 space-y-1 text-[12.5px] leading-relaxed"
                style={{ color: 'var(--text-primary)' }}
              >
                {bodyLines.map((bl, bi) => (
                  <p key={bi}>{renderInlineMarkdown(bl, onOpenWikiLink, readOnly)}</p>
                ))}
              </div>
            )}
          </div>,
        );
        continue;
      }

      // Blockquote
      const quote = /^\s*>\s+(.+)$/.exec(line);
      if (quote) {
        elements.push(
          <div
            key={`q-${i}`}
            className="my-2 rounded-md border px-3 py-2 text-[13px] italic"
            style={{
              backgroundColor: 'var(--bg-surface-muted)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-secondary)',
            }}
          >
            {renderInlineMarkdown(quote[1], onOpenWikiLink, readOnly)}
          </div>,
        );
        i += 1;
        continue;
      }

      // Footnote definition (`[^1]: ...`)
      const footnoteDef = /^\[\^(\d+)\]:\s*(.+)$/.exec(line.trim());
      if (footnoteDef) {
        elements.push(
          <div
            key={`fn-${i}`}
            className="my-1 flex items-baseline gap-1.5 text-[11.5px]"
            style={{ color: 'var(--text-muted)' }}
          >
            <span className="font-mono font-semibold" style={{ color: 'var(--zone-a-accent-strong)' }}>
              [{footnoteDef[1]}]
            </span>
            <span>{renderInlineMarkdown(footnoteDef[2], onOpenWikiLink, readOnly)}</span>
          </div>,
        );
        i += 1;
        continue;
      }

      if (line.trim() === '') {
        elements.push(<div key={`sp-${i}`} className="h-2" />);
      } else {
        elements.push(
          <p
            key={`p-${i}`}
            className={`${embeddedBlock ? 'my-0' : 'my-1'} text-[13px] leading-relaxed`}
            style={{ color: 'var(--text-primary)' }}
          >
            {renderInlineMarkdown(line, onOpenWikiLink, readOnly)}
          </p>,
        );
      }
      i += 1;
    }

    return <div className={embeddedBlock ? '' : 'p-3'}>{elements}</div>;
  }

  /* ------------------------------------------------------------------------ */
  /* 3. Structured Formats (JSON / JSONC / YAML / TOML) & Plain-Text          */
  /* ------------------------------------------------------------------------ */
  const lines = content.split(/\r?\n/);
  return (
    <div className={`${embeddedBlock ? 'py-0.5' : 'p-2.5'} font-mono text-[11.5px] leading-5`}>
      {lines.map((line, idx) => (
        <div
          key={idx}
          onClick={embeddedBlock ? undefined : () => onJumpToLine?.(idx + 1 + lineOffset)}
          className="flex gap-3 rounded px-1.5 hover:bg-black/5 dark:hover:bg-white/5"
        >
          <span
            className="w-8 shrink-0 select-none text-right tabular-nums"
            style={{ color: 'var(--text-muted)' }}
          >
            {idx + 1 + lineOffset}
          </span>
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
            {renderStructuredLine(line, format, isDark)}
          </span>
        </div>
      ))}
    </div>
  );
}

function getCalloutVisualSpec(type: string, isDark: boolean) {
  const mk = (hue: number, icon: React.ReactNode) => ({
    accent: isDark ? `oklch(0.80 0.14 ${hue})` : `oklch(0.42 0.16 ${hue})`,
    bg: isDark ? `oklch(0.24 0.04 ${hue} / 0.45)` : `oklch(0.95 0.03 ${hue})`,
    border: isDark ? `oklch(0.45 0.10 ${hue} / 0.55)` : `oklch(0.78 0.08 ${hue})`,
    icon,
  });
  switch (type) {
    case 'tip':
      return mk(160, <Lightbulb className="h-3.5 w-3.5 shrink-0" />);
    case 'warning':
      return mk(72, <AlertTriangle className="h-3.5 w-3.5 shrink-0" />);
    case 'danger':
    case 'error':
      return mk(25, <Flame className="h-3.5 w-3.5 shrink-0" />);
    case 'important':
      return mk(295, <Sparkles className="h-3.5 w-3.5 shrink-0" />);
    case 'example':
      return mk(270, <BookOpen className="h-3.5 w-3.5 shrink-0" />);
    case 'question':
      return mk(55, <HelpCircle className="h-3.5 w-3.5 shrink-0" />);
    case 'info':
      return mk(215, <Info className="h-3.5 w-3.5 shrink-0" />);
    default:
      return mk(235, <StickyNote className="h-3.5 w-3.5 shrink-0" />);
  }
}

/**
 * Renders safe inline Markdown spans (`**bold**`, `*italic*`, `~~strike~~`, `==highlight==`,
 * `` `code` ``, `%%comment%%`, `[[Wiki-Link]]`, `[Label](https://...)`, `$math$`, `[^1]`)
 * without raw HTML injection.
 */
function renderInlineMarkdown(
  text: string,
  onOpenWikiLink?: (target: string) => void,
  readOnly = false,
): React.ReactNode[] {
  const parts = text.split(
    /(\*\*[^*]+\*\*|~~[^~]+~~|==[^=]+==|`[^`]+`|%%[^%]+%%|\[\[[^[\]]+\]\]|\[[^[\]]+\]\(https?:\/\/[^)\s]+\)|\[\^\d+\]|\$[^$\n]+\$|\*[^*\n]+\*)/g,
  );
  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith('%%') && part.endsWith('%%')) {
      if (readOnly) return null;
      return (
        <span
          key={idx}
          className="font-mono text-[11px] opacity-55"
          style={{ color: 'var(--text-muted)' }}
        >
          {part}
        </span>
      );
    }
    if (part.startsWith('[[') && part.endsWith(']]')) {
      const inner = part.slice(2, -2);
      const [rawTarget, rawAlias] = inner.split('|');
      const target = rawTarget.trim();
      const label = (rawAlias ?? rawTarget).trim();
      return (
        <button
          key={idx}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenWikiLink?.(target);
          }}
          className="inline rounded px-1 py-0.5 font-medium underline decoration-dotted underline-offset-2 transition-colors hover:bg-[var(--zone-a-tint)]"
          style={{ color: 'var(--zone-a-accent-strong)' }}
        >
          {label}
        </button>
      );
    }
    if (part.startsWith('[^') && part.endsWith(']')) {
      return (
        <sup
          key={idx}
          className="ml-0.5 font-mono text-[10px] font-semibold"
          style={{ color: 'var(--zone-a-accent-strong)' }}
        >
          [{part.slice(2, -1)}]
        </sup>
      );
    }
    if (part.startsWith('[') && part.includes('](') && part.endsWith(')')) {
      const m = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(part);
      if (m) {
        return (
          <a
            key={idx}
            href={m[2]}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="underline underline-offset-2 hover:opacity-80"
            style={{ color: 'var(--zone-a-accent-strong)' }}
          >
            {m[1]}
          </a>
        );
      }
    }
    if (part.startsWith('==') && part.endsWith('==')) {
      return (
        <mark
          key={idx}
          className="rounded px-1 py-0.5"
          style={{
            backgroundColor: 'oklch(0.84 0.14 90 / 0.35)',
            color: 'var(--text-primary)',
          }}
        >
          {part.slice(2, -2)}
        </mark>
      );
    }
    if (part.startsWith('~~') && part.endsWith('~~')) {
      return (
        <del key={idx} className="opacity-70">
          {part.slice(2, -2)}
        </del>
      );
    }
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={idx} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith('$') && part.endsWith('$') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded px-1 py-0.5 font-mono text-[12px]"
          style={{
            backgroundColor: 'var(--bg-surface-muted)',
            color: 'var(--zone-a-accent-strong)',
          }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="rounded px-1 py-0.5 font-mono text-[12px]"
          style={{
            backgroundColor: 'var(--bg-surface-muted)',
            color: 'oklch(0.75 0.13 240)',
          }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

/**
 * Applies OKLCH semantic token coloring per line for JSON, JSONC, YAML, TOML, and Plain-Text.
 */
function renderStructuredLine(
  line: string,
  format: DocumentFormat,
  isDark: boolean,
): React.ReactNode {
  const cKey = isDark ? 'oklch(0.80 0.13 220)' : 'oklch(0.42 0.16 235)';
  const cTable = isDark ? 'oklch(0.82 0.15 55)' : 'oklch(0.46 0.17 50)';
  const cString = isDark ? 'oklch(0.80 0.13 148)' : 'oklch(0.42 0.15 148)';
  const cNum = isDark ? 'oklch(0.82 0.14 300)' : 'oklch(0.45 0.16 300)';
  const cComment = 'var(--text-muted)';

  const trimmed = line.trim();
  if (
    trimmed.startsWith('//') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('*') ||
    ((format === 'yaml' || format === 'toml' || format === 'plaintext') && trimmed.startsWith('#'))
  ) {
    return (
      <span className="italic" style={{ color: cComment }}>
        {line}
      </span>
    );
  }

  if (format === 'toml') {
    if (/^\s*\[{1,2}[^\]]+\]{1,2}\s*$/.test(line)) {
      return (
        <span className="font-semibold" style={{ color: cTable }}>
          {line}
        </span>
      );
    }
    const kv = /^(\s*)([A-Za-z0-9_."-]+)(\s*=\s*)(.*)$/.exec(line);
    if (kv) {
      return (
        <>
          <span>{kv[1]}</span>
          <span className="font-medium" style={{ color: cKey }}>
            {kv[2]}
          </span>
          <span style={{ color: 'var(--text-muted)' }}>{kv[3]}</span>
          <span style={{ color: kv[4].startsWith('"') ? cString : cNum }}>{kv[4]}</span>
        </>
      );
    }
  }

  if (format === 'yaml') {
    const kv = /^(\s*-?\s*)([A-Za-z0-9_.-]+)(:\s*)(.*)$/.exec(line);
    if (kv) {
      return (
        <>
          <span style={{ color: 'var(--text-muted)' }}>{kv[1]}</span>
          <span className="font-medium" style={{ color: cKey }}>
            {kv[2]}
          </span>
          <span style={{ color: 'var(--text-muted)' }}>{kv[3]}</span>
          <span style={{ color: /^(true|false|\d+)/.test(kv[4]) ? cNum : cString }}>
            {kv[4]}
          </span>
        </>
      );
    }
  }

  if (format === 'json' || format === 'jsonc') {
    const kv = /^(\s*)("[^"]+")(\s*:\s*)(.*)$/.exec(line);
    if (kv) {
      const val = kv[4];
      const isStr = val.startsWith('"');
      const isPrim = /^(true|false|null|-?\d)/.test(val);
      return (
        <>
          <span>{kv[1]}</span>
          <span className="font-medium" style={{ color: cKey }}>
            {kv[2]}
          </span>
          <span style={{ color: 'var(--text-muted)' }}>{kv[3]}</span>
          <span style={{ color: isStr ? cString : isPrim ? cNum : 'var(--text-primary)' }}>
            {val}
          </span>
        </>
      );
    }
  }

  return <span style={{ color: 'var(--text-primary)' }}>{line}</span>;
}
