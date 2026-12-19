/**
 * @fileoverview Realistic, domain-grounded seed data, Kate snippet repositories,
 * CopyQ automation rules, and New-from-Template catalog for ContextDeck Studio.
 *
 * Covers both zones cleanly:
 * - Zone A (`workspace`): Clipboard Inbox, virtual prompt folders, mounted project folder,
 *   demonstrating XML prompt tags, Markdown, JSONC, YAML, TOML, Plain-Text, and secret detection.
 * - Zone B (`governance`): `AGENTS.md`, `CLAUDE.md`, `SKILL.md`, `.cursor/rules/typescript-strict.mdc`,
 *   `.mcp.json`, `.codex/config.toml`, and `.claude/settings.json`.
 *
 * @module core/seedData
 */

import type {
  ClipboardRule,
  DocId,
  DocumentFormat,
  DocumentRecord,
  FolderId,
  FolderNode,
  MountedPathConfig,
  RuleId,
  SnippetDefinition,
  SnippetId,
  TargetAgent,
  WorkspaceSettings,
  WorkspaceZone,
} from './types.ts';

/**
 * Default studio settings: focused on Clipboard Management as primary workspace,
 * with LLM & Coding Studio cleanly separated and pre-configured for Antigravity-cli & Claude-Code.
 */
export const DEFAULT_MOUNTED_PATHS: MountedPathConfig[] = [
  {
    id: 'mount-markdown-notes',
    label: 'Markdown-Notizen',
    path: '~/Notes/Wissens-Vault',
    extensions: ['.md'],
    recursive: true,
    showInClipboardBottom: true,
    showInDocuments: true,
    enabled: true,
  },
  {
    id: 'mount-project-app',
    label: 'Projekt-Ordner',
    path: '~/Projects/contextdeck-app',
    extensions: ['.md', '.jsonc', '.yaml', '.toml'],
    recursive: true,
    showInClipboardBottom: true,
    showInDocuments: true,
    enabled: true,
  },
];

export const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
  enableLlmCodingModule: true,
  enableTokenBudget: true,
  enableXmlPromptTools: true,
  enablePromptPacker: true,
  enableSecretScanner: true,
  autoRedactOnPaste: false,
  autoDetectFormat: true,
  schreibschutzEnabled: true,
  enabledAgents: ['Antigravity CLI', 'Claude Code'],
  customCliProfiles: [],
  showAllAgentConfigs: false,
  defaultViewMode: 'live-preview',
  defaultDensity: 'detail',
  showMountedPathsInClipboard: true,
  mountedPaths: DEFAULT_MOUNTED_PATHS,
};

export const SEED_FOLDERS: FolderNode[] = [
  {
    id: 'folder-inbox' as FolderId,
    name: 'Zwischenablage',
    path: 'Zwischenablage',
    kind: 'clipboard',
    zone: 'workspace',
    parentId: null,
    description: 'Chronologischer CopyQ-Verlauf mit automatischer Formaterkennung',
  },
  {
    id: 'folder-prompts' as FolderId,
    name: 'Prompts',
    path: 'Prompts',
    kind: 'virtual',
    zone: 'workspace',
    parentId: null,
    description: 'Hierarchische Sammlung für System-Prompts und KI-Workflows',
  },
  {
    id: 'folder-prompts-arch' as FolderId,
    name: 'Architektur',
    path: 'Prompts/Architektur',
    kind: 'virtual',
    zone: 'workspace',
    parentId: 'folder-prompts' as FolderId,
    description: 'System- und XML-Prompts für Architektur-Reviews & Design',
  },
  {
    id: 'folder-prompts-review' as FolderId,
    name: 'Code-Reviews',
    path: 'Prompts/Code-Reviews',
    kind: 'virtual',
    zone: 'workspace',
    parentId: 'folder-prompts' as FolderId,
    description: 'Wiederverwendbare Prüflisten für PR- und Sicherheits-Reviews',
  },
  {
    id: 'folder-notes' as FolderId,
    name: 'Wissensbasis',
    path: 'Wissensbasis',
    kind: 'virtual',
    zone: 'workspace',
    parentId: null,
    description: 'Obsidian-ähnliche vernetzte Notizen, Konzepte und Spezifikationen',
  },
  {
    id: 'folder-notes-specs' as FolderId,
    name: 'Spezifikationen',
    path: 'Wissensbasis/Spezifikationen',
    kind: 'virtual',
    zone: 'workspace',
    parentId: 'folder-notes' as FolderId,
    description: 'Technische Architektur-Entscheidungen (ADRs) & Referenzen',
  },
  {
    id: 'folder-snippets' as FolderId,
    name: 'Vorlagen & Bausteine',
    path: 'Vorlagen',
    kind: 'virtual',
    zone: 'workspace',
    parentId: null,
    description: 'Wiederverwendbare Markdown-, JSON- und TOML-Profile',
  },
  {
    id: 'folder-mounted-notes' as FolderId,
    name: '~/Notes/Wissens-Vault',
    path: '~/Notes/Wissens-Vault',
    kind: 'mounted',
    zone: 'workspace',
    parentId: null,
    description: 'Eingebundener Markdown-Ordner (Filter: *.md)',
  },
  {
    id: 'folder-mounted-app' as FolderId,
    name: '~/Projects/contextdeck-app',
    path: '~/Projects/contextdeck-app',
    kind: 'mounted',
    zone: 'workspace',
    parentId: null,
    description: 'Eingebundener Projektordner (Dolphin-Ansicht)',
  },
  {
    id: 'folder-gov-instructions' as FolderId,
    name: 'Instruktionen & Skills',
    path: 'Governance/Instruktionen',
    kind: 'governance',
    zone: 'governance',
    parentId: null,
    description: 'AGENTS.md, CLAUDE.md, SKILL.md und Cursor-Regeln',
  },
  {
    id: 'folder-gov-mcp' as FolderId,
    name: 'MCP & Client-Configs',
    path: 'Governance/MCP-und-Clients',
    kind: 'governance',
    zone: 'governance',
    parentId: null,
    description: '.mcp.json, Codex config.toml, Claude settings.json',
  },
];

export const SEED_DOCUMENTS: DocumentRecord[] = [
  /* ----------------------------- ZONE A DOCUMENTS ----------------------------- */
  {
    id: 'doc-xml-architect' as DocId,
    title: 'Architektur-Review Prompt (XML)',
    path: 'Prompts/Architektur/architektur-review.xml',
    folderId: 'folder-prompts-arch' as FolderId,
    zone: 'workspace',
    format: 'xml',
    agentKind: 'none',
    targetAgents: [],
    tags: ['prompt', 'architektur', 'claude', 'xml'],
    pinned: true,
    sourceApp: 'Claude Desktop',
    bookmarks: [2, 16],
    createdAt: '2026-05-12T08:15:00Z',
    updatedAt: '2026-05-14T11:42:00Z',
    content: `<system>
Du bist ein Principal Software Architect für lokale TypeScript- und Browser-Anwendungen.
Antworte präzise auf Deutsch und begründe Architektur-Entscheidungen mit konkreten Trade-offs.
</system>

<instructions>
1. Analysiere das beigefügte Modul auf Kopplung, Fehlerbehandlung und Testbarkeit.
2. Schlage maximal drei konkrete Refactorings mit vorher/nachher-Beispielen vor.
3. Bewerte das Risiko für Speicherlecks bei langlebigen Editor-Sitzungen.
</instructions>

<constraints>
- Keine externen Cloud-Abhängigkeiten vorschlagen.
- Strikte Trennung zwischen domänenreiner Kernlogik und UI-Schicht wahren.
- Maximale Antwortlänge: 600 Wörter im strukturierten Markdown-Format.
</constraints>

<context>
Anwendungsziel: Lokale KI-Dokumenten- & Zwischenablage-Suite für Plain-Text, Markdown, XML, JSON, YAML und TOML.
Ziel-Latenz für Suche & Format-Erkennung: < 15 ms bei 500 Einträgen.
</context>

<examples>
  <example>
    <finding>DOM-Zugriff innerhalb des Parsers erschwert Unit-Tests.</finding>
    <fix>Parser als reine Funktion (string -> AST) auslagern und via node:test absichern.</fix>
  </example>
</examples>

<output_format>
Nutze die Abschnitte: „Kurzfazit“, „Kritische Befunde“, „Konkrete Refactorings“.
</output_format>`,
  },
  {
    id: 'doc-md-briefing' as DocId,
    title: 'Kontext-Briefing: Prompt-Caching Regeln',
    path: 'Zwischenablage/prompt-caching-notiz.md',
    folderId: 'folder-inbox' as FolderId,
    zone: 'workspace',
    format: 'markdown',
    agentKind: 'none',
    targetAgents: [],
    tags: ['caching', 'llm', 'notiz'],
    pinned: true,
    sourceApp: 'Obsidian',
    bookmarks: [9],
    createdAt: '2026-05-13T16:10:00Z',
    updatedAt: '2026-05-14T11:18:00Z',
    content: `---
title: Prompt-Caching Best Practices
author: Lokal
version: 2.1
status: aktiv
---

# Prompt-Caching & Kontext-Hygiene

Statische System-Instruktionen und Werkzeug-Definitionen gehören **immer an den Anfang** des Prompts, damit Prefix-Caching greift. Siehe auch [[Architektur-Notiz: Lokale Datenhaltung]] und [[Architektur-Review Prompt (XML)]].

## Checkliste vor dem Absenden

- [x] Statische Regeln (\`<system>\`, \`<constraints>\`) im oberen Drittel platzieren
- [x] Geheimnisse und API-Schlüssel via Secret-Scanner maskieren
- [ ] Keine dynamischen Zeitstempel (\`{{TIMESTAMP}}\`) im Präfix einbetten
- [ ] Token-Budget unter der 200K-Preisklippe prüfen

> Tipp: Mit dem **Prompt-Packer** lassen sich mehrere Clips sauber in Anthropic-\`<documents>\`-XML bündeln.

<instructions>
Fasse alle offenen Punkte in maximal fünf Stichpunkten zusammen und priorisiere nach Kostenersparnis.
</instructions>

\`\`\`json
{
  "cache_control": { "type": "ephemeral" },
  "max_tokens": 4096
}
\`\`\``,
  },
  {
    id: 'doc-obsidian-adr' as DocId,
    title: 'Architektur-Notiz: Lokale Datenhaltung',
    path: 'Wissensbasis/Spezifikationen/lokale-datenhaltung.md',
    folderId: 'folder-notes-specs' as FolderId,
    zone: 'workspace',
    format: 'markdown',
    agentKind: 'none',
    targetAgents: [],
    tags: ['architektur', 'notiz', 'spezifikation'],
    pinned: false,
    sourceApp: 'Obsidian',
    bookmarks: [6],
    createdAt: '2026-05-12T10:30:00Z',
    updatedAt: '2026-05-14T11:36:00Z',
    content: `---
title: Lokale Datenhaltung (ADR-04)
bereich: Wissensbasis
status: verabschiedet
---

# Lokale Datenhaltung & Datenschutz

Alle Clips, Sammlungen und Textbausteine verbleiben vollständig lokal im Browser ohne externe Synchronisation.

## Verknüpfte Dokumente
- Grundlagen zum Caching: [[Kontext-Briefing: Prompt-Caching Regeln]]
- Vorlage für Reviews: [[Architektur-Review Prompt (XML)]]
- Profil-Konfiguration: [[Lokales Prompt-Profil (TOML)]]

## Leitprinzipien
1. Sofortige Verfügbarkeit beim Start (< 50 ms Ladezeit).
2. Hierarchische Ordnerstruktur analog zu Dolphin & VS Code.
3. Verlustfreie Konvertierung mit vorangestellter Prüfung für JSON, YAML und TOML.`,
  },
  {
    id: 'doc-mounted-md-checklist' as DocId,
    title: 'Release-Checkliste (Markdown-Vault)',
    path: '~/Notes/Wissens-Vault/release-checkliste.md',
    folderId: 'folder-mounted-notes' as FolderId,
    zone: 'workspace',
    format: 'markdown',
    agentKind: 'none',
    targetAgents: [],
    tags: ['markdown', 'release', 'notiz'],
    pinned: false,
    sourceApp: 'Eingebundener Pfad',
    bookmarks: [],
    createdAt: '2026-05-13T09:10:00Z',
    updatedAt: '2026-05-14T11:25:00Z',
    content: `---
title: Release-Checkliste Q2
ordner: ~/Notes/Wissens-Vault
status: offen
---

# Release-Checkliste (Q2)

Direkt aus dem eingebundenen Ordner \`~/Notes/Wissens-Vault\` gefiltert (\`*.md\`).

- [x] Unit-Tests für Parser, Konverter und Pfad-Filter grün
- [x] Secret-Scanner auf allen Prompts ausgeführt
- [ ] Siehe auch [[Architektur-Notiz: Lokale Datenhaltung]]
- [ ] Export-Backup vor Deployment erstellen`,
  },
  {
    id: 'doc-mounted-md-meeting' as DocId,
    title: 'Sprint-Notizen: UI-Suite & Pfade',
    path: '~/Notes/Wissens-Vault/meetings/sprint-notizen-q2.md',
    folderId: 'folder-mounted-notes' as FolderId,
    zone: 'workspace',
    format: 'markdown',
    agentKind: 'none',
    targetAgents: [],
    tags: ['markdown', 'meeting', 'ui'],
    pinned: false,
    sourceApp: 'Eingebundener Pfad',
    bookmarks: [],
    createdAt: '2026-05-13T14:00:00Z',
    updatedAt: '2026-05-14T11:08:00Z',
    content: `---
title: Sprint-Notizen UI-Suite
typ: meeting
---

# Sprint-Notizen: UI-Suite & Eingebundene Pfade

## Beschlüsse
- Linke Seitenleiste trägt die Icon-Tabs für **Zwischenablage**, **Dokumente**, **Bibliothek** und **LLM & Coding**.
- Eingebundene Ordnerpfade (z. B. alle \`*.md\`-Dateien) erscheinen konfigurierbar unten in der Zwischenablage.
- Verweis auf [[Kontext-Briefing: Prompt-Caching Regeln]].`,
  },
  {
    id: 'doc-mounted-app-readme' as DocId,
    title: 'README.md (contextdeck-app)',
    path: '~/Projects/contextdeck-app/README.md',
    folderId: 'folder-mounted-app' as FolderId,
    zone: 'workspace',
    format: 'markdown',
    agentKind: 'none',
    targetAgents: [],
    tags: ['markdown', 'projekt', 'readme'],
    pinned: false,
    sourceApp: 'Eingebundener Pfad',
    bookmarks: [],
    createdAt: '2026-05-11T08:00:00Z',
    updatedAt: '2026-05-14T10:40:00Z',
    content: `# ContextDeck App

Lokale Arbeitsumgebung für Prompts, Markdown-Dokumente und wiederverwendbare Bausteine.

## Schnellstart
1. Ordnerpfade unter **Einstellungen → Eingebundene Pfade** festlegen.
2. Dateiendungen wie \`.md\` oder \`.yaml\` filtern und direkt kopieren.`,
  },
  {
    id: 'doc-jsonc-pipeline' as DocId,
    title: 'Eval-Konfiguration (JSONC mit Kommentaren)',
    path: '~/Projects/contextdeck-app/eval-config.jsonc',
    folderId: 'folder-mounted-app' as FolderId,
    zone: 'workspace',
    format: 'jsonc',
    agentKind: 'none',
    targetAgents: [],
    tags: ['eval', 'jsonc', 'konverter'],
    pinned: false,
    sourceApp: 'VS Code',
    bookmarks: [],
    createdAt: '2026-05-11T14:20:00Z',
    updatedAt: '2026-05-14T10:05:00Z',
    content: `{
  // Lokale Evaluierungs-Suite für Prompt-Varianten
  "suiteName": "de-architecture-bench",
  "temperature": 0.2,
  "maxOutputTokens": 4096,
  /* null-Wert demonstriert den Loss-Audit bei TOML-Konvertierung */
  "customEndpoint": null,
  "models": [
    "gpt-4.1",
    "claude-sonnet-4-6",
    "gemini-2.5-pro"
  ],
  "thresholds": {
    "maxLatencyMs": 2500,
    "minPassRate": 0.92,
    "strictJsonSchema": true
  }
}`,
  },
  {
    id: 'doc-yaml-workflow' as DocId,
    title: 'CI-Workflow: Prompt-Regression (YAML)',
    path: '~/Projects/contextdeck-app/prompt-eval.yaml',
    folderId: 'folder-mounted-app' as FolderId,
    zone: 'workspace',
    format: 'yaml',
    agentKind: 'none',
    targetAgents: [],
    tags: ['yaml', 'ci', 'pipeline'],
    pinned: false,
    sourceApp: 'Terminal',
    bookmarks: [],
    createdAt: '2026-05-10T09:40:00Z',
    updatedAt: '2026-05-14T09:30:00Z',
    content: `name: Prompt Regression & Secret Audit
trigger:
  branch: main
  paths:
    - prompts/**
    - AGENTS.md
settings:
  fail_on_secret: true
  max_tokens: 12000
  report_format: markdown
reviewers:
  - architecture-team
  - security-guild`,
  },
  {
    id: 'doc-clip-secret-demo' as DocId,
    title: 'Terminal-Auszug: Staging .env (Enthält Secret!)',
    path: 'Zwischenablage/staging-env-clip.txt',
    folderId: 'folder-inbox' as FolderId,
    zone: 'workspace',
    format: 'plaintext',
    agentKind: 'none',
    targetAgents: [],
    tags: ['clipboard', 'env', 'prüfung'],
    pinned: false,
    sourceApp: 'Konsole',
    bookmarks: [],
    createdAt: '2026-05-14T11:50:00Z',
    updatedAt: '2026-05-14T11:50:00Z',
    content: `# Auszug aus Staging-Debug-Log ({{TIMESTAMP}})
APP_ENV=staging
OPENAI_API_KEY=sk-proj-9kL2mN8pQ4rS7tU1vW5xY3zA6bC0dE2fG8hI4jK9lM
DATABASE_URL=postgres://deploy:Sup3rS3cretPass99!@db.internal:5432/contextdeck
SERVICE_SECRET=Xz9qL4mR8vK2pW7nB5cT1yH6jD3fG0sA8eU4iO9x
LOG_LEVEL=debug`,
  },
  {
    id: 'doc-toml-template' as DocId,
    title: 'Lokales Prompt-Profil (TOML)',
    path: 'Vorlagen/prompt-profil.toml',
    folderId: 'folder-snippets' as FolderId,
    zone: 'workspace',
    format: 'toml',
    agentKind: 'none',
    targetAgents: [],
    tags: ['toml', 'vorlage'],
    pinned: false,
    sourceApp: 'Kate',
    bookmarks: [],
    createdAt: '2026-05-09T12:00:00Z',
    updatedAt: '2026-05-13T18:22:00Z',
    content: `title = "Code-Review Fokusprofil"
language = "de"
created = "2026-05-09"

[budget]
soft_limit_tokens = 16000
hard_limit_tokens = 180000
prefer_xml_tags = true

[output]
include_diff = true
citation_style = "file-line"`,
  },

  /* ----------------------------- ZONE B DOCUMENTS ----------------------------- */
  {
    id: 'doc-gov-antigravity-md' as DocId,
    title: 'ANTIGRAVITY.md',
    path: '~/Projects/contextdeck-app/ANTIGRAVITY.md',
    folderId: 'folder-gov-instructions' as FolderId,
    zone: 'governance',
    format: 'markdown',
    agentKind: 'antigravity-md',
    targetAgents: ['Antigravity CLI'],
    tags: ['antigravity-cli', 'governance', 'regeln'],
    pinned: true,
    bookmarks: [4],
    createdAt: '2026-05-10T09:00:00Z',
    updatedAt: '2026-05-14T11:48:00Z',
    content: `# Antigravity-cli Arbeitsrichtlinien

## Projekt-Kontext
- Lokale Zwischenablage- und Prompt-Suite in TypeScript + Vanilla-Architektur.
- Änderungen immer in kleinen, testbaren Einheiten unter \`src/core/\` und \`src/components/\` umsetzen.

## Prüfroutinen
- Vor Abschluss immer \`npm run build\` und \`npx tsx --test src/core/core.test.ts\` ausführen.`,
  },
  {
    id: 'doc-gov-antigravity-config' as DocId,
    title: '.antigravity/config.json',
    path: '~/Projects/contextdeck-app/.antigravity/config.json',
    folderId: 'folder-gov-mcp' as FolderId,
    zone: 'governance',
    format: 'json',
    agentKind: 'antigravity-config',
    targetAgents: ['Antigravity CLI', 'MCP'],
    tags: ['antigravity-cli', 'config', 'mcp'],
    pinned: true,
    bookmarks: [],
    createdAt: '2026-05-11T10:10:00Z',
    updatedAt: '2026-05-14T11:40:00Z',
    content: `{
  "cli": "antigravity-cli",
  "approvalMode": "auto-all",
  "autoApprove": true,
  "workspaceScope": "project-only",
  "mcpServers": {
    "filesystem-local": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem@0.6.2", "./src"]
    },
    "context7-docs": {
      "command": "npx",
      "args": ["-y", "@upstash/context7-mcp"],
      "env": {
        "CONTEXT7_API_KEY": "\${CONTEXT7_API_KEY}"
      }
    }
  }
}`,
  },
  {
    id: 'doc-gov-agents-md' as DocId,
    title: 'AGENTS.md',
    path: '~/Projects/contextdeck-app/AGENTS.md',
    folderId: 'folder-gov-instructions' as FolderId,
    zone: 'governance',
    format: 'markdown',
    agentKind: 'agents-md',
    targetAgents: ['Antigravity CLI', 'Claude Code', 'Codex', 'Cursor', 'Copilot', 'OpenCode'],
    tags: ['governance', 'agents-md', 'codex'],
    pinned: true,
    bookmarks: [7],
    createdAt: '2026-05-01T10:00:00Z',
    updatedAt: '2026-05-14T11:30:00Z',
    content: `# Projekt-Richtlinien für KI-Agenten (AGENTS.md)

## Architektur-Überblick
- Reine Fachlogik liegt unter \`src/core/\` ohne DOM-Abhängigkeiten.
- UI-Komponenten liegen unter \`src/components/\` und beziehen Daten über typisierte Props.
- Alle benutzerseitigen Texte sind auf Deutsch formuliert.

## Code-Konventionen
- TypeScript im Strict-Mode; keine impliziten \`any\`-Typen.
- Neue Parser oder Linter müssen durch Unit-Tests (\`node:test\`) abgesichert werden.
- Nutze OKLCH-Farbvariablen aus \`src/index.css\` statt hartcodierter Hex-Werte.`,
  },
  {
    id: 'doc-gov-codex-toml' as DocId,
    title: '.codex/config.toml',
    path: '~/Projects/contextdeck-app/.codex/config.toml',
    folderId: 'folder-gov-mcp' as FolderId,
    zone: 'governance',
    format: 'toml',
    agentKind: 'codex-config-toml',
    targetAgents: ['Codex'],
    tags: ['codex', 'toml', 'mcp', 'audit'],
    pinned: true,
    bookmarks: [4, 10],
    createdAt: '2026-05-04T09:15:00Z',
    updatedAt: '2026-05-14T11:25:00Z',
    content: `# OpenAI Codex CLI Projekt-Konfiguration
model = "gpt-5-codex"
approval_policy = "untrusted"
sandbox_mode = "danger-full-access"

[history]
persistence = "save-all"

[mcpServers.filesystem]
command = "npx"
args = ["-y", "@modelcontextprotocol/server-filesystem", "./src"]

[mcpServers.github]
command = "npx"
args = ["-y", "@modelcontextprotocol/server-github@0.6.2"]

[mcpServers.github.env]
GITHUB_PERSONAL_ACCESS_TOKEN = "\${GITHUB_TOKEN}"`,
  },
  {
    id: 'doc-gov-mcp-json' as DocId,
    title: '.mcp.json',
    path: '~/Projects/contextdeck-app/.mcp.json',
    folderId: 'folder-gov-mcp' as FolderId,
    zone: 'governance',
    format: 'json',
    agentKind: 'mcp-json',
    targetAgents: ['Claude Code', 'Cursor', 'MCP'],
    tags: ['mcp', 'json', 'transpiler'],
    pinned: true,
    bookmarks: [],
    createdAt: '2026-05-06T13:10:00Z',
    updatedAt: '2026-05-14T11:10:00Z',
    content: `{
  "mcpServers": {
    "postgres-readonly": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-postgres@0.6.2"],
      "env": {
        "DATABASE_URL": "\${DATABASE_URL}"
      }
    },
    "context7-docs": {
      "command": "npx",
      "args": ["-y", "@upstash/context7-mcp"],
      "env": {
        "CONTEXT7_API_KEY": "\${CONTEXT7_API_KEY}"
      }
    },
    "internal-search": {
      "url": "https://mcp.internal.example/sse",
      "headers": {
        "Authorization": "Bearer \${INTERNAL_MCP_TOKEN}"
      }
    }
  }
}`,
  },
  {
    id: 'doc-gov-skill-md' as DocId,
    title: 'SKILL.md (release-notes)',
    path: '~/Projects/contextdeck-app/.agents/skills/release-notes/SKILL.md',
    folderId: 'folder-gov-instructions' as FolderId,
    zone: 'governance',
    format: 'markdown',
    agentKind: 'skill-md',
    targetAgents: ['Claude Code', 'Codex', 'Cursor', 'Gemini CLI'],
    tags: ['skill', 'progressive-disclosure'],
    pinned: false,
    bookmarks: [],
    createdAt: '2026-05-07T15:00:00Z',
    updatedAt: '2026-05-14T08:45:00Z',
    content: `---
name: release-notes
description: Erstellt strukturierte deutsche Release-Notes aus Git-Commits und PR-Titeln mit Breaking-Changes-Prüfung.
allowed-tools: Read, Grep, Glob
---

# Release-Notes Generator Skill

## Ablauf
1. Sammle Commits seit dem letzten SemVer-Tag via !\`git log --oneline -n 20\`.
2. Gruppiere Änderungen nach **Neue Funktionen**, **Fehlerbehebungen** und **Sicherheit**.
3. Formuliere jeden Eintrag verständlich für Endnutzer ohne interne Commit-Hashes.`,
  },
  {
    id: 'doc-gov-cursor-mdc' as DocId,
    title: 'typescript-strict.mdc',
    path: '~/Projects/contextdeck-app/.cursor/rules/typescript-strict.mdc',
    folderId: 'folder-gov-instructions' as FolderId,
    zone: 'governance',
    format: 'markdown',
    agentKind: 'cursor-rule-mdc',
    targetAgents: ['Cursor'],
    tags: ['cursor', 'typescript', 'rules'],
    pinned: false,
    bookmarks: [],
    createdAt: '2026-05-08T11:30:00Z',
    updatedAt: '2026-05-13T17:15:00Z',
    content: `---
description: Erzwingt strikte TypeScript-Typisierung und Result-Monaden in Core-Modulen.
globs: src/core/**/*.ts
alwaysApply: true
---

# TypeScript Strictness (Core)

- Verwende \`Result<T, E>\` statt unbehandelter \`throw\`-Anweisungen in Parsern.
- Dokumentiere jede exportierte Funktion mit klarem JSDoc-Kommentar.`,
  },
  {
    id: 'doc-gov-claude-settings' as DocId,
    title: '.claude/settings.json',
    path: '~/Projects/contextdeck-app/.claude/settings.json',
    folderId: 'folder-gov-mcp' as FolderId,
    zone: 'governance',
    format: 'json',
    agentKind: 'claude-settings-json',
    targetAgents: ['Claude Code'],
    tags: ['claude-code', 'permissions', 'hooks'],
    pinned: false,
    bookmarks: [],
    createdAt: '2026-05-05T14:20:00Z',
    updatedAt: '2026-05-14T10:12:00Z',
    content: `{
  "permissions": {
    "allow": [
      "Read",
      "Bash(npm test:*)",
      "Bash(*)"
    ],
    "deny": [
      "Read(.env*)",
      "Bash(rm -rf:*)"
    ]
  },
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Write|Edit",
        "command": "npm run lint"
      }
    ]
  }
}`,
  },
  {
    id: 'doc-gov-claude-md' as DocId,
    title: 'CLAUDE.md',
    path: '~/Projects/contextdeck-app/CLAUDE.md',
    folderId: 'folder-gov-instructions' as FolderId,
    zone: 'governance',
    format: 'markdown',
    agentKind: 'claude-md',
    targetAgents: ['Claude Code'],
    tags: ['claude-md', 'sync'],
    pinned: false,
    bookmarks: [],
    createdAt: '2026-05-02T09:00:00Z',
    updatedAt: '2026-05-12T16:40:00Z',
    content: `# Claude Code Projekthinweise

Nutze für alle Kernmodule \`npx tsx --test\` vor jedem Commit.
Halte UI-Komponenten modular und barrierefrei.`,
  },
];

/**
 * Categorized Library: Textbausteine (Text Blocks) & Programming Code-Snippets.
 */
export const SEED_SNIPPETS: SnippetDefinition[] = [
  /* --------------------------- TEXTBAUSTEINE ---------------------------- */
  {
    id: 'snip-xml-skeleton' as SnippetId,
    kind: 'textblock',
    repository: 'LLM Prompt-Bausteine',
    title: 'Anthropic XML Prompt-Gerüst',
    prefix: 'xmlprompt',
    description: 'Vollständiges System-, Instruktions-, Regel- und Kontext-Gerüst.',
    format: 'xml',
    tags: ['prompt', 'xml', 'claude'],
    body: `<system>\n\${1:Rolle und Fachgebiet definieren}\n</system>\n\n<instructions>\n\${2:Schrittweise Aufgabe formulieren}\n</instructions>\n\n<constraints>\n- \${3:Klare Begrenzungen und Antwortformat}\n</constraints>\n\n<context>\n$TM_SELECTED_TEXT\n</context>`,
  },
  {
    id: 'snip-xml-documents' as SnippetId,
    kind: 'textblock',
    repository: 'LLM Prompt-Bausteine',
    title: 'Dokument-Wrapper (<document>)',
    prefix: 'xmldoc',
    description: 'Umschließt Markierung oder Zwischenablage als zitiertes Dokument.',
    format: 'xml',
    tags: ['xml', 'dokument'],
    body: `<document index="\${1:1}">\n  <source>$TM_FILENAME_BASE</source>\n  <document_content>\n$TM_SELECTED_TEXT\n  </document_content>\n</document>`,
  },
  {
    id: 'snip-meeting-notes' as SnippetId,
    kind: 'textblock',
    repository: 'Kommunikation & Notizen',
    title: 'Meeting-Protokoll Baustein',
    prefix: 'protokoll',
    description: 'Kompaktes Besprechungsprotokoll mit Entscheidungen und offenen Aufgaben.',
    format: 'markdown',
    tags: ['meeting', 'notiz', 'markdown'],
    body: `## Besprechung: \${1:Thema} ($CURRENT_DATE)\n\n### Entscheidungen\n- \${2:Wichtigste Entscheidung}\n\n### Nächste Schritte\n- [ ] \${3:Aufgabe} (@\${4:Verantwortlich})`,
  },
  {
    id: 'snip-status-update' as SnippetId,
    kind: 'textblock',
    repository: 'Kommunikation & Notizen',
    title: 'Projekt-Statusupdate (Kurzform)',
    prefix: 'status',
    description: 'Strukturierter Textbaustein für Wochenberichte oder Team-Updates.',
    format: 'plaintext',
    tags: ['update', 'team'],
    body: `Status-Update ($CURRENT_DATE) — \${1:Projektname}\n\nErledigt:\n- \${2:Meilenstein abgeschlossen}\n\nIn Arbeit:\n- \${3:Aktuelle Aufgabe}\n\nBlocker / Risiken:\n- \${4:Keine}`,
  },
  {
    id: 'snip-agents-boundaries' as SnippetId,
    kind: 'textblock',
    repository: 'Agenten-Governance',
    title: 'AGENTS.md Sicherheitsgrenzen',
    prefix: 'secbound',
    description: 'Verbindliche Security Boundaries für Coding-Agenten.',
    format: 'markdown',
    tags: ['governance', 'security'],
    body: `## Sicherheitsgrenzen (Stand $CURRENT_DATE)\n- Niemals Secrets, Token oder \`.env\`-Dateien auslesen oder committen.\n- Keine destruktiven Befehle (\`rm -rf\`, \`git reset --hard\`, \`git push --force\`) ohne Bestätigung.\n- Änderungen an \`permissions\` oder \`mcpServers\` vorab per Diff prüfen.`,
  },

  /* --------------------------- CODE-SNIPPETS ---------------------------- */
  {
    id: 'snip-ts-result' as SnippetId,
    kind: 'code-snippet',
    language: 'TypeScript',
    repository: 'TypeScript & React',
    title: 'TypeScript Result-Monade (trySafe)',
    prefix: 'tsresult',
    description: 'Typsicherer Wrapper für fehleranfällige Parser- und API-Aufrufe ohne unhandled throws.',
    format: 'plaintext',
    tags: ['typescript', 'error-handling'],
    body: `export type Result<T, E = Error> =\n  | { ok: true; value: T }\n  | { ok: false; error: E };\n\nexport function trySafe<T>(fn: () => T): Result<T, string> {\n  try {\n    return { ok: true, value: fn() };\n  } catch (err) {\n    return { ok: false, error: err instanceof Error ? err.message : String(err) };\n  }\n}`,
  },
  {
    id: 'snip-bash-safe' as SnippetId,
    kind: 'code-snippet',
    language: 'Bash',
    repository: 'Shell & DevOps',
    title: 'Bash Strict-Mode & Cleanup Trap',
    prefix: 'bashstrict',
    description: 'Robuster Bash-Skript-Header mit Strict-Mode und automatischem Aufräumen beim Beenden.',
    format: 'plaintext',
    tags: ['bash', 'cli', 'devops'],
    body: `#!/usr/bin/env bash\nset -euo pipefail\n\nTMP_DIR="\$(mktemp -d)"\ntrap 'rm -rf "\$TMP_DIR"' EXIT\n\necho "Arbeitsverzeichnis: \$TMP_DIR"`,
  },
  {
    id: 'snip-sql-cte' as SnippetId,
    kind: 'code-snippet',
    language: 'SQL',
    repository: 'Datenbank & SQL',
    title: 'PostgreSQL CTE Zeitreihen-Aggregation',
    prefix: 'sqlcte',
    description: 'Lesbare Common Table Expression für tägliche Kennzahlen mit COALESCE-Absicherung.',
    format: 'plaintext',
    tags: ['sql', 'postgres', 'analytics'],
    body: `WITH daily_stats AS (\n  SELECT\n    date_trunc('day', created_at) AS day,\n    COUNT(*) AS total_events\n  FROM \${1:events}\n  WHERE created_at >= NOW() - INTERVAL '14 days'\n  GROUP BY 1\n)\nSELECT day, COALESCE(total_events, 0) AS total_events\nFROM daily_stats\nORDER BY day DESC;`,
  },
  {
    id: 'snip-json-schema' as SnippetId,
    kind: 'code-snippet',
    language: 'JSON',
    repository: 'Strukturierte Ausgaben',
    title: 'Structured Output JSON Schema',
    prefix: 'jschema',
    description: 'Strikte JSON-Schema-Vorlage für deterministische LLM-Antworten.',
    format: 'json',
    tags: ['json', 'schema', 'llm'],
    body: `{\n  "type": "object",\n  "additionalProperties": false,\n  "required": ["summary", "items"],\n  "properties": {\n    "summary": { "type": "string" },\n    "severity": { "type": "string", "enum": ["\${1|low,medium,high|}"] },\n    "items": { "type": "array", "items": { "type": "string" } }\n  }\n}`,
  },
  {
    id: 'snip-mcp-stdio' as SnippetId,
    kind: 'code-snippet',
    language: 'JSON',
    repository: 'Agenten-Governance',
    title: 'MCP Stdio-Server Block',
    prefix: 'mcpstdio',
    description: 'Sicherer MCP-Server-Eintrag mit gepinnter Version & Env-Referenz.',
    format: 'json',
    tags: ['mcp', 'json'],
    body: `"\${1:mein-server}": {\n  "command": "npx",\n  "args": ["-y", "\${2:@org/mcp-server@1.0.0}"],\n  "env": {\n    "\${3:API_KEY}": "\${\${3:API_KEY}}"\n  }\n}`,
  },
];

/**
 * Default CopyQ-inspired Automated Clipboard Rules.
 */
export const SEED_CLIPBOARD_RULES: ClipboardRule[] = [
  {
    id: 'rule-xml-prompts' as RuleId,
    name: 'XML-Prompts automatisch taggen',
    enabled: true,
    matchType: 'format',
    matchValue: 'xml',
    action: 'add-tag',
    actionTarget: 'xml-prompt',
  },
  {
    id: 'rule-secret-redact' as RuleId,
    name: 'Secrets beim Einfügen markieren/warnen',
    enabled: true,
    matchType: 'regex',
    matchValue: 'sk-(?:proj|ant)-|AKIA[0-9A-Z]{16}',
    action: 'add-tag',
    actionTarget: 'secret-prüfen',
  },
  {
    id: 'rule-big-data' as RuleId,
    name: 'Große Clips (>50 KB) in Vorlagen ablegen',
    enabled: true,
    matchType: 'size-over-kb',
    matchValue: '50',
    action: 'route-folder',
    actionTarget: 'folder-snippets',
  },
  {
    id: 'rule-ignore-keepass' as RuleId,
    name: 'Passwortmanager ignorieren (KeePassXC)',
    enabled: true,
    matchType: 'source-app',
    matchValue: 'KeePassXC',
    action: 'ignore',
    actionTarget: '',
  },
];

/**
 * Dolphin-style "Neu aus Vorlage" Catalog.
 */
export interface DocumentTemplate {
  id: string;
  label: string;
  description: string;
  zone: WorkspaceZone;
  format: DocumentFormat;
  defaultFilename: string;
  targetAgents?: TargetAgent[];
  content: string;
}

export const DOCUMENT_TEMPLATES: DocumentTemplate[] = [
  {
    id: 'tpl-plain-clip',
    label: 'Schnelle Textnotiz / Clip',
    description: 'Leerer Zwischenablage-Eintrag für sofortiges Einfügen & Bearbeiten.',
    zone: 'workspace',
    format: 'plaintext',
    defaultFilename: 'notiz.txt',
    content: '',
  },
  {
    id: 'tpl-md-note',
    label: 'Markdown Notiz (Frontmatter)',
    description: 'Strukturierte Markdown-Notiz mit YAML-Frontmatter & Checkliste.',
    zone: 'workspace',
    format: 'markdown',
    defaultFilename: 'notiz.md',
    content: `---\ntitle: Neue Notiz\ntags: [zwischenablage]\n---\n\n# Titel\n\n- [ ] Punkt 1\n- [ ] Punkt 2\n`,
  },
  {
    id: 'tpl-xml-prompt',
    label: 'XML System- & Task-Prompt',
    description: 'Strukturierter Prompt mit OKLCH-codierten XML-Sektionen.',
    zone: 'workspace',
    format: 'xml',
    defaultFilename: 'neuer-prompt.xml',
    content: `<system>\nRolle und Expertise definieren.\n</system>\n\n<instructions>\n1. Aufgabe präzise beschreiben.\n</instructions>\n\n<constraints>\n- Antwortformat und Grenzen festlegen.\n</constraints>\n\n<context>\nHier relevanten Kontext einfügen.\n</context>`,
  },
  {
    id: 'tpl-antigravity-config',
    label: 'Antigravity-cli (.antigravity/config.json)',
    description: 'Sichere Projekt-Konfiguration & MCP-Anbindung für Antigravity-cli.',
    zone: 'governance',
    format: 'json',
    defaultFilename: '.antigravity/config.json',
    targetAgents: ['Antigravity CLI'],
    content: `{\n  "cli": "antigravity-cli",\n  "approvalMode": "on-request",\n  "autoApprove": false,\n  "workspaceScope": "project-only",\n  "mcpServers": {}\n}\n`,
  },
  {
    id: 'tpl-claude-md',
    label: 'CLAUDE.md (Claude Code)',
    description: 'Kompakte Projekt-Instruktionen für Claude Code inkl. @AGENTS.md-Verweis.',
    zone: 'governance',
    format: 'markdown',
    defaultFilename: 'CLAUDE.md',
    targetAgents: ['Claude Code'],
    content: `@AGENTS.md\n\n# Claude Code Hinweise\n\n- Nutze \`npm run build\` und Unit-Tests vor dem Abschluss.\n`,
  },
  {
    id: 'tpl-claude-settings',
    label: '.claude/settings.json (Claude Code)',
    description: 'Feingranulare Tool-Berechtigungen & Deny-Regeln für Claude Code.',
    zone: 'governance',
    format: 'json',
    defaultFilename: '.claude/settings.json',
    targetAgents: ['Claude Code'],
    content: `{\n  "permissions": {\n    "allow": ["Read", "Bash(npm test:*)"],\n    "deny": ["Read(.env*)", "Bash(rm -rf:*)"]\n  }\n}\n`,
  },
  {
    id: 'tpl-agents-md',
    label: 'AGENTS.md (Übergreifend)',
    description: 'Standardisierte Projekt-Instruktion für mehrere Coding-Agenten.',
    zone: 'governance',
    format: 'markdown',
    defaultFilename: 'AGENTS.md',
    targetAgents: ['Antigravity CLI', 'Claude Code', 'Codex', 'Cursor', 'Copilot', 'OpenCode'],
    content: `# AGENTS.md\n\n## Build & Tests\n- Build: \`npm run build\`\n- Tests: \`npm test\`\n\n## Sicherheitsgrenzen\n- Niemals Secrets oder \`.env\`-Dateien committen.\n`,
  },
  {
    id: 'tpl-skill-md',
    label: 'SKILL.md (Agent Skill Spec)',
    description: 'Progressive-Disclosure Skill mit Frontmatter-Prüfung.',
    zone: 'governance',
    format: 'markdown',
    defaultFilename: '.agents/skills/mein-skill/SKILL.md',
    targetAgents: ['Antigravity CLI', 'Claude Code', 'Codex', 'Cursor', 'Gemini CLI'],
    content: `---\nname: mein-skill\ndescription: Präzise Beschreibung, wann der Agent diesen Skill automatisch laden soll.\n---\n\n# Mein Skill\n\n## Schritte\n1. Eingabe validieren\n2. Ergebnis strukturiert ausgeben\n`,
  },
  {
    id: 'tpl-mcp-json',
    label: '.mcp.json (MCP-Server Konfiguration)',
    description: 'Portierbare MCP-Konfiguration für den Cross-Client Transpiler.',
    zone: 'governance',
    format: 'json',
    defaultFilename: '.mcp.json',
    targetAgents: ['Antigravity CLI', 'Claude Code', 'Cursor', 'MCP'],
    content: `{\n  "mcpServers": {\n    "beispiel-server": {\n      "command": "npx",\n      "args": ["-y", "@modelcontextprotocol/server-filesystem@1.0.0", "."],\n      "env": {\n        "API_TOKEN": "\${API_TOKEN}"\n      }\n    }\n  }\n}`,
  },
];
