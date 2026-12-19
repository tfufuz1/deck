/**
 * @fileoverview AI-specific analysis engines for ContextDeck Studio:
 * 1. Multi-model Token Budgeter with 32-KiB Codex cap, 200K pricing-cliff guard,
 *    and Prompt-Caching Stability Linter.
 * 2. Two-Stage Secret Scanner (Stage 1: vendor prefix regexes; Stage 2: Shannon entropy
 *    near credential keywords with false-positive filtering) + right-to-left redaction.
 * 3. Repomix-inspired Interactive Prompt Packer with XML/Markdown/JSON/Plain styles,
 *    directory tree, line numbers, comment/empty-line stripping, base64 truncation,
 *    and token-limit splitting.
 *
 * @module core/aiAnalyzers
 */

import type {
  CacheStabilityIssue,
  DocumentRecord,
  ModelTokenEstimate,
  PromptPackEntryMetric,
  PromptPackRequest,
  PromptPackResult,
  SecretFinding,
  TokenBudgetReport,
} from './types.ts';

/** Codex CLI hard truncation cap for `AGENTS.md` instruction files (32 KiB). */
export const CODEX_32KIB_BYTES = 32_768;

/** Long-context pricing cliff threshold (200K tokens). */
export const PRICING_CLIFF_200K_TOKENS = 200_000;

/**
 * Computes UTF-8 byte length accurately in both browser and Node.js runtimes.
 */
export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * Estimates `o200k_base`-compatible token count using a calibrated subword heuristic:
 * accounts for ASCII prose, German umlauts/UTF-8 multi-byte characters, code punctuation,
 * numbers, and whitespace runs without requiring a 4MB WASM vocabulary table.
 */
export function estimateTokensO200k(text: string): number {
  if (!text) return 0;
  // Split into coarse BPE-like chunks: words, numbers, punctuation clusters, whitespace
  const chunks = text.match(/[A-Za-zÀ-ÖØ-öø-ÿ_]+|[0-9]+|[^\sA-Za-zÀ-ÖØ-öø-ÿ0-9]+|\s+/g);
  if (!chunks) return 0;

  let total = 0;
  for (const chunk of chunks) {
    if (/^\s+$/.test(chunk)) {
      // Single spaces merge into the adjacent word token; newlines & indents cost ~1 token per 4 chars
      if (chunk.includes('\n')) {
        total += Math.max(1, Math.ceil(chunk.length / 4));
      } else if (chunk.length > 2) {
        total += Math.ceil(chunk.length / 4);
      }
      continue;
    }
    if (/^[0-9]+$/.test(chunk)) {
      total += Math.ceil(chunk.length / 3);
      continue;
    }
    if (/^[A-Za-zÀ-ÖØ-öø-ÿ_]+$/.test(chunk)) {
      // Average ~4.2 chars per token for German/English/code identifiers
      total += Math.max(1, Math.ceil(chunk.length / 4.2));
      continue;
    }
    // Punctuation/symbols (XML tags, JSON braces, operators)
    total += Math.max(1, Math.ceil(chunk.length / 2));
  }

  return Math.max(1, Math.round(total));
}

/**
 * Checks prompt content for prefix-cache-busting anti-patterns:
 * - Dynamic placeholders (`{{TIMESTAMP}}`, `{{UUID}}`, `{{CLIPBOARD}}`, `new Date()`)
 *   appearing inside the first 35% of the prompt where static system instructions belong.
 * - Inverted section ordering (`<documents>` or `<context>` placed before `<instructions>`/`<system>`).
 */
export function lintPromptCacheStability(content: string): CacheStabilityIssue[] {
  const issues: CacheStabilityIssue[] = [];
  const lines = content.split(/\r?\n/);
  const prefixCutoffLine = Math.max(8, Math.floor(lines.length * 0.35));

  const volatilePatterns: Array<{ regex: RegExp; label: string }> = [
    { regex: /\{\{\s*(TIMESTAMP|NOW|DATE|TIME|CURRENT_TIME)\s*\}\}/i, label: 'Zeitstempel-Variable' },
    { regex: /\{\{\s*(UUID|REQUEST_ID|NONCE|RANDOM)\s*\}\}/i, label: 'Zufalls-/Request-ID' },
    { regex: /\{\{\s*CLIPBOARD\s*\}\}/i, label: 'Dynamische Zwischenablage' },
    { regex: /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/, label: 'Sekundengenauer ISO-Zeitstempel' },
  ];

  lines.forEach((line, idx) => {
    if (idx >= prefixCutoffLine) return;
    for (const pat of volatilePatterns) {
      if (pat.regex.test(line)) {
        issues.push({
          id: `cache-volatile-${idx + 1}-${pat.label}`,
          severity: 'warning',
          line: idx + 1,
          message: `Volatiler Wert (${pat.label}) im statischen Prompt-Präfix (Zeile ${idx + 1}).`,
          suggestion:
            'Verschiebe dynamische Variablen ans Ende des Prompts, damit Prompt-Caching (Anthropic/OpenAI/Gemini) greift.',
        });
      }
    }
  });

  // Check XML section ordering: <system> / <instructions> should precede <documents> / <context>
  const idxSystem = content.search(/<(system|instructions)\b/i);
  const idxVolatileSection = content.search(/<(documents|user_input|conversation|history)\b/i);
  if (idxSystem !== -1 && idxVolatileSection !== -1 && idxVolatileSection < idxSystem) {
    const lineNo = content.slice(0, idxVolatileSection).split(/\r?\n/).length;
    issues.push({
      id: 'cache-section-order',
      severity: 'warning',
      line: lineNo,
      message: 'Wechselnde Eingabedaten stehen vor <system>/<instructions>.',
      suggestion:
        'Platziere statische Regeln (<system>, <instructions>, <constraints>) an den Anfang für maximale Cache-Trefferquote.',
    });
  }

  return issues;
}

/**
 * Produces a full multi-model Token Budget & Cache Stability Report for a document.
 */
export function buildTokenBudgetReport(content: string): TokenBudgetReport {
  const bytesUtf8 = utf8ByteLength(content);
  const chars = content.length;
  const lines = content ? content.split(/\r?\n/).length : 0;
  const words = content.trim() ? content.trim().split(/\s+/).length : 0;
  const tokensO200k = estimateTokensO200k(content);

  // Calibrated multi-model tokenizer multipliers and per-1M-input-token pricing (USD)
  const specs = [
    {
      modelId: 'gpt-4.1',
      modelName: 'OpenAI o200k (GPT-4.1 / Codex)',
      provider: 'OpenAI',
      factor: 1.0,
      contextLimit: 1_000_000,
      pricePer1M: 2.0,
      cliffMultiplier: 1.0,
    },
    {
      modelId: 'claude-4.6',
      modelName: 'Claude Sonnet 4.6',
      provider: 'Anthropic',
      factor: 1.08,
      contextLimit: 200_000,
      pricePer1M: 3.0,
      cliffMultiplier: 2.0,
    },
    {
      modelId: 'claude-4.7-est',
      modelName: 'Claude Opus 4.7 (Schätzung)',
      provider: 'Anthropic',
      factor: 1.12,
      contextLimit: 200_000,
      pricePer1M: 5.0,
      cliffMultiplier: 2.0,
    },
    {
      modelId: 'gemini-2.5-pro',
      modelName: 'Gemini 2.5 Pro',
      provider: 'Google',
      factor: 0.98,
      contextLimit: 1_000_000,
      pricePer1M: 1.25,
      cliffMultiplier: 2.0,
    },
  ];

  const models: ModelTokenEstimate[] = specs.map((spec) => {
    const tokens = Math.round(tokensO200k * spec.factor);
    const over200kCliff = tokens > PRICING_CLIFF_200K_TOKENS;
    const effectivePrice = over200kCliff ? spec.pricePer1M * spec.cliffMultiplier : spec.pricePer1M;
    return {
      modelId: spec.modelId,
      modelName: spec.modelName,
      provider: spec.provider,
      tokens,
      contextLimit: spec.contextLimit,
      utilizationPct: Number(((tokens / spec.contextLimit) * 100).toFixed(2)),
      estimatedInputCostUsd: Number(((tokens / 1_000_000) * effectivePrice).toFixed(5)),
      over200kCliff,
    };
  });

  const codex32KiBRatio = Number(((bytesUtf8 / CODEX_32KIB_BYTES) * 100).toFixed(1));
  const cacheIssues = lintPromptCacheStability(content);

  return {
    bytesUtf8,
    chars,
    lines,
    words,
    tokensO200k,
    codex32KiBRatio,
    exceedsCodex32KiB: bytesUtf8 > CODEX_32KIB_BYTES,
    exceeds200kCliff: tokensO200k > PRICING_CLIFF_200K_TOKENS,
    models,
    cacheIssues,
  };
}

/* -------------------------------------------------------------------------- */
/* Two-Stage Secret Scanner (Stage 1: Prefix + Stage 2: Shannon Entropy)      */
/* -------------------------------------------------------------------------- */

interface PrefixRule {
  ruleId: string;
  label: string;
  severity: 'critical' | 'high' | 'medium';
  regex: RegExp;
  redactionToken: string;
}

const PREFIX_SECRET_RULES: PrefixRule[] = [
  {
    ruleId: 'openai-key',
    label: 'OpenAI API-Schlüssel',
    severity: 'critical',
    regex: /\bsk-(?:proj-|svcacct-|live-)?[A-Za-z0-9_-]{20,}\b/g,
    redactionToken: '${OPENAI_API_KEY}',
  },
  {
    ruleId: 'anthropic-key',
    label: 'Anthropic API-Schlüssel',
    severity: 'critical',
    regex: /\bsk-ant-(?:api\d{2}-)?[A-Za-z0-9_-]{20,}\b/g,
    redactionToken: '${ANTHROPIC_API_KEY}',
  },
  {
    ruleId: 'google-api-key',
    label: 'Google / Gemini API-Schlüssel',
    severity: 'critical',
    regex: /\bAIza[0-9A-Za-z_-]{25,}\b/g,
    redactionToken: '${GEMINI_API_KEY}',
  },
  {
    ruleId: 'github-token',
    label: 'GitHub Personal Access Token',
    severity: 'critical',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{24,}\b/g,
    redactionToken: '${GITHUB_TOKEN}',
  },
  {
    ruleId: 'aws-access-key',
    label: 'AWS Access Key ID',
    severity: 'critical',
    regex: /\bAKIA[0-9A-Z]{16}\b/g,
    redactionToken: '${AWS_ACCESS_KEY_ID}',
  },
  {
    ruleId: 'slack-token',
    label: 'Slack Bot/User Token',
    severity: 'high',
    regex: /\bxox[baprs]-[0-9A-Za-z-]{16,}\b/g,
    redactionToken: '${SLACK_TOKEN}',
  },
  {
    ruleId: 'private-key-pem',
    label: 'Privater Schlüssel (PEM)',
    severity: 'critical',
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g,
    redactionToken: '[REDACTED:PRIVATE_KEY]',
  },
  {
    ruleId: 'jwt-token',
    label: 'JWT Bearer Token',
    severity: 'high',
    regex: /\beyJhbGciOi[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{12,}\b/g,
    redactionToken: '[REDACTED:JWT_TOKEN]',
  },
  {
    ruleId: 'db-connection-uri',
    label: 'Datenbank-URI mit Zugangsdaten',
    severity: 'critical',
    regex: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s"']+:[^@\s"']+@[^\s"']+/gi,
    redactionToken: '${DATABASE_URL}',
  },
];

/**
 * Computes base-2 Shannon entropy in bits per character for Stage 2 secret detection.
 */
export function computeShannonEntropy(input: string): number {
  if (!input.length) return 0;
  const freq = new Map<string, number>();
  for (const ch of input) {
    freq.set(ch, (freq.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of freq.values()) {
    const p = count / input.length;
    entropy -= p * Math.log2(p);
  }
  return Number(entropy.toFixed(3));
}

function maskSecretPreview(secret: string): string {
  if (secret.length <= 10) return '••••••';
  return `${secret.slice(0, 6)}…${secret.slice(-4)}`;
}

function lineNumberAtIndex(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PURE_HEX_REGEX = /^[0-9a-f]{32,64}$/i;
const PLACEHOLDER_REGEX = /(example|placeholder|changeme|your[_-]|dummy|redacted|xxxx|test_key)/i;
const ENTROPY_CONTEXT_REGEX = /(?:api[_-]?key|secret|token|password|passwd|auth|bearer|credential|private)/i;

/**
 * Executes the Two-Stage Secret Scanner on document content:
 * - Stage 1: Deterministic vendor prefix & credential URI regex detectors.
 * - Stage 2: Shannon entropy (`>= 4.5 bits/char`, length `>= 20`) near secret keywords,
 *   suppressing UUIDs, pure hex hashes, and obvious placeholders.
 */
export function scanForSecrets(content: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  const occupiedRanges: Array<[number, number]> = [];

  const overlaps = (start: number, end: number) =>
    occupiedRanges.some(([s, e]) => start < e && end > s);

  // Stage 1: High-precision prefix patterns
  for (const rule of PREFIX_SECRET_RULES) {
    rule.regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = rule.regex.exec(content)) !== null) {
      const startIndex = match.index;
      const endIndex = startIndex + match[0].length;
      if (overlaps(startIndex, endIndex)) continue;
      if (PLACEHOLDER_REGEX.test(match[0])) continue;

      occupiedRanges.push([startIndex, endIndex]);
      findings.push({
        id: `${rule.ruleId}-${startIndex}`,
        ruleId: rule.ruleId,
        label: rule.label,
        stage: 'prefix',
        severity: rule.severity,
        line: lineNumberAtIndex(content, startIndex),
        startIndex,
        endIndex,
        matchedText: match[0],
        maskedPreview: maskSecretPreview(match[0]),
        redactionToken: rule.redactionToken,
      });
    }
  }

  // Stage 2: Entropy detector on credential-like key assignments
  const assignRegex =
    /([A-Za-z0-9_.-]{2,40})\s*[:=]\s*["']?([A-Za-z0-9/+_=.-]{20,128})["']?/g;
  let assignMatch: RegExpExecArray | null;
  while ((assignMatch = assignRegex.exec(content)) !== null) {
    const keyName = assignMatch[1];
    const candidate = assignMatch[2];
    if (!ENTROPY_CONTEXT_REGEX.test(keyName)) continue;
    if (candidate.startsWith('${') || candidate.startsWith('[')) continue;
    if (UUID_REGEX.test(candidate) || PURE_HEX_REGEX.test(candidate) || PLACEHOLDER_REGEX.test(candidate)) {
      continue;
    }

    const entropy = computeShannonEntropy(candidate);
    if (entropy < 4.5) continue;

    const candidateOffset = assignMatch[0].lastIndexOf(candidate);
    const startIndex = assignMatch.index + candidateOffset;
    const endIndex = startIndex + candidate.length;
    if (overlaps(startIndex, endIndex)) continue;

    occupiedRanges.push([startIndex, endIndex]);
    const envVar = keyName.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    findings.push({
      id: `entropy-${startIndex}`,
      ruleId: 'high-entropy-secret',
      label: `Hoch-Entropie-Geheimnis (${keyName})`,
      stage: 'entropy',
      severity: 'high',
      line: lineNumberAtIndex(content, startIndex),
      startIndex,
      endIndex,
      matchedText: candidate,
      maskedPreview: maskSecretPreview(candidate),
      redactionToken: `\${${envVar}}`,
      entropy,
    });
  }

  return findings.sort((a, b) => a.startIndex - b.startIndex);
}

/**
 * Replaces all detected secret spans from right-to-left so character offsets remain exact.
 */
export function redactSecrets(
  content: string,
  findings: SecretFinding[] = scanForSecrets(content),
): { redactedText: string; redactionCount: number } {
  if (!findings.length) {
    return { redactedText: content, redactionCount: 0 };
  }
  const sortedDesc = [...findings].sort((a, b) => b.startIndex - a.startIndex);
  let output = content;
  for (const f of sortedDesc) {
    output = output.slice(0, f.startIndex) + f.redactionToken + output.slice(f.endIndex);
  }
  return { redactedText: output, redactionCount: findings.length };
}

/* -------------------------------------------------------------------------- */
/* Repomix-Inspired Interactive Prompt Packer                                 */
/* -------------------------------------------------------------------------- */

function stripCodeComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*(?:\/\/|#(?!!|#)).*$/gm, '');
}

function truncateBase64Blobs(text: string): string {
  return text.replace(/(data:[^;\s]+;base64,)?([A-Za-z0-9+/]{120,}={0,2})/g, (_m, prefix = '', blob: string) => {
    return `${prefix}${blob.slice(0, 24)}…[BASE64_TRUNCATED:${blob.length}B]`;
  });
}

function escapeXmlContent(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function addLineNumbers(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line, i) => `${String(i + 1).padStart(4, ' ')} | ${line}`)
    .join('\n');
}

/**
 * Packs a user-selected collection of documents/clips into an LLM-optimized bundle
 * (`xml`, `markdown`, `json`, or `plain`) with optional secret redaction, directory tree,
 * line numbering, compression transforms, and automatic token-limit part splitting.
 */
export function packDocumentsForPrompt(
  docs: DocumentRecord[],
  request: PromptPackRequest,
): PromptPackResult {
  const entries: PromptPackEntryMetric[] = [];
  const prepared: Array<{ doc: DocumentRecord; body: string; tokens: number }> = [];
  let totalRedactions = 0;

  for (const doc of docs) {
    let body = doc.content;
    let redactedCount = 0;

    if (request.redactSecrets) {
      const findings = scanForSecrets(body);
      if (findings.length > 0) {
        const res = redactSecrets(body, findings);
        body = res.redactedText;
        redactedCount = res.redactionCount;
        totalRedactions += redactedCount;
      }
    }
    if (request.stripComments) {
      body = stripCodeComments(body);
    }
    if (request.truncateBase64) {
      body = truncateBase64Blobs(body);
    }
    if (request.removeEmptyLines) {
      body = body
        .split(/\r?\n/)
        .filter((l) => l.trim().length > 0)
        .join('\n');
    }
    if (request.includeLineNumbers) {
      body = addLineNumbers(body);
    }

    const tokens = estimateTokensO200k(body);
    entries.push({
      docId: doc.id,
      path: doc.path,
      format: doc.format,
      tokens,
      redactedCount,
    });
    prepared.push({ doc, body, tokens });
  }

  const directoryTree = prepared
    .map((p) => `- ${p.doc.path} (${p.doc.format}, ${p.tokens} Tokens)`)
    .join('\n');

  const formatChunk = (
    chunkItems: Array<{ doc: DocumentRecord; body: string; tokens: number }>,
    partIndex: number,
    partCount: number,
  ): string => {
    const partBanner = partCount > 1 ? `Teil ${partIndex + 1}/${partCount}` : 'Gesamtpaket';

    if (request.style === 'xml') {
      const treeBlock = request.includeDirectoryTree
        ? `  <directory_structure>\n${directoryTree}\n  </directory_structure>\n`
        : '';
      const filesBlock = chunkItems
        .map((item) => {
          const safePath = item.doc.path.replace(/"/g, '&quot;');
          const contentBody = request.parsableEscape
            ? escapeXmlContent(item.body)
            : item.body;
          return `  <file path="${safePath}" format="${item.doc.format}" tokens="${item.tokens}">\n${contentBody}\n  </file>`;
        })
        .join('\n');
      return `<prompt_pack part="${partBanner}">\n${treeBlock}  <files>\n${filesBlock}\n  </files>\n</prompt_pack>`;
    }

    if (request.style === 'markdown') {
      const sections: string[] = [`# ContextDeck Prompt-Paket (${partBanner})`];
      if (request.includeDirectoryTree) {
        sections.push(`## Verzeichnisstruktur\n\n${directoryTree}`);
      }
      for (const item of chunkItems) {
        const lang = item.doc.format === 'plaintext' ? 'text' : item.doc.format;
        sections.push(`## Datei: \`${item.doc.path}\`\n\n\`\`\`${lang}\n${item.body}\n\`\`\``);
      }
      return sections.join('\n\n');
    }

    if (request.style === 'json') {
      return JSON.stringify(
        {
          part: partBanner,
          ...(request.includeDirectoryTree
            ? { directoryStructure: prepared.map((p) => p.doc.path) }
            : {}),
          files: chunkItems.map((item) => ({
            path: item.doc.path,
            format: item.doc.format,
            tokens: item.tokens,
            content: item.body,
          })),
        },
        null,
        2,
      );
    }

    // Plain style
    const lines: string[] = [`=== CONTEXTDECK PAKET (${partBanner}) ===`];
    if (request.includeDirectoryTree) {
      lines.push('DATEIEN:\n' + directoryTree);
    }
    for (const item of chunkItems) {
      lines.push(`\n--- BEGINN: ${item.doc.path} ---\n${item.body}\n--- ENDE: ${item.doc.path} ---`);
    }
    return lines.join('\n');
  };

  // Split into token-bounded parts if requested
  const limit = request.maxTokensPerPart > 0 ? request.maxTokensPerPart : Number.POSITIVE_INFINITY;
  const groups: Array<Array<{ doc: DocumentRecord; body: string; tokens: number }>> = [];
  let currentGroup: Array<{ doc: DocumentRecord; body: string; tokens: number }> = [];
  let currentTokens = 0;

  for (const item of prepared) {
    if (currentGroup.length > 0 && currentTokens + item.tokens > limit) {
      groups.push(currentGroup);
      currentGroup = [];
      currentTokens = 0;
    }
    currentGroup.push(item);
    currentTokens += item.tokens;
  }
  if (currentGroup.length > 0) {
    groups.push(currentGroup);
  }
  if (groups.length === 0) {
    groups.push([]);
  }

  const parts = groups.map((grp, idx) => formatChunk(grp, idx, groups.length));
  const totalTokens = parts.reduce((acc, part) => acc + estimateTokensO200k(part), 0);

  return {
    parts,
    totalTokens,
    totalRedactions,
    entries,
  };
}
