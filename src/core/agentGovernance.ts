/**
 * @fileoverview Zone B Agent Governance Engine:
 * - Automatic detection of 16 AI agent configuration formats (`AGENTS.md`, `CLAUDE.md`,
 *   `GEMINI.md`, `SKILL.md`, `.cursor/rules/*.mdc`, `.mcp.json`, Codex `config.toml`,
 *   Claude `settings.json`, OpenCode, Aider, Copilot, etc.)
 * - Evidence-based Governance Linter with deterministic One-Click Quick-Fixes
 * - Cross-Client MCP Transpiler (`claude-code`, `cursor`, `vscode`, `codex-cli`,
 *   `gemini-cli`, `claude-desktop`) with environment variable syntax translation
 * - Schreibschutz-Gate security-sensitive diff detection
 *
 * @module core/agentGovernance
 */

import { CODEX_32KIB_BYTES, estimateTokensO200k, scanForSecrets, utf8ByteLength } from './aiAnalyzers.ts';
import { stripJsonComments } from './formatEngine.ts';
import type {
  AgentConfigKind,
  CanonicalMcpServer,
  DocumentRecord,
  GovernanceDiagnostic,
  McpClientTarget,
  Result,
  TargetAgent,
  WorkspaceSettings,
} from './types.ts';

/**
 * Classifies a file path and content into a recognized Zone B Agent Config ecosystem
 * and returns the list of affected AI coding agents.
 */
export function detectAgentConfig(
  path: string,
  content: string,
): { kind: AgentConfigKind; targetAgents: TargetAgent[] } {
  const normalized = path.replace(/\\/g, '/').toLowerCase();
  const base = normalized.split('/').pop() ?? normalized;

  if (base === 'agents.md' || base === 'agents.override.md') {
    return {
      kind: 'agents-md',
      targetAgents: ['Antigravity CLI', 'Claude Code', 'Codex', 'Cursor', 'Copilot', 'OpenCode'],
    };
  }
  if (base === 'antigravity.md' || normalized.includes('.antigravity/rules/')) {
    return { kind: 'antigravity-md', targetAgents: ['Antigravity CLI'] };
  }
  if (
    (normalized.includes('.antigravity/') && (base === 'config.json' || base === 'settings.json' || base === 'mcp.json')) ||
    base === 'antigravity.json'
  ) {
    return { kind: 'antigravity-config', targetAgents: ['Antigravity CLI', 'MCP'] };
  }
  if (base === 'claude.md' || base === 'claude.local.md') {
    return { kind: 'claude-md', targetAgents: ['Claude Code'] };
  }
  if (base === 'gemini.md') {
    return { kind: 'gemini-md', targetAgents: ['Gemini CLI'] };
  }
  if (base === 'skill.md') {
    return {
      kind: 'skill-md',
      targetAgents: ['Antigravity CLI', 'Claude Code', 'Codex', 'Cursor', 'Gemini CLI'],
    };
  }
  if (normalized.includes('.cursor/rules/') && base.endsWith('.mdc')) {
    return { kind: 'cursor-rule-mdc', targetAgents: ['Cursor'] };
  }
  if (normalized.includes('.cursor/rules/') && base === 'rule.md') {
    return { kind: 'cursor-rule-md', targetAgents: ['Cursor'] };
  }
  if (
    normalized.endsWith('.github/copilot-instructions.md') ||
    normalized.endsWith('.instructions.md')
  ) {
    return { kind: 'copilot-instructions', targetAgents: ['Copilot'] };
  }
  if (normalized.includes('.windsurf/rules/') || base === '.windsurfrules') {
    return { kind: 'windsurf-rule', targetAgents: ['Cursor'] };
  }
  if (normalized.endsWith('.vscode/mcp.json')) {
    return { kind: 'vscode-mcp-json', targetAgents: ['Copilot', 'MCP'] };
  }
  if (base === '.mcp.json' || base === 'mcp.json' || base === 'claude_desktop_config.json') {
    return { kind: 'mcp-json', targetAgents: ['Antigravity CLI', 'Claude Code', 'Cursor', 'MCP'] };
  }
  if (normalized.includes('.claude/') && base.startsWith('settings') && base.endsWith('.json')) {
    return { kind: 'claude-settings-json', targetAgents: ['Claude Code'] };
  }
  if (
    (normalized.includes('.codex/') || normalized.includes('codex')) &&
    base === 'config.toml'
  ) {
    return { kind: 'codex-config-toml', targetAgents: ['Codex'] };
  }
  if (normalized.includes('.gemini/') && base === 'settings.json') {
    return { kind: 'gemini-settings-json', targetAgents: ['Gemini CLI'] };
  }
  if (base === 'opencode.json' || base === 'opencode.jsonc') {
    return { kind: 'opencode-json', targetAgents: ['OpenCode'] };
  }
  if (base === '.aider.conf.yml' || base === '.aider.conf.yaml') {
    return { kind: 'aider-conf-yml', targetAgents: ['Aider'] };
  }

  // Content-based fallback for pasted agent configs without canonical path
  if (
    /"mcpServers"\s*:/.test(content) ||
    /"servers"\s*:\s*\{[\s\S]*?"(?:command|url)"/.test(content)
  ) {
    return { kind: 'mcp-json', targetAgents: ['Claude Code', 'Cursor', 'MCP'] };
  }
  if (/\[mcp_servers\./.test(content) || /\bapproval_policy\s*=/.test(content)) {
    return { kind: 'codex-config-toml', targetAgents: ['Codex'] };
  }
  if (base === 'config.json' && /"(?:permissions|hooks|allowedTools|model|agents)"/.test(content)) {
    return { kind: 'generic-agent-config', targetAgents: ['Claude Code', 'Codex'] };
  }

  return { kind: 'none', targetAgents: [] };
}

/**
 * Extracts simple YAML frontmatter key-value pairs from Markdown-based agent files
 * (`SKILL.md`, `.cursor/rules/*.mdc`, `*.instructions.md`).
 */
export function parseSimpleFrontmatter(content: string): {
  raw: string;
  fields: Record<string, string>;
  body: string;
  bodyStartLine: number;
} | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!match) return null;
  const raw = match[1];
  const fields: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim());
    if (kv) {
      fields[kv[1].toLowerCase()] = kv[2].trim().replace(/^["']|["']$/g, '');
    }
  }
  const body = content.slice(match[0].length);
  const bodyStartLine = match[0].split(/\r?\n/).length;
  return { raw, fields, body, bodyStartLine };
}

/**
 * Runs evidence-based Governance & Security diagnostics on any Zone B agent configuration.
 */
export function lintAgentConfig(
  kind: AgentConfigKind,
  path: string,
  content: string,
): GovernanceDiagnostic[] {
  const diagnostics: GovernanceDiagnostic[] = [];

  // Universal Security Check: hardcoded secrets inside agent configs
  const secrets = scanForSecrets(content);
  for (const sec of secrets) {
    diagnostics.push({
      id: `sec-${sec.id}`,
      ruleId: 'AGENT-SEC-001',
      severity: 'security',
      message: `Hardcodiertes Geheimnis in Agenten-Konfiguration (${sec.label})`,
      detail: `Gefunden in Zeile ${sec.line}: ${sec.maskedPreview}. Nutze Umgebungsvariablen (${sec.redactionToken}).`,
      line: sec.line,
      quickFix: {
        id: `fix-sec-${sec.id}`,
        label: `Durch ${sec.redactionToken} ersetzen`,
        description: 'Ersetzt das erkannte Geheimnis sicher durch eine Umgebungsvariable.',
        apply: (src) =>
          src.slice(0, sec.startIndex) + sec.redactionToken + src.slice(sec.endIndex),
      },
    });
  }

  // 1. AGENTS.md Governance Rules
  if (kind === 'agents-md') {
    const bytes = utf8ByteLength(content);
    if (bytes > CODEX_32KIB_BYTES) {
      diagnostics.push({
        id: 'agents-size-32kib',
        ruleId: 'AGENTS-001',
        severity: 'error',
        message: `AGENTS.md überschreitet das 32-KiB-Codex-Limit (${bytes} / ${CODEX_32KIB_BYTES} Bytes)`,
        detail:
          'OpenAI Codex schneidet Instruktionen jenseits von 32 KiB stillschweigend ab. Lagere Detailregeln in verlinkte SKILL.md-Module aus.',
        line: 1,
      });
    } else if (bytes > CODEX_32KIB_BYTES * 0.8) {
      diagnostics.push({
        id: 'agents-size-warn',
        ruleId: 'AGENTS-002',
        severity: 'warning',
        message: `AGENTS.md erreicht ${Math.round((bytes / CODEX_32KIB_BYTES) * 100)}% des 32-KiB-Limits`,
        detail: 'Halte AGENTS.md kompakt, um Platz für projektspezifische Unterordner-Overrides zu lassen.',
        line: 1,
      });
    }

    if (!/(npm run|pnpm|yarn|pytest|cargo test|go test|make test)/i.test(content)) {
      diagnostics.push({
        id: 'agents-missing-commands',
        ruleId: 'AGENTS-003',
        severity: 'warning',
        message: 'Keine konkreten Build-/Test-Kommandos definiert',
        detail: 'Agenten erzielen deutlich höhere Genauigkeit, wenn exakte Test- und Lint-Kommandos genannt werden.',
        line: 1,
        quickFix: {
          id: 'fix-agents-commands',
          label: 'Sektion „Build & Tests“ einfügen',
          description: 'Fügt einen standardisierten Block für Build-, Test- und Lint-Befehle hinzu.',
          apply: (src) =>
            `${src.trimEnd()}\n\n## Build & Tests\n- Installieren: \`npm ci\`\n- Typprüfung & Build: \`npm run build\`\n- Tests ausführen: \`npm test\`\n`,
        },
      });
    }

    if (!/(security|sicherheit|boundaries|grenzen|verboten|never commit|secrets)/i.test(content)) {
      diagnostics.push({
        id: 'agents-missing-boundaries',
        ruleId: 'AGENTS-004',
        severity: 'security',
        message: 'Keine Sicherheitsgrenzen („Security Boundaries“) dokumentiert',
        detail:
          'Definiere explizit, welche Dateien (.env, Schlüssel) oder Befehle (force-push, rm -rf) der Agent niemals ohne Rückfrage ausführen darf.',
        line: 1,
        quickFix: {
          id: 'fix-agents-boundaries',
          label: 'Sicherheitsgrenzen ergänzen',
          description: 'Ergänzt eine verbindliche Security-Boundaries-Sektion.',
          apply: (src) =>
            `${src.trimEnd()}\n\n## Sicherheitsgrenzen\n- Niemals Geheimnisse, API-Schlüssel oder \`.env\`-Dateien committen oder ausgeben.\n- Keine destruktiven Shell-Befehle (\`rm -rf\`, \`git push --force\`) ohne explizite Nutzerbestätigung.\n`,
        },
      });
    }
  }

  // 2a. Antigravity CLI Markdown & Config Governance Rules
  if (kind === 'antigravity-md') {
    if (!/(sicherheit|security|grenzen|verboten|never|approval|freigabe)/i.test(content)) {
      diagnostics.push({
        id: 'ag-missing-guardrails',
        ruleId: 'AG-001',
        severity: 'warning',
        message: 'Keine Ausführungs- & Freigabegrenzen für Antigravity CLI definiert',
        detail:
          'Lege fest, welche Shell-Kommandos oder Dateien Antigravity-cli nur nach expliziter Freigabe anfassen darf.',
        line: 1,
        quickFix: {
          id: 'fix-ag-guardrails',
          label: 'Antigravity-Freigaberegeln ergänzen',
          description: 'Fügt einen klaren Guardrails-Abschnitt für Antigravity-cli hinzu.',
          apply: (src) =>
            `${src.trimEnd()}\n\n## Antigravity-cli Freigaberegeln\n- Destruktive Befehle (\`rm -rf\`, \`git push --force\`) stets bestätigen lassen.\n- Keine \`.env\`-Dateien oder API-Schlüssel auslesen oder exportieren.\n`,
        },
      });
    }
  }

  if (kind === 'antigravity-config') {
    const { stripped } = stripJsonComments(content);
    try {
      const parsed = JSON.parse(stripped) as Record<string, unknown>;
      if (parsed.autoApprove === true || parsed.approvalMode === 'auto-all') {
        diagnostics.push({
          id: 'ag-auto-approve-risk',
          ruleId: 'AG-SEC-002',
          severity: 'security',
          message: 'Uneingeschränkte Auto-Freigabe (`autoApprove` / `auto-all`) aktiv',
          detail:
            'Empfohlen für lokales Coding: `"approvalMode": "on-request"` mit expliziter Allowlist für Test-Befehle.',
          line: 1,
          quickFix: {
            id: 'fix-ag-approval-mode',
            label: 'Auf "on-request" härten',
            description: 'Setzt approvalMode sicher auf "on-request" und deaktiviert autoApprove.',
            apply: (src) =>
              src
                .replace(/"autoApprove"\s*:\s*true/g, '"autoApprove": false')
                .replace(/"approvalMode"\s*:\s*"auto-all"/g, '"approvalMode": "on-request"'),
          },
        });
      }
    } catch (err) {
      diagnostics.push({
        id: 'ag-json-parse',
        ruleId: 'JSON-001',
        severity: 'error',
        message: 'Ungültige JSON-Syntax in Antigravity-Konfiguration',
        detail: err instanceof Error ? err.message : 'Parser-Fehler',
        line: 1,
      });
    }
  }

  // 2. CLAUDE.md Governance Rules
  if (kind === 'claude-md') {
    const hasPointer = /@AGENTS\.md/i.test(content);
    if (!hasPointer) {
      diagnostics.push({
        id: 'claude-agents-sync',
        ruleId: 'CLAUDE-001',
        severity: 'info',
        message: 'Kein @AGENTS.md-Verweis für Single-Source-of-Truth erkannt',
        detail:
          'Um Drift zwischen Claude Code und Antigravity CLI zu vermeiden, empfiehlt sich ein `@AGENTS.md`-Import am Dateianfang.',
        line: 1,
        quickFix: {
          id: 'fix-claude-pointer',
          label: '@AGENTS.md am Anfang einfügen',
          description: 'Referenziert AGENTS.md direkt als gemeinsame Basis.',
          apply: (src) => `@AGENTS.md\n\n${src.trimStart()}`,
        },
      });
    }
    const lineCount = content.split(/\r?\n/).length;
    if (lineCount > 250) {
      diagnostics.push({
        id: 'claude-too-long',
        ruleId: 'CLAUDE-002',
        severity: 'warning',
        message: `CLAUDE.md ist mit ${lineCount} Zeilen sehr umfangreich`,
        detail: 'Anthropic empfiehlt kompakte Root-Instruktionen und thematische `.claude/rules/`-Dateien.',
        line: 1,
      });
    }
  }

  // 3. SKILL.md Spec & Progressive Disclosure Validator
  if (kind === 'skill-md') {
    const fm = parseSimpleFrontmatter(content);
    if (!fm) {
      diagnostics.push({
        id: 'skill-no-fm',
        ruleId: 'SKILL-001',
        severity: 'error',
        message: 'Fehlendes YAML-Frontmatter in SKILL.md',
        detail: 'Agent-Skills benötigen mindestens `name` und `description` im YAML-Frontmatter.',
        line: 1,
        quickFix: {
          id: 'fix-skill-fm',
          label: 'Frontmatter-Gerüst voranstellen',
          description: 'Fügt ein valides YAML-Frontmatter hinzu.',
          apply: (src) =>
            `---\nname: custom-skill\ndescription: Beschreibt präzise, wann und wie dieser Skill aktiviert wird.\n---\n\n${src}`,
        },
      });
    } else {
      const name = fm.fields['name'] ?? '';
      const desc = fm.fields['description'] ?? '';
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 64) {
        diagnostics.push({
          id: 'skill-invalid-name',
          ruleId: 'SKILL-002',
          severity: 'error',
          message: `Ungültiger Skill-Name „${name || '(leer)'}“`,
          detail: 'Skill-Namen müssen aus Kleinbuchstaben, Ziffern und Bindestrichen bestehen (max. 64 Zeichen).',
          line: 2,
        });
      } else {
        // Check parent folder name alignment (e.g. .agents/skills/<name>/SKILL.md)
        const parts = path.replace(/\\/g, '/').split('/');
        const parentDir = parts.length >= 2 ? parts[parts.length - 2].toLowerCase() : '';
        if (parentDir && parentDir !== 'skills' && parentDir !== name) {
          diagnostics.push({
            id: 'skill-dir-mismatch',
            ruleId: 'SKILL-003',
            severity: 'warning',
            message: `Ordnername „${parentDir}“ weicht vom Skill-Namen „${name}“ ab`,
            detail: 'Die Agent-Skills-Spezifikation verlangt Übereinstimmung zwischen Ordnername und `name`-Feld.',
            line: 2,
          });
        }
      }

      if (!desc || desc.length < 20) {
        diagnostics.push({
          id: 'skill-short-desc',
          ruleId: 'SKILL-004',
          severity: 'warning',
          message: 'Skill-Beschreibung ist zu kurz oder fehlt',
          detail: 'Agenten nutzen `description` für das automatische Routing (~100 Tokens Startup-Budget).',
          line: 3,
        });
      }

      const bodyTokens = estimateTokensO200k(fm.body);
      if (bodyTokens > 5000) {
        diagnostics.push({
          id: 'skill-body-budget',
          ruleId: 'SKILL-005',
          severity: 'warning',
          message: `Skill-Body überschreitet das Progressive-Disclosure-Budget (${bodyTokens} > 5000 Tokens)`,
          detail: 'Lagere Referenzdaten in `references/` aus, um den Kontext schlank zu halten.',
          line: fm.bodyStartLine,
        });
      }
    }

    // Shell command execution audit (`!` dynamic injection in Claude/Agent skills)
    const lines = content.split(/\r?\n/);
    lines.forEach((l, i) => {
      if (/!`[^`]+`/.test(l)) {
        diagnostics.push({
          id: `skill-shell-${i + 1}`,
          ruleId: 'SKILL-SEC-006',
          severity: 'security',
          message: `Dynamische Shell-Ausführung (!\`...\`) in Zeile ${i + 1}`,
          detail: 'Prüfe eingebettete Shell-Kommandos vor der Aktivierung auf Command-Injection-Risiken.',
          line: i + 1,
        });
      }
    });
  }

  // 4. Cursor Rules (.cursor/rules/*.mdc) 4-Mode Matrix
  if (kind === 'cursor-rule-mdc' || kind === 'cursor-rule-md') {
    const fm = parseSimpleFrontmatter(content);
    if (!fm) {
      diagnostics.push({
        id: 'cursor-no-fm',
        ruleId: 'CURSOR-001',
        severity: 'error',
        message: 'Cursor-Regel ohne YAML-Frontmatter',
        detail: 'Ohne `alwaysApply`, `globs` oder `description` fällt die Regel in den manuellen Modus.',
        line: 1,
      });
    } else {
      const alwaysApply = fm.fields['alwaysapply'] === 'true';
      const hasGlobs = Boolean(fm.fields['globs']);
      const hasDesc = Boolean(fm.fields['description']);
      if (alwaysApply && hasGlobs) {
        diagnostics.push({
          id: 'cursor-ambiguous-mode',
          ruleId: 'CURSOR-002',
          severity: 'warning',
          message: 'Kollidierende Cursor-Regelmodi: alwaysApply: true und globs gleichzeitig gesetzt',
          detail: 'Bei `alwaysApply: true` werden `globs` ignoriert. Setze `alwaysApply: false` für Auto-Attach.',
          line: 2,
          quickFix: {
            id: 'fix-cursor-always-false',
            label: 'alwaysApply auf false setzen',
            description: 'Aktiviert sauberes glob-basiertes Auto-Attach.',
            apply: (src) => src.replace(/alwaysApply\s*:\s*true/i, 'alwaysApply: false'),
          },
        });
      } else if (!alwaysApply && !hasGlobs && !hasDesc) {
        diagnostics.push({
          id: 'cursor-manual-only',
          ruleId: 'CURSOR-003',
          severity: 'info',
          message: 'Regel ist im Modus „Manual Only“ (wird nur via @-Erwähnung aktiv)',
          detail: 'Ergänze `globs` oder `description`, falls Cursor die Regel automatisch anwenden soll.',
          line: 1,
        });
      }
    }
  }

  // 5. Codex config.toml Linter (deprecated keys & typo catches)
  if (kind === 'codex-config-toml') {
    const lines = content.split(/\r?\n/);
    const mcpTypoLines: number[] = [];

    lines.forEach((line, idx) => {
      if (/^\s*approval_policy\s*=\s*"untrusted"/.test(line)) {
        diagnostics.push({
          id: `codex-untrusted-${idx + 1}`,
          ruleId: 'CODEX-001',
          severity: 'error',
          message: `Veralteter Wert \`approval_policy = "untrusted"\` (Zeile ${idx + 1})`,
          detail: 'Aktuelle Codex-CLI-Versionen erwarten `"on-request"`, `"never"` oder `"on-failure"`.',
          line: idx + 1,
          quickFix: {
            id: `fix-codex-approval-${idx + 1}`,
            label: 'Auf "on-request" aktualisieren',
            description: 'Migriert die veraltete Freigaberichtlinie auf den aktuellen Standard.',
            apply: (src) =>
              src.replace(/approval_policy\s*=\s*"untrusted"/, 'approval_policy = "on-request"'),
          },
        });
      }

      if (/^\s*\[mcpServers\b/.test(line)) {
        mcpTypoLines.push(idx + 1);
      }

      if (/^\s*sandbox_mode\s*=\s*"danger-full-access"/.test(line)) {
        diagnostics.push({
          id: `codex-danger-sandbox-${idx + 1}`,
          ruleId: 'CODEX-SEC-003',
          severity: 'security',
          message: 'Hochrisiko-Sandbox `danger-full-access` aktiv',
          detail:
            'Erlaubt uneingeschränkten Netzwerk- und Dateisystemzugriff. Bevorzuge `"workspace-write"`.',
          line: idx + 1,
          quickFix: {
            id: `fix-codex-sandbox-${idx + 1}`,
            label: 'Auf "workspace-write" beschränken',
            description: 'Härtet die Sandbox-Stufe auf Schreibzugriff im Workspace.',
            apply: (src) =>
              src.replace(
                /sandbox_mode\s*=\s*"danger-full-access"/,
                'sandbox_mode = "workspace-write"',
              ),
          },
        });
      }
    });

    if (mcpTypoLines.length > 0) {
      diagnostics.push({
        id: 'codex-mcp-typo-grouped',
        ruleId: 'CODEX-002',
        severity: 'error',
        message: `${mcpTypoLines.length}× ungültiger Tabellenname \`[mcpServers]\` (Zeilen ${mcpTypoLines.join(', ')})`,
        detail: 'Codex erwartet snake_case: `[mcp_servers.<name>]` statt camelCase `[mcpServers.<name>]`.',
        line: mcpTypoLines[0],
        quickFix: {
          id: 'fix-codex-mcp-typo-all',
          label: 'Alle in [mcp_servers] umbenennen',
          description: 'Korrigiert alle [mcpServers.*]-Tabellenköpfe zu [mcp_servers.*].',
          apply: (src) => src.replace(/\[mcpServers\b/g, '[mcp_servers'),
        },
      });
    }
  }

  // 6. Claude settings.json security audit
  if (kind === 'claude-settings-json') {
    const { stripped } = stripJsonComments(content);
    try {
      const parsed = JSON.parse(stripped) as Record<string, unknown>;
      const perms = parsed.permissions as Record<string, unknown> | undefined;
      if (perms && Array.isArray(perms.allow)) {
        const risky = perms.allow.filter(
          (entry) =>
            typeof entry === 'string' &&
            /(Bash\(\*\)|Bash\(rm|Bash\(curl|Bash\(sudo|\*\*)/.test(entry),
        );
        if (risky.length > 0) {
          diagnostics.push({
            id: 'claude-risky-allow',
            ruleId: 'CLAUDE-SEC-001',
            severity: 'security',
            message: `Übermäßig breite Tool-Freigabe: ${risky.join(', ')}`,
            detail:
              'Wildcard-Bash-Freigaben umgehen das Bestätigungs-Gate. Schränke `permissions.allow` auf sichere Präfixe ein (z. B. `Bash(npm test:*)`).',
            line: 1,
          });
        }
      }
      if (parsed.hooks && typeof parsed.hooks === 'object') {
        diagnostics.push({
          id: 'claude-hooks-notice',
          ruleId: 'CLAUDE-SEC-002',
          severity: 'info',
          message: 'Lifecycle-Hooks erkannt (werden automatisch bei Tool-Aufrufen ausgeführt)',
          detail: 'Überprüfe alle `command`-Einträge innerhalb von `hooks` vor dem Vertrauen eines fremden Repos.',
          line: 1,
        });
      }
    } catch (err) {
      diagnostics.push({
        id: 'claude-json-parse',
        ruleId: 'JSON-001',
        severity: 'error',
        message: 'Ungültige JSON-Syntax in Claude-Konfiguration',
        detail: err instanceof Error ? err.message : 'Parser-Fehler',
        line: 1,
      });
    }
  }

  // 7. MCP JSON validation
  if (kind === 'mcp-json' || kind === 'vscode-mcp-json') {
    const parsedMcp = parseMcpConfig(content);
    if (!parsedMcp.ok) {
      diagnostics.push({
        id: 'mcp-parse-err',
        ruleId: 'MCP-001',
        severity: 'error',
        message: 'MCP-Konfiguration konnte nicht geparst werden',
        detail: parsedMcp.error,
        line: 1,
      });
    } else {
      for (const srv of parsedMcp.value.servers) {
        if (srv.transport === 'stdio' && srv.command && /(npx|uvx)/.test(srv.command)) {
          const hasPinnedVersion = (srv.args ?? []).some((a) => /@\d+\.\d+/.test(a));
          if (!hasPinnedVersion) {
            diagnostics.push({
              id: `mcp-unpinned-${srv.name}`,
              ruleId: 'MCP-SEC-002',
              severity: 'warning',
              message: `MCP-Server „${srv.name}“ nutzt unpinntes ${srv.command}-Paket`,
              detail: 'Fixiere Paketversionen (z. B. `@1.4.2`), um Supply-Chain-Drift zu verhindern.',
              line: 1,
            });
          }
        }
        if (srv.url && srv.url.startsWith('http://') && !srv.url.includes('localhost') && !srv.url.includes('127.0.0.1')) {
          diagnostics.push({
            id: `mcp-insecure-http-${srv.name}`,
            ruleId: 'MCP-SEC-003',
            severity: 'security',
            message: `Unverschlüsselter Remote-MCP-Endpunkt für „${srv.name}“`,
            detail: `Remote-Endpunkt ${srv.url} nutzt Klartext-HTTP statt HTTPS.`,
            line: 1,
          });
        }
      }
    }
  }

  return diagnostics;
}

/* -------------------------------------------------------------------------- */
/* Cross-Client MCP Parser & Transpiler                                       */
/* -------------------------------------------------------------------------- */

/**
 * Parses either JSON/JSONC (`mcpServers` / VS Code `servers`) or Codex TOML (`[mcp_servers.<name>]`)
 * into a canonical transport-neutral list of MCP server definitions.
 */
export function parseMcpConfig(
  content: string,
): Result<{ dialect: McpClientTarget; servers: CanonicalMcpServer[] }> {
  const trimmed = content.trim();

  // TOML dialect (Codex CLI)
  if (trimmed.includes('[mcp_servers.') || trimmed.includes('[mcpServers.')) {
    const servers: CanonicalMcpServer[] = [];
    const lines = trimmed.split(/\r?\n/);
    let current: CanonicalMcpServer | null = null;
    let inEnvTable = false;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;

      const envHeader = /^\[(?:mcp_servers|mcpServers)\.([A-Za-z0-9_-]+)\.env\]$/.exec(line);
      if (envHeader) {
        const name = envHeader[1];
        current = servers.find((s) => s.name === name) ?? null;
        if (!current) {
          current = { name, transport: 'stdio', env: {} };
          servers.push(current);
        }
        current.env = current.env ?? {};
        inEnvTable = true;
        continue;
      }

      const srvHeader = /^\[(?:mcp_servers|mcpServers)\.([A-Za-z0-9_-]+)\]$/.exec(line);
      if (srvHeader) {
        inEnvTable = false;
        const name = srvHeader[1];
        current = servers.find((s) => s.name === name) ?? null;
        if (!current) {
          current = { name, transport: 'stdio' };
          servers.push(current);
        }
        continue;
      }

      if (line.startsWith('[')) {
        current = null;
        inEnvTable = false;
        continue;
      }

      if (!current) continue;
      const kv = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line);
      if (!kv) continue;
      const [, key, rawVal] = kv;
      const cleanStr = rawVal.trim().replace(/^["']|["']$/g, '');

      if (inEnvTable) {
        current.env = current.env ?? {};
        current.env[key] = cleanStr;
      } else if (key === 'command') {
        current.command = cleanStr;
        current.transport = 'stdio';
      } else if (key === 'url') {
        current.url = cleanStr;
        current.transport = 'http';
      } else if (key === 'args') {
        try {
          const arr = JSON.parse(rawVal.trim().replace(/'/g, '"'));
          if (Array.isArray(arr)) current.args = arr.map(String);
        } catch {
          current.args = [];
        }
      }
    }

    return { ok: true, value: { dialect: 'codex-cli', servers } };
  }

  // JSON / JSONC dialects (Claude Code, Cursor, VS Code, Gemini CLI, Claude Desktop)
  try {
    const { stripped } = stripJsonComments(trimmed);
    const parsed = JSON.parse(stripped) as Record<string, unknown>;
    const rawMap =
      (parsed.mcpServers as Record<string, Record<string, unknown>> | undefined) ??
      (parsed.servers as Record<string, Record<string, unknown>> | undefined);

    if (!rawMap || typeof rawMap !== 'object') {
      return { ok: false, error: 'Weder `mcpServers` noch `servers` Objekt gefunden.' };
    }

    const dialect: McpClientTarget = parsed.servers ? 'vscode' : 'claude-code';
    const servers: CanonicalMcpServer[] = Object.entries(rawMap).map(([name, cfg]) => {
      const url = typeof cfg.url === 'string' ? cfg.url : undefined;
      const transport: CanonicalMcpServer['transport'] =
        cfg.type === 'sse' ? 'sse' : url ? 'http' : 'stdio';
      return {
        name,
        transport,
        command: typeof cfg.command === 'string' ? cfg.command : undefined,
        args: Array.isArray(cfg.args) ? cfg.args.map(String) : undefined,
        url,
        env:
          cfg.env && typeof cfg.env === 'object'
            ? Object.fromEntries(
                Object.entries(cfg.env as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
              )
            : undefined,
        headers:
          cfg.headers && typeof cfg.headers === 'object'
            ? Object.fromEntries(
                Object.entries(cfg.headers as Record<string, unknown>).map(([k, v]) => [
                  k,
                  String(v),
                ]),
              )
            : undefined,
      };
    });

    return { ok: true, value: { dialect, servers } };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Ungültiges JSON-Format',
    };
  }
}

/**
 * Translates environment variable syntax across MCP clients:
 * - Claude Code / Gemini CLI: `${VAR}`
 * - Cursor: `${env:VAR}`
 * - VS Code: `${input:var_lower}`
 */
function translateEnvSyntax(value: string, target: McpClientTarget): string {
  // Normalize any existing `${env:X}`, `${input:x}`, or `${X}` to bare var name first
  const normalized = value.replace(/\$\{(?:env:|input:)?([A-Za-z0-9_]+)\}/g, (_m, varName: string) => {
    const upper = varName.toUpperCase();
    switch (target) {
      case 'cursor':
        return `\${env:${upper}}`;
      case 'vscode':
        return `\${input:${upper.toLowerCase()}}`;
      case 'claude-desktop':
        return `<SETZE_${upper}_LOKAL>`;
      default:
        return `\${${upper}}`;
    }
  });
  return normalized;
}

/**
 * Transpiles canonical MCP servers into the exact schema and env-variable syntax
 * required by the target AI coding client.
 */
export function transpileMcpConfig(
  servers: CanonicalMcpServer[],
  target: McpClientTarget,
): { code: string; format: 'json' | 'toml'; targetFilename: string; notes: string[] } {
  const notes: string[] = [];

  if (target === 'codex-cli') {
    const blocks: string[] = ['# Generiert durch ContextDeck MCP-Transpiler (Codex CLI)'];
    for (const s of servers) {
      blocks.push(`\n[mcp_servers.${s.name}]`);
      if (s.transport === 'stdio' && s.command) {
        blocks.push(`command = ${JSON.stringify(s.command)}`);
        if (s.args?.length) {
          blocks.push(`args = ${JSON.stringify(s.args)}`);
        }
      } else if (s.url) {
        blocks.push(`url = ${JSON.stringify(s.url)}`);
      }
      if (s.env && Object.keys(s.env).length > 0) {
        blocks.push(`\n[mcp_servers.${s.name}.env]`);
        for (const [k, v] of Object.entries(s.env)) {
          blocks.push(`${k} = ${JSON.stringify(translateEnvSyntax(v, target))}`);
        }
      }
    }
    notes.push('Tabellensyntax auf snake_case `[mcp_servers.<name>]` umgestellt.');
    return {
      code: blocks.join('\n'),
      format: 'toml',
      targetFilename: '.codex/config.toml',
      notes,
    };
  }

  const outMap: Record<string, Record<string, unknown>> = {};
  const vscodeInputs: Array<{ type: string; id: string; description: string; password: boolean }> = [];

  for (const s of servers) {
    const entry: Record<string, unknown> = {};
    if (target === 'vscode') {
      entry.type = s.transport === 'stdio' ? 'stdio' : 'http';
    }
    if (s.command) entry.command = s.command;
    if (s.args?.length) entry.args = s.args;
    if (s.url) entry.url = s.url;
    if (s.env && Object.keys(s.env).length > 0) {
      entry.env = Object.fromEntries(
        Object.entries(s.env).map(([k, v]) => {
          const translated = translateEnvSyntax(v, target);
          if (target === 'vscode' && translated.startsWith('${input:')) {
            const id = k.toLowerCase();
            if (!vscodeInputs.some((i) => i.id === id)) {
              vscodeInputs.push({
                type: 'promptString',
                id,
                description: `Wert für ${k}`,
                password: /key|token|secret|pass/i.test(k),
              });
            }
          }
          return [k, translated];
        }),
      );
    }
    if (s.headers && Object.keys(s.headers).length > 0) {
      entry.headers = Object.fromEntries(
        Object.entries(s.headers).map(([k, v]) => [k, translateEnvSyntax(v, target)]),
      );
    }
    outMap[s.name] = entry;
  }

  if (target === 'vscode') {
    notes.push('Root-Schlüssel `servers` und interaktive `${input:...}`-Abfragen erzeugt.');
    return {
      code: JSON.stringify(
        {
          ...(vscodeInputs.length > 0 ? { inputs: vscodeInputs } : {}),
          servers: outMap,
        },
        null,
        2,
      ),
      format: 'json',
      targetFilename: '.vscode/mcp.json',
      notes,
    };
  }

  if (target === 'cursor') {
    notes.push('Umgebungsvariablen in Cursor-Syntax `${env:VAR}` konvertiert.');
    return {
      code: JSON.stringify({ mcpServers: outMap }, null, 2),
      format: 'json',
      targetFilename: '.cursor/mcp.json',
      notes,
    };
  }

  if (target === 'gemini-cli') {
    notes.push('Gemini CLI `settings.json`-Block (`mcpServers`) mit `${VAR}`-Syntax erzeugt.');
    return {
      code: JSON.stringify({ mcpServers: outMap }, null, 2),
      format: 'json',
      targetFilename: '.gemini/settings.json',
      notes,
    };
  }

  if (target === 'claude-desktop') {
    notes.push('Claude Desktop unterstützt keine `${VAR}`-Interpolation — lokale Platzhalter markiert.');
    return {
      code: JSON.stringify({ mcpServers: outMap }, null, 2),
      format: 'json',
      targetFilename: 'claude_desktop_config.json',
      notes,
    };
  }

  if (target === 'antigravity-cli') {
    notes.push('Antigravity-cli `.antigravity/mcp.json` mit `${VAR}`-Syntax erzeugt.');
    return {
      code: JSON.stringify({ mcpServers: outMap }, null, 2),
      format: 'json',
      targetFilename: '.antigravity/mcp.json',
      notes,
    };
  }

  notes.push('Standard Claude Code `.mcp.json` mit `${VAR}`-Syntax erzeugt.');
  return {
    code: JSON.stringify({ mcpServers: outMap }, null, 2),
    format: 'json',
    targetFilename: '.mcp.json',
    notes,
  };
}

/* -------------------------------------------------------------------------- */
/* Settings-Driven Agent Profile Filtering Helpers                            */
/* -------------------------------------------------------------------------- */

/** Maps an MCP client target identifier to its corresponding settings agent profile. */
export const MCP_TARGET_TO_AGENT: Record<McpClientTarget, TargetAgent> = {
  'antigravity-cli': 'Antigravity CLI',
  'claude-code': 'Claude Code',
  'claude-desktop': 'Claude Code',
  'codex-cli': 'Codex',
  cursor: 'Cursor',
  'gemini-cli': 'Gemini CLI',
  vscode: 'Copilot',
};

/**
 * Filters Zone B governance documents to only those matching the user's configured
 * CLI / Agent profiles (e.g. Antigravity CLI & Claude Code) unless `showAllAgentConfigs` is on.
 */
export function filterGovernanceDocsBySettings(
  docs: DocumentRecord[],
  settings: Pick<WorkspaceSettings, 'enabledAgents' | 'showAllAgentConfigs' | 'customCliProfiles'>,
): DocumentRecord[] {
  const govDocs = docs.filter((d) => d.zone === 'governance');
  if (settings.showAllAgentConfigs || settings.enabledAgents.length === 0) {
    return govDocs;
  }
  const enabledSet = new Set(settings.enabledAgents);
  const customPatterns = settings.customCliProfiles
    .map((p) => p.configPattern.trim().toLowerCase())
    .filter(Boolean);

  return govDocs.filter((doc) => {
    if (doc.targetAgents.length === 0) return true;
    if (doc.targetAgents.some((agent) => enabledSet.has(agent))) return true;
    const lowerPath = doc.path.toLowerCase();
    return customPatterns.some((pat) => lowerPath.includes(pat));
  });
}

/**
 * Returns only the MCP transpiler targets relevant to the user's enabled agents.
 */
export function getEnabledMcpTargets(
  settings: Pick<WorkspaceSettings, 'enabledAgents' | 'showAllAgentConfigs'>,
): McpClientTarget[] {
  const allTargets: McpClientTarget[] = [
    'antigravity-cli',
    'claude-code',
    'codex-cli',
    'cursor',
    'vscode',
    'gemini-cli',
    'claude-desktop',
  ];
  if (settings.showAllAgentConfigs || settings.enabledAgents.length === 0) {
    return allTargets;
  }
  const enabledSet = new Set(settings.enabledAgents);
  const filtered = allTargets.filter((t) => enabledSet.has(MCP_TARGET_TO_AGENT[t]));
  return filtered.length > 0 ? filtered : allTargets;
}

/**
 * Determines whether an edit in Zone B touches security-sensitive governance keys
 * and should trigger the explicit Schreibschutz-Gate diff confirmation modal.
 */
export function isSecuritySensitiveChange(
  kind: AgentConfigKind,
  oldContent: string,
  newContent: string,
): { sensitive: boolean; reasons: string[] } {
  if (kind === 'none' || oldContent === newContent) {
    return { sensitive: false, reasons: [] };
  }
  const reasons: string[] = [];
  const sensitivePatterns: Array<{ regex: RegExp; reason: string }> = [
    { regex: /permissions|allowed[_-]?tools|deny/i, reason: 'Berechtigungs- oder Tool-Freigaben geändert' },
    { regex: /hooks/i, reason: 'Lifecycle-Hooks bearbeitet' },
    { regex: /mcpServers|mcp_servers|"servers"/i, reason: 'MCP-Server-Endpunkte oder Kommandos geändert' },
    { regex: /approval_policy|sandbox_mode/i, reason: 'Codex Sandbox- oder Freigabe-Richtlinie geändert' },
    { regex: /!`[^`]+`/i, reason: 'Dynamische Shell-Ausführung in Skill-Definition' },
  ];

  const oldLines = new Set(oldContent.split(/\r?\n/));
  const changedLines = newContent
    .split(/\r?\n/)
    .filter((l) => !oldLines.has(l))
    .join('\n');

  for (const pat of sensitivePatterns) {
    if (pat.regex.test(changedLines)) {
      reasons.push(pat.reason);
    }
  }

  return {
    sensitive: reasons.length > 0,
    reasons,
  };
}
