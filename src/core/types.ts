/**
 * @fileoverview Core domain types, branded identifiers, and strict data contracts
 * for ContextDeck Studio.
 *
 * Every pure engine under `src/core/` operates strictly on these immutable-friendly
 * interfaces with zero DOM or framework coupling so that all parsing, linting,
 * secret detection, token budgeting, and transpilation logic can be unit-tested
 * deterministically via `node:test`.
 *
 * @module core/types
 */

/** Generic branded nominal type helper for compile-time ID safety. */
export type Brand<T, Name extends string> = T & { readonly __brand: Name };

export type DocId = Brand<string, 'DocId'>;
export type FolderId = Brand<string, 'FolderId'>;
export type SnippetId = Brand<string, 'SnippetId'>;
export type RuleId = Brand<string, 'RuleId'>;

/**
 * Functional Result monad returned by parsers, converters, and governance checks
 * to avoid uncontrolled exceptions in editor hot paths.
 */
export type Result<T, E = string> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

/**
 * Primary two-zone separation mandated by ContextDeck Studio:
 * - `workspace`: Zone A — Arbeitsbereich (Prompt- & Clipboard-Labor, cool blue)
 * - `governance`: Zone B — Agenten-Governance-Tresor (warm amber-copper)
 */
export type WorkspaceZone = 'workspace' | 'governance';

/**
 * The 6+1 supported LLM & Agent communication/configuration formats.
 */
export type DocumentFormat =
  | 'plaintext'
  | 'markdown'
  | 'xml'
  | 'json'
  | 'jsonc'
  | 'yaml'
  | 'toml';

/**
 * Supported editor view modes inspired by Obsidian (Live Preview) and VS Code (Split).
 */
export type EditorViewMode = 'live-preview' | 'source' | 'split' | 'reading';

/**
 * Visual rendering modes for OKLCH XML/section differentiation.
 */
export type TagRenderStyle = 'text-only' | 'accent-tint' | 'outline-card';

/**
 * User-customizable OKLCH styling rule for XML tags and structural sections.
 */
export interface TagStyleRule {
  /** Normalized lowercase tag or section identifier (e.g. `instructions`, `context`). */
  tagName: string;
  /** OKLCH hue angle in degrees `[0..360)`. */
  hueDeg: number;
  /** OKLCH chroma `[0.04..0.22]` calibrated for readability. */
  chroma: number;
  /** Visual framing style in Live-Preview and Source mode. */
  renderStyle: TagRenderStyle;
  /** Whether the section can be collapsed in Live-Preview. */
  foldable: boolean;
  /** Optional short German label shown in headers. */
  label?: string;
}

/**
 * Recognized AI Agent / LLM configuration ecosystems in Zone B.
 */
export type AgentConfigKind =
  | 'none'
  | 'agents-md'
  | 'antigravity-md'
  | 'antigravity-config'
  | 'claude-md'
  | 'gemini-md'
  | 'skill-md'
  | 'cursor-rule-mdc'
  | 'cursor-rule-md'
  | 'copilot-instructions'
  | 'windsurf-rule'
  | 'mcp-json'
  | 'vscode-mcp-json'
  | 'claude-settings-json'
  | 'codex-config-toml'
  | 'gemini-settings-json'
  | 'opencode-json'
  | 'aider-conf-yml'
  | 'generic-agent-config';

/**
 * Target AI coding agent badges rendered in Zone B headers.
 */
export type TargetAgent =
  | 'Antigravity CLI'
  | 'Claude Code'
  | 'Codex'
  | 'Cursor'
  | 'Gemini CLI'
  | 'Copilot'
  | 'OpenCode'
  | 'Aider'
  | 'MCP';

/**
 * Top-level Suite sections — each with an unmistakable dedicated workflow:
 * - `clipboard`: Primary CopyQ-style Clipboard Manager with permanent Dolphin/VSC collection tree
 * - `documents`: Obsidian-style Document & Knowledge Organizer (File Tree, Wiki-Links, Backlinks, Outline)
 * - `library`: Reusable Library Suite (Textbausteine, Vorlagen & Code-Snippets)
 * - `llm-coding`: Optional separated Agent Governance Studio
 * - `settings`: Workspace & Module Configuration
 */
export type AppSection = 'clipboard' | 'documents' | 'library' | 'llm-coding' | 'settings';

/**
 * Tabs hosted directly inside the permanent left sidebar rail.
 */
export type LeftSidebarTab = 'clipboard' | 'documents' | 'library' | 'llm-coding';

/**
 * Sorting options for the permanent Dolphin / VS Code hierarchical folder tree.
 */
export type FolderTreeSortMode = 'default' | 'name-asc' | 'name-desc' | 'count-desc';

/**
 * Configurable integrated folder path with file-extension filtering
 * (e.g. show all `.md` files from a local folder in the bottom Clipboard panel & Settings).
 */
export interface MountedPathConfig {
  id: string;
  /** Human-readable display label (e.g. "Markdown-Notizen") */
  label: string;
  /** Root folder path (e.g. "~/Notes/Wissens-Vault" or "~/Projects/docs") */
  path: string;
  /** File extension filters such as `['.md']`, `['.md', '.txt']`, or `['*']` for all files */
  extensions: string[];
  /** Include files from nested subdirectories beneath `path` */
  recursive: boolean;
  /** Display this path in the bottom "Eingebundene Pfade" section of Zwischenablage */
  showInClipboardBottom: boolean;
  /** Also expose this path in the Dokumente (Obsidian) Vault view */
  showInDocuments: boolean;
  /** Whether this mounted path is active */
  enabled: boolean;
  /** True when populated from a real local disk folder via browser directory picker */
  syncedViaDisk?: boolean;
  /** ISO timestamp of last local disk import */
  lastSyncedAt?: string;
}

/**
 * Custom user-defined coding CLI profile configured in Settings.
 */
export interface CustomCliProfile {
  id: string;
  name: string;
  configPattern: string;
}

/**
 * Complete user configuration persisted locally and edited on the Settings page.
 */
export interface WorkspaceSettings {
  /** Master toggle for the separated LLM & Coding Studio module. */
  enableLlmCodingModule: boolean;
  /** Show live token & cost estimator inside clipboard & coding views. */
  enableTokenBudget: boolean;
  /** Show XML prompt tag formatting & OKLCH tag differentiation tools. */
  enableXmlPromptTools: boolean;
  /** Enable Repomix-style multi-document Prompt Packer. */
  enablePromptPacker: boolean;
  /** Enable two-stage secret scanner and warning badges. */
  enableSecretScanner: boolean;
  /** Automatically redact detected secrets on clipboard ingest. */
  autoRedactOnPaste: boolean;
  /** Automatically detect document formats when capturing from clipboard. */
  autoDetectFormat: boolean;
  /** Require diff confirmation before saving security-sensitive agent configs. */
  schreibschutzEnabled: boolean;
  /** Active coding CLI / AI agent profiles (e.g. Antigravity CLI, Claude Code). */
  enabledAgents: TargetAgent[];
  /** Optional user-defined CLI profiles. */
  customCliProfiles: CustomCliProfile[];
  /** Show all governance files regardless of active agent filter. */
  showAllAgentConfigs: boolean;
  /** Default editor view mode for opened items. */
  defaultViewMode: EditorViewMode;
  /** Default list density. */
  defaultDensity: ListViewDensity;
  /** Master switch to show configured Mounted Paths at the bottom of Zwischenablage. */
  showMountedPathsInClipboard: boolean;
  /** User-configurable integrated folder paths with extension filters (e.g. *.md). */
  mountedPaths: MountedPathConfig[];
}

/**
 * Virtual, Clipboard, Mounted-Local, or Governance folder classification.
 */
export type FolderKind = 'clipboard' | 'virtual' | 'mounted' | 'governance' | 'smart';

export interface FolderNode {
  id: FolderId;
  name: string;
  path: string;
  kind: FolderKind;
  zone: WorkspaceZone;
  parentId: FolderId | null;
  description?: string;
}

/**
 * Core document / clipboard item stored in ContextDeck Studio.
 */
export interface DocumentRecord {
  id: DocId;
  title: string;
  /** Virtual or mounted file path (e.g. `~/Projects/contextdeck-app/AGENTS.md` or `Zwischenablage/clip-01.xml`). */
  path: string;
  folderId: FolderId;
  zone: WorkspaceZone;
  /** Currently active format (either auto-detected or user-overridden). */
  format: DocumentFormat;
  /** Whether the format was locked manually by the user instead of auto-detected. */
  formatLocked?: boolean;
  /** Auto-detected agent governance kind (`none` for standard Zone A documents). */
  agentKind: AgentConfigKind;
  /** Target agent ecosystems affected by this document (Zone B). */
  targetAgents: TargetAgent[];
  content: string;
  tags: string[];
  pinned: boolean;
  /** Optional CopyQ-style user note attached to this clip or document. */
  note?: string;
  /** Optional source application for clipboard captures (e.g. `Browser`, `Terminal`, `VS Code`). */
  sourceApp?: string;
  /** Kate-style bookmarked 1-based line numbers. */
  bookmarks: number[];
  /** Creation ISO timestamp. */
  createdAt: string;
  /** Last modified ISO timestamp. */
  updatedAt: string;
}

/**
 * Format detection result with confidence score and human-readable German rationale.
 */
export interface FormatDetectionResult {
  format: DocumentFormat;
  confidence: number;
  reason: string;
  /** Top-level XML tags discovered in the document (even when embedded inside Markdown). */
  detectedXmlTags: string[];
}

/**
 * Structural outline node used for VS Code-style breadcrumbs and `@symbol` navigation.
 */
export interface OutlineSymbol {
  id: string;
  label: string;
  kind: 'heading' | 'xml-tag' | 'json-key' | 'yaml-key' | 'toml-table';
  line: number;
  depth: number;
}

/**
 * Severity levels for Zone B Agent Governance diagnostics.
 */
export type DiagnosticSeverity = 'error' | 'warning' | 'info' | 'security';

export interface GovernanceQuickFix {
  id: string;
  label: string;
  description: string;
  /** Produces the patched document text deterministically. */
  apply: (content: string) => string;
}

export interface GovernanceDiagnostic {
  id: string;
  ruleId: string;
  severity: DiagnosticSeverity;
  message: string;
  detail: string;
  line: number;
  quickFix?: GovernanceQuickFix;
}

/**
 * Canonical transport-neutral representation of an MCP server entry
 * used by the Cross-Client MCP Transpiler.
 */
export interface CanonicalMcpServer {
  name: string;
  transport: 'stdio' | 'http' | 'sse';
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  disabled?: boolean;
}

export type McpClientTarget =
  | 'antigravity-cli'
  | 'claude-code'
  | 'cursor'
  | 'vscode'
  | 'codex-cli'
  | 'gemini-cli'
  | 'claude-desktop';

/**
 * Two-stage secret detection finding (Stage 1 Prefix + Stage 2 Shannon Entropy).
 */
export interface SecretFinding {
  id: string;
  ruleId: string;
  label: string;
  stage: 'prefix' | 'entropy';
  severity: 'critical' | 'high' | 'medium';
  line: number;
  startIndex: number;
  endIndex: number;
  matchedText: string;
  maskedPreview: string;
  redactionToken: string;
  entropy?: number;
}

/**
 * Model-specific token projection and cost estimate.
 */
export interface ModelTokenEstimate {
  modelId: string;
  modelName: string;
  provider: string;
  tokens: number;
  contextLimit: number;
  utilizationPct: number;
  /** Estimated USD input cost per 1x prompt call. */
  estimatedInputCostUsd: number;
  /** Whether the prompt crosses the 200K pricing cliff (e.g. Claude / Gemini long-context tier). */
  over200kCliff: boolean;
}

export interface CacheStabilityIssue {
  id: string;
  severity: 'warning' | 'info';
  line: number;
  message: string;
  suggestion: string;
}

export interface TokenBudgetReport {
  bytesUtf8: number;
  chars: number;
  lines: number;
  words: number;
  tokensO200k: number;
  codex32KiBRatio: number;
  exceedsCodex32KiB: boolean;
  exceeds200kCliff: boolean;
  models: ModelTokenEstimate[];
  cacheIssues: CacheStabilityIssue[];
}

/**
 * Library item category distinguishing prose/prompt Textbausteine from programming Code-Snippets.
 */
export type SnippetKind = 'textblock' | 'code-snippet';

/**
 * Hybrid Kate + VS Code TextMate Snippet & Textbaustein definition.
 */
export interface SnippetDefinition {
  id: SnippetId;
  /** Categorizes the item in the Bibliothek (`textblock` vs `code-snippet`). Defaults to `textblock`. */
  kind?: SnippetKind;
  /** Optional programming language badge for `code-snippet` items (e.g. `TypeScript`, `Bash`, `SQL`). */
  language?: string;
  repository: string;
  title: string;
  prefix: string;
  description: string;
  format: DocumentFormat;
  body: string;
  tags?: string[];
}

/**
 * CopyQ-style automated clipboard routing rule.
 */
export interface ClipboardRule {
  id: RuleId;
  name: string;
  enabled: boolean;
  /** Trigger condition evaluated on incoming clipboard text. */
  matchType: 'format' | 'regex' | 'size-over-kb' | 'source-app';
  matchValue: string;
  /** Action executed when matched. */
  action: 'route-folder' | 'add-tag' | 'route-governance' | 'ignore' | 'auto-redact';
  actionTarget: string;
}

/**
 * Repomix-inspired Prompt Packer request & result structures.
 */
export type PromptPackStyle = 'xml' | 'markdown' | 'json' | 'plain';

export interface PromptPackRequest {
  style: PromptPackStyle;
  includeDirectoryTree: boolean;
  includeLineNumbers: boolean;
  stripComments: boolean;
  removeEmptyLines: boolean;
  truncateBase64: boolean;
  redactSecrets: boolean;
  parsableEscape: boolean;
  maxTokensPerPart: number;
}

export interface PromptPackEntryMetric {
  docId: DocId;
  path: string;
  format: DocumentFormat;
  tokens: number;
  redactedCount: number;
}

export interface PromptPackResult {
  parts: string[];
  totalTokens: number;
  totalRedactions: number;
  entries: PromptPackEntryMetric[];
}

/**
 * Loss-Aware Format Conversion audit warning codes.
 */
export type ConversionLossCode =
  | 'COMMENTS_DROPPED'
  | 'TOML_NULL_UNSUPPORTED'
  | 'DATE_TO_STRING'
  | 'YAML_IMPLICIT_TYPE'
  | 'KEY_ORDER_NORMALIZED';

export type TomlNullStrategy = 'drop' | 'comment-out' | 'empty-string';

export interface ConversionLossWarning {
  code: ConversionLossCode;
  severity: 'warning' | 'info';
  message: string;
  affectedKeys?: string[];
}

export interface FormatConversionResult {
  output: string;
  sourceFormat: DocumentFormat;
  targetFormat: DocumentFormat;
  warnings: ConversionLossWarning[];
}

/**
 * Myers line diff operation.
 */
export interface DiffLine {
  type: 'equal' | 'add' | 'remove';
  oldLineNo: number | null;
  newLineNo: number | null;
  text: string;
}

/**
 * Sort & Grouping specification for Dolphin-inspired list views.
 */
export type SortField = 'updatedAt' | 'title' | 'tokens' | 'format';
export type SortDirection = 'asc' | 'desc';
export type GroupByField = 'none' | 'format' | 'zone' | 'folder';
export type ListViewDensity = 'compact' | 'detail' | 'cards';

/**
 * Merge mode for combining multiple clipboard/document records.
 */
export type MergeMode = 'plain' | 'markdown-sections' | 'anthropic-xml' | 'json-array';
