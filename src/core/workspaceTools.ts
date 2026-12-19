/**
 * @fileoverview Core productivity & developer workbench engines:
 * - Obsidian/Dolphin Search DSL Parser & Evaluator (`path:`, `file:`, `format:`, `zone:`,
 *   `tag:`, `is:pinned`, `xml:`, `tokens:>N`, `secret:true`, `OR`, `-negation`, `/regex/`)
 * - Loss-Aware Format Converter (JSON <-> JSONC <-> YAML <-> TOML) with upfront Loss-Audit
 * - Hybrid Kate/VS-Code TextMate Snippet Expander (`$1`, `${1:def}`, `${1|a,b|}`, variables)
 * - VS Code-inspired Text Transformations (casing, sort, dedupe, XML wrap/unwrap, minify/pretty)
 * - Myers Line-Diff engine for Schreibschutz-Gate & 2-Way comparison
 * - CopyQ Automated Clipboard Rules & Multi-Document Merge
 *
 * @module core/workspaceTools
 */

import { estimateTokensO200k, scanForSecrets, utf8ByteLength } from './aiAnalyzers.ts';
import { detectDocumentFormat, extractXmlTags, stripJsonComments } from './formatEngine.ts';
import type {
  ClipboardRule,
  ConversionLossWarning,
  DiffLine,
  DocumentFormat,
  DocumentRecord,
  FormatConversionResult,
  MergeMode,
  Result,
  TomlNullStrategy,
} from './types.ts';

/* -------------------------------------------------------------------------- */
/* Search DSL Parser & Evaluator                                              */
/* -------------------------------------------------------------------------- */

interface SearchTerm {
  negated: boolean;
  operator?: string;
  value: string;
  isRegex?: boolean;
}

/**
 * Tokenizes a Search DSL query string into OR-separated clauses of AND-combined terms.
 * Supports quoted phrases (`"system prompt"`), regex literals (`/sk-\w+/`),
 * negations (`-format:plaintext`), and operators (`path:`, `file:`, `format:`, `zone:`,
 * `tag:`, `is:pinned`, `xml:`, `tokens:>N`, `tokens:<N`, `size:>1kb`, `secret:true`).
 */
export function parseSearchQuery(rawQuery: string): SearchTerm[][] {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const tokens: string[] = [];
  const tokenRegex = /-?(?:[a-z]+:)?(?:"[^"]*"|\/[^/]+\/[gimsuy]*|\S+)/gi;
  let m: RegExpExecArray | null;
  while ((m = tokenRegex.exec(trimmed)) !== null) {
    tokens.push(m[0]);
  }

  const orClauses: SearchTerm[][] = [[]];
  for (const tok of tokens) {
    if (tok === 'OR' || tok === '||') {
      if (orClauses[orClauses.length - 1].length > 0) {
        orClauses.push([]);
      }
      continue;
    }

    let raw = tok;
    let negated = false;
    if (raw.startsWith('-') && raw.length > 1) {
      negated = true;
      raw = raw.slice(1);
    }

    const opMatch = /^([a-z]+):(.*)$/i.exec(raw);
    if (opMatch) {
      const operator = opMatch[1].toLowerCase();
      const value = opMatch[2].replace(/^"|"$/g, '');
      orClauses[orClauses.length - 1].push({ negated, operator, value });
      continue;
    }

    if (raw.startsWith('/') && raw.lastIndexOf('/') > 0) {
      orClauses[orClauses.length - 1].push({ negated, value: raw, isRegex: true });
      continue;
    }

    orClauses[orClauses.length - 1].push({
      negated,
      value: raw.replace(/^"|"$/g, ''),
    });
  }

  return orClauses.filter((c) => c.length > 0);
}

function compareNumeric(actual: number, op: string, target: number): boolean {
  if (op === '>') return actual > target;
  if (op === '>=') return actual >= target;
  if (op === '<') return actual < target;
  if (op === '<=') return actual <= target;
  return actual === target;
}

function matchesSearchTerm(doc: DocumentRecord, term: SearchTerm): boolean {
  const valLower = term.value.toLowerCase();
  let matched = false;

  if (term.operator) {
    switch (term.operator) {
      case 'path':
        matched = doc.path.toLowerCase().includes(valLower);
        break;
      case 'file':
        matched =
          doc.title.toLowerCase().includes(valLower) ||
          (doc.path.split('/').pop() ?? '').toLowerCase().includes(valLower);
        break;
      case 'format':
        matched = doc.format.toLowerCase() === valLower;
        break;
      case 'zone':
        matched =
          doc.zone === valLower ||
          (valLower === 'a' && doc.zone === 'workspace') ||
          (valLower === 'b' && doc.zone === 'governance');
        break;
      case 'tag':
        matched = doc.tags.some((t) => t.toLowerCase().includes(valLower));
        break;
      case 'is':
        if (valLower === 'pinned') matched = doc.pinned;
        else if (valLower === 'governance' || valLower === 'agent') matched = doc.zone === 'governance';
        else if (valLower === 'bookmark' || valLower === 'bookmarked') matched = doc.bookmarks.length > 0;
        break;
      case 'xml':
        matched = extractXmlTags(doc.content).includes(valLower);
        break;
      case 'tokens': {
        const count = estimateTokensO200k(doc.content);
        const cmp = /^([<>]=?|=)?(\d+)$/.exec(valLower);
        if (cmp) {
          matched = compareNumeric(count, cmp[1] ?? '>=', Number(cmp[2]));
        }
        break;
      }
      case 'size': {
        const bytes = utf8ByteLength(doc.content);
        const cmp = /^([<>]=?|=)?(\d+(?:\.\d+)?)(b|kb|kib|mb|mib)?$/i.exec(valLower);
        if (cmp) {
          const op = cmp[1] ?? '>=';
          const rawNum = Number(cmp[2]);
          const unit = (cmp[3] ?? 'b').toLowerCase();
          const multiplier =
            unit === 'mb' || unit === 'mib'
              ? 1024 * 1024
              : unit === 'kb' || unit === 'kib'
                ? 1024
                : 1;
          matched = compareNumeric(bytes, op, rawNum * multiplier);
        }
        break;
      }
      case 'secret': {
        const hasSecrets = scanForSecrets(doc.content).length > 0;
        matched = valLower === 'true' ? hasSecrets : !hasSecrets;
        break;
      }
      default:
        matched = doc.content.toLowerCase().includes(`${term.operator}:${valLower}`);
    }
  } else if (term.isRegex) {
    const lastSlash = term.value.lastIndexOf('/');
    const pattern = term.value.slice(1, lastSlash);
    const flags = term.value.slice(lastSlash + 1) || 'i';
    try {
      const rx = new RegExp(pattern, flags);
      matched = rx.test(doc.title) || rx.test(doc.path) || rx.test(doc.content);
    } catch {
      matched = false;
    }
  } else {
    matched =
      doc.title.toLowerCase().includes(valLower) ||
      doc.path.toLowerCase().includes(valLower) ||
      doc.content.toLowerCase().includes(valLower) ||
      doc.tags.some((t) => t.toLowerCase().includes(valLower));
  }

  return term.negated ? !matched : matched;
}

/**
 * Evaluates a Search DSL expression against a single document.
 */
export function evaluateSearchDsl(doc: DocumentRecord, rawQuery: string): boolean {
  const clauses = parseSearchQuery(rawQuery);
  if (clauses.length === 0) return true;
  return clauses.some((andTerms) => andTerms.every((term) => matchesSearchTerm(doc, term)));
}

/* -------------------------------------------------------------------------- */
/* Explorer Metric Quick-Filters (File Size & Token Thresholds)               */
/* -------------------------------------------------------------------------- */

export type SizeQuickFilter = 'all' | 'lt-512b' | '512b-1kb' | 'gte-1kb' | 'gte-4kb';
export type TokenQuickFilter = 'all' | 'lte-150' | '151-300' | 'gt-300' | 'gt-1000';

export interface MetricFilterCounts {
  size: Record<Exclude<SizeQuickFilter, 'all'>, number>;
  tokens: Record<Exclude<TokenQuickFilter, 'all'>, number>;
}

/**
 * Formats UTF-8 byte counts into compact human-readable strings (e.g. `348 B`, `1,2 KB`).
 */
export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb < 10 ? kb.toFixed(1).replace('.', ',') : Math.round(kb)} KB`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(1).replace('.', ',')} MB`;
}

/**
 * Checks whether a document satisfies the selected file-size and token-threshold quick filters.
 */
export function matchesMetricQuickFilter(
  doc: DocumentRecord,
  sizeFilter: SizeQuickFilter,
  tokenFilter: TokenQuickFilter,
): boolean {
  if (sizeFilter !== 'all') {
    const bytes = utf8ByteLength(doc.content);
    if (sizeFilter === 'lt-512b' && bytes >= 512) return false;
    if (sizeFilter === '512b-1kb' && (bytes < 512 || bytes >= 1024)) return false;
    if (sizeFilter === 'gte-1kb' && bytes < 1024) return false;
    if (sizeFilter === 'gte-4kb' && bytes < 4096) return false;
  }

  if (tokenFilter !== 'all') {
    const tokens = estimateTokensO200k(doc.content);
    if (tokenFilter === 'lte-150' && tokens > 150) return false;
    if (tokenFilter === '151-300' && (tokens <= 150 || tokens > 300)) return false;
    if (tokenFilter === 'gt-300' && tokens <= 300) return false;
    if (tokenFilter === 'gt-1000' && tokens <= 1000) return false;
  }

  return true;
}

/**
 * Computes live item counts per file-size and token-threshold bucket for Explorer quick-filter badges.
 */
export function computeMetricFilterCounts(docs: DocumentRecord[]): MetricFilterCounts {
  const counts: MetricFilterCounts = {
    size: { 'lt-512b': 0, '512b-1kb': 0, 'gte-1kb': 0, 'gte-4kb': 0 },
    tokens: { 'lte-150': 0, '151-300': 0, 'gt-300': 0, 'gt-1000': 0 },
  };

  for (const doc of docs) {
    const bytes = utf8ByteLength(doc.content);
    if (bytes < 512) counts.size['lt-512b'] += 1;
    else if (bytes < 1024) counts.size['512b-1kb'] += 1;
    if (bytes >= 1024) counts.size['gte-1kb'] += 1;
    if (bytes >= 4096) counts.size['gte-4kb'] += 1;

    const tokens = estimateTokensO200k(doc.content);
    if (tokens <= 150) counts.tokens['lte-150'] += 1;
    else if (tokens <= 300) counts.tokens['151-300'] += 1;
    if (tokens > 300) counts.tokens['gt-300'] += 1;
    if (tokens > 1000) counts.tokens['gt-1000'] += 1;
  }

  return counts;
}

/* -------------------------------------------------------------------------- */
/* Full-Text Search Highlighting Engine for Document Explorer                 */
/* -------------------------------------------------------------------------- */

export interface SearchHighlightSegment {
  text: string;
  matched: boolean;
}

export interface SearchContentMatch {
  lineNumber: number;
  segments: SearchHighlightSegment[];
}

export interface FullTextSearchMatches {
  hasHighlightTerms: boolean;
  totalMatches: number;
  titleSegments: SearchHighlightSegment[];
  contentMatches: SearchContentMatch[];
  remainingMatchLines: number;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extracts positive, highlightable `RegExp` matchers from a Search DSL query.
 * Ignores negated terms (`-foo`) and purely structural operators (`format:`, `tokens:`, `size:`, `secret:`, `zone:`, `is:`).
 */
export function extractSearchHighlightMatchers(rawQuery: string): RegExp[] {
  const clauses = parseSearchQuery(rawQuery);
  const matchers: RegExp[] = [];
  const seen = new Set<string>();

  for (const clause of clauses) {
    for (const term of clause) {
      if (term.negated) continue;

      if (term.operator) {
        if (
          term.operator === 'file' ||
          term.operator === 'path' ||
          term.operator === 'tag' ||
          term.operator === 'xml'
        ) {
          const val = term.value.trim();
          if (!val) continue;
          const key = `lit:${val.toLowerCase()}`;
          if (!seen.has(key)) {
            seen.add(key);
            matchers.push(new RegExp(escapeRegExp(val), 'gi'));
          }
        }
        continue;
      }

      if (term.isRegex) {
        const lastSlash = term.value.lastIndexOf('/');
        const pattern = term.value.slice(1, lastSlash);
        const rawFlags = term.value.slice(lastSlash + 1);
        if (!pattern) continue;
        const flagSet = new Set((rawFlags || 'i').split(''));
        flagSet.add('g');
        const flags = Array.from(flagSet).join('');
        const key = `rx:${pattern}/${flags}`;
        if (!seen.has(key)) {
          try {
            matchers.push(new RegExp(pattern, flags));
            seen.add(key);
          } catch {
            // Skip invalid user regex while typing
          }
        }
        continue;
      }

      const val = term.value.trim();
      if (!val) continue;
      const key = `lit:${val.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        matchers.push(new RegExp(escapeRegExp(val), 'gi'));
      }
    }
  }

  return matchers;
}

/**
 * Splits `text` into alternating highlighted and unhighlighted segments across all matchers,
 * cleanly merging overlapping ranges and guarding against zero-width regex matches.
 */
export function highlightTextSegments(
  text: string,
  matchers: RegExp[],
): { segments: SearchHighlightSegment[]; matchCount: number } {
  if (!text || matchers.length === 0) {
    return { segments: text ? [{ text, matched: false }] : [], matchCount: 0 };
  }

  const ranges: Array<[number, number]> = [];
  for (const matcher of matchers) {
    const rx = new RegExp(matcher.source, matcher.flags.includes('g') ? matcher.flags : `${matcher.flags}g`);
    let m: RegExpExecArray | null;
    let safety = 0;
    while ((m = rx.exec(text)) !== null && safety < 500) {
      safety += 1;
      if (m[0].length === 0) {
        rx.lastIndex += 1;
        continue;
      }
      ranges.push([m.index, m.index + m[0].length]);
    }
  }

  if (ranges.length === 0) {
    return { segments: [{ text, matched: false }], matchCount: 0 };
  }

  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && start <= prev[1]) {
      prev[1] = Math.max(prev[1], end);
    } else {
      merged.push([start, end]);
    }
  }

  const segments: SearchHighlightSegment[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), matched: false });
    }
    segments.push({ text: text.slice(start, end), matched: true });
    cursor = end;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), matched: false });
  }

  return { segments, matchCount: merged.length };
}

/**
 * Builds full-text highlighted title segments and contextual matching content snippets
 * (with exact 1-based line numbers) for rendering directly inside `ExplorerPane`.
 */
export function buildFullTextExplorerMatches(
  doc: DocumentRecord,
  rawQuery: string,
  maxSnippets = 2,
  maxWindowChars = 88,
): FullTextSearchMatches {
  const matchers = extractSearchHighlightMatchers(rawQuery);
  if (matchers.length === 0) {
    return {
      hasHighlightTerms: false,
      totalMatches: 0,
      titleSegments: [{ text: doc.title, matched: false }],
      contentMatches: [],
      remainingMatchLines: 0,
    };
  }

  const titleRes = highlightTextSegments(doc.title, matchers);
  let totalMatches = titleRes.matchCount;

  const lines = doc.content.split(/\r?\n/);
  const contentMatches: SearchContentMatch[] = [];
  let totalMatchedLines = 0;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const rawLine = lines[idx];
    if (!rawLine.trim()) continue;
    const lineRes = highlightTextSegments(rawLine, matchers);
    if (lineRes.matchCount === 0) continue;

    totalMatches += lineRes.matchCount;
    totalMatchedLines += 1;

    if (contentMatches.length < maxSnippets) {
      const trimmedLine = rawLine.trim();
      let snippetText = trimmedLine;

      const firstMatchIdx = highlightTextSegments(trimmedLine, matchers).segments.reduce(
        (acc, seg) => {
          if (acc.found) return acc;
          if (seg.matched) return { pos: acc.pos, found: true };
          return { pos: acc.pos + seg.text.length, found: false };
        },
        { pos: 0, found: false },
      ).pos;

      if (trimmedLine.length > maxWindowChars || firstMatchIdx > Math.floor(maxWindowChars * 0.45)) {
        const lead = Math.floor(maxWindowChars * 0.3);
        const start = Math.max(0, firstMatchIdx - lead);
        const end = Math.min(trimmedLine.length, start + maxWindowChars);
        const prefix = start > 0 ? '…' : '';
        const suffix = end < trimmedLine.length ? '…' : '';
        snippetText = `${prefix}${trimmedLine.slice(start, end)}${suffix}`;
      }

      contentMatches.push({
        lineNumber: idx + 1,
        segments: highlightTextSegments(snippetText, matchers).segments,
      });
    }
  }

  return {
    hasHighlightTerms: true,
    totalMatches,
    titleSegments: titleRes.segments,
    contentMatches,
    remainingMatchLines: Math.max(0, totalMatchedLines - contentMatches.length),
  };
}

/* -------------------------------------------------------------------------- */
/* Loss-Aware Format Converter (JSON <-> JSONC <-> YAML <-> TOML)             */
/* -------------------------------------------------------------------------- */

function parseScalar(raw: string): unknown {
  const t = raw.trim();
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null' || t === '~') return null;
  if (/^-?\d+(?:\.\d+)?$/.test(t)) return Number(t);
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  if ((t.startsWith('[') && t.endsWith(']')) || (t.startsWith('{') && t.endsWith('}'))) {
    try {
      return JSON.parse(t.replace(/'/g, '"'));
    } catch {
      return t;
    }
  }
  return t;
}

/**
 * Lightweight deterministic YAML subset parser for LLM/Agent configs (nested maps, lists, scalars).
 */
function parseSimpleYaml(text: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  const stack: Array<{ indent: number; obj: Record<string, unknown> }> = [{ indent: -1, obj: root }];
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#') || line.trim() === '---') continue;

    const indent = line.search(/\S/);
    const trimmed = line.trim();

    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) {
      stack.pop();
    }
    const parent = stack[stack.length - 1].obj;

    if (trimmed.startsWith('- ')) {
      const lastKey = Object.keys(parent).pop();
      if (lastKey) {
        if (!Array.isArray(parent[lastKey])) {
          parent[lastKey] = [];
        }
        (parent[lastKey] as unknown[]).push(parseScalar(trimmed.slice(2)));
      }
      continue;
    }

    const kv = /^([A-Za-z0-9_."-]+)\s*:\s*(.*)$/.exec(trimmed);
    if (!kv) continue;
    const key = kv[1].replace(/^["']|["']$/g, '');
    const rest = kv[2].replace(/\s+#.*$/, '').trim();

    if (!rest) {
      // Peek next non-empty line to decide array vs object
      let nextLine = '';
      for (let j = i + 1; j < lines.length; j += 1) {
        if (lines[j].trim() && !lines[j].trim().startsWith('#')) {
          nextLine = lines[j].trim();
          break;
        }
      }
      if (nextLine.startsWith('- ')) {
        parent[key] = [];
      } else {
        const child: Record<string, unknown> = {};
        parent[key] = child;
        stack.push({ indent, obj: child });
      }
    } else {
      parent[key] = parseScalar(rest);
    }
  }
  return root;
}

/**
 * Lightweight deterministic TOML parser supporting dotted tables, arrays, and scalars.
 */
function parseSimpleToml(text: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  let current: Record<string, unknown> = root;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const tableMatch = /^\[([A-Za-z0-9_."'-]+)\]$/.exec(line);
    if (tableMatch) {
      const parts = tableMatch[1].split('.').map((p) => p.replace(/^["']|["']$/g, ''));
      let cursor: Record<string, unknown> = root;
      for (const part of parts) {
        if (!cursor[part] || typeof cursor[part] !== 'object' || Array.isArray(cursor[part])) {
          cursor[part] = {};
        }
        cursor = cursor[part] as Record<string, unknown>;
      }
      current = cursor;
      continue;
    }

    const kv = /^([A-Za-z0-9_."-]+)\s*=\s*(.+)$/.exec(line);
    if (!kv) continue;
    const key = kv[1].replace(/^["']|["']$/g, '');
    const val = kv[2].replace(/\s+#[^"']*$/, '').trim();
    current[key] = parseScalar(val);
  }
  return root;
}

function serializeYaml(value: unknown, indent = 0): string {
  const pad = ' '.repeat(indent);
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  if (typeof value === 'string') {
    if (/[:#\n"']|^(?:true|false|null|yes|no|on|off|\d+)$/i.test(value)) {
      return JSON.stringify(value);
    }
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return value
      .map((item) => {
        if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
          const nested = serializeYaml(item, indent + 2).trimStart();
          return `${pad}- ${nested}`;
        }
        return `${pad}- ${serializeYaml(item, indent + 2)}`;
      })
      .join('\n');
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return '{}';
    return entries
      .map(([k, v]) => {
        if (v !== null && typeof v === 'object') {
          if (Array.isArray(v) && v.length === 0) return `${pad}${k}: []`;
          if (!Array.isArray(v) && Object.keys(v).length === 0) return `${pad}${k}: {}`;
          return `${pad}${k}:\n${serializeYaml(v, indent + 2)}`;
        }
        return `${pad}${k}: ${serializeYaml(v, indent)}`;
      })
      .join('\n');
  }
  return String(value);
}

function serializeToml(
  obj: Record<string, unknown>,
  nullStrategy: TomlNullStrategy,
  nullKeys: string[],
  prefix = '',
): string {
  const scalarLines: string[] = [];
  const tableBlocks: string[] = [];

  for (const [k, v] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${k}` : k;
    if (v === null || v === undefined) {
      nullKeys.push(fullKey);
      if (nullStrategy === 'comment-out') {
        scalarLines.push(`# ${k} = "" # (vormals null)`);
      } else if (nullStrategy === 'empty-string') {
        scalarLines.push(`${k} = ""`);
      }
      continue;
    }
    if (Array.isArray(v)) {
      scalarLines.push(`${k} = ${JSON.stringify(v)}`);
      continue;
    }
    if (typeof v === 'object') {
      const nested = serializeToml(
        v as Record<string, unknown>,
        nullStrategy,
        nullKeys,
        fullKey,
      );
      tableBlocks.push(`[${fullKey}]\n${nested}`);
      continue;
    }
    scalarLines.push(`${k} = ${JSON.stringify(v)}`);
  }

  return [...scalarLines, ...tableBlocks].filter(Boolean).join('\n\n');
}

/**
 * Converts structured configuration data between `json`, `jsonc`, `yaml`, and `toml`
 * while emitting an explicit upfront **Loss-Audit** (`COMMENTS_DROPPED`,
 * `TOML_NULL_UNSUPPORTED`, `DATE_TO_STRING`, `YAML_IMPLICIT_TYPE`).
 */
export function convertStructuredFormat(
  content: string,
  sourceFormat: DocumentFormat,
  targetFormat: DocumentFormat,
  nullStrategy: TomlNullStrategy = 'comment-out',
): Result<FormatConversionResult> {
  const warnings: ConversionLossWarning[] = [];
  const hasComments =
    /(?:^|\s)(?:\/\/|#\s|\/\*)/m.test(content);

  if (hasComments && targetFormat === 'json') {
    warnings.push({
      code: 'COMMENTS_DROPPED',
      severity: 'warning',
      message: 'Kommentare werden beim Export nach striktem JSON entfernt (nutze JSONC/YAML/TOML zum Erhalt).',
    });
  } else if (hasComments && sourceFormat !== targetFormat) {
    warnings.push({
      code: 'COMMENTS_DROPPED',
      severity: 'info',
      message: 'Quell-Kommentare können bei der Struktur-Konvertierung nicht 1:1 erhalten bleiben.',
    });
  }

  let data: unknown;
  try {
    if (sourceFormat === 'json') {
      data = JSON.parse(content);
    } else if (sourceFormat === 'jsonc') {
      const { stripped } = stripJsonComments(content);
      data = JSON.parse(stripped);
    } else if (sourceFormat === 'yaml') {
      if (/\b(?:yes|no|on|off)\b/i.test(content)) {
        warnings.push({
          code: 'YAML_IMPLICIT_TYPE',
          severity: 'info',
          message: 'YAML enthält mögliche implizite Typen (yes/no/on/off) — bitte nach Konvertierung prüfen.',
        });
      }
      data = parseSimpleYaml(content);
    } else if (sourceFormat === 'toml') {
      if (/\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?/.test(content) && (targetFormat === 'json' || targetFormat === 'jsonc')) {
        warnings.push({
          code: 'DATE_TO_STRING',
          severity: 'info',
          message: 'Native TOML-Datumswerte werden in JSON als ISO-Zeichenketten serialisiert.',
        });
      }
      data = parseSimpleToml(content);
    } else {
      return {
        ok: false,
        error: `Format „${sourceFormat}“ ist kein strukturiertes Datenformat (JSON/JSONC/YAML/TOML).`,
      };
    }
  } catch (err) {
    return {
      ok: false,
      error: `Quell-Parsing (${sourceFormat}) fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (targetFormat === 'json' || targetFormat === 'jsonc') {
    const header =
      targetFormat === 'jsonc'
        ? `// Konvertiert aus ${sourceFormat.toUpperCase()} mit ContextDeck Studio\n`
        : '';
    return {
      ok: true,
      value: {
        output: header + JSON.stringify(data, null, 2),
        sourceFormat,
        targetFormat,
        warnings,
      },
    };
  }

  if (targetFormat === 'yaml') {
    return {
      ok: true,
      value: {
        output: serializeYaml(data),
        sourceFormat,
        targetFormat,
        warnings,
      },
    };
  }

  if (targetFormat === 'toml') {
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      return {
        ok: false,
        error: 'TOML benötigt ein Schlüssel-Wert-Objekt auf oberster Ebene (kein Root-Array).',
      };
    }
    const nullKeys: string[] = [];
    const output = serializeToml(data as Record<string, unknown>, nullStrategy, nullKeys);
    if (nullKeys.length > 0) {
      warnings.push({
        code: 'TOML_NULL_UNSUPPORTED',
        severity: 'warning',
        message: `TOML kennt kein \`null\`. Strategie „${nullStrategy}“ angewendet auf: ${nullKeys.join(', ')}.`,
        affectedKeys: nullKeys,
      });
    }
    return {
      ok: true,
      value: {
        output,
        sourceFormat,
        targetFormat,
        warnings,
      },
    };
  }

  return { ok: false, error: `Zielformat „${targetFormat}“ wird nicht unterstützt.` };
}

/* -------------------------------------------------------------------------- */
/* Hybrid TextMate Snippet Expander (Kate + VS Code)                          */
/* -------------------------------------------------------------------------- */

export interface SnippetContext {
  selectedText?: string;
  clipboardText?: string;
  filenameBase?: string;
  now?: Date;
}

/**
 * Expands VS Code / TextMate snippet variables (`$TM_SELECTED_TEXT`, `$CLIPBOARD`,
 * `$TM_FILENAME_BASE`, `$CURRENT_YEAR`, `$CURRENT_DATE`), choices (`${1|xml,md,json|}`),
 * and default tabstops (`${1:Platzhalter}`, `$1`, `$0`).
 */
export function expandTextMateSnippet(body: string, ctx: SnippetContext = {}): string {
  const now = ctx.now ?? new Date();
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');

  let out = body
    .replace(/\$\{?TM_SELECTED_TEXT\}?/g, ctx.selectedText ?? '')
    .replace(/\$\{?CLIPBOARD\}?/g, ctx.clipboardText ?? '')
    .replace(/\$\{?TM_FILENAME_BASE\}?/g, ctx.filenameBase ?? 'dokument')
    .replace(/\$\{?CURRENT_YEAR\}?/g, yyyy)
    .replace(/\$\{?CURRENT_MONTH\}?/g, mm)
    .replace(/\$\{?CURRENT_DATE\}?/g, `${yyyy}-${mm}-${dd}`);

  // Expand choice placeholders `${1|a,b,c|}` to first option
  out = out.replace(/\$\{\d+\|([^}|]+)(?:\|[^}]*)?\|\}/g, (_m, choices: string) => {
    return choices.split(',')[0] ?? '';
  });

  // Expand default placeholders `${1:default text}`
  out = out.replace(/\$\{\d+:([^}]*)\}/g, '$1');

  // Remove bare tabstop markers `$1`, `$2`, `$0`
  out = out.replace(/\$\d+/g, '');

  return out;
}

/* -------------------------------------------------------------------------- */
/* VS Code-Inspired Text Transformations                                      */
/* -------------------------------------------------------------------------- */

export type TextTransformId =
  | 'uppercase'
  | 'lowercase'
  | 'title-case'
  | 'snake-case'
  | 'kebab-case'
  | 'camel-case'
  | 'sort-asc'
  | 'sort-desc'
  | 'dedupe-lines'
  | 'trim-whitespace'
  | 'join-lines'
  | 'pretty-json'
  | 'minify-json'
  | 'strip-markdown'
  | 'wrap-xml'
  | 'unwrap-xml';

export function applyTextTransform(
  text: string,
  transform: TextTransformId,
  xmlTag = 'context',
): string {
  switch (transform) {
    case 'uppercase':
      return text.toUpperCase();
    case 'lowercase':
      return text.toLowerCase();
    case 'title-case':
      return text.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
    case 'snake-case':
      return text
        .trim()
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .replace(/[\s-]+/g, '_')
        .toLowerCase();
    case 'kebab-case':
      return text
        .trim()
        .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
        .replace(/[\s_]+/g, '-')
        .toLowerCase();
    case 'camel-case':
      return text
        .trim()
        .toLowerCase()
        .replace(/[-_\s]+([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
    case 'sort-asc':
      return text.split(/\r?\n/).sort((a, b) => a.localeCompare(b, 'de')).join('\n');
    case 'sort-desc':
      return text.split(/\r?\n/).sort((a, b) => b.localeCompare(a, 'de')).join('\n');
    case 'dedupe-lines': {
      const seen = new Set<string>();
      return text
        .split(/\r?\n/)
        .filter((line) => {
          if (seen.has(line)) return false;
          seen.add(line);
          return true;
        })
        .join('\n');
    }
    case 'trim-whitespace':
      return text
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .join('\n')
        .trim();
    case 'join-lines':
      return text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .join(' ');
    case 'pretty-json': {
      try {
        const { stripped } = stripJsonComments(text);
        return JSON.stringify(JSON.parse(stripped), null, 2);
      } catch {
        return text;
      }
    }
    case 'minify-json': {
      try {
        const { stripped } = stripJsonComments(text);
        return JSON.stringify(JSON.parse(stripped));
      } catch {
        return text;
      }
    }
    case 'strip-markdown':
      return text
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\*([^*]+)\*/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
    case 'wrap-xml': {
      const cleanTag = xmlTag.replace(/[^a-zA-Z0-9_-]/g, '') || 'context';
      return `<${cleanTag}>\n${text}\n</${cleanTag}>`;
    }
    case 'unwrap-xml':
      return text.replace(/^\s*<([a-zA-Z_][\w:-]*)(?:\s[^>]*)?>\r?\n?([\s\S]*?)\r?\n?<\/\1>\s*$/, '$2');
    default:
      return text;
  }
}

/* -------------------------------------------------------------------------- */
/* Myers-Style Line Diff (LCS DP for crisp deterministic diffs)               */
/* -------------------------------------------------------------------------- */

/**
 * Computes a clean line-by-line diff between `oldText` and `newText`
 * for the Zone B Schreibschutz-Gate modal and document comparison.
 */
export function computeLineDiff(oldText: string, newText: string): DiffLine[] {
  const a = oldText.split(/\r?\n/);
  const b = newText.split(/\r?\n/);
  const n = a.length;
  const m = b.length;

  // LCS matrix for exact minimal edit script (fast for config/prompt files)
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const diff: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      diff.push({ type: 'equal', oldLineNo: i + 1, newLineNo: j + 1, text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      diff.push({ type: 'remove', oldLineNo: i + 1, newLineNo: null, text: a[i] });
      i += 1;
    } else {
      diff.push({ type: 'add', oldLineNo: null, newLineNo: j + 1, text: b[j] });
      j += 1;
    }
  }
  while (i < n) {
    diff.push({ type: 'remove', oldLineNo: i + 1, newLineNo: null, text: a[i] });
    i += 1;
  }
  while (j < m) {
    diff.push({ type: 'add', oldLineNo: null, newLineNo: j + 1, text: b[j] });
    j += 1;
  }

  return diff;
}

/* -------------------------------------------------------------------------- */
/* CopyQ Automated Clipboard Rules & Multi-Document Merge                     */
/* -------------------------------------------------------------------------- */

export interface ClipboardRuleEvaluation {
  ignored: boolean;
  targetFolderId?: string;
  addedTags: string[];
  routeToGovernance: boolean;
  autoRedact: boolean;
  matchedRuleNames: string[];
}

/**
 * Evaluates user-defined CopyQ automation rules on incoming clipboard text.
 */
export function evaluateClipboardRules(
  content: string,
  sourceApp: string | undefined,
  rules: ClipboardRule[],
): ClipboardRuleEvaluation {
  const detected = detectDocumentFormat(content);
  const sizeKb = new TextEncoder().encode(content).length / 1024;
  const result: ClipboardRuleEvaluation = {
    ignored: false,
    addedTags: [],
    routeToGovernance: false,
    autoRedact: false,
    matchedRuleNames: [],
  };

  for (const rule of rules) {
    if (!rule.enabled) continue;

    let matched = false;
    if (rule.matchType === 'format') {
      matched = detected.format === rule.matchValue.toLowerCase();
    } else if (rule.matchType === 'size-over-kb') {
      matched = sizeKb > Number(rule.matchValue);
    } else if (rule.matchType === 'source-app') {
      matched = Boolean(sourceApp && sourceApp.toLowerCase().includes(rule.matchValue.toLowerCase()));
    } else if (rule.matchType === 'regex') {
      try {
        matched = new RegExp(rule.matchValue, 'i').test(content);
      } catch {
        matched = false;
      }
    }

    if (!matched) continue;
    result.matchedRuleNames.push(rule.name);

    switch (rule.action) {
      case 'ignore':
        result.ignored = true;
        return result;
      case 'route-folder':
        result.targetFolderId = rule.actionTarget;
        break;
      case 'add-tag':
        if (rule.actionTarget && !result.addedTags.includes(rule.actionTarget)) {
          result.addedTags.push(rule.actionTarget);
        }
        break;
      case 'route-governance':
        result.routeToGovernance = true;
        break;
      case 'auto-redact':
        result.autoRedact = true;
        break;
    }
  }

  return result;
}

/**
 * Merges multiple selected clipboard items or documents using CopyQ / Anthropic LLM patterns.
 */
export function mergeDocuments(
  docs: DocumentRecord[],
  mode: MergeMode,
): { content: string; format: DocumentFormat; title: string } {
  const count = docs.length;
  if (mode === 'anthropic-xml') {
    const inner = docs
      .map(
        (d, idx) =>
          `  <document index="${idx + 1}">\n    <source>${d.path}</source>\n    <document_content>\n${d.content}\n    </document_content>\n  </document>`,
      )
      .join('\n');
    return {
      title: `Zusammenführung (${count} XML-Dokumente)`,
      format: 'xml',
      content: `<documents>\n${inner}\n</documents>`,
    };
  }

  if (mode === 'markdown-sections') {
    const body = docs
      .map((d) => {
        const fence = d.format === 'markdown' || d.format === 'plaintext' ? '' : d.format;
        const inner = fence ? `\`\`\`${fence}\n${d.content}\n\`\`\`` : d.content;
        return `## ${d.title}\n\n${inner}`;
      })
      .join('\n\n---\n\n');
    return {
      title: `Zusammenführung (${count} Abschnitte)`,
      format: 'markdown',
      content: body,
    };
  }

  if (mode === 'json-array') {
    return {
      title: `Zusammenführung (${count} JSON-Einträge)`,
      format: 'json',
      content: JSON.stringify(
        docs.map((d) => ({
          title: d.title,
          path: d.path,
          format: d.format,
          content: d.content,
        })),
        null,
        2,
      ),
    };
  }

  return {
    title: `Zusammenführung (${count} Einträge)`,
    format: 'plaintext',
    content: docs.map((d) => d.content).join('\n\n'),
  };
}
