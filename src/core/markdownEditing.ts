/**
 * @fileoverview Pure Obsidian-Style Markdown Editing Engine.
 *
 * Provides deterministic, DOM-free text/selection transformations for the modular
 * Markdown Editor-Bar plugin:
 * - Smart inline toggles (`**bold**`, `*italic*`, `~~strike~~`, `==highlight==`,
 *   `` `code` ``, `%%comment%%`, `[[wikilink]]`, `[label](url)`, `$math$`)
 * - Line/block transforms (H1–H4 headings, bullet/numbered/task lists, blockquotes,
 *   horizontal rules, fenced code blocks, math blocks, footnotes, YAML frontmatter)
 * - Obsidian Callouts (`> [!note|tip|warning|important|info|example|question|danger]`)
 * - Markdown Table generator & column auto-aligner
 * - Automatic Table of Contents (`Inhaltsverzeichnis`) generator from headings
 * - Smart Enter list/checklist/quote continuation
 *
 * Strictly pure TypeScript so every action is verified deterministically via `node:test`.
 *
 * @module core/markdownEditing
 */

import type { SelectionEditResult } from './editorEditing.ts';

export type MarkdownInlineKind =
  | 'bold'
  | 'italic'
  | 'strikethrough'
  | 'highlight'
  | 'inline-code'
  | 'comment'
  | 'wikilink'
  | 'link'
  | 'inline-math';

export type ObsidianCalloutType =
  | 'note'
  | 'tip'
  | 'info'
  | 'warning'
  | 'important'
  | 'example'
  | 'question'
  | 'danger';

export interface ObsidianCalloutSpec {
  type: ObsidianCalloutType;
  label: string;
  defaultTitle: string;
  description: string;
}

export const OBSIDIAN_CALLOUTS: readonly ObsidianCalloutSpec[] = [
  { type: 'note', label: 'Hinweis', defaultTitle: 'Hinweis', description: 'Allgemeine Ergänzung oder Kontext' },
  { type: 'tip', label: 'Tipp', defaultTitle: 'Praxis-Tipp', description: 'Empfehlung oder Best Practice' },
  { type: 'info', label: 'Info', defaultTitle: 'Information', description: 'Wichtige Fakten oder Details' },
  { type: 'warning', label: 'Warnung', defaultTitle: 'Achtung', description: 'Potenzielle Stolperstelle' },
  { type: 'important', label: 'Wichtig', defaultTitle: 'Wichtig', description: 'Zentrale Anforderung oder Regel' },
  { type: 'example', label: 'Beispiel', defaultTitle: 'Beispiel', description: 'Konkretes Anwendungsbeispiel' },
  { type: 'question', label: 'Frage', defaultTitle: 'Offene Frage', description: 'Diskussions- oder Klärungspunkt' },
  { type: 'danger', label: 'Gefahr', defaultTitle: 'Kritisch', description: 'Sicherheits- oder Datenverlust-Warnung' },
];

/**
 * Toggles an inline wrapper around the current selection (wraps if absent, unwraps if
 * already wrapped — either inside or immediately around the selection).
 */
export function toggleMarkdownInline(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  kind: MarkdownInlineKind,
): SelectionEditResult {
  const specs: Record<
    MarkdownInlineKind,
    { prefix: string; suffix: string; placeholder: string }
  > = {
    bold: { prefix: '**', suffix: '**', placeholder: 'Fetter Text' },
    italic: { prefix: '*', suffix: '*', placeholder: 'Kursiver Text' },
    strikethrough: { prefix: '~~', suffix: '~~', placeholder: 'Durchgestrichen' },
    highlight: { prefix: '==', suffix: '==', placeholder: 'Hervorgehoben' },
    'inline-code': { prefix: '`', suffix: '`', placeholder: 'code' },
    comment: { prefix: '%%', suffix: '%%', placeholder: 'Kommentar' },
    wikilink: { prefix: '[[', suffix: ']]', placeholder: 'Notiztitel' },
    link: { prefix: '[', suffix: '](https://)', placeholder: 'Link-Text' },
    'inline-math': { prefix: '$', suffix: '$', placeholder: 'E = mc^2' },
  };

  const { prefix, suffix, placeholder } = specs[kind];
  const selected = text.slice(selectionStart, selectionEnd);

  // Case 1: Selected text itself starts with prefix and ends with suffix -> unwrap
  if (
    selected.length >= prefix.length + suffix.length &&
    selected.startsWith(prefix) &&
    selected.endsWith(suffix)
  ) {
    const inner = selected.slice(prefix.length, selected.length - suffix.length);
    const nextText = text.slice(0, selectionStart) + inner + text.slice(selectionEnd);
    return {
      text: nextText,
      selectionStart,
      selectionEnd: selectionStart + inner.length,
    };
  }

  // Case 2: Surrounding characters match prefix & suffix -> unwrap around selection
  const beforeStart = selectionStart - prefix.length;
  const afterEnd = selectionEnd + suffix.length;
  if (
    beforeStart >= 0 &&
    afterEnd <= text.length &&
    text.slice(beforeStart, selectionStart) === prefix &&
    text.slice(selectionEnd, afterEnd) === suffix
  ) {
    const nextText = text.slice(0, beforeStart) + selected + text.slice(afterEnd);
    return {
      text: nextText,
      selectionStart: beforeStart,
      selectionEnd: beforeStart + selected.length,
    };
  }

  // Case 3: Wrap selection (or insert placeholder with placeholder selected for immediate typing)
  const inner = selected || placeholder;
  const wrapped = `${prefix}${inner}${suffix}`;
  const nextText = text.slice(0, selectionStart) + wrapped + text.slice(selectionEnd);

  if (kind === 'link' && selected) {
    // Place cursor inside the URL parentheses so user can paste a URL right away
    const urlStart = selectionStart + prefix.length + inner.length + 2;
    const urlEnd = urlStart + 'https://'.length;
    return {
      text: nextText,
      selectionStart: urlStart,
      selectionEnd: urlEnd,
    };
  }

  return {
    text: nextText,
    selectionStart: selectionStart + prefix.length,
    selectionEnd: selectionStart + prefix.length + inner.length,
  };
}

function getSelectedLineSpan(text: string, selectionStart: number, selectionEnd: number) {
  const lineStart = text.lastIndexOf('\n', Math.max(0, selectionStart - 1)) + 1;
  const endProbe =
    selectionEnd > selectionStart && text[selectionEnd - 1] === '\n'
      ? selectionEnd - 1
      : selectionEnd;
  const nextNl = text.indexOf('\n', endProbe);
  const blockEnd = nextNl === -1 ? text.length : nextNl;
  return { lineStart, blockEnd };
}

/**
 * Sets or toggles a Markdown heading level (`1`–`4`) on the active line(s).
 * Clicking the same heading level removes the heading prefix cleanly.
 */
export function toggleMarkdownHeading(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  level: 1 | 2 | 3 | 4,
): SelectionEditResult {
  const { lineStart, blockEnd } = getSelectedLineSpan(text, selectionStart, selectionEnd);
  const lines = text.slice(lineStart, blockEnd).split('\n');
  const desired = `${'#'.repeat(level)} `;

  const allAlreadyDesired = lines.every((l) => l.startsWith(desired));
  const nextLines = lines.map((line) => {
    const stripped = line.replace(/^#{1,6}\s+/, '');
    if (allAlreadyDesired) return stripped;
    return `${desired}${stripped}`;
  });

  const replacement = nextLines.join('\n');
  const nextText = text.slice(0, lineStart) + replacement + text.slice(blockEnd);
  return {
    text: nextText,
    selectionStart: lineStart,
    selectionEnd: lineStart + replacement.length,
  };
}

export type MarkdownLineMode = 'bullet' | 'ordered' | 'task' | 'quote';

/**
 * Toggles bullet lists (`- `), ordered lists (`1. `), Obsidian checklists (`- [ ] `),
 * or blockquotes (`> `) across the current line or multi-line selection.
 */
export function toggleMarkdownLinePrefix(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  mode: MarkdownLineMode,
): SelectionEditResult {
  const { lineStart, blockEnd } = getSelectedLineSpan(text, selectionStart, selectionEnd);
  const lines = text.slice(lineStart, blockEnd).split('\n');

  const isAlreadyMode = (line: string): boolean => {
    if (!line.trim()) return true;
    if (mode === 'bullet') return /^\s*-\s+(?!\[[ xX]\])/.test(line);
    if (mode === 'ordered') return /^\s*\d+\.\s+/.test(line);
    if (mode === 'task') return /^\s*-\s+\[[ xX]\]\s+/.test(line);
    return /^\s*>\s?/.test(line);
  };

  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  const removeMode = nonEmpty.length > 0 && nonEmpty.every(isAlreadyMode);

  let orderCounter = 1;
  const nextLines = lines.map((line) => {
    if (!line.trim() && lines.length > 1) return line;
    const indentMatch = /^(\s*)/.exec(line);
    const indent = indentMatch ? indentMatch[1] : '';
    const body = line
      .slice(indent.length)
      .replace(/^>\s?/, '')
      .replace(/^-\s+\[[ xX]\]\s+/, '')
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+\.\s+/, '');

    if (removeMode) return `${indent}${body}`;
    if (mode === 'bullet') return `${indent}- ${body}`;
    if (mode === 'ordered') {
      const out = `${indent}${orderCounter}. ${body}`;
      orderCounter += 1;
      return out;
    }
    if (mode === 'task') return `${indent}- [ ] ${body}`;
    return `${indent}> ${body}`;
  });

  const replacement = nextLines.join('\n');
  const nextText = text.slice(0, lineStart) + replacement + text.slice(blockEnd);
  return {
    text: nextText,
    selectionStart: lineStart,
    selectionEnd: lineStart + replacement.length,
  };
}

/**
 * Toggles task completion state (`- [ ]` <-> `- [x]`) on the active line(s).
 * Converts plain lines into `- [ ]` tasks if no checkbox is present yet.
 */
export function cycleMarkdownTaskState(
  text: string,
  selectionStart: number,
  selectionEnd: number,
): SelectionEditResult {
  const { lineStart, blockEnd } = getSelectedLineSpan(text, selectionStart, selectionEnd);
  const lines = text.slice(lineStart, blockEnd).split('\n');

  const nextLines = lines.map((line) => {
    if (/^(\s*[-*+]\s+)\[ \](\s*.*)$/.test(line)) {
      return line.replace(/^(\s*[-*+]\s+)\[ \](\s*.*)$/, '$1[x]$2');
    }
    if (/^(\s*[-*+]\s+)\[[xX]\](\s*.*)$/.test(line)) {
      return line.replace(/^(\s*[-*+]\s+)\[[xX]\](\s*.*)$/, '$1[ ]$2');
    }
    const trimmed = line.trim();
    if (!trimmed) return '- [ ] ';
    const indent = /^(\s*)/.exec(line)?.[1] ?? '';
    const clean = trimmed.replace(/^[-*+]\s+/, '');
    return `${indent}- [ ] ${clean}`;
  });

  const replacement = nextLines.join('\n');
  const nextText = text.slice(0, lineStart) + replacement + text.slice(blockEnd);
  return {
    text: nextText,
    selectionStart: lineStart,
    selectionEnd: lineStart + replacement.length,
  };
}

/**
 * Inserts an Obsidian Callout block (`> [!type] Title`) wrapping selected text if any.
 */
export function insertObsidianCallout(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  calloutType: ObsidianCalloutType,
  options: { title?: string; foldable?: '-' | '+' | '' } = {},
): SelectionEditResult {
  const spec = OBSIDIAN_CALLOUTS.find((c) => c.type === calloutType) ?? OBSIDIAN_CALLOUTS[0];
  const title = options.title ?? spec.defaultTitle;
  const fold = options.foldable ?? '';
  const selected = text.slice(selectionStart, selectionEnd).trim();
  const bodyLines = (selected || 'Beschreibung oder Details hier eintragen…')
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n');

  const needsLeadingBreak = selectionStart > 0 && text[selectionStart - 1] !== '\n';
  const prefix = needsLeadingBreak ? '\n\n' : '';
  const block = `${prefix}> [!${calloutType}]${fold} ${title}\n${bodyLines}\n`;
  const nextText = text.slice(0, selectionStart) + block + text.slice(selectionEnd);

  const bodyOffset = prefix.length + `> [!${calloutType}]${fold} ${title}\n> `.length;
  return {
    text: nextText,
    selectionStart: selectionStart + bodyOffset,
    selectionEnd:
      selectionStart +
      bodyOffset +
      (selected ? selected.split('\n')[0].length : 'Beschreibung oder Details hier eintragen…'.length),
  };
}

/**
 * Generates a clean GitHub/Obsidian-flavored Markdown table with `cols` columns and `rows` data rows.
 */
export function buildMarkdownTable(cols: number, rows: number): string {
  const c = Math.max(2, Math.min(8, Math.floor(cols)));
  const r = Math.max(1, Math.min(12, Math.floor(rows)));
  const header = `| ${Array.from({ length: c }, (_, i) => `Spalte ${i + 1}`).join(' | ')} |`;
  const divider = `| ${Array.from({ length: c }, () => '---').join(' | ')} |`;
  const bodyRows = Array.from(
    { length: r },
    (_, ri) => `| ${Array.from({ length: c }, (_, ci) => `Wert ${ri + 1}.${ci + 1}`).join(' | ')} |`,
  );
  return [header, divider, ...bodyRows].join('\n');
}

export function insertMarkdownTable(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  cols: number,
  rows: number,
): SelectionEditResult {
  const table = buildMarkdownTable(cols, rows);
  const needsLead = selectionStart > 0 && text[selectionStart - 1] !== '\n';
  const lead = needsLead ? '\n\n' : '';
  const inserted = `${lead}${table}\n`;
  const nextText = text.slice(0, selectionStart) + inserted + text.slice(selectionEnd);
  const firstCellStart = selectionStart + lead.length + 2;
  return {
    text: nextText,
    selectionStart: firstCellStart,
    selectionEnd: firstCellStart + 'Spalte 1'.length,
  };
}

/**
 * Auto-aligns all Markdown pipe tables inside a document so columns line up neatly in monospace source view.
 */
export function formatMarkdownTables(content: string): string {
  const lines = content.split('\n');
  const out: string[] = [];
  let i = 0;

  const isTableRow = (line: string) => {
    const t = line.trim();
    return t.startsWith('|') && t.endsWith('|') && t.length > 2;
  };
  const isSeparatorRow = (line: string) =>
    /^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/.test(line);

  while (i < lines.length) {
    if (isTableRow(lines[i]) && i + 1 < lines.length && isSeparatorRow(lines[i + 1])) {
      const tableLines: string[] = [];
      while (i < lines.length && isTableRow(lines[i])) {
        tableLines.push(lines[i]);
        i += 1;
      }

      const parsed = tableLines.map((row) =>
        row
          .trim()
          .slice(1, -1)
          .split('|')
          .map((cell) => cell.trim()),
      );
      const colCount = Math.max(...parsed.map((r) => r.length));
      const widths = Array.from({ length: colCount }, () => 3);

      parsed.forEach((row, rIdx) => {
        if (rIdx === 1) return; // divider row
        for (let c = 0; c < colCount; c++) {
          widths[c] = Math.max(widths[c], (row[c] ?? '').length);
        }
      });

      const formatted = parsed.map((row, rIdx) => {
        const cells = Array.from({ length: colCount }, (_, c) => {
          const val = row[c] ?? '';
          if (rIdx === 1) {
            const leftColon = val.startsWith(':');
            const rightColon = val.endsWith(':');
            const dashes = '-'.repeat(Math.max(3, widths[c] - (leftColon ? 1 : 0) - (rightColon ? 1 : 0)));
            return `${leftColon ? ':' : ''}${dashes}${rightColon ? ':' : ''}`;
          }
          return val.padEnd(widths[c], ' ');
        });
        return `| ${cells.join(' | ')} |`;
      });

      out.push(...formatted);
    } else {
      out.push(lines[i]);
      i += 1;
    }
  }

  return out.join('\n');
}

/**
 * Inserts a fenced code block (```lang) or math block ($$), wrapping selected text if present.
 */
export function insertFencedBlock(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  language: string,
  isMath = false,
): SelectionEditResult {
  const selected = text.slice(selectionStart, selectionEnd);
  const needsLead = selectionStart > 0 && text[selectionStart - 1] !== '\n';
  const lead = needsLead ? '\n\n' : '';
  const open = isMath ? '$$' : `\`\`\`${language}`;
  const close = isMath ? '$$' : '```';
  const inner = selected || (isMath ? '\\sum_{i=1}^{n} x_i' : '// Code hier einfügen');
  const block = `${lead}${open}\n${inner}\n${close}\n`;
  const nextText = text.slice(0, selectionStart) + block + text.slice(selectionEnd);
  const innerStart = selectionStart + lead.length + open.length + 1;
  return {
    text: nextText,
    selectionStart: innerStart,
    selectionEnd: innerStart + inner.length,
  };
}

/**
 * Inserts a horizontal rule (`---`) cleanly between paragraphs.
 */
export function insertHorizontalRule(
  text: string,
  selectionStart: number,
  selectionEnd: number,
): SelectionEditResult {
  const lead = selectionStart > 0 && text[selectionStart - 1] !== '\n' ? '\n\n' : '\n';
  const block = `${lead}---\n\n`;
  const nextText = text.slice(0, selectionStart) + block + text.slice(selectionEnd);
  const pos = selectionStart + block.length;
  return { text: nextText, selectionStart: pos, selectionEnd: pos };
}

/**
 * Inserts a numbered Markdown footnote (`[^n]`) at the cursor and appends its definition
 * at the bottom of the document.
 */
export function insertMarkdownFootnote(
  text: string,
  selectionStart: number,
  selectionEnd: number,
): SelectionEditResult {
  const existingNums = Array.from(text.matchAll(/\[\^(\d+)\]/g)).map((m) => Number(m[1]));
  const nextNum = existingNums.length > 0 ? Math.max(...existingNums) + 1 : 1;
  const marker = `[^${nextNum}]`;
  const selected = text.slice(selectionStart, selectionEnd);
  const withRef = text.slice(0, selectionStart) + selected + marker + text.slice(selectionEnd);
  const def = `\n\n[^${nextNum}]: Quellenangabe oder Anmerkung`;
  const nextText = withRef.trimEnd() + def;
  const defTextStart = nextText.length - 'Quellenangabe oder Anmerkung'.length;
  return {
    text: nextText,
    selectionStart: defTextStart,
    selectionEnd: nextText.length,
  };
}

/**
 * Generates an Obsidian-compatible Table of Contents (`## Inhaltsverzeichnis`) from the
 * document's Markdown headings (`#`–`####`), ignoring fenced code blocks and YAML frontmatter.
 */
export function buildMarkdownToc(content: string): string {
  const lines = content.split(/\r?\n/);
  let i = 0;
  if (lines[0]?.trim() === '---') {
    const end = lines.slice(1).findIndex((l) => l.trim() === '---');
    if (end !== -1) i = end + 2;
  }

  let inFence = false;
  const headings: Array<{ level: number; text: string }> = [];

  for (; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^(#{1,4})\s+(.+)$/.exec(line.trim());
    if (m) {
      const title = m[2].trim();
      if (title.toLowerCase() === 'inhaltsverzeichnis') continue;
      headings.push({ level: m[1].length, text: title });
    }
  }

  if (headings.length === 0) {
    return '## Inhaltsverzeichnis\n\n- [[Abschnitt 1]]\n';
  }

  const minLevel = Math.min(...headings.map((h) => h.level));
  const bullets = headings.map((h) => {
    const indent = '  '.repeat(Math.max(0, h.level - minLevel));
    return `${indent}- [[#${h.text}|${h.text}]]`;
  });

  return `## Inhaltsverzeichnis\n\n${bullets.join('\n')}\n`;
}

/**
 * Inserts YAML frontmatter at top of a Markdown note if missing, or appends a `tags:` line if present.
 */
export function ensureMarkdownFrontmatter(content: string, docTitle: string): SelectionEditResult {
  if (/^---\r?\n[\s\S]*?\r?\n---/.test(content)) {
    return { text: content, selectionStart: 4, selectionEnd: 4 };
  }
  const today = new Date().toISOString().slice(0, 10);
  const fm = `---\ntitle: ${docTitle || 'Notiz'}\ndate: ${today}\nstatus: entwurf\ntags: []\n---\n\n`;
  const nextText = fm + content;
  return {
    text: nextText,
    selectionStart: fm.length,
    selectionEnd: fm.length,
  };
}

/**
 * Inserts a clean Obsidian Wiki-Link (`[[target]]`) at cursor/selection.
 */
export function insertWikiLinkAtSelection(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  targetTitle: string,
): SelectionEditResult {
  const selected = text.slice(selectionStart, selectionEnd).trim();
  const link =
    selected && selected.toLowerCase() !== targetTitle.toLowerCase()
      ? `[[${targetTitle}|${selected}]]`
      : `[[${targetTitle}]]`;
  const nextText = text.slice(0, selectionStart) + link + text.slice(selectionEnd);
  const pos = selectionStart + link.length;
  return { text: nextText, selectionStart: pos, selectionEnd: pos };
}

/**
 * Smart Enter continuation for Obsidian Markdown lists, checkboxes, numbered lists, and blockquotes.
 * Returns `null` when normal Enter behavior should run.
 */
export function handleMarkdownSmartEnter(
  text: string,
  selectionStart: number,
  selectionEnd: number,
): SelectionEditResult | null {
  if (selectionStart !== selectionEnd) return null;
  const lineStart = text.lastIndexOf('\n', Math.max(0, selectionStart - 1)) + 1;
  const lineEndIdx = text.indexOf('\n', selectionStart);
  const lineEnd = lineEndIdx === -1 ? text.length : lineEndIdx;
  const currentLine = text.slice(lineStart, lineEnd);
  const beforeCursor = text.slice(lineStart, selectionStart);

  // Only continue when cursor is at or after the prefix
  // 1. Task list `- [ ] ` / `- [x] `
  const taskMatch = /^(\s*)([-*+])\s+\[[ xX]\]\s+(.*)$/.exec(currentLine);
  if (taskMatch) {
    const [, indent, bullet, body] = taskMatch;
    if (!body.trim() && beforeCursor.trim().length <= 5) {
      // Exit empty task item
      const nextText = text.slice(0, lineStart) + text.slice(lineEnd);
      return { text: nextText, selectionStart: lineStart, selectionEnd: lineStart };
    }
    const insert = `\n${indent}${bullet} [ ] `;
    const nextText = text.slice(0, selectionStart) + insert + text.slice(selectionEnd);
    const pos = selectionStart + insert.length;
    return { text: nextText, selectionStart: pos, selectionEnd: pos };
  }

  // 2. Unordered bullet `- `
  const bulletMatch = /^(\s*)([-*+])\s+(.*)$/.exec(currentLine);
  if (bulletMatch) {
    const [, indent, bullet, body] = bulletMatch;
    if (!body.trim()) {
      const nextText = text.slice(0, lineStart) + text.slice(lineEnd);
      return { text: nextText, selectionStart: lineStart, selectionEnd: lineStart };
    }
    const insert = `\n${indent}${bullet} `;
    const nextText = text.slice(0, selectionStart) + insert + text.slice(selectionEnd);
    const pos = selectionStart + insert.length;
    return { text: nextText, selectionStart: pos, selectionEnd: pos };
  }

  // 3. Ordered list `1. `
  const ordMatch = /^(\s*)(\d+)\.\s+(.*)$/.exec(currentLine);
  if (ordMatch) {
    const [, indent, numStr, body] = ordMatch;
    if (!body.trim()) {
      const nextText = text.slice(0, lineStart) + text.slice(lineEnd);
      return { text: nextText, selectionStart: lineStart, selectionEnd: lineStart };
    }
    const insert = `\n${indent}${Number(numStr) + 1}. `;
    const nextText = text.slice(0, selectionStart) + insert + text.slice(selectionEnd);
    const pos = selectionStart + insert.length;
    return { text: nextText, selectionStart: pos, selectionEnd: pos };
  }

  // 4. Blockquote / Callout continuation `> `
  const quoteMatch = /^(\s*)>\s?(.*)$/.exec(currentLine);
  if (quoteMatch) {
    const [, indent, body] = quoteMatch;
    if (!body.trim()) {
      const nextText = text.slice(0, lineStart) + text.slice(lineEnd);
      return { text: nextText, selectionStart: lineStart, selectionEnd: lineStart };
    }
    const insert = `\n${indent}> `;
    const nextText = text.slice(0, selectionStart) + insert + text.slice(selectionEnd);
    const pos = selectionStart + insert.length;
    return { text: nextText, selectionStart: pos, selectionEnd: pos };
  }

  return null;
}
