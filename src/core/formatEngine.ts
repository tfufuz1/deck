/**
 * @fileoverview Automatic LLM format detection, structural outline extraction,
 * and perceptually balanced OKLCH color & WCAG contrast engine.
 *
 * Supports the 6+1 core formats:
 * `plaintext`, `markdown`, `xml`, `json`, `jsonc`, `yaml`, `toml`.
 *
 * @module core/formatEngine
 */

import type {
  DocumentFormat,
  FormatDetectionResult,
  OutlineSymbol,
  TagStyleRule,
} from './types.ts';

/**
 * Curated semantic OKLCH tag styles for common LLM prompt XML tags.
 * Hues are spaced around the OKLCH wheel to guarantee rapid visual differentiation
 * without clashing against Zone A (250°) or Zone B (55°) chrome.
 */
export const DEFAULT_TAG_STYLE_RULES: TagStyleRule[] = [
  {
    tagName: 'system',
    hueDeg: 292,
    chroma: 0.14,
    renderStyle: 'outline-card',
    foldable: true,
    label: 'Systemrolle',
  },
  {
    tagName: 'instructions',
    hueDeg: 245,
    chroma: 0.15,
    renderStyle: 'outline-card',
    foldable: true,
    label: 'Anweisungen',
  },
  {
    tagName: 'context',
    hueDeg: 188,
    chroma: 0.13,
    renderStyle: 'accent-tint',
    foldable: true,
    label: 'Kontext',
  },
  {
    tagName: 'constraints',
    hueDeg: 24,
    chroma: 0.16,
    renderStyle: 'outline-card',
    foldable: true,
    label: 'Regeln & Grenzen',
  },
  {
    tagName: 'examples',
    hueDeg: 145,
    chroma: 0.14,
    renderStyle: 'accent-tint',
    foldable: true,
    label: 'Beispiele',
  },
  {
    tagName: 'documents',
    hueDeg: 215,
    chroma: 0.12,
    renderStyle: 'outline-card',
    foldable: true,
    label: 'Dokumente',
  },
  {
    tagName: 'document',
    hueDeg: 215,
    chroma: 0.11,
    renderStyle: 'accent-tint',
    foldable: true,
    label: 'Dokument',
  },
  {
    tagName: 'output_format',
    hueDeg: 332,
    chroma: 0.14,
    renderStyle: 'outline-card',
    foldable: true,
    label: 'Ausgabeformat',
  },
  {
    tagName: 'tools',
    hueDeg: 78,
    chroma: 0.14,
    renderStyle: 'accent-tint',
    foldable: true,
    label: 'Werkzeuge',
  },
  {
    tagName: 'thinking',
    hueDeg: 270,
    chroma: 0.11,
    renderStyle: 'text-only',
    foldable: true,
    label: 'Analyse',
  },
];

/** Human-readable German metadata for each supported document format. */
export const FORMAT_META: Record<
  DocumentFormat,
  { label: string; short: string; extension: string; hueDeg: number }
> = {
  plaintext: { label: 'Plain-Text', short: 'TXT', extension: '.txt', hueDeg: 250 },
  markdown: { label: 'Markdown', short: 'MD', extension: '.md', hueDeg: 210 },
  xml: { label: 'XML / Prompt-Tags', short: 'XML', extension: '.xml', hueDeg: 292 },
  json: { label: 'JSON', short: 'JSON', extension: '.json', hueDeg: 148 },
  jsonc: { label: 'JSONC (Kommentare)', short: 'JSONC', extension: '.jsonc', hueDeg: 165 },
  yaml: { label: 'YAML', short: 'YAML', extension: '.yaml', hueDeg: 38 },
  toml: { label: 'TOML', short: 'TOML', extension: '.toml', hueDeg: 18 },
};

/**
 * Deterministic 32-bit FNV-1a hash used to assign stable OKLCH hue angles
 * to arbitrary user-authored XML prompt tags (e.g. `<rubric>`, `<scratchpad>`).
 */
export function fnv1aHash(input: string): number {
  let hash = 0x811c9dc5;
  const normalized = input.trim().toLowerCase();
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Computes the effective OKLCH styling rule for a given XML tag name,
 * merging user overrides, curated defaults, or a deterministic FNV-1a hue.
 */
export function resolveTagStyle(
  tagName: string,
  customRules: Record<string, TagStyleRule>,
): TagStyleRule {
  const key = tagName.trim().toLowerCase();
  if (customRules[key]) {
    return customRules[key];
  }
  const preset = DEFAULT_TAG_STYLE_RULES.find((r) => r.tagName === key);
  if (preset) {
    return preset;
  }
  // Golden-angle-like distribution over 0..360 via FNV-1a
  const hueDeg = (fnv1aHash(key) * 137) % 360;
  return {
    tagName: key,
    hueDeg,
    chroma: 0.13,
    renderStyle: 'accent-tint',
    foldable: true,
  };
}

/**
 * Generates CSS color variables in OKLCH for a tag rule calibrated for either Dark or Light mode.
 */
export function getTagOklchPalette(rule: TagStyleRule, isDark: boolean) {
  const h = Math.round(rule.hueDeg);
  const c = Number(rule.chroma.toFixed(3));
  if (isDark) {
    return {
      text: `oklch(0.84 ${Math.min(c + 0.02, 0.18)} ${h})`,
      badgeBg: `oklch(0.28 ${Math.min(c * 0.65, 0.10)} ${h})`,
      surfaceBg: `oklch(0.21 ${Math.min(c * 0.32, 0.055)} ${h})`,
      border: `oklch(0.45 ${Math.min(c * 0.85, 0.13)} ${h})`,
      swatch: `oklch(0.72 ${c} ${h})`,
    };
  }
  return {
    text: `oklch(0.42 ${Math.min(c + 0.03, 0.19)} ${h})`,
    badgeBg: `oklch(0.93 ${Math.min(c * 0.35, 0.06)} ${h})`,
    surfaceBg: `oklch(0.975 ${Math.min(c * 0.18, 0.032)} ${h})`,
    border: `oklch(0.78 ${Math.min(c * 0.6, 0.10)} ${h})`,
    swatch: `oklch(0.58 ${c} ${h})`,
  };
}

/**
 * Approximate OKLCH -> linear sRGB luminance conversion for live WCAG 2.1 contrast auditing
 * when users customize tag hues/chromas in the inline popover.
 */
function oklchToRelativeLuminance(l: number, c: number, hDeg: number): number {
  const hRad = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(hRad);
  const b = c * Math.sin(hRad);

  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;

  const l3 = l_ * l_ * l_;
  const m3 = m_ * m_ * m_;
  const s3 = s_ * s_ * s_;

  const r = Math.min(1, Math.max(0, +4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3));
  const g = Math.min(1, Math.max(0, -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3));
  const bl = Math.min(1, Math.max(0, -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3));

  return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
}

/**
 * Calculates WCAG 2.1 contrast ratio (`1..21`) for a tag rule against its calibrated background.
 */
export function evaluateTagContrast(
  rule: TagStyleRule,
  isDark: boolean,
): { ratio: number; level: 'AAA' | 'AA' | 'Warnung' } {
  const fgL = isDark ? 0.84 : 0.42;
  const bgL = isDark ? 0.21 : 0.975;
  const lum1 = oklchToRelativeLuminance(fgL, Math.min(rule.chroma + 0.02, 0.18), rule.hueDeg);
  const lum2 = oklchToRelativeLuminance(bgL, Math.min(rule.chroma * 0.25, 0.04), rule.hueDeg);
  const lighter = Math.max(lum1, lum2);
  const darker = Math.min(lum1, lum2);
  const ratio = Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
  const level = ratio >= 7 ? 'AAA' : ratio >= 4.5 ? 'AA' : 'Warnung';
  return { ratio, level };
}

/**
 * Strips `//` line comments and `/* ... *\/` block comments outside of string literals
 * to check if a document is valid JSONC.
 */
export function stripJsonComments(input: string): { stripped: string; hadComments: boolean } {
  let out = '';
  let inString = false;
  let escapeNext = false;
  let hadComments = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];

    if (inString) {
      out += ch;
      if (escapeNext) {
        escapeNext = false;
      } else if (ch === '\\') {
        escapeNext = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === '/' && next === '/') {
      hadComments = true;
      i += 2;
      while (i < input.length && input[i] !== '\n') {
        i += 1;
      }
      if (i < input.length && input[i] === '\n') {
        out += '\n';
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      hadComments = true;
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) {
        if (input[i] === '\n') out += '\n';
        i += 1;
      }
      i += 1;
      continue;
    }

    out += ch;
  }

  // Also allow trailing commas in JSONC before } or ]
  const withoutTrailingCommas = out.replace(/,(\s*[}\]])/g, '$1');
  if (withoutTrailingCommas !== out) {
    hadComments = true;
  }

  return { stripped: withoutTrailingCommas, hadComments };
}

/**
 * Extracts unique XML tag names (`<tag>` paired with `</tag>`) present in content.
 */
export function extractXmlTags(content: string): string[] {
  const found = new Set<string>();
  const openRegex = /<([a-zA-Z_][\w:-]{0,40})(?:\s[^>]*)?>/g;
  let match: RegExpExecArray | null;
  while ((match = openRegex.exec(content)) !== null) {
    const tag = match[1];
    // Ignore HTML void/common noise only if no matching closing tag exists
    const closePattern = new RegExp(`</${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*>`, 'i');
    if (closePattern.test(content)) {
      found.add(tag.toLowerCase());
    }
  }
  return Array.from(found);
}

/**
 * Automatically detects the most probable LLM/Agent document format from filename extension
 * and structural content heuristics (JSON, JSONC, XML, TOML, YAML, Markdown, Plain-Text).
 */
export function detectDocumentFormat(
  content: string,
  filename?: string,
): FormatDetectionResult {
  const trimmed = content.trim();
  const detectedXmlTags = extractXmlTags(content);
  const lowerName = (filename ?? '').toLowerCase();

  // 1. High-signal extension check when content is empty or ambiguous
  if (lowerName.endsWith('.jsonc')) {
    return { format: 'jsonc', confidence: 0.98, reason: 'Dateiendung .jsonc', detectedXmlTags };
  }
  if (lowerName.endsWith('.json')) {
    const { hadComments } = stripJsonComments(trimmed);
    return {
      format: hadComments ? 'jsonc' : 'json',
      confidence: 0.96,
      reason: hadComments ? 'JSON mit Kommentaren (JSONC)' : 'Dateiendung .json',
      detectedXmlTags,
    };
  }
  if (lowerName.endsWith('.toml')) {
    return { format: 'toml', confidence: 0.98, reason: 'Dateiendung .toml', detectedXmlTags };
  }
  if (lowerName.endsWith('.yaml') || lowerName.endsWith('.yml')) {
    return { format: 'yaml', confidence: 0.97, reason: 'Dateiendung .yaml/.yml', detectedXmlTags };
  }
  if (lowerName.endsWith('.xml')) {
    return { format: 'xml', confidence: 0.98, reason: 'Dateiendung .xml', detectedXmlTags };
  }
  if (lowerName.endsWith('.md') || lowerName.endsWith('.mdc') || lowerName.endsWith('.markdown')) {
    return { format: 'markdown', confidence: 0.95, reason: 'Dateiendung .md/.mdc', detectedXmlTags };
  }

  if (!trimmed) {
    return {
      format: 'plaintext',
      confidence: 0.5,
      reason: 'Leeres Dokument (Standard Plain-Text)',
      detectedXmlTags: [],
    };
  }

  // 2. Strict JSON / JSONC detection
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
    (trimmed.startsWith('//') && trimmed.includes('{'))
  ) {
    try {
      JSON.parse(trimmed);
      return {
        format: 'json',
        confidence: 0.99,
        reason: 'Valide JSON-Struktur erkannt',
        detectedXmlTags,
      };
    } catch {
      const { stripped, hadComments } = stripJsonComments(trimmed);
      try {
        JSON.parse(stripped);
        return {
          format: hadComments ? 'jsonc' : 'json',
          confidence: 0.95,
          reason: 'JSONC mit Kommentaren oder abschließenden Kommas erkannt',
          detectedXmlTags,
        };
      } catch {
        // Not valid JSON/JSONC; fall through to other detectors
      }
    }
  }

  // 3. XML / Prompt-XML detection
  const xmlDeclaration = trimmed.startsWith('<?xml');
  const startsWithTag = /^<([a-zA-Z_][\w:-]*)(\s[^>]*)?>/.test(trimmed);
  const endsWithTag = /<\/([a-zA-Z_][\w:-]*)\s*>$/.test(trimmed);
  const hasMarkdownHeadings = /^#{1,6}\s+\S/m.test(trimmed);

  if (xmlDeclaration || (startsWithTag && endsWithTag && detectedXmlTags.length >= 1)) {
    return {
      format: 'xml',
      confidence: xmlDeclaration ? 0.99 : 0.94,
      reason: `XML-Struktur mit ${detectedXmlTags.length} Tag-Typ(en) erkannt`,
      detectedXmlTags,
    };
  }

  // 4. TOML detection: `[section]` / `[[array]]` tables + `key = value` assignments
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0 && !l.trim().startsWith('#'));
  const tomlTableCount = lines.filter((l) => /^\s*\[{1,2}[A-Za-z0-9_.-]+\]{1,2}\s*$/.test(l)).length;
  const tomlAssignCount = lines.filter((l) => /^\s*[A-Za-z0-9_."-]+\s*=\s*.+$/.test(l)).length;
  if (tomlTableCount >= 1 && tomlAssignCount >= 1) {
    return {
      format: 'toml',
      confidence: 0.93,
      reason: `TOML-Tabellen (${tomlTableCount}) und Schlüssel-Wert-Zuweisungen erkannt`,
      detectedXmlTags,
    };
  }
  if (tomlAssignCount >= 2 && tomlAssignCount / Math.max(lines.length, 1) >= 0.6 && !hasMarkdownHeadings) {
    return {
      format: 'toml',
      confidence: 0.84,
      reason: 'Überwiegend TOML-Zuweisungen (key = value) erkannt',
      detectedXmlTags,
    };
  }

  // 5. Markdown with YAML frontmatter vs Pure YAML
  const hasFrontmatter = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.test(trimmed);
  if (hasFrontmatter) {
    const afterFrontmatter = trimmed.replace(/^---\r?\n[\s\S]*?\r?\n---/, '').trim();
    if (afterFrontmatter.length > 0) {
      return {
        format: 'markdown',
        confidence: 0.96,
        reason: 'Markdown mit YAML-Frontmatter erkannt',
        detectedXmlTags,
      };
    }
  }

  // 6. YAML detection: `key: value` mappings & `- item` lists without Markdown prose headings
  const yamlKeyCount = lines.filter((l) => /^\s*[A-Za-z0-9_.-]+\s*:\s*(\S.*)?$/.test(l)).length;
  const yamlListCount = lines.filter((l) => /^\s*-\s+\S+/.test(l)).length;
  const hasCodeFence = /^```/m.test(trimmed);

  if (
    !hasMarkdownHeadings &&
    !hasCodeFence &&
    yamlKeyCount >= 2 &&
    (yamlKeyCount + yamlListCount) / Math.max(lines.length, 1) >= 0.65
  ) {
    return {
      format: 'yaml',
      confidence: 0.9,
      reason: `YAML-Struktur (${yamlKeyCount} Schlüssel) erkannt`,
      detectedXmlTags,
    };
  }

  // 7. Markdown detection (headings, fences, checkboxes, links, blockquotes, tables)
  const envAssignCount = lines.filter((l) => /^[A-Z][A-Z0-9_]{1,40}=\S+/.test(l.trim())).length;
  const isEnvOrPlainTxt =
    lowerName.endsWith('.env') ||
    (lowerName.endsWith('.txt') && envAssignCount >= 2) ||
    (envAssignCount >= 2 && envAssignCount / Math.max(lines.length, 1) >= 0.5);

  let mdSignals = 0;
  if (hasMarkdownHeadings && !isEnvOrPlainTxt) mdSignals += 2;
  if (hasCodeFence) mdSignals += 2;
  if (/^\s*[-*+]\s+\[[ xX]\]\s+/m.test(trimmed)) mdSignals += 2;
  if (/^\s*>\s+\S/m.test(trimmed)) mdSignals += 1;
  if (/\[[^\]]+\]\([^)]+\)/.test(trimmed)) mdSignals += 1;
  if (/^\s*\|.+\|\s*$/m.test(trimmed)) mdSignals += 1;
  if (/\*\*[^*]+\*\*/.test(trimmed)) mdSignals += 1;

  if (mdSignals >= 2 && !isEnvOrPlainTxt) {
    return {
      format: 'markdown',
      confidence: Math.min(0.95, 0.72 + mdSignals * 0.05),
      reason: 'Markdown-Elemente (Überschriften, Listen oder Codeblöcke) erkannt',
      detectedXmlTags,
    };
  }

  // Embedded multi-tag XML prompt inside plain text
  if (detectedXmlTags.length >= 2) {
    return {
      format: 'xml',
      confidence: 0.85,
      reason: `Eingebettete Prompt-XML-Tags (${detectedXmlTags.join(', ')}) erkannt`,
      detectedXmlTags,
    };
  }

  return {
    format: 'plaintext',
    confidence: 0.8,
    reason: 'Reiner Text ohne formale Strukturmarker',
    detectedXmlTags,
  };
}

/**
 * Extracts navigable outline symbols (headings, XML tags, JSON/YAML keys, TOML tables)
 * used in the Editor Breadcrumbs bar and `@symbol` Command Palette mode.
 */
export function extractOutlineSymbols(
  content: string,
  format: DocumentFormat,
): OutlineSymbol[] {
  const symbols: OutlineSymbol[] = [];
  const lines = content.split(/\r?\n/);

  if (format === 'markdown') {
    let inFence = false;
    lines.forEach((line, idx) => {
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        return;
      }
      if (inFence) return;
      const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
      if (heading) {
        symbols.push({
          id: `md-${idx + 1}`,
          label: heading[2].trim(),
          kind: 'heading',
          line: idx + 1,
          depth: heading[1].length - 1,
        });
        return;
      }
      const xmlTag = /^\s*<([a-zA-Z_][\w:-]*)(?:\s[^>]*)?>/.exec(line);
      if (xmlTag) {
        symbols.push({
          id: `xml-${idx + 1}`,
          label: `<${xmlTag[1]}>`,
          kind: 'xml-tag',
          line: idx + 1,
          depth: 1,
        });
      }
    });
    return symbols;
  }

  if (format === 'xml') {
    let depth = 0;
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (/^<\/[a-zA-Z_][\w:-]*\s*>/.test(trimmed)) {
        depth = Math.max(0, depth - 1);
        return;
      }
      const open = /^<([a-zA-Z_][\w:-]*)(?:\s[^>]*)?>/.exec(trimmed);
      if (open && !trimmed.startsWith('<?')) {
        const selfClosing = /\/>$/.test(trimmed) || trimmed.includes(`</${open[1]}>`);
        symbols.push({
          id: `xml-${idx + 1}-${open[1]}`,
          label: `<${open[1]}>`,
          kind: 'xml-tag',
          line: idx + 1,
          depth,
        });
        if (!selfClosing) {
          depth += 1;
        }
      }
    });
    return symbols;
  }

  if (format === 'toml') {
    lines.forEach((line, idx) => {
      const table = /^\s*(\[{1,2}[A-Za-z0-9_."'-]+\]{1,2})\s*$/.exec(line);
      if (table) {
        const clean = table[1].replace(/^\[+|\]+$/g, '');
        symbols.push({
          id: `toml-${idx + 1}`,
          label: table[1],
          kind: 'toml-table',
          line: idx + 1,
          depth: clean.split('.').length - 1,
        });
      }
    });
    return symbols;
  }

  if (format === 'yaml') {
    lines.forEach((line, idx) => {
      const m = /^(\s*)([A-Za-z0-9_.-]+)\s*:(?:\s|$)/.exec(line);
      if (m && m[1].length <= 4) {
        symbols.push({
          id: `yaml-${idx + 1}`,
          label: m[2],
          kind: 'yaml-key',
          line: idx + 1,
          depth: Math.floor(m[1].length / 2),
        });
      }
    });
    return symbols;
  }

  if (format === 'json' || format === 'jsonc') {
    lines.forEach((line, idx) => {
      const m = /^(\s*)"([^"]+)"\s*:/.exec(line);
      if (m && m[1].length <= 6) {
        symbols.push({
          id: `json-${idx + 1}`,
          label: m[2],
          kind: 'json-key',
          line: idx + 1,
          depth: Math.max(0, Math.floor(m[1].length / 2) - 1),
        });
      }
    });
    return symbols;
  }

  return symbols;
}
