/**
 * @fileoverview Pure Line-Level Obsidian Live Preview Decoration Engine.
 *
 * Mirrors Obsidian's actual CodeMirror 6 Live Preview architecture:
 * - Single unified text document is the sole source of truth.
 * - On **inactive lines** (lines NOT containing the cursor/selection, or ALL lines when unfocused),
 *   syntax tokens (`# `, `**`, `*`, `~~`, `==`, `` ` ``, `[[`, `]]`, `[text](url)`, `- [ ] `, `> `,
 *   `---`, code fences, YAML frontmatter delimiters) are hidden or replaced in-place with crisp
 *   inline widgets & rich typography marks.
 * - On **active lines** (any line touched by the cursor/selection while the editor has focus),
 *   ALL hiding/replacement decorations are omitted so the exact raw characters appear cleanly,
 *   normally, and directly editable with subtle syntax tinting — zero boxes, zero layout shift.
 *
 * Pure & DOM-free so every decoration invariant can be unit-tested with `node:test`.
 *
 * @module core/obsidianLiveDecorations
 */

import type { DocumentFormat, TagStyleRule } from './types.ts';

export interface LiveDocLine {
  /** 1-based line number (matches CodeMirror `doc.line(n).number`) */
  number: number;
  /** 0-based inclusive start character offset in document */
  from: number;
  /** 0-based exclusive end character offset in document */
  to: number;
  /** Line text without newline character */
  text: string;
}

export interface LineClassOp {
  /** Exact `line.from` offset for `Decoration.line` */
  lineFrom: number;
  lineNumber: number;
  className: string;
  attributes?: Record<string, string>;
}

export type LiveWidgetSpec =
  | { kind: 'checkbox'; checked: boolean; lineIndex: number }
  | { kind: 'bullet' }
  | { kind: 'hr' }
  | { kind: 'frontmatter-open' }
  | { kind: 'frontmatter-close' }
  | { kind: 'code-open'; lang: string }
  | { kind: 'code-close' }
  | { kind: 'table-sep' }
  | { kind: 'callout-header'; calloutType: string; title: string; tone: CalloutTone }
  | {
      kind: 'xml-tag';
      tagName: string;
      closing: boolean;
      label?: string;
      color?: string;
    };

export interface ReplaceOp {
  from: number;
  to: number;
  lineNumber: number;
  /** When omitted, completely hides the range (`Decoration.replace({})`). */
  widget?: LiveWidgetSpec;
}

export interface MarkOp {
  from: number;
  to: number;
  lineNumber: number;
  className: string;
  attributes?: Record<string, string>;
}

export interface LiveDecorationPlan {
  lineClasses: LineClassOp[];
  replaces: ReplaceOp[];
  marks: MarkOp[];
}

export type CalloutTone = 'info' | 'tip' | 'warn' | 'danger' | 'neutral';

const KNOWN_XML_LABELS: Record<string, { label: string; color: string }> = {
  system: { label: 'Systemrolle', color: '#38bdf8' },
  instructions: { label: 'Anweisungen', color: '#60a5fa' },
  constraints: { label: 'Regeln & Grenzen', color: '#f59e0b' },
  context: { label: 'Kontext', color: '#34d399' },
  examples: { label: 'Beispiele', color: '#a78bfa' },
  documents: { label: 'Dokumente', color: '#22d3ee' },
  output_format: { label: 'Ausgabeformat', color: '#f472b6' },
};

const CALLOUT_TONES: Record<string, CalloutTone> = {
  note: 'info',
  info: 'info',
  abstract: 'info',
  summary: 'info',
  todo: 'info',
  tip: 'tip',
  hint: 'tip',
  success: 'tip',
  check: 'tip',
  done: 'tip',
  warning: 'warn',
  caution: 'warn',
  attention: 'warn',
  question: 'warn',
  danger: 'danger',
  error: 'danger',
  bug: 'danger',
  failure: 'danger',
};

/**
 * Splits a raw document string into `LiveDocLine[]` matching CodeMirror 6 line numbering & offsets.
 */
export function splitToLiveDocLines(content: string): LiveDocLine[] {
  const normalized = content.replace(/\r\n/g, '\n');
  const rawLines = normalized.split('\n');
  const lines: LiveDocLine[] = [];
  let offset = 0;
  for (let i = 0; i < rawLines.length; i++) {
    const text = rawLines[i];
    lines.push({
      number: i + 1,
      from: offset,
      to: offset + text.length,
      text,
    });
    offset += text.length + 1;
  }
  return lines;
}

type LineContext =
  | { kind: 'normal' }
  | { kind: 'frontmatter-open' }
  | { kind: 'frontmatter-body' }
  | { kind: 'frontmatter-close' }
  | { kind: 'code-open'; lang: string }
  | { kind: 'code-body'; lang: string }
  | { kind: 'code-close' }
  | { kind: 'callout-header'; calloutType: string; title: string; tone: CalloutTone }
  | { kind: 'callout-body'; tone: CalloutTone }
  | { kind: 'table-header' }
  | { kind: 'table-sep' }
  | { kind: 'table-row' };

function isTableSeparatorLine(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(trimmed);
}

function isTableRowLine(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 2 && trimmed.includes('|') && !/^```/.test(trimmed);
}

function classifyMarkdownLines(lines: LiveDocLine[]): LineContext[] {
  const contexts: LineContext[] = new Array(lines.length).fill({ kind: 'normal' });
  let i = 0;

  // 1. YAML Frontmatter at line 1 (`---` ... `---`)
  if (lines.length >= 2 && lines[0].text.trim() === '---') {
    let closeIdx = -1;
    for (let j = 1; j < lines.length; j++) {
      const t = lines[j].text.trim();
      if (t === '---' || t === '...') {
        closeIdx = j;
        break;
      }
      if (j > 40) break;
    }
    if (closeIdx > 0) {
      contexts[0] = { kind: 'frontmatter-open' };
      for (let j = 1; j < closeIdx; j++) {
        contexts[j] = { kind: 'frontmatter-body' };
      }
      contexts[closeIdx] = { kind: 'frontmatter-close' };
      i = closeIdx + 1;
    }
  }

  // 2. Linear pass for code fences, callouts, and GFM tables
  let activeFence: { marker: string; lang: string } | null = null;
  let activeCalloutTone: CalloutTone | null = null;

  for (; i < lines.length; i++) {
    const text = lines[i].text;
    const trimmed = text.trim();

    if (activeFence) {
      if (trimmed.startsWith(activeFence.marker) && trimmed.replace(/[`~]/g, '').trim() === '') {
        contexts[i] = { kind: 'code-close' };
        activeFence = null;
      } else {
        contexts[i] = { kind: 'code-body', lang: activeFence.lang };
      }
      continue;
    }

    const fenceMatch = text.match(/^\s*(`{3,}|~{3,})\s*([^\s`~]*)/);
    if (fenceMatch) {
      activeCalloutTone = null;
      const marker = fenceMatch[1].slice(0, 3);
      const lang = fenceMatch[2] || '';
      contexts[i] = { kind: 'code-open', lang };
      activeFence = { marker, lang };
      continue;
    }

    // Obsidian Callout (`> [!tip] Title`)
    const calloutMatch = text.match(/^>\s*\[!([a-zA-Z0-9_-]+)\][+-]?\s*(.*)$/);
    if (calloutMatch) {
      const calloutType = calloutMatch[1];
      const title = calloutMatch[2].trim();
      const tone = CALLOUT_TONES[calloutType.toLowerCase()] ?? 'info';
      contexts[i] = { kind: 'callout-header', calloutType, title, tone };
      activeCalloutTone = tone;
      continue;
    }

    if (activeCalloutTone) {
      if (/^>/.test(text)) {
        contexts[i] = { kind: 'callout-body', tone: activeCalloutTone };
        continue;
      }
      activeCalloutTone = null;
    }

    // GFM Table
    if (
      isTableRowLine(text) &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1].text)
    ) {
      contexts[i] = { kind: 'table-header' };
      contexts[i + 1] = { kind: 'table-sep' };
      let r = i + 2;
      while (r < lines.length && isTableRowLine(lines[r].text)) {
        contexts[r] = { kind: 'table-row' };
        r++;
      }
      i = r - 1;
      continue;
    }
  }

  return contexts;
}

/**
 * Emits non-overlapping inline Markdown decorations (bold, italic, code, strike, highlight,
 * WikiLinks, Markdown links, inline tags, inline XML tokens) within `[startIdx, text.length)`.
 *
 * When `isActive` is false (inactive preview line), delimiters are hidden via `replaces` and
 * visible text gets semantic `marks`.
 * When `isActive` is true (cursor line), ZERO `replaces` are emitted — delimiters only get
 * subtle dimmed `cm-obs-raw-token` syntax marks so all raw characters stay 100% visible!
 */
function parseInlineMarkdown(
  text: string,
  lineFrom: number,
  lineNumber: number,
  startIdx: number,
  isActive: boolean,
  replaces: ReplaceOp[],
  marks: MarkOp[],
): void {
  const len = text.length;
  let pos = startIdx;

  while (pos < len) {
    // 1. Inline code: `...`
    if (text[pos] === '`') {
      const close = text.indexOf('`', pos + 1);
      if (close > pos + 1) {
        if (isActive) {
          marks.push({ from: lineFrom + pos, to: lineFrom + pos + 1, lineNumber, className: 'cm-obs-raw-token' });
          marks.push({ from: lineFrom + pos + 1, to: lineFrom + close, lineNumber, className: 'cm-obs-inline-code-raw' });
          marks.push({ from: lineFrom + close, to: lineFrom + close + 1, lineNumber, className: 'cm-obs-raw-token' });
        } else {
          replaces.push({ from: lineFrom + pos, to: lineFrom + pos + 1, lineNumber });
          marks.push({ from: lineFrom + pos + 1, to: lineFrom + close, lineNumber, className: 'cm-obs-inline-code' });
          replaces.push({ from: lineFrom + close, to: lineFrom + close + 1, lineNumber });
        }
        pos = close + 1;
        continue;
      }
    }

    // 2. Obsidian WikiLink: [[Target]] or [[Target|Alias]]
    if (text[pos] === '[' && text[pos + 1] === '[') {
      const close = text.indexOf(']]', pos + 2);
      if (close > pos + 2) {
        const inner = text.slice(pos + 2, close);
        const pipeIdx = inner.indexOf('|');
        const target = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
        if (isActive) {
          marks.push({ from: lineFrom + pos, to: lineFrom + pos + 2, lineNumber, className: 'cm-obs-raw-token' });
          marks.push({ from: lineFrom + pos + 2, to: lineFrom + close, lineNumber, className: 'cm-obs-wikilink-raw' });
          marks.push({ from: lineFrom + close, to: lineFrom + close + 2, lineNumber, className: 'cm-obs-raw-token' });
        } else if (pipeIdx >= 0) {
          // Hide `[[Target|` and `]]`, show styled `Alias`
          replaces.push({ from: lineFrom + pos, to: lineFrom + pos + 2 + pipeIdx + 1, lineNumber });
          marks.push({
            from: lineFrom + pos + 2 + pipeIdx + 1,
            to: lineFrom + close,
            lineNumber,
            className: 'cm-obs-wikilink',
            attributes: { 'data-wikilink': target },
          });
          replaces.push({ from: lineFrom + close, to: lineFrom + close + 2, lineNumber });
        } else {
          replaces.push({ from: lineFrom + pos, to: lineFrom + pos + 2, lineNumber });
          marks.push({
            from: lineFrom + pos + 2,
            to: lineFrom + close,
            lineNumber,
            className: 'cm-obs-wikilink',
            attributes: { 'data-wikilink': target },
          });
          replaces.push({ from: lineFrom + close, to: lineFrom + close + 2, lineNumber });
        }
        pos = close + 2;
        continue;
      }
    }

    // 3. Markdown Link: [Label](url)
    if (text[pos] === '[' && text[pos + 1] !== '[') {
      const closeBracket = text.indexOf(']', pos + 1);
      if (closeBracket > pos + 1 && text[closeBracket + 1] === '(') {
        const closeParen = text.indexOf(')', closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const url = text.slice(closeBracket + 2, closeParen).trim();
          if (isActive) {
            marks.push({ from: lineFrom + pos, to: lineFrom + pos + 1, lineNumber, className: 'cm-obs-raw-token' });
            marks.push({ from: lineFrom + pos + 1, to: lineFrom + closeBracket, lineNumber, className: 'cm-obs-extlink-raw' });
            marks.push({ from: lineFrom + closeBracket, to: lineFrom + closeParen + 1, lineNumber, className: 'cm-obs-raw-token' });
          } else {
            replaces.push({ from: lineFrom + pos, to: lineFrom + pos + 1, lineNumber });
            marks.push({
              from: lineFrom + pos + 1,
              to: lineFrom + closeBracket,
              lineNumber,
              className: 'cm-obs-extlink',
              attributes: { 'data-href': url, title: url },
            });
            replaces.push({ from: lineFrom + closeBracket, to: lineFrom + closeParen + 1, lineNumber });
          }
          pos = closeParen + 1;
          continue;
        }
      }
    }

    // 4. Bold + Italic: ***...***
    if (text.startsWith('***', pos)) {
      const close = text.indexOf('***', pos + 3);
      if (close > pos + 3) {
        if (isActive) {
          marks.push({ from: lineFrom + pos, to: lineFrom + pos + 3, lineNumber, className: 'cm-obs-raw-token' });
          marks.push({ from: lineFrom + pos + 3, to: lineFrom + close, lineNumber, className: 'cm-obs-strong cm-obs-em' });
          marks.push({ from: lineFrom + close, to: lineFrom + close + 3, lineNumber, className: 'cm-obs-raw-token' });
        } else {
          replaces.push({ from: lineFrom + pos, to: lineFrom + pos + 3, lineNumber });
          marks.push({ from: lineFrom + pos + 3, to: lineFrom + close, lineNumber, className: 'cm-obs-strong cm-obs-em' });
          replaces.push({ from: lineFrom + close, to: lineFrom + close + 3, lineNumber });
        }
        pos = close + 3;
        continue;
      }
    }

    // 5. Bold: **...**
    if (text.startsWith('**', pos) && text[pos + 2] !== ' ') {
      const close = text.indexOf('**', pos + 2);
      if (close > pos + 2 && text[close - 1] !== ' ') {
        if (isActive) {
          marks.push({ from: lineFrom + pos, to: lineFrom + pos + 2, lineNumber, className: 'cm-obs-raw-token' });
          marks.push({ from: lineFrom + pos + 2, to: lineFrom + close, lineNumber, className: 'cm-obs-strong' });
          marks.push({ from: lineFrom + close, to: lineFrom + close + 2, lineNumber, className: 'cm-obs-raw-token' });
        } else {
          replaces.push({ from: lineFrom + pos, to: lineFrom + pos + 2, lineNumber });
          marks.push({ from: lineFrom + pos + 2, to: lineFrom + close, lineNumber, className: 'cm-obs-strong' });
          replaces.push({ from: lineFrom + close, to: lineFrom + close + 2, lineNumber });
        }
        pos = close + 2;
        continue;
      }
    }

    // 6. Strikethrough: ~~...~~
    if (text.startsWith('~~', pos) && text[pos + 2] !== ' ') {
      const close = text.indexOf('~~', pos + 2);
      if (close > pos + 2) {
        if (isActive) {
          marks.push({ from: lineFrom + pos, to: lineFrom + pos + 2, lineNumber, className: 'cm-obs-raw-token' });
          marks.push({ from: lineFrom + pos + 2, to: lineFrom + close, lineNumber, className: 'cm-obs-strike' });
          marks.push({ from: lineFrom + close, to: lineFrom + close + 2, lineNumber, className: 'cm-obs-raw-token' });
        } else {
          replaces.push({ from: lineFrom + pos, to: lineFrom + pos + 2, lineNumber });
          marks.push({ from: lineFrom + pos + 2, to: lineFrom + close, lineNumber, className: 'cm-obs-strike' });
          replaces.push({ from: lineFrom + close, to: lineFrom + close + 2, lineNumber });
        }
        pos = close + 2;
        continue;
      }
    }

    // 7. Highlight: ==...==
    if (text.startsWith('==', pos) && text[pos + 2] !== ' ') {
      const close = text.indexOf('==', pos + 2);
      if (close > pos + 2) {
        if (isActive) {
          marks.push({ from: lineFrom + pos, to: lineFrom + pos + 2, lineNumber, className: 'cm-obs-raw-token' });
          marks.push({ from: lineFrom + pos + 2, to: lineFrom + close, lineNumber, className: 'cm-obs-highlight' });
          marks.push({ from: lineFrom + close, to: lineFrom + close + 2, lineNumber, className: 'cm-obs-raw-token' });
        } else {
          replaces.push({ from: lineFrom + pos, to: lineFrom + pos + 2, lineNumber });
          marks.push({ from: lineFrom + pos + 2, to: lineFrom + close, lineNumber, className: 'cm-obs-highlight' });
          replaces.push({ from: lineFrom + close, to: lineFrom + close + 2, lineNumber });
        }
        pos = close + 2;
        continue;
      }
    }

    // 8. Italic: *...*
    if (text[pos] === '*' && text[pos + 1] !== '*' && text[pos + 1] !== ' ') {
      const close = text.indexOf('*', pos + 1);
      if (close > pos + 1 && text[close - 1] !== ' ' && text[close + 1] !== '*') {
        if (isActive) {
          marks.push({ from: lineFrom + pos, to: lineFrom + pos + 1, lineNumber, className: 'cm-obs-raw-token' });
          marks.push({ from: lineFrom + pos + 1, to: lineFrom + close, lineNumber, className: 'cm-obs-em' });
          marks.push({ from: lineFrom + close, to: lineFrom + close + 1, lineNumber, className: 'cm-obs-raw-token' });
        } else {
          replaces.push({ from: lineFrom + pos, to: lineFrom + pos + 1, lineNumber });
          marks.push({ from: lineFrom + pos + 1, to: lineFrom + close, lineNumber, className: 'cm-obs-em' });
          replaces.push({ from: lineFrom + close, to: lineFrom + close + 1, lineNumber });
        }
        pos = close + 1;
        continue;
      }
    }

    // 9. Inline XML prompt tags (e.g. <system>, <documents>, </context>)
    if (text[pos] === '<') {
      const xmlMatch = text.slice(pos).match(/^<\/?[a-zA-Z][a-zA-Z0-9_-]*>/);
      if (xmlMatch) {
        marks.push({
          from: lineFrom + pos,
          to: lineFrom + pos + xmlMatch[0].length,
          lineNumber,
          className: isActive ? 'cm-obs-xml-token-raw' : 'cm-obs-xml-inline',
        });
        pos += xmlMatch[0].length;
        continue;
      }
    }

    pos++;
  }
}

/**
 * Lightweight syntax marks for code blocks, JSON/JSONC, YAML, and TOML lines.
 */
function addStructuredSyntaxMarks(
  text: string,
  lineFrom: number,
  lineNumber: number,
  format: 'json' | 'yaml' | 'toml' | 'code',
  marks: MarkOp[],
): void {
  const trimmed = text.trim();
  if (!trimmed) return;

  // Full-line comments
  if (
    (format === 'yaml' || format === 'toml' || format === 'code') &&
    trimmed.startsWith('#')
  ) {
    marks.push({ from: lineFrom, to: lineFrom + text.length, lineNumber, className: 'cm-obs-syn-comment' });
    return;
  }
  if ((format === 'json' || format === 'code') && trimmed.startsWith('//')) {
    marks.push({ from: lineFrom, to: lineFrom + text.length, lineNumber, className: 'cm-obs-syn-comment' });
    return;
  }

  // YAML / Frontmatter `key: value`
  if (format === 'yaml') {
    const kv = text.match(/^(\s*-?\s*)([A-Za-z0-9_.-]+)(\s*:\s*)(.*)$/);
    if (kv) {
      const keyStart = kv[1].length;
      const keyEnd = keyStart + kv[2].length;
      const valStart = keyEnd + kv[3].length;
      marks.push({ from: lineFrom + keyStart, to: lineFrom + keyEnd, lineNumber, className: 'cm-obs-fm-key' });
      marks.push({ from: lineFrom + keyEnd, to: lineFrom + valStart, lineNumber, className: 'cm-obs-fm-punct' });
      if (valStart < text.length) {
        marks.push({ from: lineFrom + valStart, to: lineFrom + text.length, lineNumber, className: 'cm-obs-fm-val' });
      }
    }
    return;
  }

  // TOML `[section]` and `key = value`
  if (format === 'toml') {
    if (/^\s*\[[^\]]+\]\s*$/.test(text)) {
      marks.push({ from: lineFrom, to: lineFrom + text.length, lineNumber, className: 'cm-obs-toml-section' });
      return;
    }
    const kv = text.match(/^(\s*)([A-Za-z0-9_.-]+)(\s*=\s*)(.*)$/);
    if (kv) {
      const keyStart = kv[1].length;
      const keyEnd = keyStart + kv[2].length;
      const valStart = keyEnd + kv[3].length;
      marks.push({ from: lineFrom + keyStart, to: lineFrom + keyEnd, lineNumber, className: 'cm-obs-fm-key' });
      if (valStart < text.length) {
        marks.push({ from: lineFrom + valStart, to: lineFrom + text.length, lineNumber, className: 'cm-obs-syn-string' });
      }
    }
    return;
  }

  // JSON / Code strings, keys, numbers, booleans
  const tokenRegex = /("(?:\\.|[^"\\])*"\s*:)|("(?:\\.|[^"\\])*")|\b(true|false|null)\b|\b(-?\d+(?:\.\d+)?)\b/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRegex.exec(text)) !== null) {
    if (m[1]) {
      const colonPos = m[1].lastIndexOf(':');
      marks.push({
        from: lineFrom + m.index,
        to: lineFrom + m.index + colonPos,
        lineNumber,
        className: 'cm-obs-syn-key',
      });
    } else if (m[2]) {
      marks.push({
        from: lineFrom + m.index,
        to: lineFrom + m.index + m[2].length,
        lineNumber,
        className: 'cm-obs-syn-string',
      });
    } else if (m[3]) {
      marks.push({
        from: lineFrom + m.index,
        to: lineFrom + m.index + m[3].length,
        lineNumber,
        className: 'cm-obs-syn-bool',
      });
    } else if (m[4]) {
      marks.push({
        from: lineFrom + m.index,
        to: lineFrom + m.index + m[4].length,
        lineNumber,
        className: 'cm-obs-syn-num',
      });
    }
  }
}

/**
 * Computes the complete Obsidian Live Preview decoration plan for the given document lines.
 *
 * Guarantees:
 * - Zero `replaces` are emitted on any line present in `activeLines`.
 * - Every `ReplaceOp` range is strictly within its line and non-overlapping.
 */
export function computeLivePreviewDecorations(
  lines: LiveDocLine[],
  format: DocumentFormat,
  activeLines: ReadonlySet<number>,
  customTagRules?: Record<string, TagStyleRule>,
): LiveDecorationPlan {
  const lineClasses: LineClassOp[] = [];
  const replaces: ReplaceOp[] = [];
  const marks: MarkOp[] = [];

  if (lines.length === 0) {
    return { lineClasses, replaces, marks };
  }

  const resolveXmlMeta = (tagName: string) => {
    const key = tagName.toLowerCase();
    const custom = customTagRules?.[key];
    const builtin = KNOWN_XML_LABELS[key];
    return {
      label: custom?.label || builtin?.label,
      color: custom
        ? `oklch(0.72 ${custom.chroma} ${custom.hueDeg})`
        : builtin?.color,
    };
  };

  if (format === 'markdown') {
    const contexts = classifyMarkdownLines(lines);
    let insideXmlTag: string | null = null;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const ctx = contexts[i];
      const isActive = activeLines.has(line.number);
      const text = line.text;
      const trimmed = text.trim();

      // Track standalone XML section tags inside Markdown (e.g. `<instructions>` ... `</instructions>`)
      const standaloneXmlOpen =
        ctx.kind === 'normal' ? trimmed.match(/^<([a-zA-Z][a-zA-Z0-9_-]*)>$/) : null;
      const standaloneXmlClose =
        ctx.kind === 'normal' ? trimmed.match(/^<\/([a-zA-Z][a-zA-Z0-9_-]*)>$/) : null;

      if (isActive) {
        // ACTIVE LINE: Normal, crisp raw line — ZERO hiding/replacement widgets!
        lineClasses.push({
          lineFrom: line.from,
          lineNumber: line.number,
          className: 'cm-obs-active-line',
        });

        if (ctx.kind === 'frontmatter-body') {
          addStructuredSyntaxMarks(text, line.from, line.number, 'yaml', marks);
        } else if (ctx.kind === 'code-body') {
          addStructuredSyntaxMarks(
            text,
            line.from,
            line.number,
            ctx.lang.includes('yaml') ? 'yaml' : ctx.lang.includes('toml') ? 'toml' : 'json',
            marks,
          );
        } else if (ctx.kind === 'frontmatter-open' || ctx.kind === 'frontmatter-close' || ctx.kind === 'code-open' || ctx.kind === 'code-close') {
          if (text.length > 0) {
            marks.push({ from: line.from, to: line.to, lineNumber: line.number, className: 'cm-obs-raw-token' });
          }
        } else {
          // Subtle token highlighting for leading Markdown syntax while showing full raw text
          const hMatch = text.match(/^(#{1,6}\s+)/);
          const taskMatch = text.match(/^(\s*[-*+]\s+\[[ xX]\]\s+)/);
          const listMatch = text.match(/^(\s*(?:[-*+]|\d+\.)\s+)/);
          const quoteMatch = text.match(/^(>\s*)/);

          let inlineStart = 0;
          if (hMatch) {
            marks.push({ from: line.from, to: line.from + hMatch[1].length, lineNumber: line.number, className: 'cm-obs-raw-token' });
            inlineStart = hMatch[1].length;
          } else if (taskMatch) {
            marks.push({ from: line.from, to: line.from + taskMatch[1].length, lineNumber: line.number, className: 'cm-obs-raw-token' });
            inlineStart = taskMatch[1].length;
          } else if (listMatch) {
            marks.push({ from: line.from, to: line.from + listMatch[1].length, lineNumber: line.number, className: 'cm-obs-raw-token' });
            inlineStart = listMatch[1].length;
          } else if (quoteMatch) {
            marks.push({ from: line.from, to: line.from + quoteMatch[1].length, lineNumber: line.number, className: 'cm-obs-raw-token' });
            inlineStart = quoteMatch[1].length;
          }

          parseInlineMarkdown(text, line.from, line.number, inlineStart, true, replaces, marks);
        }

        if (standaloneXmlOpen) insideXmlTag = standaloneXmlOpen[1];
        else if (standaloneXmlClose && standaloneXmlClose[1] === insideXmlTag) insideXmlTag = null;
        continue;
      }

      // INACTIVE LINE: Authentic Obsidian Live Preview!
      if (ctx.kind === 'frontmatter-open') {
        lineClasses.push({ lineFrom: line.from, lineNumber: line.number, className: 'cm-obs-fm-open' });
        replaces.push({ from: line.from, to: line.to, lineNumber: line.number, widget: { kind: 'frontmatter-open' } });
        continue;
      }
      if (ctx.kind === 'frontmatter-body') {
        lineClasses.push({ lineFrom: line.from, lineNumber: line.number, className: 'cm-obs-fm-line' });
        addStructuredSyntaxMarks(text, line.from, line.number, 'yaml', marks);
        continue;
      }
      if (ctx.kind === 'frontmatter-close') {
        lineClasses.push({ lineFrom: line.from, lineNumber: line.number, className: 'cm-obs-fm-close' });
        replaces.push({ from: line.from, to: line.to, lineNumber: line.number, widget: { kind: 'frontmatter-close' } });
        continue;
      }

      if (ctx.kind === 'code-open') {
        lineClasses.push({ lineFrom: line.from, lineNumber: line.number, className: 'cm-obs-code-open' });
        replaces.push({ from: line.from, to: line.to, lineNumber: line.number, widget: { kind: 'code-open', lang: ctx.lang } });
        continue;
      }
      if (ctx.kind === 'code-body') {
        lineClasses.push({ lineFrom: line.from, lineNumber: line.number, className: 'cm-obs-code-line' });
        addStructuredSyntaxMarks(
          text,
          line.from,
          line.number,
          ctx.lang.includes('yaml') ? 'yaml' : ctx.lang.includes('toml') ? 'toml' : 'json',
          marks,
        );
        continue;
      }
      if (ctx.kind === 'code-close') {
        lineClasses.push({ lineFrom: line.from, lineNumber: line.number, className: 'cm-obs-code-close' });
        replaces.push({ from: line.from, to: line.to, lineNumber: line.number, widget: { kind: 'code-close' } });
        continue;
      }

      if (ctx.kind === 'callout-header') {
        lineClasses.push({
          lineFrom: line.from,
          lineNumber: line.number,
          className: `cm-obs-callout-header cm-obs-callout-${ctx.tone}`,
        });
        replaces.push({
          from: line.from,
          to: line.to,
          lineNumber: line.number,
          widget: {
            kind: 'callout-header',
            calloutType: ctx.calloutType,
            title: ctx.title || ctx.calloutType,
            tone: ctx.tone,
          },
        });
        continue;
      }

      if (ctx.kind === 'callout-body') {
        lineClasses.push({
          lineFrom: line.from,
          lineNumber: line.number,
          className: `cm-obs-callout-body cm-obs-callout-${ctx.tone}`,
        });
        const q = text.match(/^>\s?/);
        const startIdx = q ? q[0].length : 0;
        if (startIdx > 0) {
          replaces.push({ from: line.from, to: line.from + startIdx, lineNumber: line.number });
        }
        parseInlineMarkdown(text, line.from, line.number, startIdx, false, replaces, marks);
        continue;
      }

      if (ctx.kind === 'table-sep') {
        lineClasses.push({ lineFrom: line.from, lineNumber: line.number, className: 'cm-obs-table-sep' });
        replaces.push({ from: line.from, to: line.to, lineNumber: line.number, widget: { kind: 'table-sep' } });
        continue;
      }

      if (ctx.kind === 'table-header' || ctx.kind === 'table-row') {
        lineClasses.push({
          lineFrom: line.from,
          lineNumber: line.number,
          className: ctx.kind === 'table-header' ? 'cm-obs-table-header' : 'cm-obs-table-row',
        });
        for (let c = 0; c < text.length; c++) {
          if (text[c] === '|') {
            marks.push({ from: line.from + c, to: line.from + c + 1, lineNumber: line.number, className: 'cm-obs-table-pipe' });
          }
        }
        parseInlineMarkdown(text, line.from, line.number, 0, false, replaces, marks);
        continue;
      }

      // Standalone XML Prompt Tags inside Markdown (`<instructions>` ... `</instructions>`)
      if (standaloneXmlOpen) {
        const tagName = standaloneXmlOpen[1];
        insideXmlTag = tagName;
        const meta = resolveXmlMeta(tagName);
        lineClasses.push({ lineFrom: line.from, lineNumber: line.number, className: 'cm-obs-xml-open' });
        replaces.push({
          from: line.from,
          to: line.to,
          lineNumber: line.number,
          widget: { kind: 'xml-tag', tagName, closing: false, label: meta.label, color: meta.color },
        });
        continue;
      }
      if (standaloneXmlClose) {
        const tagName = standaloneXmlClose[1];
        if (insideXmlTag === tagName) insideXmlTag = null;
        const meta = resolveXmlMeta(tagName);
        lineClasses.push({ lineFrom: line.from, lineNumber: line.number, className: 'cm-obs-xml-close' });
        replaces.push({
          from: line.from,
          to: line.to,
          lineNumber: line.number,
          widget: { kind: 'xml-tag', tagName, closing: true, color: meta.color },
        });
        continue;
      }

      if (insideXmlTag) {
        lineClasses.push({ lineFrom: line.from, lineNumber: line.number, className: 'cm-obs-xml-body' });
      }

      // Horizontal Rule (`---`, `***`, `___`)
      if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(text)) {
        lineClasses.push({ lineFrom: line.from, lineNumber: line.number, className: 'cm-obs-hr-line' });
        replaces.push({ from: line.from, to: line.to, lineNumber: line.number, widget: { kind: 'hr' } });
        continue;
      }

      // Heading (`# ` .. `###### `)
      const headingMatch = text.match(/^(#{1,6})(\s+)/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const prefixLen = headingMatch[0].length;
        lineClasses.push({
          lineFrom: line.from,
          lineNumber: line.number,
          className: `cm-obs-heading cm-obs-h${Math.min(level, 4)}`,
        });
        replaces.push({ from: line.from, to: line.from + prefixLen, lineNumber: line.number });
        parseInlineMarkdown(text, line.from, line.number, prefixLen, false, replaces, marks);
        continue;
      }

      // Task List (`- [ ] ` / `- [x] `)
      const taskMatch = text.match(/^(\s*)([-*+]\s+\[([ xX])\]\s+)/);
      if (taskMatch) {
        const indentLen = taskMatch[1].length;
        const markerLen = taskMatch[2].length;
        const checked = taskMatch[3].toLowerCase() === 'x';
        lineClasses.push({
          lineFrom: line.from,
          lineNumber: line.number,
          className: checked ? 'cm-obs-task-line cm-obs-task-done' : 'cm-obs-task-line',
        });
        replaces.push({
          from: line.from + indentLen,
          to: line.from + indentLen + markerLen,
          lineNumber: line.number,
          widget: { kind: 'checkbox', checked, lineIndex: i },
        });
        parseInlineMarkdown(text, line.from, line.number, indentLen + markerLen, false, replaces, marks);
        continue;
      }

      // Bullet List (`- `, `* `, `+ `)
      const bulletMatch = text.match(/^(\s*)([-*+]\s+)/);
      if (bulletMatch) {
        const indentLen = bulletMatch[1].length;
        const markerLen = bulletMatch[2].length;
        lineClasses.push({ lineFrom: line.from, lineNumber: line.number, className: 'cm-obs-list-line' });
        replaces.push({
          from: line.from + indentLen,
          to: line.from + indentLen + markerLen,
          lineNumber: line.number,
          widget: { kind: 'bullet' },
        });
        parseInlineMarkdown(text, line.from, line.number, indentLen + markerLen, false, replaces, marks);
        continue;
      }

      // Ordered List (`1. `)
      const orderedMatch = text.match(/^(\s*)(\d+\.)(\s+)/);
      if (orderedMatch) {
        const indentLen = orderedMatch[1].length;
        const numLen = orderedMatch[2].length;
        const prefixLen = orderedMatch[0].length;
        lineClasses.push({ lineFrom: line.from, lineNumber: line.number, className: 'cm-obs-list-line' });
        marks.push({
          from: line.from + indentLen,
          to: line.from + indentLen + numLen,
          lineNumber: line.number,
          className: 'cm-obs-list-num',
        });
        parseInlineMarkdown(text, line.from, line.number, prefixLen, false, replaces, marks);
        continue;
      }

      // Blockquote (`> `)
      const quoteMatch = text.match(/^(>\s?)/);
      if (quoteMatch) {
        lineClasses.push({ lineFrom: line.from, lineNumber: line.number, className: 'cm-obs-quote' });
        replaces.push({ from: line.from, to: line.from + quoteMatch[1].length, lineNumber: line.number });
        parseInlineMarkdown(text, line.from, line.number, quoteMatch[1].length, false, replaces, marks);
        continue;
      }

      // Regular Markdown paragraph line
      parseInlineMarkdown(text, line.from, line.number, 0, false, replaces, marks);
    }

    return { lineClasses, replaces, marks };
  }

  // XML Prompt Format (`format === 'xml'`)
  if (format === 'xml') {
    const tagStack: string[] = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const text = line.text;
      const trimmed = text.trim();
      const isActive = activeLines.has(line.number);

      const openOnly = trimmed.match(/^<([a-zA-Z][a-zA-Z0-9_-]*)(?:\s[^>]*)?>$/);
      const closeOnly = trimmed.match(/^<\/([a-zA-Z][a-zA-Z0-9_-]*)>$/);

      if (isActive) {
        lineClasses.push({
          lineFrom: line.from,
          lineNumber: line.number,
          className: 'cm-obs-active-line cm-obs-mono-line',
        });
        // Subtle XML tag syntax highlighting on active line
        const tagRegex = /<\/?[a-zA-Z][a-zA-Z0-9_-]*(?:\s[^>]*)?\/?>/g;
        let m: RegExpExecArray | null;
        while ((m = tagRegex.exec(text)) !== null) {
          marks.push({
            from: line.from + m.index,
            to: line.from + m.index + m[0].length,
            lineNumber: line.number,
            className: 'cm-obs-xml-token-raw',
          });
        }
      } else if (openOnly && !trimmed.endsWith('/>')) {
        const tagName = openOnly[1];
        const meta = resolveXmlMeta(tagName);
        lineClasses.push({ lineFrom: line.from, lineNumber: line.number, className: 'cm-obs-xml-open' });
        replaces.push({
          from: line.from,
          to: line.to,
          lineNumber: line.number,
          widget: { kind: 'xml-tag', tagName, closing: false, label: meta.label, color: meta.color },
        });
      } else if (closeOnly) {
        const tagName = closeOnly[1];
        const meta = resolveXmlMeta(tagName);
        lineClasses.push({ lineFrom: line.from, lineNumber: line.number, className: 'cm-obs-xml-close' });
        replaces.push({
          from: line.from,
          to: line.to,
          lineNumber: line.number,
          widget: { kind: 'xml-tag', tagName, closing: true, color: meta.color },
        });
      } else {
        lineClasses.push({
          lineFrom: line.from,
          lineNumber: line.number,
          className: tagStack.length > 0 ? 'cm-obs-xml-body' : 'cm-obs-xml-plain',
        });
        if (/^\s*<!--.*-->\s*$/.test(text)) {
          marks.push({ from: line.from, to: line.to, lineNumber: line.number, className: 'cm-obs-syn-comment' });
        } else {
          parseInlineMarkdown(text, line.from, line.number, 0, false, replaces, marks);
        }
      }

      if (openOnly && !trimmed.endsWith('/>')) tagStack.push(openOnly[1]);
      else if (closeOnly && tagStack[tagStack.length - 1] === closeOnly[1]) tagStack.pop();
    }

    return { lineClasses, replaces, marks };
  }

  // JSON / JSONC / YAML / TOML / Plaintext
  const structKind =
    format === 'yaml'
      ? 'yaml'
      : format === 'toml'
        ? 'toml'
        : format === 'json' || format === 'jsonc'
          ? 'json'
          : null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const isActive = activeLines.has(line.number);
    lineClasses.push({
      lineFrom: line.from,
      lineNumber: line.number,
      className: isActive
        ? 'cm-obs-active-line cm-obs-mono-line'
        : 'cm-obs-mono-line',
    });

    if (structKind) {
      addStructuredSyntaxMarks(line.text, line.from, line.number, structKind, marks);
    }
  }

  return { lineClasses, replaces, marks };
}
