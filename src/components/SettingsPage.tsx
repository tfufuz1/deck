/**
 * @fileoverview Dedicated Full-Canvas Studio Settings Page (`Einstellungen`).
 *
 * Allows the user to configure:
 * 1. Strict separation & toggleability of optional LLM & Coding modules vs. primary Clipboard Manager
 * 2. Active Coding-CLIs & AI Agents (default preset: Antigravity CLI & Claude Code) + Custom CLI profiles
 * 3. Clipboard Manager behavior & CopyQ automation rules
 * 4. Ergonomics (Power-User vs. Guided Mode, Theme) & Local Backup/Reset
 *
 * @module components/SettingsPage
 */

import {
  ArrowLeft,
  Check,
  Clipboard,
  Compass,
  Download,
  FolderGit2,
  FolderSync,
  HardDrive,
  Moon,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Sun,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  formatExtensionsSummary,
  normalizePathPrefix,
  parseExtensionList,
  resolveMountedPathDocuments,
} from '../core/suiteHierarchy.ts';
import type {
  ClipboardRule,
  CustomCliProfile,
  DocumentRecord,
  EditorViewMode,
  ListViewDensity,
  MountedPathConfig,
  RuleId,
  TargetAgent,
  WorkspaceSettings,
} from '../core/types.ts';
import { StudioTooltip } from './StudioPrimitives.tsx';
import type { ToolyEngine } from '../core/useToolyEngine.ts';
import type { ToolySettings } from '../core/toolyBridge.ts';
import {
  createRule,
  validateRuleDraft,
  validateSettingsDraft,
  TOOLY_LIMITS,
  type RuleDraft,
} from '../core/toolyModel.ts';

interface SettingsPageProps {
  settings: WorkspaceSettings;
  /** Anbindung an den Tooly-Motor. Fehlt die Prop oder ist nicht verfügbar, bleibt der Bereich verborgen. */
  toolyEngine?: ToolyEngine;
  onUpdateSettings: (patch: Partial<WorkspaceSettings>) => void;
  onResetSettings: () => void;
  documents: DocumentRecord[];
  clipboardRules: ClipboardRule[];
  onToggleClipboardRule: (id: RuleId) => void;
  onAddClipboardRule: (rule: Omit<ClipboardRule, 'id'>) => void;
  onImportMountedDirectory?: (files: FileList, existingMount?: MountedPathConfig) => void;
  isDark: boolean;
  onToggleTheme: () => void;
  guidedMode: boolean;
  onToggleGuidedMode: () => void;
  onExportBackup: () => void;
  onBackToClipboard: () => void;
}

interface AgentCatalogEntry {
  agent: TargetAgent;
  files: string;
  description: string;
}

const AGENT_CATALOG: AgentCatalogEntry[] = [
  {
    agent: 'Antigravity CLI',
    files: 'ANTIGRAVITY.md · .antigravity/config.json · .antigravity/mcp.json',
    description: 'Agenten-Instruktionen, Sandbox-Profil & MCP-Bridge für Antigravity-cli',
  },
  {
    agent: 'Claude Code',
    files: 'CLAUDE.md · .claude/settings.json · .mcp.json',
    description: 'Projekt-Kontext, Berechtigungs-Audit & MCP-Server für Claude Code',
  },
  {
    agent: 'Codex',
    files: 'AGENTS.md · .codex/config.toml',
    description: 'OpenAI Codex CLI TOML-Konfiguration & 32-KiB-Anweisungsbudget',
  },
  {
    agent: 'Cursor',
    files: '.cursor/rules/*.mdc · .cursor/mcp.json',
    description: 'Glob-basierte MDC-Regeln & Cursor MCP-Server-Konfiguration',
  },
  {
    agent: 'Gemini CLI',
    files: 'GEMINI.md · .gemini/settings.json',
    description: 'Gemini CLI Kontext-Regeln & JSON-Einstellungen',
  },
  {
    agent: 'Copilot',
    files: '.github/copilot-instructions.md · .vscode/mcp.json',
    description: 'GitHub Copilot & VS Code MCP-Anweisungen',
  },
  {
    agent: 'OpenCode',
    files: 'opencode.json · AGENTS.md',
    description: 'OpenCode JSON-Setup & geteilte Agenten-Instruktionen',
  },
  {
    agent: 'Aider',
    files: '.aider.conf.yml',
    description: 'YAML-Konfiguration für Aider CLI Workflows',
  },
  {
    agent: 'MCP',
    files: '.mcp.json · SKILL.md',
    description: 'Client-übergreifende MCP-Server & Agenten-Skills',
  },
];

function StudioSwitch({
  checked,
  onChange,
  label,
  tone = 'blue',
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  tone?: 'blue' | 'amber';
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors"
      style={{
        backgroundColor: checked
          ? tone === 'amber'
            ? 'var(--zone-b-accent)'
            : 'var(--zone-a-accent)'
          : 'var(--bg-canvas)',
        borderColor: checked ? 'transparent' : 'var(--border-strong)',
      }}
    >
      <span
        className="inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform"
        style={{
          transform: checked ? 'translateX(17px)' : 'translateX(2px)',
        }}
      />
    </button>
  );
}

function ToolyNumberField({
  label,
  value,
  min,
  max,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  onChange: (next: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[11px] font-semibold" style={{ color: 'var(--text-primary)' }}>
        {label}
        {unit ? <span style={{ color: 'var(--text-muted)' }}> ({unit})</span> : null}
      </span>
      <input
        type="number"
        min={min}
        max={max}
        value={Number.isFinite(value) ? value : ''}
        onChange={(e) => onChange(Number(e.target.value))}
        className="rounded-md border px-2 py-1.5 text-xs"
        style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)', color: 'var(--text-primary)' }}
      />
    </label>
  );
}

function ToolyEngineSection({ engine }: { engine: ToolyEngine }) {
  const remote = engine.settings;
  const status = engine.status;
  const [draft, setDraft] = useState<ToolySettings | null>(remote);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [ruleDraft, setRuleDraft] = useState<RuleDraft>({ name: '', pattern: '' });

  // Nach jedem Speichern oder Nachladen den Entwurf auf den gespeicherten Stand setzen.
  useEffect(() => {
    setDraft(remote);
  }, [remote]);

  const apply = async (next: ToolySettings, okText: string) => {
    const check = validateSettingsDraft(next);
    if (check) {
      setMessage({ tone: 'error', text: check });
      return false;
    }
    setBusy(true);
    const error = await engine.saveSettings(next);
    setBusy(false);
    setMessage(error ? { tone: 'error', text: error } : { tone: 'ok', text: okText });
    return error === null;
  };

  if (!remote || !draft) {
    return (
      <section className="space-y-3">
        <h2 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-primary)' }}>
          Zwischenablage-Motor (Tooly)
        </h2>
        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
          {engine.loadError ? `Motor nicht erreichbar: ${engine.loadError}` : 'Motor wird geladen …'}
        </p>
      </section>
    );
  }

  const watchingLabel = status?.watching
    ? 'aktiv'
    : remote.watchingEnabled
      ? 'Fehler'
      : 'pausiert';
  const shortcutLabel = status?.shortcutBound
    ? `aktiv${status.shortcutTriggerDescription ? ` (${status.shortcutTriggerDescription})` : ''}`
    : 'inaktiv';

  const toggleWatching = (next: boolean) => {
    void apply({ ...remote, watchingEnabled: next }, next ? 'Überwachung aktiv.' : 'Überwachung pausiert.');
  };

  const toggleRule = (id: string, enabled: boolean) => {
    const rules = remote.rules.map((r) => (r.id === id ? { ...r, enabled } : r));
    void apply({ ...remote, rules }, 'Regel aktualisiert.');
  };

  const removeRule = (id: string) => {
    const rules = remote.rules.filter((r) => r.id !== id);
    void apply({ ...remote, rules }, 'Regel entfernt.');
  };

  const addRule = async () => {
    const check = validateRuleDraft(ruleDraft);
    if (check) {
      setMessage({ tone: 'error', text: check });
      return;
    }
    const rule = createRule(ruleDraft, remote.rules);
    const ok = await apply({ ...remote, rules: [...remote.rules, rule] }, `Regel „${rule.name}“ hinzugefügt.`);
    if (ok) setRuleDraft({ name: '', pattern: '' });
  };

  const fieldStyle = { backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' };

  return (
    <section className="space-y-4" data-testid="tooly-panel">
      <div className="flex items-center gap-2 border-b pb-2" style={{ borderColor: 'var(--border-hairline)' }}>
        <Clipboard className="h-4 w-4" style={{ color: 'var(--zone-a-accent-strong)' }} />
        <h2 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-primary)' }}>
          Zwischenablage-Motor (Tooly)
        </h2>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-lg border px-3.5 py-2.5" style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}>
          <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>Überwachung</div>
          <div className="text-[11px]" style={{ color: status?.lastError ? 'var(--status-warn)' : 'var(--text-muted)' }}>
            {watchingLabel}
            {status?.lastError ? ` – ${status.lastError}` : status?.backend ? ` · ${status.backend}` : ''}
          </div>
        </div>
        <div className="rounded-lg border px-3.5 py-2.5" style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}>
          <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>Globaler Kurzbefehl</div>
          <div className="text-[11px]" style={{ color: status?.shortcutError ? 'var(--status-warn)' : 'var(--text-muted)' }}>
            {shortcutLabel}
            {status?.shortcutError ? ` – ${status.shortcutError}` : ''}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5" style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}>
        <div>
          <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>Überwachung aktiv</div>
          <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Kopierte Texte landen im Verlauf, solange die Überwachung läuft.</div>
        </div>
        <StudioSwitch checked={remote.watchingEnabled} onChange={toggleWatching} label="Überwachung aktiv" />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <ToolyNumberField label="Abfrageintervall" unit="ms" value={draft.pollIntervalMs} min={TOOLY_LIMITS.pollIntervalMs.min} max={TOOLY_LIMITS.pollIntervalMs.max}
          onChange={(v) => setDraft({ ...draft, pollIntervalMs: v })} />
        <ToolyNumberField label="Verlaufsgröße" unit="Einträge" value={draft.maxEntries} min={TOOLY_LIMITS.maxEntries.min} max={TOOLY_LIMITS.maxEntries.max}
          onChange={(v) => setDraft({ ...draft, maxEntries: v })} />
        <ToolyNumberField label="Max. Eintragsgröße" unit="KB" value={Math.round(draft.maxEntryBytes / 1024)} min={1} max={TOOLY_LIMITS.maxEntryBytes.max / 1024}
          onChange={(v) => setDraft({ ...draft, maxEntryBytes: Math.round(v * 1024) })} />
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-semibold" style={{ color: 'var(--text-primary)' }}>Kurzbefehl</span>
          <input
            type="text"
            value={draft.shortcutTrigger}
            onChange={(e) => setDraft({ ...draft, shortcutTrigger: e.target.value })}
            placeholder="CTRL+ALT+V"
            className="rounded-md border px-2 py-1.5 text-xs"
            style={{ ...fieldStyle, color: 'var(--text-primary)' }}
          />
        </label>
      </div>

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => setDraft(remote)}
          className="rounded-md border px-3 py-1.5 text-xs"
          style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-muted)' }}
        >
          Zurücksetzen
        </button>
        <button
          type="button"
          data-testid="tooly-save"
          disabled={busy}
          onClick={() => void apply(draft, 'Einstellungen gespeichert.')}
          className="rounded-md px-3 py-1.5 text-xs font-semibold"
          style={{ backgroundColor: 'var(--zone-a-accent)', color: 'var(--text-on-accent, #fff)' }}
        >
          Einstellungen speichern
        </button>
      </div>

      {message && (
        <p className="text-[11px]" role="status" style={{ color: message.tone === 'error' ? 'var(--status-err)' : 'var(--status-ok)' }}>
          {message.text}
        </p>
      )}

      <div className="space-y-2">
        <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>Ausschlussregeln (Regulärer Ausdruck)</div>
        {remote.rules.length === 0 && (
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Keine benutzerdefinierten Regeln.</p>
        )}
        {remote.rules.map((rule) => (
          <div key={rule.id} className="flex items-center gap-3 rounded-lg border px-3 py-2" style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>{rule.name}</div>
              <div className="truncate font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>{rule.pattern}</div>
            </div>
            <StudioSwitch checked={rule.enabled} onChange={(v) => toggleRule(rule.id, v)} label={`Regel ${rule.name} aktiv`} />
            <button type="button" onClick={() => removeRule(rule.id)} className="rounded-md border px-2 py-1 text-[11px]" style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-muted)' }}>
              Entfernen
            </button>
          </div>
        ))}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_2fr_auto]">
          <input
            data-testid="tooly-rule-name"
            type="text"
            placeholder="Name, z. B. API-Token"
            value={ruleDraft.name}
            onChange={(e) => setRuleDraft({ ...ruleDraft, name: e.target.value })}
            className="rounded-md border px-2 py-1.5 text-xs"
            style={{ ...fieldStyle, color: 'var(--text-primary)' }}
          />
          <input
            data-testid="tooly-rule-pattern"
            type="text"
            placeholder="Muster, z. B. ^sk-[A-Za-z0-9]{20,}$"
            value={ruleDraft.pattern}
            onChange={(e) => setRuleDraft({ ...ruleDraft, pattern: e.target.value })}
            className="rounded-md border px-2 py-1.5 font-mono text-xs"
            style={{ ...fieldStyle, color: 'var(--text-primary)' }}
          />
          <button
            type="button"
            data-testid="tooly-rule-add"
            disabled={busy}
            onClick={() => void addRule()}
            className="rounded-md border px-3 py-1.5 text-xs"
            style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-primary)' }}
          >
            Regel hinzufügen
          </button>
        </div>
        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
          Passwortmanager-Einträge (Hinweis <code>x-kde-passwordManagerHint</code>) werden immer ausgeschlossen und können nicht abgeschaltet werden.
        </p>
      </div>
    </section>
  );
}


export function SettingsPage({
  settings,
  toolyEngine,
  onUpdateSettings,
  onResetSettings,
  documents,
  clipboardRules,
  onToggleClipboardRule,
  onAddClipboardRule,
  onImportMountedDirectory,
  isDark,
  onToggleTheme,
  guidedMode,
  onToggleGuidedMode,
  onExportBackup,
  onBackToClipboard,
}: SettingsPageProps) {
  const [customCliName, setCustomCliName] = useState('');
  const [customCliPattern, setCustomCliPattern] = useState('');

  const [newRuleName, setNewRuleName] = useState('');
  const [newRulePattern, setNewRulePattern] = useState('');
  const [newRuleMatchType, setNewRuleMatchType] = useState<ClipboardRule['matchType']>('regex');
  const [newRuleAction, setNewRuleAction] = useState<ClipboardRule['action']>('add-tag');
  const [newRuleTarget, setNewRuleTarget] = useState('wichtig');

  // Mounted Path creator state
  const [newMountLabel, setNewMountLabel] = useState('');
  const [newMountPath, setNewMountPath] = useState('');
  const [newMountExtensions, setNewMountExtensions] = useState('.md');
  const [newMountRecursive, setNewMountRecursive] = useState(true);
  const [newMountShowBottom, setNewMountShowBottom] = useState(true);
  const [syncTargetMount, setSyncTargetMount] = useState<MountedPathConfig | undefined>(undefined);
  const settingsDirInputRef = useRef<HTMLInputElement | null>(null);

  const govDocs = documents.filter((d) => d.zone === 'governance');
  const workspaceDocs = documents.filter((d) => d.zone === 'workspace');
  const mountedPaths = settings.mountedPaths ?? [];

  const handleAddMountedPath = () => {
    const cleanPath = normalizePathPrefix(newMountPath);
    if (!cleanPath) return;
    const label = newMountLabel.trim() || cleanPath.split('/').pop() || 'Eingebundener Ordner';
    const next: MountedPathConfig = {
      id: `mount-${Date.now()}`,
      label,
      path: cleanPath,
      extensions: parseExtensionList(newMountExtensions),
      recursive: newMountRecursive,
      showInClipboardBottom: newMountShowBottom,
      showInDocuments: true,
      enabled: true,
    };
    onUpdateSettings({
      mountedPaths: [...mountedPaths, next],
    });
    setNewMountLabel('');
    setNewMountPath('');
    setNewMountExtensions('.md');
  };

  const handleUpdateMountedPath = (id: string, patch: Partial<MountedPathConfig>) => {
    onUpdateSettings({
      mountedPaths: mountedPaths.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    });
  };

  const handleDeleteMountedPath = (id: string) => {
    onUpdateSettings({
      mountedPaths: mountedPaths.filter((m) => m.id !== id),
    });
  };

  const toggleAgent = (agent: TargetAgent) => {
    const exists = settings.enabledAgents.includes(agent);
    const next = exists
      ? settings.enabledAgents.filter((a) => a !== agent)
      : [...settings.enabledAgents, agent];
    onUpdateSettings({ enabledAgents: next, showAllAgentConfigs: false });
  };

  const applyPreset = (preset: 'antigravity-claude' | 'clipboard-only' | 'all-agents') => {
    if (preset === 'antigravity-claude') {
      onUpdateSettings({
        enableLlmCodingModule: true,
        enableTokenBudget: true,
        enableXmlPromptTools: true,
        enablePromptPacker: true,
        enableSecretScanner: true,
        enabledAgents: ['Antigravity CLI', 'Claude Code'],
        showAllAgentConfigs: false,
      });
    } else if (preset === 'clipboard-only') {
      onUpdateSettings({
        enableLlmCodingModule: false,
        enableTokenBudget: false,
        enableXmlPromptTools: false,
        enablePromptPacker: false,
        enableSecretScanner: true,
      });
    } else {
      onUpdateSettings({
        enableLlmCodingModule: true,
        enableTokenBudget: true,
        enableXmlPromptTools: true,
        enablePromptPacker: true,
        enableSecretScanner: true,
        enabledAgents: AGENT_CATALOG.map((c) => c.agent),
        showAllAgentConfigs: false,
      });
    }
  };

  const handleAddCustomCli = () => {
    const name = customCliName.trim();
    const pattern = customCliPattern.trim();
    if (!name || !pattern) return;
    const nextProfile: CustomCliProfile = {
      id: `cli-${Date.now()}`,
      name,
      configPattern: pattern,
    };
    onUpdateSettings({
      customCliProfiles: [...settings.customCliProfiles, nextProfile],
    });
    setCustomCliName('');
    setCustomCliPattern('');
  };

  const handleRemoveCustomCli = (id: string) => {
    onUpdateSettings({
      customCliProfiles: settings.customCliProfiles.filter((p) => p.id !== id),
    });
  };

  const handleCreateRule = () => {
    if (!newRuleName.trim() || !newRulePattern.trim()) return;
    onAddClipboardRule({
      name: newRuleName.trim(),
      enabled: true,
      matchType: newRuleMatchType,
      matchValue: newRulePattern.trim(),
      action: newRuleAction,
      actionTarget: newRuleTarget.trim() || 'auto',
    });
    setNewRuleName('');
    setNewRulePattern('');
  };

  const isAntigravityClaudePreset =
    settings.enableLlmCodingModule &&
    !settings.showAllAgentConfigs &&
    settings.enabledAgents.length === 2 &&
    settings.enabledAgents.includes('Antigravity CLI') &&
    settings.enabledAgents.includes('Claude Code');

  return (
    <main
      aria-label="Einstellungen und Modul-Konfiguration"
      className="studio-panel relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden"
    >
      {/* Top Sticky Settings Header */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 border-b px-6 py-3.5"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-hairline)',
        }}
      >
        <div className="flex items-center gap-3">
          <StudioTooltip title="Zurück zur Zwischenablage" shortcut="Strg+,">
            <button
              type="button"
              onClick={onBackToClipboard}
              className="studio-icon-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-primary)',
              }}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Zurück zur Zwischenablage</span>
            </button>
          </StudioTooltip>
          <div>
            <h1 className="text-sm font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              Einstellungen &amp; Module
            </h1>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Zwischenablage als Hauptfunktion konfigurieren · LLM- &amp; Coding-CLIs gezielt ein- oder ausblenden
            </p>
          </div>
        </div>

        {/* Fast 1-Click Workflow Presets */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
            Schnellprofil:
          </span>
          <StudioTooltip
            title="Profil: Antigravity-cli & Claude-Code"
            hint="Aktiviert LLM-Studio gezielt für Antigravity CLI und Claude Code"
          >
            <button
              type="button"
              onClick={() => applyPreset('antigravity-claude')}
              className="rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors"
              style={{
                backgroundColor: isAntigravityClaudePreset ? 'var(--zone-b-accent)' : 'var(--bg-canvas)',
                borderColor: isAntigravityClaudePreset ? 'transparent' : 'var(--border-hairline)',
                color: isAntigravityClaudePreset ? '#ffffff' : 'var(--text-secondary)',
              }}
            >
              Antigravity-cli &amp; Claude-Code
            </button>
          </StudioTooltip>
          <StudioTooltip
            title="Profil: Nur Zwischenablage"
            hint="Blendet alle LLM- & Coding-Module für maximale Ruhe aus"
          >
            <button
              type="button"
              onClick={() => applyPreset('clipboard-only')}
              className="rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors"
              style={{
                backgroundColor: !settings.enableLlmCodingModule
                  ? 'var(--zone-a-accent)'
                  : 'var(--bg-canvas)',
                borderColor: !settings.enableLlmCodingModule ? 'transparent' : 'var(--border-hairline)',
                color: !settings.enableLlmCodingModule ? '#ffffff' : 'var(--text-secondary)',
              }}
            >
              Nur Zwischenablage
            </button>
          </StudioTooltip>
          <StudioTooltip
            title="Profil: Alle Agenten"
            hint="Aktiviert sämtliche 9 Coding-CLI-Profile gleichzeitig"
          >
            <button
              type="button"
              onClick={() => applyPreset('all-agents')}
              className="rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-secondary)',
              }}
            >
              Alle Agenten
            </button>
          </StudioTooltip>
        </div>
      </div>

      {/* Scrollable Settings Body */}
      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-5xl space-y-8">
          {/* Hidden directory input for linking local folders directly from Settings */}
          <input
            ref={settingsDirInputRef}
            type="file"
            multiple
            webkitdirectory=""
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0 && onImportMountedDirectory) {
                onImportMountedDirectory(e.target.files, syncTargetMount);
              }
              e.target.value = '';
              setSyncTargetMount(undefined);
            }}
          />

          {/* SECTION 1: Integrated Mounted Paths & File-Extension Filters */}
          <section id="settings-mounted-paths" className="space-y-4">
            <div
              className="flex flex-wrap items-center justify-between gap-2 border-b pb-2"
              style={{ borderColor: 'var(--border-hairline)' }}
            >
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4" style={{ color: 'var(--zone-a-accent-strong)' }} />
                <h2
                  className="text-xs font-bold uppercase tracking-wider"
                  style={{ color: 'var(--text-primary)' }}
                >
                  1. Eingebundene Pfade &amp; Datei-Filter (z. B. *.md)
                </h2>
              </div>
              {onImportMountedDirectory && (
                <StudioTooltip
                  title="Lokalen Ordner vom Computer einbinden"
                  hint="Liest Dateien aus einem lokalen Ordner direkt ein und erstellt automatisch einen eingebundenen Pfad"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSyncTargetMount(undefined);
                      settingsDirInputRef.current?.click();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors hover:bg-[var(--bg-surface-muted)]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--zone-a-accent-strong)',
                    }}
                  >
                    <FolderSync className="h-3.5 w-3.5" />
                    <span>Lokalen Ordner wählen</span>
                  </button>
                </StudioTooltip>
              )}
            </div>

            {/* Master Switch: Show Mounted Paths at Bottom of Zwischenablage */}
            <div
              className="flex items-center justify-between gap-4 rounded-lg border px-4 py-3"
              style={{
                backgroundColor: settings.showMountedPathsInClipboard
                  ? 'var(--zone-a-tint)'
                  : 'var(--bg-canvas)',
                borderColor: settings.showMountedPathsInClipboard
                  ? 'var(--zone-a-accent)'
                  : 'var(--border-hairline)',
              }}
            >
              <div>
                <div
                  className="flex items-center gap-2 text-xs font-bold"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <FolderGit2 className="h-3.5 w-3.5" style={{ color: 'var(--zone-a-accent-strong)' }} />
                  <span>Eingebundene Pfade unten in der Zwischenablage anzeigen</span>
                </div>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  Blendet die unten konfigurierten Ordner (z. B. alle Markdown-Dateien <code>*.md</code> aus einem Ordner) als eigenen, aufklappbaren Bereich unten in der linken Zwischenablage-Leiste ein.
                </p>
              </div>
              <StudioSwitch
                checked={settings.showMountedPathsInClipboard}
                onChange={(v) => onUpdateSettings({ showMountedPathsInClipboard: v })}
                label="Eingebundene Pfade unten in der Zwischenablage anzeigen"
              />
            </div>

            {/* Configured Mounted Paths List */}
            <div className="space-y-2">
              {mountedPaths.map((mount) => {
                const matchedCount = resolveMountedPathDocuments(mount, workspaceDocs).length;
                return (
                  <div
                    key={mount.id}
                    className="rounded-lg border p-3.5 space-y-2.5"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: mount.enabled ? 'var(--border-strong)' : 'var(--border-hairline)',
                      opacity: mount.enabled ? 1 : 0.65,
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                            {mount.label}
                          </span>
                          <span
                            className="font-mono text-[10.5px] tabular-nums"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            · {formatExtensionsSummary(mount.extensions)} · {matchedCount}{' '}
                            {matchedCount === 1 ? 'Datei' : 'Dateien'}
                          </span>
                        </div>
                        <div
                          className="mt-0.5 truncate font-mono text-[11px]"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {mount.path}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {onImportMountedDirectory && (
                          <StudioTooltip title="Lokale Dateien in diesen Pfad laden">
                            <button
                              type="button"
                              onClick={() => {
                                setSyncTargetMount(mount);
                                settingsDirInputRef.current?.click();
                              }}
                              aria-label={`Dateien für ${mount.label} einlesen`}
                              className="inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
                              style={{
                                borderColor: 'var(--border-hairline)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              <FolderSync className="h-3 w-3" />
                              <span>Ordner laden</span>
                            </button>
                          </StudioTooltip>
                        )}
                        <StudioSwitch
                          checked={mount.enabled}
                          onChange={(v) => handleUpdateMountedPath(mount.id, { enabled: v })}
                          label={`${mount.label} aktivieren`}
                        />
                        <button
                          type="button"
                          onClick={() => handleDeleteMountedPath(mount.id)}
                          aria-label={`${mount.label} entfernen`}
                          className="rounded p-1 hover:opacity-80"
                          style={{ color: 'var(--status-err)' }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Inline Quick Controls per Mounted Path */}
                    <div
                      className="flex flex-wrap items-center justify-between gap-3 border-t pt-2.5 text-[11px]"
                      style={{ borderColor: 'var(--border-hairline)' }}
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span style={{ color: 'var(--text-muted)' }}>Datei-Filter:</span>
                        {(
                          [
                            ['.md', 'Nur .md'],
                            ['.md, .txt', '.md & .txt'],
                            ['.md, .jsonc, .yaml, .toml', 'Docs & Config'],
                            ['*', 'Alle Dateien'],
                          ] as const
                        ).map(([rawExt, label]) => {
                          const targetList = parseExtensionList(rawExt);
                          const active =
                            targetList.join(',') === mount.extensions.join(',');
                          return (
                            <button
                              key={rawExt}
                              type="button"
                              onClick={() =>
                                handleUpdateMountedPath(mount.id, {
                                  extensions: targetList,
                                })
                              }
                              className="rounded border px-2 py-0.5 font-mono text-[10.5px] transition-colors"
                              style={{
                                backgroundColor: active ? 'var(--zone-a-tint)' : 'var(--bg-surface)',
                                borderColor: active
                                  ? 'var(--zone-a-accent)'
                                  : 'var(--border-hairline)',
                                color: active
                                  ? 'var(--zone-a-accent-strong)'
                                  : 'var(--text-secondary)',
                              }}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-center gap-4">
                        <label
                          className="flex cursor-pointer items-center gap-1.5"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          <input
                            type="checkbox"
                            checked={mount.showInClipboardBottom}
                            onChange={(e) =>
                              handleUpdateMountedPath(mount.id, {
                                showInClipboardBottom: e.target.checked,
                              })
                            }
                            className="accent-[var(--zone-a-accent)]"
                          />
                          <span>Unten in Zwischenablage</span>
                        </label>
                        <label
                          className="flex cursor-pointer items-center gap-1.5"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          <input
                            type="checkbox"
                            checked={mount.showInDocuments}
                            onChange={(e) =>
                              handleUpdateMountedPath(mount.id, {
                                showInDocuments: e.target.checked,
                              })
                            }
                            className="accent-[var(--zone-a-accent)]"
                          />
                          <span>In Dokumente</span>
                        </label>
                        <label
                          className="flex cursor-pointer items-center gap-1.5"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          <input
                            type="checkbox"
                            checked={mount.recursive}
                            onChange={(e) =>
                              handleUpdateMountedPath(mount.id, {
                                recursive: e.target.checked,
                              })
                            }
                            className="accent-[var(--zone-a-accent)]"
                          />
                          <span>Unterordner</span>
                        </label>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Add New Mounted Path Form */}
            <div
              className="rounded-lg border p-3.5 space-y-3"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
              }}
            >
              <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                Neuen Pfad einbinden (z. B. alle Markdown-Dateien aus einem Ordner)
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  value={newMountLabel}
                  onChange={(e) => setNewMountLabel(e.target.value)}
                  placeholder="Bezeichnung (z. B. Projekt-Notizen)"
                  aria-label="Bezeichnung des eingebundenen Pfads"
                  className="rounded-md border px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                />
                <input
                  type="text"
                  value={newMountPath}
                  onChange={(e) => setNewMountPath(e.target.value)}
                  placeholder="Ordnerpfad (z. B. ~/Dokumente/Markdown)"
                  aria-label="Ordnerpfad"
                  className="rounded-md border px-2.5 py-1.5 font-mono text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                />
                <input
                  type="text"
                  value={newMountExtensions}
                  onChange={(e) => setNewMountExtensions(e.target.value)}
                  placeholder="Filter (z. B. .md, .txt oder *)"
                  aria-label="Dateiendungen filtern"
                  className="rounded-md border px-2.5 py-1.5 font-mono text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-4 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={newMountShowBottom}
                      onChange={(e) => setNewMountShowBottom(e.target.checked)}
                      className="accent-[var(--zone-a-accent)]"
                    />
                    <span>Unten in Zwischenablage anzeigen</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={newMountRecursive}
                      onChange={(e) => setNewMountRecursive(e.target.checked)}
                      className="accent-[var(--zone-a-accent)]"
                    />
                    <span>Unterordner rekursiv einschließen</span>
                  </label>
                </div>

                <button
                  type="button"
                  onClick={handleAddMountedPath}
                  disabled={!newMountPath.trim()}
                  className="inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                  style={{ backgroundColor: 'var(--zone-a-accent)' }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Pfad einbinden</span>
                </button>
              </div>
            </div>
          </section>

          {/* SECTION 2: Separation of Clipboard vs. LLM & Coding Modules */}
          <section className="space-y-4">
            <div className="flex items-center gap-2 border-b pb-2" style={{ borderColor: 'var(--border-hairline)' }}>
              <Sliders className="h-4 w-4" style={{ color: 'var(--zone-a-accent-strong)' }} />
              <h2 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-primary)' }}>
                2. Module &amp; Funktions-Trennung
              </h2>
            </div>

            {/* Master Separation Switch */}
            <div
              className="flex items-center justify-between gap-4 rounded-lg border px-4 py-3"
              style={{
                backgroundColor: settings.enableLlmCodingModule
                  ? 'var(--zone-b-tint)'
                  : 'var(--bg-canvas)',
                borderColor: settings.enableLlmCodingModule
                  ? 'var(--zone-b-border)'
                  : 'var(--border-hairline)',
              }}
            >
              <div>
                <div className="flex items-center gap-2 text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                  <Terminal className="h-3.5 w-3.5" style={{ color: 'var(--zone-b-accent-strong)' }} />
                  <span>LLM &amp; Coding-Studio separat anzeigen</span>
                </div>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  Aktiviert den getrennten Tab „LLM &amp; Coding“ in der linken Leiste für Agenten-Konfigurationen, MCP-Transpiler und Governance-Audit. Deaktivieren für einen reinen Zwischenablage-Manager.
                </p>
              </div>
              <StudioSwitch
                checked={settings.enableLlmCodingModule}
                onChange={(v) => onUpdateSettings({ enableLlmCodingModule: v })}
                label="LLM & Coding-Studio aktivieren"
                tone="amber"
              />
            </div>

            {/* Granular Feature Toggles */}
            <div
              className="grid grid-cols-1 divide-y border-t border-b sm:grid-cols-2 sm:divide-y-0"
              style={{ borderColor: 'var(--border-hairline)' }}
            >
              {[
                {
                  key: 'enableTokenBudget' as const,
                  title: 'Token- & Kosten-Anzeige',
                  desc: 'Zeigt Live-Token-Zähler, Kontext-Auslastung und Modellkosten an.',
                },
                {
                  key: 'enableXmlPromptTools' as const,
                  title: 'XML-Prompt-Tags & Farb-Differenzierung',
                  desc: 'OKLCH-Farbpaletten, Tag-Schnellaktionen und XML-Filter für Prompts.',
                },
                {
                  key: 'enablePromptPacker' as const,
                  title: 'Prompt-Packer (Repomix)',
                  desc: 'Bündelt mehrere Clips & Dateien als strukturiertes LLM-Paket.',
                },
                {
                  key: 'enableSecretScanner' as const,
                  title: 'Automatischer Secret-Scanner',
                  desc: 'Erkennt API-Keys, Tokens & Entropie-Secrets in Clips vor dem Kopieren.',
                },
                {
                  key: 'schreibschutzEnabled' as const,
                  title: 'Schreibschutz-Gate für Agenten-Configs',
                  desc: 'Zeigt vor sicherheitsrelevanten Änderungen immer einen Myers-Diff.',
                },
              ].map((item, idx, arr) => {
                const isLastOdd = idx === arr.length - 1 && arr.length % 2 === 1;
                return (
                <div
                  key={item.key}
                  className={`flex items-center justify-between gap-4 px-3 py-3 ${
                    isLastOdd
                      ? 'sm:col-span-2'
                      : 'border-b sm:odd:border-r'
                  }`}
                  style={{ borderColor: 'var(--border-hairline)' }}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {item.title}
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {item.desc}
                    </div>
                  </div>
                  <StudioSwitch
                    checked={settings[item.key]}
                    onChange={(v) => onUpdateSettings({ [item.key]: v })}
                    label={item.title}
                  />
                </div>
                );
              })}
            </div>
          </section>

          {/* SECTION 2: Active Coding CLIs & AI Agents */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2" style={{ borderColor: 'var(--border-hairline)' }}>
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4" style={{ color: 'var(--zone-b-accent-strong)' }} />
                <h2 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-primary)' }}>
                  3. Aktive Coding-CLIs &amp; KI-Agenten
                </h2>
              </div>
              <div className="flex items-center gap-3 text-xs">
                <span className="font-mono text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  {settings.enabledAgents.length} von {AGENT_CATALOG.length} aktiv
                </span>
                <label className="flex cursor-pointer items-center gap-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  <span>Alle Configs anzeigen</span>
                  <StudioSwitch
                    checked={settings.showAllAgentConfigs}
                    onChange={(v) => onUpdateSettings({ showAllAgentConfigs: v })}
                    label="Alle Agenten-Configs anzeigen"
                    tone="amber"
                  />
                </label>
              </div>
            </div>

            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Wähle gezielt die CLIs, die du verwendest (z. B. nur <strong>Antigravity CLI</strong> und{' '}
              <strong>Claude Code</strong>). Nicht genutzte Config-Dateien, Vorlagen und MCP-Exportziele werden im Bereich „LLM &amp; Coding“ sauber ausgeblendet.
            </p>

            {/* Interactive CLI Selection Grid */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {AGENT_CATALOG.map((entry) => {
                const isActive = settings.enabledAgents.includes(entry.agent);
                const docCount = govDocs.filter((d) => d.targetAgents.includes(entry.agent)).length;

                return (
                  <button
                    key={entry.agent}
                    type="button"
                    onClick={() => toggleAgent(entry.agent)}
                    aria-pressed={isActive}
                    className="flex flex-col justify-between rounded-lg border p-3 text-left transition-colors"
                    style={{
                      backgroundColor: isActive ? 'var(--zone-b-tint)' : 'var(--bg-canvas)',
                      borderColor: isActive ? 'var(--zone-b-border)' : 'var(--border-hairline)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className="text-xs font-bold"
                            style={{
                              color: isActive ? 'var(--zone-b-accent-strong)' : 'var(--text-primary)',
                            }}
                          >
                            {entry.agent}
                          </span>
                          <span
                            className="font-mono text-[10px] tabular-nums"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            · {docCount} Datei{docCount === 1 ? '' : 'en'}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                          {entry.description}
                        </p>
                      </div>
                      <span
                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded border"
                        style={{
                          backgroundColor: isActive ? 'var(--zone-b-accent)' : 'transparent',
                          borderColor: isActive ? 'transparent' : 'var(--border-strong)',
                          color: '#ffffff',
                        }}
                      >
                        {isActive && <Check className="h-3.5 w-3.5" />}
                      </span>
                    </div>
                    <div
                      className="mt-2 truncate font-mono text-[10px]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {entry.files}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Custom CLI Profiles */}
            <div
              className="rounded-lg border p-3.5 space-y-3"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
              }}
            >
              <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                Eigene CLI-Profile definieren
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={customCliName}
                  onChange={(e) => setCustomCliName(e.target.value)}
                  placeholder="CLI-Name (z. B. Kiro CLI)"
                  className="min-w-[160px] flex-1 rounded-md border px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                />
                <input
                  type="text"
                  value={customCliPattern}
                  onChange={(e) => setCustomCliPattern(e.target.value)}
                  placeholder="Dateimuster (z. B. .kiro/config.json)"
                  className="min-w-[200px] flex-1 rounded-md border px-2.5 py-1.5 font-mono text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                />
                <button
                  type="button"
                  onClick={handleAddCustomCli}
                  disabled={!customCliName.trim() || !customCliPattern.trim()}
                  className="inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                  style={{ backgroundColor: 'var(--zone-b-accent)' }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Profil hinzufügen</span>
                </button>
              </div>

              {settings.customCliProfiles.length > 0 && (
                <div className="divide-y border-t pt-1" style={{ borderColor: 'var(--border-hairline)' }}>
                  {settings.customCliProfiles.map((prof) => (
                    <div key={prof.id} className="flex items-center justify-between py-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {prof.name}
                        </span>
                        <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {prof.configPattern}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveCustomCli(prof.id)}
                        aria-label={`${prof.name} entfernen`}
                        className="rounded p-1 hover:opacity-80"
                        style={{ color: 'var(--status-err)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {toolyEngine?.available ? <ToolyEngineSection engine={toolyEngine} /> : null}

          {/* SECTION 3: Clipboard Behavior & CopyQ Rules */}
          <section className="space-y-4">
            <div className="flex items-center gap-2 border-b pb-2" style={{ borderColor: 'var(--border-hairline)' }}>
              <Clipboard className="h-4 w-4" style={{ color: 'var(--zone-a-accent-strong)' }} />
              <h2 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-primary)' }}>
                4. Zwischenablage &amp; Automationsregeln (CopyQ)
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div
                className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}
              >
                <div>
                  <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Auto-Format-Erkennung
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Erkennt JSON, YAML, TOML, XML &amp; Markdown beim Erfassen automatisch.
                  </div>
                </div>
                <StudioSwitch
                  checked={settings.autoDetectFormat}
                  onChange={(v) => onUpdateSettings({ autoDetectFormat: v })}
                  label="Auto-Format-Erkennung"
                />
              </div>

              <div
                className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}
              >
                <div>
                  <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Secrets beim Einfügen schwärzen
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Maskiert API-Keys automatisch bei jedem neuen Zwischenablage-Eintrag.
                  </div>
                </div>
                <StudioSwitch
                  checked={settings.autoRedactOnPaste}
                  onChange={(v) => onUpdateSettings({ autoRedactOnPaste: v })}
                  label="Secrets beim Einfügen schwärzen"
                />
              </div>

              <div
                className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}
              >
                <label htmlFor="pref-view-mode" className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Standard-Editoransicht
                </label>
                <select
                  id="pref-view-mode"
                  value={settings.defaultViewMode}
                  onChange={(e) =>
                    onUpdateSettings({ defaultViewMode: e.target.value as EditorViewMode })
                  }
                  className="rounded-md border px-2 py-1 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <option value="live-preview">Vorschau</option>
                  <option value="split">Geteilt (Code + Vorschau)</option>
                  <option value="source">Quelltext</option>
                  <option value="reading">Lesemodus</option>
                </select>
              </div>

              <div
                className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}
              >
                <label htmlFor="pref-density" className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Standard-Listendichte
                </label>
                <select
                  id="pref-density"
                  value={settings.defaultDensity}
                  onChange={(e) =>
                    onUpdateSettings({ defaultDensity: e.target.value as ListViewDensity })
                  }
                  className="rounded-md border px-2 py-1 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <option value="compact">Kompakt</option>
                  <option value="detail">Ausgewogen</option>
                  <option value="cards">Karten</option>
                </select>
              </div>
            </div>

            {/* Active CopyQ Rules */}
            <div
              className="rounded-lg border p-3.5 space-y-3"
              style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}
            >
              <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                Aktive Zwischenablage-Regeln ({clipboardRules.filter((r) => r.enabled).length}/{clipboardRules.length})
              </div>
              <div className="divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
                {clipboardRules.map((rule) => (
                  <div key={rule.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <div className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                        {rule.name}
                      </div>
                      <div className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        {rule.matchType}: {rule.matchValue} → {rule.action} ({rule.actionTarget})
                      </div>
                    </div>
                    <StudioSwitch
                      checked={rule.enabled}
                      onChange={() => onToggleClipboardRule(rule.id)}
                      label={rule.name}
                    />
                  </div>
                ))}
              </div>

              {/* Add custom CopyQ rule */}
              <div
                className="flex flex-wrap items-center gap-2 border-t pt-3"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                <input
                  type="text"
                  value={newRuleName}
                  onChange={(e) => setNewRuleName(e.target.value)}
                  placeholder="Neue Regel (z. B. SQL-Snippets taggen)"
                  className="min-w-[160px] flex-1 rounded-md border px-2 py-1 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                />
                <select
                  value={newRuleMatchType}
                  onChange={(e) => setNewRuleMatchType(e.target.value as ClipboardRule['matchType'])}
                  className="rounded-md border px-2 py-1 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <option value="regex">Regex</option>
                  <option value="format">Format</option>
                  <option value="source-app">Quelle</option>
                </select>
                <input
                  type="text"
                  value={newRulePattern}
                  onChange={(e) => setNewRulePattern(e.target.value)}
                  placeholder="Muster (z. B. SELECT )"
                  className="w-36 rounded-md border px-2 py-1 font-mono text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                />
                <select
                  value={newRuleAction}
                  onChange={(e) => setNewRuleAction(e.target.value as ClipboardRule['action'])}
                  className="rounded-md border px-2 py-1 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <option value="add-tag">Tag setzen</option>
                  <option value="auto-redact">Auto-Schwärzen</option>
                  <option value="ignore">Ignorieren</option>
                </select>
                <input
                  type="text"
                  value={newRuleTarget}
                  onChange={(e) => setNewRuleTarget(e.target.value)}
                  placeholder="Ziel / Tag"
                  className="w-24 rounded-md border px-2 py-1 font-mono text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                />
                <button
                  type="button"
                  onClick={handleCreateRule}
                  disabled={!newRuleName.trim() || !newRulePattern.trim()}
                  className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-40"
                  style={{ backgroundColor: 'var(--zone-a-accent)' }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Regel</span>
                </button>
              </div>
            </div>
          </section>

          {/* SECTION 4: Appearance, Ergonomics & Local Backup */}
          <section className="space-y-4 pb-6">
            <div className="flex items-center gap-2 border-b pb-2" style={{ borderColor: 'var(--border-hairline)' }}>
              <Compass className="h-4 w-4" style={{ color: 'var(--zone-a-accent-strong)' }} />
              <h2 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-primary)' }}>
                5. Darstellung, Bedienung &amp; Datensicherung
              </h2>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                  <span>{isDark ? 'Auf helles Design wechseln' : 'Auf dunkles Design wechseln'}</span>
                </button>

                <button
                  type="button"
                  onClick={onToggleGuidedMode}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <Compass className="h-3.5 w-3.5" />
                  <span>
                    {guidedMode
                      ? 'Geführter Modus aktiv (zu Power-User wechseln)'
                      : 'Power-User-Modus aktiv (Beschriftungen einblenden)'}
                  </span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <StudioTooltip title="Lokales JSON-Backup herunterladen" hint="Exportiert alle Einträge, Sammlungen, Bausteine und Einstellungen">
                  <button
                    type="button"
                    onClick={onExportBackup}
                    className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-[var(--bg-surface-muted)]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Backup exportieren (.json)</span>
                  </button>
                </StudioTooltip>
                <StudioTooltip title="Standardwerte wiederherstellen" hint="Setzt Module und CLI-Auswahl auf Antigravity-cli & Claude-Code zurück">
                  <button
                    type="button"
                    onClick={onResetSettings}
                    className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-[var(--bg-surface-muted)]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Standardwerte wiederherstellen</span>
                  </button>
                </StudioTooltip>
              </div>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
