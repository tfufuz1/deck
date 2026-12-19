/**
 * @fileoverview Context-Reactive Icon-First Right Studio Inspector Panel.
 *
 * Dynamically prioritizes and filters inspector tools based on the active document:
 * - Icon-first tab rail with mouse-active tooltips and numeric status badges
 * - `Audit` (Shield): Governance diagnostics with One-Click Quick-Fixes, Codex 32-KiB bar,
 *   SKILL.md Progressive Disclosure meter, and Cross-Client MCP Transpiler
 * - `Tokens` (Gauge): Live SVG Token Ring, multi-model cost table, 200K cliff guard, Cache Linter
 * - `Secrets` (KeyRound): Two-Stage Secret Scanner + One-Click Auto-Redaction
 * - `Bausteine` (Code): Kate/VS-Code Snippet Repositories with TextMate expansion
 * - `Konverter` (ArrowRightLeft): Loss-Aware JSON/JSONC/YAML/TOML converter + CopyQ Rules
 *
 * @module components/InspectorPanel
 */

import {
  AlertTriangle,
  ArrowRightLeft,
  ArrowUpRight,
  BookMarked,
  Check,
  CheckCircle2,
  Copy,
  Gauge,
  Info,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  getEnabledMcpTargets,
  lintAgentConfig,
  parseMcpConfig,
  parseSimpleFrontmatter,
  transpileMcpConfig,
} from '../core/agentGovernance.ts';
import {
  buildTokenBudgetReport,
  CODEX_32KIB_BYTES,
  estimateTokensO200k,
  scanForSecrets,
} from '../core/aiAnalyzers.ts';
import { FORMAT_META } from '../core/formatEngine.ts';
import type {
  ClipboardRule,
  DocumentFormat,
  DocumentRecord,
  McpClientTarget,
  RuleId,
  SnippetDefinition,
  TomlNullStrategy,
  WorkspaceSettings,
} from '../core/types.ts';
import { convertStructuredFormat, expandTextMateSnippet } from '../core/workspaceTools.ts';
import { StudioIconButton, StudioTooltip, TokenRingSvg } from './StudioPrimitives.tsx';

export type InspectorTabId = 'governance' | 'tokens' | 'secrets' | 'snippets' | 'converter';

interface InspectorPanelProps {
  doc: DocumentRecord | null;
  draftContent: string;
  settings: WorkspaceSettings;
  activeTab: InspectorTabId;
  guidedMode: boolean;
  onSelectTab: (tab: InspectorTabId) => void;
  onApplyDocumentPatch: (nextContent: string, description: string) => void;
  onRedactSecrets: () => void;
  snippets: SnippetDefinition[];
  onInsertSnippet: (expanded: string) => void;
  onAddSnippet: (snippet: Omit<SnippetDefinition, 'id'>) => void;
  clipboardRules: ClipboardRule[];
  onToggleRule: (id: RuleId) => void;
  onCopyText: (text: string, label: string) => void;
  onCreateConvertedDoc: (title: string, format: DocumentFormat, content: string) => void;
  onOpenLibrary: () => void;
}

const ALL_MCP_TARGETS: Array<{ id: McpClientTarget; label: string }> = [
  { id: 'antigravity-cli', label: 'Antigravity-cli (.antigravity/mcp.json)' },
  { id: 'claude-code', label: 'Claude Code (.mcp.json)' },
  { id: 'cursor', label: 'Cursor (.cursor/mcp.json)' },
  { id: 'vscode', label: 'VS Code (.vscode/mcp.json)' },
  { id: 'codex-cli', label: 'Codex CLI (config.toml)' },
  { id: 'gemini-cli', label: 'Gemini CLI (settings.json)' },
  { id: 'claude-desktop', label: 'Claude Desktop' },
];

export function InspectorPanel({
  doc,
  draftContent,
  settings,
  activeTab,
  guidedMode,
  onSelectTab,
  onApplyDocumentPatch,
  onRedactSecrets,
  snippets,
  onInsertSnippet,
  onAddSnippet,
  clipboardRules,
  onToggleRule,
  onCopyText,
  onCreateConvertedDoc,
  onOpenLibrary,
}: InspectorPanelProps) {
  const enabledMcpTargets = useMemo(() => {
    const allowed = new Set(getEnabledMcpTargets(settings));
    return ALL_MCP_TARGETS.filter((t) => allowed.has(t.id));
  }, [settings]);

  const [mcpTarget, setMcpTarget] = useState<McpClientTarget>(
    enabledMcpTargets[0]?.id ?? 'antigravity-cli',
  );
  const [copiedMcp, setCopiedMcp] = useState(false);

  useEffect(() => {
    if (!enabledMcpTargets.some((t) => t.id === mcpTarget) && enabledMcpTargets[0]) {
      setMcpTarget(enabledMcpTargets[0].id);
    }
  }, [enabledMcpTargets, mcpTarget]);

  const repositories = useMemo(
    () => Array.from(new Set(snippets.map((s) => s.repository))),
    [snippets],
  );
  const [enabledRepos, setEnabledRepos] = useState<Record<string, boolean>>({});
  const [snippetFilter, setSnippetFilter] = useState('');
  const [addingSnippet, setAddingSnippet] = useState(false);
  const [newSnipTitle, setNewSnipTitle] = useState('');
  const [newSnipPrefix, setNewSnipPrefix] = useState('');
  const [newSnipBody, setNewSnipBody] = useState('');

  const [targetFormat, setTargetFormat] = useState<DocumentFormat>('toml');
  const [nullStrategy, setNullStrategy] = useState<TomlNullStrategy>('comment-out');

  const tokenReport = useMemo(() => buildTokenBudgetReport(draftContent), [draftContent]);
  const secrets = useMemo(() => scanForSecrets(draftContent), [draftContent]);
  const diagnostics = useMemo(
    () => (doc ? lintAgentConfig(doc.agentKind, doc.path, draftContent) : []),
    [doc, draftContent],
  );
  const parsedMcp = useMemo(() => {
    if (!doc) return null;
    if (
      doc.agentKind === 'mcp-json' ||
      doc.agentKind === 'vscode-mcp-json' ||
      doc.agentKind === 'codex-config-toml' ||
      draftContent.includes('mcpServers') ||
      draftContent.includes('mcp_servers')
    ) {
      return parseMcpConfig(draftContent);
    }
    return null;
  }, [doc, draftContent]);

  const transpiledMcp = useMemo(() => {
    if (!parsedMcp || !parsedMcp.ok || parsedMcp.value.servers.length === 0) return null;
    return transpileMcpConfig(parsedMcp.value.servers, mcpTarget);
  }, [parsedMcp, mcpTarget]);

  const isStructuredFormat = Boolean(
    doc && ['json', 'jsonc', 'yaml', 'toml'].includes(doc.format),
  );
  const conversionResult = useMemo(() => {
    if (!doc || !isStructuredFormat) return null;
    return convertStructuredFormat(draftContent, doc.format, targetFormat, nullStrategy);
  }, [doc, isStructuredFormat, draftContent, targetFormat, nullStrategy]);

  const isGov = doc?.zone === 'governance';

  // Context- and Settings-filtered tabs: Clipboard view focuses on Bausteine, Konverter & optional Secrets/Tokens;
  // LLM & Coding view prioritizes Audit & MCP Transpiler.
  const tabs: Array<{
    id: InspectorTabId;
    label: string;
    hint: string;
    icon: React.ReactNode;
    count?: number;
    tone?: 'neutral' | 'zone-a' | 'zone-b' | 'danger';
  }> = [
    ...(isGov && settings.enableLlmCodingModule
      ? [
          {
            id: 'governance' as const,
            label: 'Audit',
            hint: 'CLI-Audit, Quick-Fixes & MCP-Transpiler',
            icon: <ShieldCheck className="h-4 w-4" />,
            count: diagnostics.length,
            tone: (diagnostics.some((d) => d.severity === 'error' || d.severity === 'security')
              ? 'zone-b'
              : 'neutral') as 'zone-b' | 'neutral',
          },
        ]
      : []),
    {
      id: 'snippets',
      label: 'Bibliothek',
      hint: 'Wiederverwendbare Textbausteine & Vorlagen',
      icon: <BookMarked className="h-4 w-4" />,
    },
    {
      id: 'converter',
      label: 'Konverter',
      hint: 'Format-Konverter & Zwischenablage-Regeln',
      icon: <ArrowRightLeft className="h-4 w-4" />,
    },
    ...(settings.enableSecretScanner
      ? [
          {
            id: 'secrets' as const,
            label: 'Secrets',
            hint: 'Zweistufiger Secret-Scanner (Präfix + Entropie)',
            icon: <ShieldAlert className="h-4 w-4" />,
            count: secrets.length,
            tone: (secrets.length > 0 ? 'danger' : 'neutral') as 'danger' | 'neutral',
          },
        ]
      : []),
    ...(settings.enableTokenBudget
      ? [
          {
            id: 'tokens' as const,
            label: 'Tokens',
            hint: 'Live Token-Budget, Modellkosten & Prompt-Caching',
            icon: <Gauge className="h-4 w-4" />,
            count: tokenReport.cacheIssues.length || undefined,
          },
        ]
      : []),
  ];

  // Ensure active tab stays valid when switching sections or toggling settings
  const effectiveTab: InspectorTabId = tabs.some((t) => t.id === activeTab)
    ? activeTab
    : tabs[0].id;

  const isRepoEnabled = (repo: string) => enabledRepos[repo] ?? true;

  const filteredSnippets = snippets.filter((s) => {
    if (!isRepoEnabled(s.repository)) return false;
    if (!snippetFilter.trim()) return true;
    const q = snippetFilter.toLowerCase();
    return (
      s.title.toLowerCase().includes(q) ||
      s.prefix.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q)
    );
  });

  const handleSaveNewSnippet = () => {
    if (!newSnipTitle.trim() || !newSnipBody.trim()) return;
    onAddSnippet({
      repository: 'Eigene Bausteine',
      title: newSnipTitle.trim(),
      prefix: newSnipPrefix.trim() || 'custom',
      description: 'Benutzerdefinierter Textbaustein',
      format: doc?.format ?? 'markdown',
      body: newSnipBody,
    });
    setNewSnipTitle('');
    setNewSnipPrefix('');
    setNewSnipBody('');
    setAddingSnippet(false);
  };

  return (
    <aside
      aria-label="KI-Analyse, Governance und Werkzeuge"
      className="studio-panel relative z-10 flex h-full w-full shrink-0 flex-col overflow-hidden border-l"
      style={{
        borderColor: isGov ? 'var(--zone-b-border)' : 'var(--border-hairline)',
      }}
    >
      {/* Icon-First Context-Filtered Inspector Tab Strip */}
      <div
        className="flex items-center justify-around gap-1 border-b px-2 py-2"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        {tabs.map((tab) => {
          const isActive = effectiveTab === tab.id;
          if (guidedMode) {
            const activeBg =
              tab.tone === 'danger'
                ? 'oklch(0.56 0.21 25 / 0.14)'
                : isGov
                  ? 'var(--zone-b-accent)'
                  : 'var(--zone-a-accent)';
            const activeFg = tab.tone === 'danger' ? 'var(--status-err)' : '#ffffff';
            return (
              <StudioTooltip key={tab.id} title={tab.label} hint={tab.hint}>
                <button
                  type="button"
                  onClick={() => onSelectTab(tab.id)}
                  aria-label={tab.label}
                  aria-pressed={isActive}
                  className="studio-icon-btn relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg border px-1 py-1 text-[10px] font-semibold transition-colors"
                  style={{
                    backgroundColor: isActive ? activeBg : 'transparent',
                    borderColor: isActive ? activeBg : 'transparent',
                    color: isActive
                      ? activeFg
                      : tab.tone === 'danger'
                        ? 'var(--status-err)'
                        : 'var(--text-secondary)',
                  }}
                >
                  <span className="flex items-center justify-center">{tab.icon}</span>
                  <span className="max-w-full truncate leading-none">{tab.label}</span>
                  {typeof tab.count === 'number' && tab.count > 0 && (
                    <span
                      className="absolute right-0.5 top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 font-mono text-[8.5px] font-bold text-white tabular-nums"
                      style={{
                        backgroundColor:
                          tab.tone === 'danger'
                            ? 'var(--status-err)'
                            : isGov
                              ? 'var(--zone-b-accent)'
                              : 'var(--zone-a-accent)',
                      }}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              </StudioTooltip>
            );
          }

          return (
            <StudioIconButton
              key={tab.id}
              icon={tab.icon}
              label={tab.label}
              hint={tab.hint}
              tone={tab.tone ?? (isGov ? 'zone-b' : 'zone-a')}
              active={isActive}
              badgeCount={tab.count}
              size="sm"
              onClick={() => onSelectTab(tab.id)}
            />
          );
        })}
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {/* ======================== TAB 1: GOVERNANCE & MCP ======================== */}
        {effectiveTab === 'governance' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                <ShieldCheck
                  className="h-4 w-4"
                  style={{ color: isGov ? 'var(--zone-b-accent-strong)' : 'var(--zone-a-accent-strong)' }}
                />
                <span>Governance-Audit</span>
              </div>
              {doc && (
                <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  {doc.agentKind === 'none' ? 'Zone A' : doc.agentKind}
                </span>
              )}
            </div>

            {doc?.agentKind === 'agents-md' && (
              <div
                className="flex items-center gap-3 rounded-lg border p-2.5"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <TokenRingSvg
                  ratio={tokenReport.bytesUtf8 / CODEX_32KIB_BYTES}
                  status={tokenReport.exceedsCodex32KiB ? 'err' : 'ok'}
                  zone="governance"
                  size={28}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Codex 32-KiB Limit
                  </div>
                  <div className="font-mono text-[10px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    {tokenReport.bytesUtf8.toLocaleString('de-DE')} / {CODEX_32KIB_BYTES.toLocaleString('de-DE')} B ({tokenReport.codex32KiBRatio}%)
                  </div>
                </div>
              </div>
            )}

            {doc?.agentKind === 'skill-md' && (() => {
              const fm = parseSimpleFrontmatter(draftContent);
              const startupTokens = fm ? estimateTokensO200k(fm.raw) : 0;
              const bodyTokens = fm ? estimateTokensO200k(fm.body) : tokenReport.tokensO200k;
              return (
                <div
                  className="rounded-lg border p-2.5 space-y-1 text-[11px]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                  }}
                >
                  <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Progressive Disclosure (SKILL.md)
                  </div>
                  <div className="flex justify-between font-mono tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    <span>Startup-Metadaten</span>
                    <span>{startupTokens} / ~100 Tok</span>
                  </div>
                  <div className="flex justify-between font-mono tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    <span>Aktiviert (Body)</span>
                    <span>{bodyTokens} / 5.000 Tok</span>
                  </div>
                </div>
              );
            })()}

            {diagnostics.length === 0 ? (
              <div
                className="flex items-start gap-2.5 rounded-lg border p-3 text-xs"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-secondary)',
                }}
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--status-ok)' }} />
                <div>
                  <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Alles konform
                  </div>
                  <p className="mt-0.5 text-[11px]">
                    Keine Schema- oder Sicherheitsverstöße erkannt.
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {diagnostics.map((d) => {
                  const color =
                    d.severity === 'error' || d.severity === 'security'
                      ? 'var(--status-err)'
                      : d.severity === 'warning'
                        ? 'var(--status-warn)'
                        : 'var(--zone-a-accent-strong)';
                  return (
                    <div
                      key={d.id}
                      className="rounded-lg border p-2.5 space-y-1.5"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-hairline)',
                      }}
                    >
                      <div className="flex items-start gap-2">
                        {d.severity === 'security' ? (
                          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color }} />
                        ) : d.severity === 'info' ? (
                          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color }} />
                        ) : (
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color }} />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold leading-snug" style={{ color: 'var(--text-primary)' }}>
                            {d.message}
                          </div>
                          <div className="mt-0.5 font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            {d.ruleId} · Z.{d.line}
                          </div>
                        </div>
                      </div>
                      <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {d.detail}
                      </p>
                      {d.quickFix && (
                        <StudioTooltip
                          title={`Quick-Fix anwenden`}
                          hint={`Korrigiert ${d.ruleId} automatisch im Entwurf (per Strg+Z umkehrbar)`}
                          className="flex w-full"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              onApplyDocumentPatch(
                                d.quickFix!.apply(draftContent),
                                `Quick-Fix: ${d.quickFix!.label}`,
                              )
                            }
                            className="studio-icon-btn flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-semibold"
                            style={{
                              backgroundColor: 'var(--zone-b-tint)',
                              borderColor: 'var(--zone-b-border)',
                              color: 'var(--zone-b-accent-strong)',
                            }}
                          >
                            <Wrench className="h-3 w-3" />
                            <span>Quick-Fix: {d.quickFix.label}</span>
                          </button>
                        </StudioTooltip>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Cross-Client MCP Transpiler */}
            {transpiledMcp && (
              <div
                className="rounded-lg border p-3 space-y-2.5"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--zone-b-border)',
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-bold" style={{ color: 'var(--zone-b-accent-strong)' }}>
                    <ArrowRightLeft className="h-3.5 w-3.5" />
                    <span>MCP Cross-Client Transpiler</span>
                  </span>
                  <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    {parsedMcp?.ok ? `${parsedMcp.value.servers.length} Server` : ''}
                  </span>
                </div>

                <select
                  aria-label="MCP Ziel-Client"
                  value={mcpTarget}
                  onChange={(e) => setMcpTarget(e.target.value as McpClientTarget)}
                  className="w-full rounded-lg border px-2 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {enabledMcpTargets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>

                <pre
                  className="max-h-40 overflow-auto rounded-lg border p-2 font-mono text-[10.5px] leading-relaxed"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {transpiledMcp.code}
                </pre>

                <div className="flex items-center gap-1.5">
                  <StudioTooltip
                    title="Transpilierte MCP-Config kopieren"
                    hint={`Kopiert ${transpiledMcp.targetFilename} in die Zwischenablage`}
                    className="flex flex-1"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onCopyText(transpiledMcp.code, transpiledMcp.targetFilename);
                        setCopiedMcp(true);
                        setTimeout(() => setCopiedMcp(false), 1500);
                      }}
                      className="studio-icon-btn flex flex-1 items-center justify-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-hairline)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {copiedMcp ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      <span>{copiedMcp ? 'Kopiert' : 'Kopieren'}</span>
                    </button>
                  </StudioTooltip>
                  <StudioTooltip
                    title="Als neue Config-Datei anlegen"
                    hint={`Erstellt ${transpiledMcp.targetFilename} als eigenständigen Eintrag`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onCreateConvertedDoc(
                          transpiledMcp.targetFilename,
                          transpiledMcp.format,
                          transpiledMcp.code,
                        )
                      }
                      className="studio-icon-btn rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white"
                      style={{ backgroundColor: 'var(--zone-b-accent)' }}
                    >
                      Als Datei
                    </button>
                  </StudioTooltip>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ======================== TAB 2: TOKENS & CACHE ======================== */}
        {effectiveTab === 'tokens' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <TokenRingSvg
                  ratio={Math.min(1, tokenReport.tokensO200k / 200_000)}
                  status={tokenReport.exceeds200kCliff ? 'err' : 'ok'}
                  zone={doc?.zone ?? 'workspace'}
                  size={24}
                />
                <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                  Token-Budget &amp; Cache
                </span>
              </div>
              <span className="font-mono text-xs font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                {tokenReport.tokensO200k.toLocaleString('de-DE')} Tok
              </span>
            </div>

            <div
              className="grid grid-cols-3 gap-2 rounded-lg border py-2 text-center font-mono tabular-nums"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
              }}
            >
              <div>
                <div className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                  {(tokenReport.bytesUtf8 / 1024).toFixed(1)} KB
                </div>
                <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  UTF-8
                </div>
              </div>
              <div>
                <div className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                  {tokenReport.words}
                </div>
                <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  Wörter
                </div>
              </div>
              <div>
                <div className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                  {tokenReport.lines}
                </div>
                <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  Zeilen
                </div>
              </div>
            </div>

            <div className="divide-y rounded-lg border" style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-canvas)' }}>
              {tokenReport.models.map((m) => (
                <div key={m.modelId} className="flex items-center justify-between px-2.5 py-2 text-xs">
                  <div className="min-w-0">
                    <div className="truncate text-[11px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {m.modelName}
                    </div>
                    <div className="font-mono text-[10px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      {m.utilizationPct}% · {(m.contextLimit / 1000).toFixed(0)}K
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono tabular-nums">
                    <div className="text-[11px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {m.tokens.toLocaleString('de-DE')}
                    </div>
                    <div className="text-[10px]" style={{ color: m.over200kCliff ? 'var(--status-err)' : 'var(--text-muted)' }}>
                      ${m.estimatedInputCostUsd.toFixed(4)}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                Prompt-Caching Stabilität
              </div>
              {tokenReport.cacheIssues.length === 0 ? (
                <div
                  className="flex items-center gap-2 rounded-lg border p-2.5 text-xs"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--status-ok)' }} />
                  <span>Präfix stabil &amp; Cache-optimiert.</span>
                </div>
              ) : (
                tokenReport.cacheIssues.map((issue) => (
                  <div
                    key={issue.id}
                    className="rounded-lg border p-2.5 text-xs space-y-1"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--status-warn)',
                    }}
                  >
                    <div className="font-semibold" style={{ color: 'var(--status-warn)' }}>
                      {issue.message}
                    </div>
                    <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      {issue.suggestion}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* ======================== TAB 3: SECRET SCANNER ======================== */}
        {effectiveTab === 'secrets' && (
          <div className="space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                <ShieldAlert
                  className="h-4 w-4"
                  style={{ color: secrets.length > 0 ? 'var(--status-err)' : 'var(--status-ok)' }}
                />
                <span>Secret-Scanner</span>
              </span>
              {secrets.length > 0 && (
                <StudioTooltip
                  title="Alle Secrets schwärzen"
                  hint="Ersetzt alle erkannten API-Keys und Tokens sofort durch sichere Platzhalter"
                >
                  <button
                    type="button"
                    onClick={onRedactSecrets}
                    className="studio-icon-btn rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white"
                    style={{ backgroundColor: 'var(--status-err)' }}
                  >
                    Alle schwärzen ({secrets.length})
                  </button>
                </StudioTooltip>
              )}
            </div>

            {secrets.length === 0 ? (
              <div
                className="flex items-center gap-2 rounded-lg border p-3 text-xs"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-secondary)',
                }}
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--status-ok)' }} />
                <span>Keine offenen Schlüssel oder Zugangsdaten erkannt.</span>
              </div>
            ) : (
              <div className="space-y-2">
                {secrets.map((sec) => (
                  <div
                    key={sec.id}
                    className="rounded-lg border p-2.5 space-y-1"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--status-err)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {sec.label}
                      </span>
                      <span className="font-mono text-[10px]" style={{ color: 'var(--status-err)' }}>
                        {sec.stage === 'prefix' ? 'Präfix' : `${sec.entropy} Bit`}
                      </span>
                    </div>
                    <div className="font-mono text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      Z.{sec.line}: <code>{sec.maskedPreview}</code>
                    </div>
                    <div className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      → <strong style={{ color: 'var(--status-ok)' }}>{sec.redactionToken}</strong>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ======================== TAB 4: SNIPPETS ======================== */}
        {effectiveTab === 'snippets' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-1">
              <span className="flex items-center gap-1.5 text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                <BookMarked className="h-4 w-4" style={{ color: 'var(--zone-a-accent-strong)' }} />
                <span>Vorlagen &amp; Snippets</span>
              </span>
              <div className="flex items-center gap-0.5">
                <StudioIconButton
                  icon={<ArrowUpRight className="h-3.5 w-3.5" />}
                  label="Bibliothek öffnen"
                  hint="Vollständige Vorlagen- & Snippet-Bibliothek öffnen"
                  size="sm"
                  onClick={onOpenLibrary}
                />
                <StudioIconButton
                  icon={<Plus className="h-3.5 w-3.5" />}
                  label="Neuer Baustein"
                  hint="Eigenen wiederverwendbaren Textbaustein anlegen"
                  size="sm"
                  onClick={() => setAddingSnippet((v) => !v)}
                />
              </div>
            </div>

            {addingSnippet && (
              <div
                className="rounded-lg border p-2.5 space-y-2"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-strong)',
                }}
              >
                <input
                  type="text"
                  placeholder="Titel..."
                  value={newSnipTitle}
                  onChange={(e) => setNewSnipTitle(e.target.value)}
                  className="w-full rounded-lg border px-2 py-1 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                />
                <input
                  type="text"
                  placeholder="Kürzel (z. B. xmlsys)..."
                  value={newSnipPrefix}
                  onChange={(e) => setNewSnipPrefix(e.target.value)}
                  className="w-full rounded-lg border px-2 py-1 font-mono text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                />
                <textarea
                  rows={3}
                  placeholder="Inhalt (${1:Platzhalter}, $CURRENT_DATE)..."
                  value={newSnipBody}
                  onChange={(e) => setNewSnipBody(e.target.value)}
                  className="w-full rounded-lg border p-2 font-mono text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAddingSnippet(false)}
                    className="rounded-lg border px-2 py-1 text-[11px]"
                    style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-secondary)' }}
                  >
                    Abbrechen
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveNewSnippet}
                    className="rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white"
                    style={{ backgroundColor: 'var(--zone-a-accent)' }}
                  >
                    Speichern
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-1.5">
              {repositories.map((repo) => {
                const active = isRepoEnabled(repo);
                return (
                  <button
                    key={repo}
                    type="button"
                    onClick={() =>
                      setEnabledRepos((prev) => ({ ...prev, [repo]: !isRepoEnabled(repo) }))
                    }
                    className="rounded-md border px-2 py-0.5 text-[10px] font-medium transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--bg-surface-muted)' : 'transparent',
                      borderColor: active ? 'var(--border-strong)' : 'var(--border-hairline)',
                      color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {repo}
                  </button>
                );
              })}
            </div>

            <input
              type="text"
              value={snippetFilter}
              onChange={(e) => setSnippetFilter(e.target.value)}
              placeholder="Baustein filtern..."
              className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-primary)',
              }}
            />

            <div className="space-y-2">
              {filteredSnippets.map((snip) => (
                <div
                  key={snip.id}
                  className="rounded-lg border p-2.5 space-y-1.5"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {snip.title}
                    </span>
                    <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      {snip.prefix}
                    </span>
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    {snip.description}
                  </p>
                  <div className="flex items-center gap-1.5">
                    <StudioTooltip
                      title="In aktiven Eintrag einfügen"
                      hint="Hängt den expandierten Textbaustein an das aktuelle Dokument an"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const expanded = expandTextMateSnippet(snip.body, {
                            filenameBase: doc?.title ?? 'dokument',
                          });
                          onInsertSnippet(expanded);
                        }}
                        className="studio-icon-btn flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-hairline)',
                          color: 'var(--zone-a-accent-strong)',
                        }}
                      >
                        <Sparkles className="h-3 w-3" />
                        <span>Einfügen</span>
                      </button>
                    </StudioTooltip>
                    <StudioTooltip title="Baustein direkt kopieren" hint="Kopiert den Textbaustein in die Zwischenablage">
                      <button
                        type="button"
                        onClick={() => {
                          const expanded = expandTextMateSnippet(snip.body, {
                            filenameBase: doc?.title ?? 'dokument',
                          });
                          onCopyText(expanded, snip.title);
                        }}
                        className="studio-icon-btn flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-hairline)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <Copy className="h-3 w-3" />
                        <span>Kopieren</span>
                      </button>
                    </StudioTooltip>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ======================== TAB 5: CONVERTER & RULES ======================== */}
        {effectiveTab === 'converter' && (
          <div className="space-y-4">
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                <ArrowRightLeft className="h-4 w-4" style={{ color: 'var(--zone-a-accent-strong)' }} />
                <span>Format-Konverter (Loss-Audit)</span>
              </div>

              {!isStructuredFormat || !doc ? (
                <p
                  className="rounded-lg border p-2.5 text-[11px]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-muted)',
                  }}
                >
                  Öffne eine JSON-, JSONC-, YAML- oder TOML-Datei, um sie verlustbewusst umzuwandeln.
                </p>
              ) : (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      aria-label="Zielformat für Konvertierung"
                      value={targetFormat}
                      onChange={(e) => setTargetFormat(e.target.value as DocumentFormat)}
                      className="rounded-lg border px-2 py-1.5 text-xs"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-hairline)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <option value="json">→ JSON</option>
                      <option value="jsonc">→ JSONC</option>
                      <option value="yaml">→ YAML</option>
                      <option value="toml">→ TOML</option>
                    </select>

                    {targetFormat === 'toml' && (
                      <select
                        aria-label="TOML null-Strategie"
                        value={nullStrategy}
                        onChange={(e) => setNullStrategy(e.target.value as TomlNullStrategy)}
                        className="rounded-lg border px-2 py-1.5 text-xs"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          borderColor: 'var(--border-hairline)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <option value="comment-out">null: Kommentar</option>
                        <option value="drop">null: Entfernen</option>
                        <option value="empty-string">null: &quot;&quot;</option>
                      </select>
                    )}
                  </div>

                  {conversionResult && conversionResult.ok && (
                    <>
                      {conversionResult.value.warnings.map((w, idx) => (
                        <div
                          key={idx}
                          className="rounded-lg border p-2 text-[11px]"
                          style={{
                            backgroundColor: 'var(--bg-canvas)',
                            borderColor: 'var(--status-warn)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <div className="font-mono text-[10px] font-bold" style={{ color: 'var(--status-warn)' }}>
                            {w.code}
                          </div>
                          <div>{w.message}</div>
                        </div>
                      ))}

                      <pre
                        className="max-h-40 overflow-auto rounded-lg border p-2 font-mono text-[10.5px]"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          borderColor: 'var(--border-hairline)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        {conversionResult.value.output}
                      </pre>

                      <div className="flex gap-1.5">
                        <StudioTooltip
                          title={`Als ${targetFormat.toUpperCase()} kopieren`}
                          hint="Kopiert das konvertierte Ergebnis direkt in die Zwischenablage"
                          className="flex flex-1"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              onCopyText(
                                conversionResult.value.output,
                                `${doc.title} (${targetFormat.toUpperCase()})`,
                              )
                            }
                            className="studio-icon-btn flex-1 rounded-lg border px-2 py-1 text-[11px] font-semibold"
                            style={{
                              backgroundColor: 'var(--bg-canvas)',
                              borderColor: 'var(--border-hairline)',
                              color: 'var(--text-primary)',
                            }}
                          >
                            Kopieren
                          </button>
                        </StudioTooltip>
                        <StudioTooltip
                          title="Als neue Datei anlegen"
                          hint={`Speichert die ${targetFormat.toUpperCase()}-Ausgabe als eigenen Eintrag`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              onCreateConvertedDoc(
                                `${doc.title.replace(/\.[^.]+$/, '')}${FORMAT_META[targetFormat].extension}`,
                                targetFormat,
                                conversionResult.value.output,
                              )
                            }
                            className="studio-icon-btn rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white"
                            style={{ backgroundColor: 'var(--zone-a-accent)' }}
                          >
                            Als Kopie
                          </button>
                        </StudioTooltip>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* CopyQ Automation Rules */}
            <div className="border-t pt-3.5 space-y-2" style={{ borderColor: 'var(--border-hairline)' }}>
              <div className="flex items-center gap-1.5 text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                <Sliders className="h-3.5 w-3.5" style={{ color: 'var(--zone-a-accent-strong)' }} />
                <span>CopyQ-Regeln</span>
              </div>
              <div className="space-y-1.5">
                {clipboardRules.map((rule) => (
                  <label
                    key={rule.id}
                    className="flex cursor-pointer items-start gap-2 rounded-lg border p-2 text-xs"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={() => onToggleRule(rule.id)}
                      className="mt-0.5 accent-blue-500"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-medium" style={{ color: 'var(--text-primary)' }}>
                        {rule.name}
                      </div>
                      <div className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        {rule.matchType}: {rule.matchValue}
                      </div>
                    </div>
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
