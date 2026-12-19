/**
 * @fileoverview Pure Obsidian-Style Live Preview Block Parser & Cursor Navigation Engine.
 *
 * Segments any supported document (`markdown`, `xml`, `toml`, `yaml`, `json`, `jsonc`, `plaintext`)
 * into lossless, offset-exact editable blocks (`LivePreviewBlock[]`) so that:
 * - ONLY the block/section containing the user's active cursor reveals its raw original format
 * - ALL other blocks simultaneously render as live formatted preview
 * - Editing any block splices cleanly back into the full document string with 100% lossless
 *   character/newline fidelity
 * - Keyboard navigation (`ArrowUp`, `ArrowDown`, `ArrowLeft`, `ArrowRight`, `Backspace` at 0)
 *   moves seamlessly across adjacent blocks preserving column alignment
 *
 * Pure TypeScript with zero DOM dependencies for deterministic `node:test` verification.
 *
 * @module core/livePreviewBlocks
 */

import type { DocumentFormat } from './types.ts';

export type LivePreviewBlockKind =
  | 'frontmatter'
  | 'heading'
  | 'callout'
  | 'code-fence'
  | 'table'
  | 'blockquote'
  | 'list-item'
  | 'hr'
  | 'xml-section'
  | 'toml-section'
  | 'yaml-section'
  | 'json-section'
  | 'paragraph';

export interface LivePreviewBlock {
  /** Deterministic index-based key for stable rendering. */
  index: number;
  /** Semantic block kind (controls active-block typography and badge hint). */
  kind: LivePreviewBlockKind;
  /** Exact raw slice `content.slice(startOffset, endOffset)`. */
  raw: string;
  /** Character start offset in the full document string (inclusive). */
  startOffset: number;
  /** Character end offset in the full document string (exclusive). */
  endOffset: number;
  /** 1-indexed start line number in the full document. */
  startLine: number;
  /** 1-indexed end line number in the full document (inclusive). */
  endLine: number;
  /** Optional heading level (1..6) for matching active-block heading typography. */
  headingLevel?: number;
  /** Short human-readable German format badge (e.g. `H2`, `Callout`, `<system>`, `[section]`). */
  badge: string;
}

interface IndexedLine {
  text: string;
  /** Offset of the first character of this line in the original document. */
  start: number;
  /** Offset right after the line's text (excluding `\n` / `\r\n`). */
  end: number;
  /** 1-indexed line number. */
  lineNumber: number;
}

function indexLines(content: string): IndexedLine[] {
  const result: IndexedLine[] = [];
  let pos = 0;
  let lineNumber = 1;

  while (pos <= content.length) {
    const nl = content.indexOf('\n', pos);
    if (nl === -1) {
      const rawLine = content.slice(pos);
      const text = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      result.push({ text, start: pos, end: pos + text.length, lineNumber });
      break;
    }
    const rawLine = content.slice(pos, nl);
    const hasCr = rawLine.endsWith('\r');
    const text = hasCr ? rawLine.slice(0, -1) : rawLine;
    result.push({ text, start: pos, end: pos + text.length, lineNumber });
    pos = nl + 1;
    lineNumber += 1;
  }

  return result;
}

function makeBlock(
  index: number,
  kind: LivePreviewBlockKind,
  content: string,
  firstLine: IndexedLine,
  lastLine: IndexedLine,
  badge: string,
  headingLevel?: number,
): LivePreviewBlock {
  return {
    index,
    kind,
    raw: content.slice(firstLine.start, lastLine.end),
    startOffset: firstLine.start,
    endOffset: lastLine.end,
    startLine: firstLine.lineNumber,
    endLine: lastLine.lineNumber,
    headingLevel,
    badge,
  };
}

function isMarkdownListLine(line: string): boolean {
  return /^\s*(?:[-*+]\s+(?:\[[ xX/\->!?]\]\s+)?|\d+\.\s+)/.test(line);
}

function isMarkdownHrLine(line: string): boolean {
  return /^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line);
}

function isMarkdownTableSeparator(line: string): boolean {
  return /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/.test(line);
}

function isMarkdownBlockStarter(lines: IndexedLine[], i: number): boolean {
  const t = lines[i].text;
  if (!t.trim()) return true;
  if (/^#{1,6}\s+/.test(t)) return true;
  if (/^\s*(?:```|~~~)/.test(t)) return true;
  if (/^\s*>/.test(t)) return true;
  if (isMarkdownListLine(t)) return true;
  if (isMarkdownHrLine(t)) return true;
  if (/^\s*<[a-zA-Z_][\w:-]*(?:\s[^>]*)?>/.test(t)) return true;
  if (t.includes('|') && i + 1 < lines.length && isMarkdownTableSeparator(lines[i + 1].text)) {
    return true;
  }
  return false;
}

/**
 * Parses Markdown into Obsidian-style atomic live-preview blocks:
 * frontmatter, headings, callouts, code fences, tables, blockquotes,
 * individual list/task items, horizontal rules, embedded XML sections, and paragraphs.
 */
function parseMarkdownBlocks(content: string): LivePreviewBlock[] {
  const lines = indexLines(content);
  const blocks: LivePreviewBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.text.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // 1. YAML Frontmatter at line 1
    if (i === 0 && trimmed === '---') {
      let endIdx = -1;
      for (let j = 1; j < lines.length; j += 1) {
        if (lines[j].text.trim() === '---') {
          endIdx = j;
          break;
        }
      }
      if (endIdx !== -1) {
        blocks.push(
          makeBlock(blocks.length, 'frontmatter', content, lines[0], lines[endIdx], 'Eigenschaften'),
        );
        i = endIdx + 1;
        continue;
      }
    }

    // 2. Fenced Code Block (``` or ~~~)
    const fenceMatch = line.text.match(/^\s*(```+|~~~+)(.*)$/);
    if (fenceMatch) {
      const markerChar = fenceMatch[1][0];
      const markerLen = fenceMatch[1].length;
      const lang = fenceMatch[2].trim();
      let endIdx = lines.length - 1;
      for (let j = i + 1; j < lines.length; j += 1) {
        const closeRe = new RegExp(`^\\s*${markerChar === '`' ? '`' : '~'}{${markerLen},}\\s*$`);
        if (closeRe.test(lines[j].text)) {
          endIdx = j;
          break;
        }
      }
      blocks.push(
        makeBlock(
          blocks.length,
          'code-fence',
          content,
          lines[i],
          lines[endIdx],
          lang ? `Code (${lang})` : 'Codeblock',
        ),
      );
      i = endIdx + 1;
      continue;
    }

    // 3. Heading (# .. ######)
    const headingMatch = line.text.match(/^(#{1,6})\s+/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      blocks.push(
        makeBlock(blocks.length, 'heading', content, line, line, `H${level}`, level),
      );
      i += 1;
      continue;
    }

    // 4. Horizontal Rule (--- / *** / ___)
    if (isMarkdownHrLine(line.text)) {
      blocks.push(makeBlock(blocks.length, 'hr', content, line, line, 'Trennlinie'));
      i += 1;
      continue;
    }

    // 5. Obsidian Callout (> [!type] ...) or Blockquote (> ...)
    if (/^\s*>/.test(line.text)) {
      const calloutMatch = line.text.match(/^\s*>\s*\[!([a-zA-Z0-9_-]+)\]/);
      let endIdx = i;
      while (endIdx + 1 < lines.length && /^\s*>/.test(lines[endIdx + 1].text)) {
        endIdx += 1;
      }
      blocks.push(
        makeBlock(
          blocks.length,
          calloutMatch ? 'callout' : 'blockquote',
          content,
          lines[i],
          lines[endIdx],
          calloutMatch ? `Callout [!${calloutMatch[1].toLowerCase()}]` : 'Zitat',
        ),
      );
      i = endIdx + 1;
      continue;
    }

    // 6. Markdown Table (header + separator + contiguous rows)
    if (
      line.text.includes('|') &&
      i + 1 < lines.length &&
      isMarkdownTableSeparator(lines[i + 1].text)
    ) {
      let endIdx = i + 1;
      while (
        endIdx + 1 < lines.length &&
        lines[endIdx + 1].text.trim().length > 0 &&
        lines[endIdx + 1].text.includes('|')
      ) {
        endIdx += 1;
      }
      blocks.push(makeBlock(blocks.length, 'table', content, lines[i], lines[endIdx], 'Tabelle'));
      i = endIdx + 1;
      continue;
    }

    // 7. Embedded XML tag block (<tag>...</tag>) inside Markdown
    const xmlOpen = line.text.match(/^\s*<([a-zA-Z_][\w:-]*)(?:\s[^>]*)?>/);
    if (xmlOpen) {
      const tagName = xmlOpen[1];
      const closeTag = `</${tagName}>`;
      let endIdx = -1;
      for (let j = i; j < lines.length; j += 1) {
        if (lines[j].text.includes(closeTag)) {
          endIdx = j;
          break;
        }
      }
      if (endIdx !== -1) {
        blocks.push(
          makeBlock(blocks.length, 'xml-section', content, lines[i], lines[endIdx], `<${tagName}>`),
        );
        i = endIdx + 1;
        continue;
      }
    }

    // 8. Individual List / Task Item (Obsidian behavior: clicking one bullet/checkbox only reveals THAT line!)
    if (isMarkdownListLine(line.text)) {
      const isTask = /^\s*[-*+]\s+\[[ xX/\->!?]\]/.test(line.text);
      blocks.push(
        makeBlock(
          blocks.length,
          'list-item',
          content,
          line,
          line,
          isTask ? 'Aufgabe' : 'Liste',
        ),
      );
      i += 1;
      continue;
    }

    // 9. Contiguous Paragraph
    let endIdx = i;
    while (endIdx + 1 < lines.length && !isMarkdownBlockStarter(lines, endIdx + 1)) {
      endIdx += 1;
    }
    blocks.push(
      makeBlock(blocks.length, 'paragraph', content, lines[i], lines[endIdx], 'Absatz'),
    );
    i = endIdx + 1;
  }

  return blocks;
}

/**
 * Parses XML prompt documents into semantic `<tag>...</tag>` blocks + outer prose sections.
 */
function parseXmlBlocks(content: string): LivePreviewBlock[] {
  const blocks: LivePreviewBlock[] = [];
  const regex = /<([a-zA-Z_][\w:-]*)(\s[^>]*)?>([\s\S]*?)<\/\1>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const lineNumberAt = (offset: number): number =>
    content.slice(0, offset).split('\n').length;

  const pushTrimmedTextRange = (from: number, to: number) => {
    const slice = content.slice(from, to);
    const leadWs = slice.length - slice.trimStart().length;
    const trailWs = slice.length - slice.trimEnd().length;
    const startOffset = from + leadWs;
    const endOffset = to - trailWs;
    if (endOffset <= startOffset) return;
    const raw = content.slice(startOffset, endOffset);
    blocks.push({
      index: blocks.length,
      kind: 'paragraph',
      raw,
      startOffset,
      endOffset,
      startLine: lineNumberAt(startOffset),
      endLine: lineNumberAt(endOffset),
      badge: 'Text',
    });
  };

  while ((match = regex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      pushTrimmedTextRange(lastIndex, match.index);
    }
    const startOffset = match.index;
    const endOffset = match.index + match[0].length;
    const tagName = match[1];
    blocks.push({
      index: blocks.length,
      kind: 'xml-section',
      raw: match[0],
      startOffset,
      endOffset,
      startLine: lineNumberAt(startOffset),
      endLine: lineNumberAt(endOffset),
      badge: `<${tagName}>`,
    });
    lastIndex = endOffset;
  }

  if (lastIndex < content.length) {
    pushTrimmedTextRange(lastIndex, content.length);
  }

  return blocks;
}

/**
 * Parses TOML into `[section]` groups so each section edits independently in place.
 */
function parseTomlBlocks(content: string): LivePreviewBlock[] {
  const lines = indexLines(content);
  const blocks: LivePreviewBlock[] = [];
  let startIdx = -1;
  let currentBadge = 'TOML';

  const flush = (endIdx: number) => {
    while (endIdx >= startIdx && !lines[endIdx].text.trim()) endIdx -= 1;
    if (startIdx === -1 || endIdx < startIdx) return;
    blocks.push(
      makeBlock(blocks.length, 'toml-section', content, lines[startIdx], lines[endIdx], currentBadge),
    );
    startIdx = -1;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].text.trim();
    if (!trimmed && startIdx === -1) continue;
    const secMatch = trimmed.match(/^\[{1,2}([^\]]+)\]{1,2}$/);
    if (secMatch) {
      flush(i - 1);
      startIdx = i;
      currentBadge = `[${secMatch[1]}]`;
    } else if (startIdx === -1) {
      startIdx = i;
      currentBadge = 'TOML-Kopf';
    }
  }
  flush(lines.length - 1);
  return blocks;
}

/**
 * Parses YAML into top-level key sections (e.g. `name:`, `on:`, `jobs:`).
 */
function parseYamlBlocks(content: string): LivePreviewBlock[] {
  const lines = indexLines(content);
  const blocks: LivePreviewBlock[] = [];
  let startIdx = -1;
  let currentBadge = 'YAML';

  const flush = (endIdx: number) => {
    while (endIdx >= startIdx && !lines[endIdx].text.trim()) endIdx -= 1;
    if (startIdx === -1 || endIdx < startIdx) return;
    blocks.push(
      makeBlock(blocks.length, 'yaml-section', content, lines[startIdx], lines[endIdx], currentBadge),
    );
    startIdx = -1;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i].text;
    const trimmed = rawLine.trim();
    if (!trimmed && startIdx === -1) continue;

    const topKeyMatch = rawLine.match(/^([a-zA-Z0-9_.-]+)\s*:/);
    if (topKeyMatch && startIdx !== -1) {
      flush(i - 1);
      startIdx = i;
      currentBadge = `${topKeyMatch[1]}:`;
    } else if (startIdx === -1) {
      startIdx = i;
      currentBadge = topKeyMatch ? `${topKeyMatch[1]}:` : 'YAML';
    }
  }
  flush(lines.length - 1);
  return blocks;
}

/**
 * Parses JSON / JSONC or Plaintext into blank-line-separated logical chunks (or single block if dense).
 */
function parseChunkedBlocks(
  content: string,
  kind: 'json-section' | 'paragraph',
  badge: string,
): LivePreviewBlock[] {
  const lines = indexLines(content);
  const blocks: LivePreviewBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    if (!lines[i].text.trim()) {
      i += 1;
      continue;
    }
    let endIdx = i;
    while (endIdx + 1 < lines.length && lines[endIdx + 1].text.trim().length > 0) {
      endIdx += 1;
    }
    blocks.push(makeBlock(blocks.length, kind, content, lines[i], lines[endIdx], badge));
    i = endIdx + 1;
  }
  return blocks;
}

/**
 * Main entry point: segments any document into stable, lossless live-preview blocks.
 * Always returns at least 1 block (even for an empty document) so the canvas is always clickable & editable.
 */
export function parseLivePreviewBlocks(
  content: string,
  format: DocumentFormat,
): LivePreviewBlock[] {
  if (!content.trim()) {
    return [
      {
        index: 0,
        kind: 'paragraph',
        raw: content,
        startOffset: 0,
        endOffset: content.length,
        startLine: 1,
        endLine: Math.max(1, content.split('\n').length),
        badge: 'Leer',
      },
    ];
  }

  let parsed: LivePreviewBlock[];
  switch (format) {
    case 'markdown':
      parsed = parseMarkdownBlocks(content);
      break;
    case 'xml':
      parsed = parseXmlBlocks(content);
      break;
    case 'toml':
      parsed = parseTomlBlocks(content);
      break;
    case 'yaml':
      parsed = parseYamlBlocks(content);
      break;
    case 'json':
    case 'jsonc':
      parsed = parseChunkedBlocks(content, 'json-section', format.toUpperCase());
      break;
    default:
      parsed = parseChunkedBlocks(content, 'paragraph', 'Absatz');
      break;
  }

  if (parsed.length === 0) {
    return [
      {
        index: 0,
        kind: 'paragraph',
        raw: content,
        startOffset: 0,
        endOffset: content.length,
        startLine: 1,
        endLine: Math.max(1, content.split('\n').length),
        badge: 'Inhalt',
      },
    ];
  }

  return parsed;
}

/**
 * Splices an edited block's raw text cleanly back into the full document string,
 * preserving all surrounding whitespace and newlines untouched.
 */
export function spliceBlockEdit(
  content: string,
  block: Pick<LivePreviewBlock, 'startOffset' | 'endOffset'>,
  nextBlockRaw: string,
): string {
  return content.slice(0, block.startOffset) + nextBlockRaw + content.slice(block.endOffset);
}

/**
 * Finds the block index containing a 1-based line number (clamping cleanly to nearest block).
 */
export function findBlockIndexAtLine(
  blocks: readonly LivePreviewBlock[],
  lineNumber: number,
): number {
  if (blocks.length === 0) return -1;
  for (let i = 0; i < blocks.length; i += 1) {
    if (lineNumber >= blocks[i].startLine && lineNumber <= blocks[i].endLine) {
      return i;
    }
    if (lineNumber < blocks[i].startLine) {
      return Math.max(0, i - 1);
    }
  }
  return blocks.length - 1;
}

/**
 * Finds the block index containing a character offset in the full document.
 */
export function findBlockIndexAtOffset(
  blocks: readonly LivePreviewBlock[],
  offset: number,
): number {
  if (blocks.length === 0) return -1;
  for (let i = 0; i < blocks.length; i += 1) {
    if (offset >= blocks[i].startOffset && offset <= blocks[i].endOffset) {
      return i;
    }
    if (offset < blocks[i].startOffset) {
      // Closer to previous block if in separator gap, unless at very beginning
      return i === 0 ? 0 : i - 1;
    }
  }
  return blocks.length - 1;
}

/**
 * Computes 0-based `{ line, col, lineCount }` for a local caret offset inside a block's raw text.
 */
export function computeLocalLineCol(
  blockRaw: string,
  localOffset: number,
): { line: number; col: number; lineCount: number } {
  const clamped = Math.max(0, Math.min(blockRaw.length, localOffset));
  const lines = blockRaw.split('\n');
  const before = blockRaw.slice(0, clamped);
  const beforeLines = before.split('\n');
  return {
    line: beforeLines.length - 1,
    col: beforeLines[beforeLines.length - 1].length,
    lineCount: lines.length,
  };
}

/**
 * Computes the local character offset for a target `(line, preferredCol)` inside a block's raw text.
 * Supports `targetLine = 'first'` or `'last'` for seamless ArrowUp / ArrowDown block transitions.
 */
export function computeLocalOffsetForLineCol(
  blockRaw: string,
  targetLine: 'first' | 'last' | number,
  preferredCol: number,
): number {
  const lines = blockRaw.split('\n');
  const resolvedLine =
    targetLine === 'first'
      ? 0
      : targetLine === 'last'
        ? lines.length - 1
        : Math.max(0, Math.min(lines.length - 1, targetLine));

  let offset = 0;
  for (let i = 0; i < resolvedLine; i += 1) {
    offset += lines[i].length + 1; // +1 for '\n'
  }
  const col = Math.max(0, Math.min(lines[resolvedLine].length, preferredCol));
  return offset + col;
}

/**
 * Merges `blocks[activeIndex]` into `blocks[activeIndex - 1]` when pressing Backspace at offset 0.
 * Returns the updated full document text and the exact global caret offset at the join point.
 */
export function mergeBlockWithPrevious(
  content: string,
  blocks: readonly LivePreviewBlock[],
  activeIndex: number,
): { nextContent: string; nextGlobalCaret: number } | null {
  if (activeIndex <= 0 || activeIndex >= blocks.length) return null;
  const prev = blocks[activeIndex - 1];
  const curr = blocks[activeIndex];
  const separatorBetween = content.slice(prev.endOffset, curr.startOffset);

  // If there are multiple blank lines between them, remove one blank line first (natural editor feel)
  if (separatorBetween.length > 1 && separatorBetween.startsWith('\n\n')) {
    const nextContent =
      content.slice(0, prev.endOffset) +
      separatorBetween.slice(1) +
      content.slice(curr.startOffset);
    return {
      nextContent,
      nextGlobalCaret: curr.startOffset - 1,
    };
  }

  // Otherwise join current block directly onto the end of previous block
  const joinSpace = prev.raw.length > 0 && curr.raw.length > 0 && !prev.raw.endsWith(' ') ? '' : '';
  const nextContent =
    content.slice(0, prev.endOffset) + joinSpace + content.slice(curr.startOffset);
  return {
    nextContent,
    nextGlobalCaret: prev.endOffset + joinSpace.length,
  };
}
