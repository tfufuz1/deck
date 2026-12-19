/**
 * @fileoverview Deterministic unit test suite (`node:test`) covering all pure core engines
 * of ContextDeck Studio: format detection, OKLCH contrast, token budget & cache linter,
 * two-stage secret scanner & redaction, Repomix prompt packer, Zone B agent governance linter,
 * Cross-Client MCP transpiler, Search DSL, loss-aware format converter, TextMate snippets,
 * text transformations, Myers diff, and CopyQ rules/merge.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  detectAgentConfig,
  filterGovernanceDocsBySettings,
  getEnabledMcpTargets,
  isSecuritySensitiveChange,
  lintAgentConfig,
  parseMcpConfig,
  transpileMcpConfig,
} from './agentGovernance.ts';
import {
  buildTokenBudgetReport,
  computeShannonEntropy,
  estimateTokensO200k,
  packDocumentsForPrompt,
  redactSecrets,
  scanForSecrets,
} from './aiAnalyzers.ts';
import {
  adjustSelectionIndent,
  computeTooltipPosition,
  createTextHistory,
  duplicateCurrentLine,
  findTextMatches,
  moveCurrentLine,
  pushTextHistory,
  redoTextHistory,
  replaceAllMatches,
  replaceSingleMatch,
  resolveNextListIndex,
  undoTextHistory,
} from './editorEditing.ts';
import {
  detectDocumentFormat,
  evaluateTagContrast,
  extractOutlineSymbols,
  resolveTagStyle,
} from './formatEngine.ts';
import {
  buildMarkdownToc,
  cycleMarkdownTaskState,
  formatMarkdownTables,
  handleMarkdownSmartEnter,
  insertMarkdownFootnote,
  insertMarkdownTable,
  insertObsidianCallout,
  toggleMarkdownHeading,
  toggleMarkdownInline,
  toggleMarkdownLinePrefix,
} from './markdownEditing.ts';
import {
  appendClipboardText,
  enqueueDocsToCopyGroup,
  findDuplicateWorkspaceDocIds,
  formatGroupedCopyText,
  popSequentialCopyItem,
  reorderCopyQueue,
  reorderCopyQueueById,
  resolveCopyQueueContents,
  stripUrlTrackingParams,
} from './clipboardQueue.ts';
import {
  computeLocalLineCol,
  computeLocalOffsetForLineCol,
  findBlockIndexAtLine,
  findBlockIndexAtOffset,
  mergeBlockWithPrevious,
  parseLivePreviewBlocks,
  spliceBlockEdit,
} from './livePreviewBlocks.ts';
import {
  computeLivePreviewDecorations,
  splitToLiveDocLines,
} from './obsidianLiveDecorations.ts';
import {
  DEFAULT_PANE_LAYOUT,
  PANE_LIMITS,
  clampPaneLayout,
  computeSafePaneWidth,
} from './paneLayout.ts';
import {
  DEFAULT_MOUNTED_PATHS,
  DEFAULT_WORKSPACE_SETTINGS,
  SEED_CLIPBOARD_RULES,
  SEED_DOCUMENTS,
  SEED_FOLDERS,
  SEED_SNIPPETS,
} from './seedData.ts';
import {
  buildFolderTree,
  computeFolderPath,
  computeVaultTagIndex,
  deleteFolderWithRehome,
  extractWikiLinks,
  findDocumentBacklinks,
  formatExtensionsSummary,
  getDescendantFolderIds,
  isValidParentMove,
  matchesMountedPathFilter,
  normalizePathPrefix,
  parseExtensionList,
  parseFrontmatterProperties,
  reparentOrReorderFolder,
  resolveMountedPathDocuments,
  resolveSnippetKind,
  resolveWikiLinkTarget,
} from './suiteHierarchy.ts';
import {
  applyTextTransform,
  buildFullTextExplorerMatches,
  computeLineDiff,
  computeMetricFilterCounts,
  convertStructuredFormat,
  evaluateClipboardRules,
  evaluateSearchDsl,
  expandTextMateSnippet,
  extractSearchHighlightMatchers,
  formatByteSize,
  highlightTextSegments,
  matchesMetricQuickFilter,
  mergeDocuments,
} from './workspaceTools.ts';

describe('Format Engine & OKLCH Visual System', () => {
  it('auto-detects all 6+1 LLM formats accurately', () => {
    assert.equal(detectDocumentFormat('{"a": 1, "b": [true]}').format, 'json');
    assert.equal(detectDocumentFormat('// comment\n{"a": 1,}').format, 'jsonc');
    assert.equal(
      detectDocumentFormat('<system>Hi</system>\n<instructions>Do X</instructions>').format,
      'xml',
    );
    assert.equal(
      detectDocumentFormat('[mcp_servers.fs]\ncommand = "npx"\nargs = ["-y"]').format,
      'toml',
    );
    assert.equal(detectDocumentFormat('name: test\ntrigger:\n  branch: main\n  mode: fast').format, 'yaml');
    assert.equal(detectDocumentFormat('# Title\n\n- [x] Task\n\n```ts\nconst x = 1;\n```').format, 'markdown');
    assert.equal(detectDocumentFormat('Just a plain sentence without structure.').format, 'plaintext');
  });

  it('produces deterministic OKLCH hues and passes WCAG AA contrast', () => {
    const styleA = resolveTagStyle('rubric', {});
    const styleB = resolveTagStyle('RUBRIC', {});
    assert.equal(styleA.hueDeg, styleB.hueDeg);

    const darkContrast = evaluateTagContrast(resolveTagStyle('instructions', {}), true);
    const lightContrast = evaluateTagContrast(resolveTagStyle('instructions', {}), false);
    assert.ok(darkContrast.ratio >= 4.5, `Dark contrast ${darkContrast.ratio} must be >= 4.5`);
    assert.ok(lightContrast.ratio >= 4.5, `Light contrast ${lightContrast.ratio} must be >= 4.5`);
  });

  it('extracts outline symbols for Markdown, XML, and TOML', () => {
    const xmlSymbols = extractOutlineSymbols(SEED_DOCUMENTS[0].content, 'xml');
    assert.ok(xmlSymbols.some((s) => s.label === '<instructions>'));
    const mdSymbols = extractOutlineSymbols('# One\n## Two\n', 'markdown');
    assert.equal(mdSymbols.length, 2);
  });
});

describe('AI Analyzers: Token Budget, Cache Linter, Secret Scanner & Prompt Packer', () => {
  it('estimates tokens and flags volatile prefix variables for Prompt Caching', () => {
    const prompt = `<documents>User input at {{TIMESTAMP}}</documents>\n<system>Static rules</system>`;
    const report = buildTokenBudgetReport(prompt);
    assert.ok(report.tokensO200k > 5);
    assert.equal(report.models.length, 4);
    assert.ok(
      report.cacheIssues.some((i) => i.message.includes('Volatiler Wert')),
      'Should flag {{TIMESTAMP}} in prefix',
    );
    assert.ok(
      report.cacheIssues.some((i) => i.id === 'cache-section-order'),
      'Should flag inverted section order',
    );
  });

  it('detects Stage 1 prefix secrets and Stage 2 high-entropy secrets, then redacts cleanly', () => {
    const sample = [
      'OPENAI_API_KEY=sk-proj-9kL2mN8pQ4rS7tU1vW5xY3zA6bC0dE2fG8hI4jK9lM',
      'DATABASE_URL=postgres://admin:S3cretP@ss!@db.local:5432/app',
      'SERVICE_SECRET=Xz9qL4mR8vK2pW7nB5cT1yH6jD3fG0sA8eU4iO9x',
      'REQUEST_UUID=550e8400-e29b-41d4-a716-446655440000', // UUID must NOT trigger Stage 2
    ].join('\n');

    assert.ok(computeShannonEntropy('Xz9qL4mR8vK2pW7nB5cT1yH6jD3fG0sA8eU4iO9x') >= 4.5);
    const findings = scanForSecrets(sample);
    assert.equal(findings.length, 3);
    assert.ok(findings.some((f) => f.stage === 'prefix' && f.ruleId === 'openai-key'));
    assert.ok(findings.some((f) => f.stage === 'entropy'));

    const { redactedText, redactionCount } = redactSecrets(sample, findings);
    assert.equal(redactionCount, 3);
    assert.ok(redactedText.includes('${OPENAI_API_KEY}'));
    assert.ok(redactedText.includes('${DATABASE_URL}'));
    assert.ok(redactedText.includes('${SERVICE_SECRET}'));
    assert.equal(scanForSecrets(redactedText).length, 0);
  });

  it('packs multiple documents with mandatory redaction and XML escaping', () => {
    const docs = SEED_DOCUMENTS.filter(
      (d) => d.id === 'doc-xml-architect' || d.id === 'doc-clip-secret-demo',
    );
    const packed = packDocumentsForPrompt(docs, {
      style: 'xml',
      includeDirectoryTree: true,
      includeLineNumbers: true,
      stripComments: false,
      removeEmptyLines: true,
      truncateBase64: true,
      redactSecrets: true,
      parsableEscape: true,
      maxTokensPerPart: 50000,
    });
    assert.equal(packed.parts.length, 1);
    assert.ok(packed.totalRedactions >= 3);
    assert.ok(packed.parts[0].includes('&lt;system&gt;'));
    assert.equal(scanForSecrets(packed.parts[0]).length, 0);
    assert.ok(estimateTokensO200k(packed.parts[0]) > 20);
  });
});

describe('Zone B Agent Governance & Cross-Client MCP Transpiler', () => {
  it('detects agent config kinds and produces Quick-Fixes for Codex config.toml', () => {
    const codexDoc = SEED_DOCUMENTS.find((d) => d.id === 'doc-gov-codex-toml')!;
    const detected = detectAgentConfig(codexDoc.path, codexDoc.content);
    assert.equal(detected.kind, 'codex-config-toml');

    const diags = lintAgentConfig(detected.kind, codexDoc.path, codexDoc.content);
    assert.ok(diags.some((d) => d.ruleId === 'CODEX-001'));
    assert.ok(diags.some((d) => d.ruleId === 'CODEX-002'));
    assert.ok(diags.some((d) => d.ruleId === 'CODEX-SEC-003'));

    // Apply all quick fixes sequentially and verify diagnostics clear
    let patched = codexDoc.content;
    for (const d of diags) {
      if (d.quickFix) patched = d.quickFix.apply(patched);
    }
    assert.ok(patched.includes('approval_policy = "on-request"'));
    assert.ok(patched.includes('[mcp_servers.filesystem]'));
    assert.ok(patched.includes('sandbox_mode = "workspace-write"'));
    assert.equal(lintAgentConfig(detected.kind, codexDoc.path, patched).length, 0);
  });

  it('transpiles MCP config across Claude Code, Cursor, VS Code, and Codex TOML', () => {
    const mcpDoc = SEED_DOCUMENTS.find((d) => d.id === 'doc-gov-mcp-json')!;
    const parsed = parseMcpConfig(mcpDoc.content);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.value.servers.length, 3);

    const cursorOut = transpileMcpConfig(parsed.value.servers, 'cursor');
    assert.ok(cursorOut.code.includes('${env:DATABASE_URL}'));

    const vscodeOut = transpileMcpConfig(parsed.value.servers, 'vscode');
    assert.ok(vscodeOut.code.includes('"servers"'));
    assert.ok(vscodeOut.code.includes('${input:database_url}'));

    const codexOut = transpileMcpConfig(parsed.value.servers, 'codex-cli');
    assert.equal(codexOut.format, 'toml');
    assert.ok(codexOut.code.includes('[mcp_servers.postgres-readonly]'));
  });

  it('flags security-sensitive diffs for Zone B Schreibschutz-Gate', () => {
    const before = '{"permissions": {"allow": ["Read"]}}';
    const after = '{"permissions": {"allow": ["Read", "Bash(*)"]}}';
    const check = isSecuritySensitiveChange('claude-settings-json', before, after);
    assert.equal(check.sensitive, true);
    assert.ok(check.reasons.length >= 1);
  });

  it('supports Antigravity CLI detection, linting quick-fixes, MCP transpilation, and settings filtering', () => {
    const agConfig = SEED_DOCUMENTS.find((d) => d.id === 'doc-gov-antigravity-config')!;
    const detected = detectAgentConfig(agConfig.path, agConfig.content);
    assert.equal(detected.kind, 'antigravity-config');
    assert.ok(detected.targetAgents.includes('Antigravity CLI'));

    const diags = lintAgentConfig(detected.kind, agConfig.path, agConfig.content);
    assert.ok(diags.some((d) => d.ruleId === 'AG-SEC-002'));
    const fixed = diags[0].quickFix!.apply(agConfig.content);
    assert.ok(fixed.includes('"approvalMode": "on-request"'));
    assert.equal(lintAgentConfig(detected.kind, agConfig.path, fixed).length, 0);

    const parsed = parseMcpConfig(agConfig.content);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      const agOut = transpileMcpConfig(parsed.value.servers, 'antigravity-cli');
      assert.equal(agOut.targetFilename, '.antigravity/mcp.json');
    }

    // Default settings only enable Antigravity CLI & Claude Code — Codex & Cursor-only files are filtered out
    const filteredDocs = filterGovernanceDocsBySettings(SEED_DOCUMENTS, DEFAULT_WORKSPACE_SETTINGS);
    assert.ok(filteredDocs.some((d) => d.id === 'doc-gov-antigravity-config'));
    assert.ok(filteredDocs.some((d) => d.id === 'doc-gov-claude-md'));
    assert.equal(filteredDocs.some((d) => d.id === 'doc-gov-codex-toml'), false);
    assert.equal(filteredDocs.some((d) => d.id === 'doc-gov-cursor-mdc'), false);

    const enabledTargets = getEnabledMcpTargets(DEFAULT_WORKSPACE_SETTINGS);
    assert.deepEqual(enabledTargets, ['antigravity-cli', 'claude-code', 'claude-desktop']);
  });
});

describe('Workspace Tools: Search DSL, Format Converter, Snippets, Diff & Clipboard Rules', () => {
  it('evaluates compound Search DSL queries with operators, negation, and OR', () => {
    const xmlDocs = SEED_DOCUMENTS.filter((d) => evaluateSearchDsl(d, 'format:xml xml:constraints'));
    assert.equal(xmlDocs.length, 1);
    assert.equal(xmlDocs[0].id, 'doc-xml-architect');

    const secretDocs = SEED_DOCUMENTS.filter((d) => evaluateSearchDsl(d, 'secret:true zone:workspace'));
    assert.equal(secretDocs.length, 1);
    assert.equal(secretDocs[0].id, 'doc-clip-secret-demo');

    const negated = SEED_DOCUMENTS.filter((d) =>
      evaluateSearchDsl(d, 'zone:governance -format:markdown'),
    );
    assert.ok(negated.every((d) => d.zone === 'governance' && d.format !== 'markdown'));
  });

  it('performs Loss-Aware JSONC -> TOML conversion with null & comment audit warnings', () => {
    const jsoncDoc = SEED_DOCUMENTS.find((d) => d.id === 'doc-jsonc-pipeline')!;
    const res = convertStructuredFormat(jsoncDoc.content, 'jsonc', 'toml', 'comment-out');
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.ok(res.value.warnings.some((w) => w.code === 'COMMENTS_DROPPED'));
    assert.ok(res.value.warnings.some((w) => w.code === 'TOML_NULL_UNSUPPORTED'));
    assert.ok(res.value.output.includes('# customEndpoint = ""'));
  });

  it('expands TextMate snippets, text transforms, Myers diffs, and CopyQ merge/rules', () => {
    const expanded = expandTextMateSnippet('<doc id="${1:1}" mode="${2|xml,md|}">$TM_SELECTED_TEXT</doc>', {
      selectedText: 'Hallo Welt',
    });
    assert.equal(expanded, '<doc id="1" mode="xml">Hallo Welt</doc>');

    assert.equal(applyTextTransform('helloWorld', 'kebab-case'), 'hello-world');
    assert.equal(applyTextTransform('b\na\nb', 'dedupe-lines'), 'b\na');

    const diff = computeLineDiff('a\nb\nc', 'a\nx\nc');
    assert.ok(diff.some((d) => d.type === 'remove' && d.text === 'b'));
    assert.ok(diff.some((d) => d.type === 'add' && d.text === 'x'));

    const ruleEval = evaluateClipboardRules('<system>hi</system>', 'KeePassXC', SEED_CLIPBOARD_RULES);
    assert.equal(ruleEval.ignored, true);

    const merged = mergeDocuments(SEED_DOCUMENTS.slice(0, 2), 'anthropic-xml');
    assert.equal(merged.format, 'xml');
    assert.ok(merged.content.includes('<documents>'));
  });

  it('evaluates size: DSL operator and metric quick-filter buckets accurately', () => {
    const workspaceDocs = SEED_DOCUMENTS.filter((d) => d.zone === 'workspace');
    const counts = computeMetricFilterCounts(workspaceDocs);

    assert.equal(
      counts.size['lt-512b'] + counts.size['512b-1kb'] + counts.size['gte-1kb'],
      workspaceDocs.length,
    );
    assert.equal(
      counts.tokens['lte-150'] + counts.tokens['151-300'] + counts.tokens['gt-300'],
      workspaceDocs.length,
    );

    const largeDocs = workspaceDocs.filter((d) =>
      matchesMetricQuickFilter(d, 'gte-1kb', 'all'),
    );
    assert.equal(largeDocs.length, counts.size['gte-1kb']);
    assert.ok(largeDocs.every((d) => evaluateSearchDsl(d, 'size:>=1kb')));

    const shortTokenDocs = workspaceDocs.filter((d) =>
      matchesMetricQuickFilter(d, 'all', 'lte-150'),
    );
    assert.equal(shortTokenDocs.length, counts.tokens['lte-150']);

    assert.equal(formatByteSize(420), '420 B');
    assert.equal(formatByteSize(1536), '1,5 KB');
  });

  it('extracts positive highlight matchers and builds deep-line full-text match snippets', () => {
    // Structural operators & negations should not generate highlight matchers
    const matchers = extractSearchHighlightMatchers(
      'format:xml tokens:>100 -verboten "Vanilla" /Prompt/i',
    );
    assert.equal(matchers.length, 2);

    const segs = highlightTextSegments('Ein Prompt für Vanilla-JS Prompts', matchers);
    assert.equal(segs.matchCount, 3);
    assert.equal(segs.segments.filter((s) => s.matched).length, 3);

    const xmlDoc = SEED_DOCUMENTS.find((d) => d.id === 'doc-xml-architect')!;
    const matches = buildFullTextExplorerMatches(xmlDoc, 'format:xml Refactorings', 2, 80);
    assert.equal(matches.hasHighlightTerms, true);
    assert.ok(matches.totalMatches >= 1);
    assert.ok(matches.contentMatches.length >= 1);
    assert.ok(matches.contentMatches[0].lineNumber > 1);
    assert.ok(
      matches.contentMatches[0].segments.some(
        (s) => s.matched && s.text.toLowerCase() === 'refactorings',
      ),
    );
  });
});

describe('Fast Editing: Undo/Redo History, Find & Replace, Line Editing & Tooltip Geometry', () => {
  it('maintains bounded undo/redo history and clears future on new push', () => {
    let h = createTextHistory('v0');
    h = pushTextHistory(h, 'v1');
    h = pushTextHistory(h, 'v2');
    h = pushTextHistory(h, 'v2'); // duplicate no-op
    assert.equal(h.past.length, 2);

    h = undoTextHistory(h);
    assert.equal(h.present, 'v1');
    assert.deepEqual(h.future, ['v2']);

    h = redoTextHistory(h);
    assert.equal(h.present, 'v2');

    h = undoTextHistory(h);
    h = pushTextHistory(h, 'v3');
    assert.equal(h.present, 'v3');
    assert.equal(h.future.length, 0);
  });

  it('finds and replaces matches accurately with case-sensitivity and whole-word options', () => {
    const sample = 'Alpha alpha ALPHA\nalphaBeta alpha';
    const insensitive = findTextMatches(sample, 'alpha');
    assert.equal(insensitive.length, 5);
    assert.equal(insensitive[3].line, 2);

    const wholeWord = findTextMatches(sample, 'alpha', { wholeWord: true });
    assert.equal(wholeWord.length, 4);

    const exactCase = findTextMatches(sample, 'Alpha', { caseSensitive: true });
    assert.equal(exactCase.length, 1);

    const singleReplaced = replaceSingleMatch(sample, exactCase[0], 'Omega');
    assert.ok(singleReplaced.startsWith('Omega alpha'));

    const allReplaced = replaceAllMatches(sample, 'alpha', 'beta', { wholeWord: true });
    assert.equal(allReplaced.count, 4);
    assert.equal(allReplaced.text, 'beta beta beta\nalphaBeta beta');
  });

  it('indents, outdents, duplicates, and moves lines cleanly', () => {
    const multi = 'line1\nline2\nline3';
    const indented = adjustSelectionIndent(multi, 0, 11, false);
    assert.equal(indented.text, '  line1\n  line2\nline3');

    const outdented = adjustSelectionIndent(indented.text, indented.selectionStart, indented.selectionEnd, true);
    assert.equal(outdented.text, multi);

    const dup = duplicateCurrentLine(multi, 8);
    assert.equal(dup.text, 'line1\nline2\nline2\nline3');

    const movedUp = moveCurrentLine(multi, 8, 'up');
    assert.equal(movedUp.text, 'line2\nline1\nline3');

    const movedDown = moveCurrentLine(multi, 2, 'down');
    assert.equal(movedDown.text, 'line2\nline1\nline3');
  });

  it('auto-flips and clamps floating tooltips inside viewport boundaries', () => {
    const bottomEdge = computeTooltipPosition(
      { top: 860, bottom: 892, left: 20, right: 52, width: 32, height: 32 },
      'bottom',
      1440,
      900,
    );
    assert.equal(bottomEdge.effectiveSide, 'top');
    assert.ok(bottomEdge.left >= 128);

    const topEdge = computeTooltipPosition(
      { top: 8, bottom: 40, left: 1400, right: 1432, width: 32, height: 32 },
      'top',
      1440,
      900,
    );
    assert.equal(topEdge.effectiveSide, 'bottom');
    assert.ok(topEdge.left <= 1440 - 128);
  });
});

describe('Suite Hierarchy: Dolphin/VSC Folder Tree, Obsidian Knowledge Graph & Library Classification', () => {
  it('builds nested folder trees with recursive counts, descendant lookup, and sorting', () => {
    const workspaceFolders = SEED_FOLDERS.filter((f) => f.zone === 'workspace');
    const workspaceDocs = SEED_DOCUMENTS.filter((d) => d.zone === 'workspace');

    const tree = buildFolderTree(workspaceFolders, workspaceDocs, 'default');
    assert.equal(tree[0].folder.kind, 'clipboard');

    const promptsNode = tree.find((n) => n.folder.id === 'folder-prompts');
    assert.ok(promptsNode, 'Expected root Prompts folder');
    assert.equal(promptsNode.children.length, 2);
    assert.ok(promptsNode.totalDocCount >= 1, 'Parent folder counts nested docs recursively');

    const descendants = getDescendantFolderIds(workspaceFolders, 'folder-prompts' as any);
    assert.equal(descendants.has('folder-prompts' as any), true);
    assert.equal(descendants.has('folder-prompts-arch' as any), true);
    assert.equal(descendants.has('folder-prompts-review' as any), true);

    assert.equal(
      computeFolderPath(workspaceFolders, 'folder-prompts-arch' as any),
      'Prompts/Architektur',
    );
    assert.equal(
      isValidParentMove(workspaceFolders, 'folder-prompts' as any, 'folder-prompts-arch' as any),
      false,
    );
    assert.equal(
      isValidParentMove(workspaceFolders, 'folder-snippets' as any, 'folder-prompts' as any),
      true,
    );

    const alphaTree = buildFolderTree(workspaceFolders, workspaceDocs, 'name-asc');
    assert.ok(
      alphaTree[0].folder.name.localeCompare(alphaTree[1].folder.name, 'de', {
        sensitivity: 'base',
      }) <= 0,
    );
  });

  it('safely deletes nested folders and re-homes affected documents to fallback inbox', () => {
    const workspaceFolders = SEED_FOLDERS.filter((f) => f.zone === 'workspace');
    const workspaceDocs = SEED_DOCUMENTS.filter((d) => d.zone === 'workspace');

    const res = deleteFolderWithRehome(
      workspaceFolders,
      workspaceDocs,
      'folder-prompts' as any,
      'folder-inbox' as any,
    );
    assert.equal(res.removedFolderIds.has('folder-prompts' as any), true);
    assert.equal(res.removedFolderIds.has('folder-prompts-arch' as any), true);
    assert.ok(res.rehomedDocCount >= 1);
    assert.equal(
      res.nextDocs.some((d) => d.folderId === 'folder-prompts-arch'),
      false,
    );
    assert.equal(res.nextDocs.length, workspaceDocs.length);
  });

  it('extracts Obsidian wiki-links, resolves backlinks, parses frontmatter, and indexes tags', () => {
    const workspaceDocs = SEED_DOCUMENTS.filter((d) => d.zone === 'workspace');
    const adrDoc = workspaceDocs.find((d) => d.id === 'doc-obsidian-adr');
    assert.ok(adrDoc, 'Expected seeded ADR knowledge note');

    const links = extractWikiLinks(adrDoc.content);
    assert.ok(links.length >= 2);
    assert.equal(links[0].target, 'Kontext-Briefing: Prompt-Caching Regeln');

    const resolved = resolveWikiLinkTarget(links[0].target, workspaceDocs);
    assert.equal(resolved?.id, 'doc-md-briefing');

    const backlinks = findDocumentBacklinks(adrDoc, workspaceDocs);
    assert.ok(backlinks.some((b) => b.sourceDocId === 'doc-md-briefing'));

    const props = parseFrontmatterProperties(adrDoc.content);
    assert.ok(props.some((p) => p.key === 'status' && p.value === 'verabschiedet'));

    const tagIndex = computeVaultTagIndex(workspaceDocs);
    assert.ok(tagIndex.length >= 5);
    assert.ok(tagIndex[0].count >= tagIndex[tagIndex.length - 1].count);
  });

  it('classifies seeded library items accurately into textblock and code-snippet pillars', () => {
    const textBlocks = SEED_SNIPPETS.filter((s) => resolveSnippetKind(s) === 'textblock');
    const codeSnippets = SEED_SNIPPETS.filter((s) => resolveSnippetKind(s) === 'code-snippet');
    assert.ok(textBlocks.length >= 4);
    assert.ok(codeSnippets.length >= 4);
  });

  it('normalizes mounted paths, parses extension filters, and matches recursive vs non-recursive Markdown files', () => {
    assert.equal(normalizePathPrefix('~/Notes/Vault///'), '~/Notes/Vault');
    assert.equal(normalizePathPrefix('C:\\Docs\\Markdown\\'), 'C:/Docs/Markdown');
    assert.deepEqual(parseExtensionList('.md, *.txt, YAML'), ['.md', '.txt', '.yaml']);
    assert.deepEqual(parseExtensionList('*'), ['*']);
    assert.equal(formatExtensionsSummary(['.md']), '*.md');

    const mdMount = DEFAULT_MOUNTED_PATHS[0];
    assert.equal(
      matchesMountedPathFilter('~/Notes/Wissens-Vault/release-checkliste.md', mdMount),
      true,
    );
    assert.equal(
      matchesMountedPathFilter('~/Notes/Wissens-Vault/meetings/sprint-notizen-q2.md', mdMount),
      true,
    );
    assert.equal(
      matchesMountedPathFilter('~/Notes/Wissens-Vault/meetings/sprint-notizen-q2.md', {
        ...mdMount,
        recursive: false,
      }),
      false,
    );
    assert.equal(
      matchesMountedPathFilter('~/Notes/Wissens-Vault/data.json', mdMount),
      false,
    );
    assert.equal(
      matchesMountedPathFilter('~/Notes/Wissens-Vault/release-checkliste.md', {
        ...mdMount,
        enabled: false,
      }),
      false,
    );

    const workspaceDocs = SEED_DOCUMENTS.filter((d) => d.zone === 'workspace');
    const matchedMd = resolveMountedPathDocuments(mdMount, workspaceDocs);
    assert.equal(matchedMd.length, 2);
    assert.ok(matchedMd.every((d) => d.path.endsWith('.md')));
  });

  it('steps cleanly across clipboard items with wrap-around, Home/End, PageUp/PageDown, and empty list handling', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'] as const;
    assert.deepEqual(resolveNextListIndex(ids, 'a', 'next'), { index: 1, id: 'b' });
    assert.deepEqual(resolveNextListIndex(ids, 'f', 'next'), { index: 0, id: 'a' });
    assert.deepEqual(resolveNextListIndex(ids, 'a', 'prev'), { index: 5, id: 'f' });
    assert.deepEqual(resolveNextListIndex(ids, 'a', 'prev', { wrap: false }), { index: 0, id: 'a' });
    assert.deepEqual(resolveNextListIndex(ids, 'c', 'first'), { index: 0, id: 'a' });
    assert.deepEqual(resolveNextListIndex(ids, 'c', 'last'), { index: 5, id: 'f' });
    assert.deepEqual(resolveNextListIndex(ids, 'a', 'pageDown', { pageSize: 4 }), { index: 4, id: 'e' });
    assert.deepEqual(resolveNextListIndex(ids, 'e', 'pageDown', { pageSize: 4 }), { index: 5, id: 'f' });
    assert.deepEqual(resolveNextListIndex(ids, 'c', 'pageUp', { pageSize: 5 }), { index: 0, id: 'a' });
    assert.deepEqual(resolveNextListIndex([], 'a', 'next'), { index: -1, id: null });
    assert.deepEqual(resolveNextListIndex(ids, null, 'next'), { index: 0, id: 'a' });
  });

  it('reparents, reorders, promotes to root, and blocks cycles when dragging folders in the sidebar', () => {
    const workspaceFolders = SEED_FOLDERS.filter((f) => f.zone === 'workspace');
    const workspaceDocs = SEED_DOCUMENTS.filter((d) => d.zone === 'workspace');

    // Nest "Vorlagen & Bausteine" inside "Wissensbasis"
    const nested = reparentOrReorderFolder(
      workspaceFolders,
      workspaceDocs,
      'folder-snippets' as any,
      'folder-notes' as any,
      'inside',
    );
    assert.equal(nested.changed, true);
    const movedSnip = nested.nextFolders.find((f) => f.id === 'folder-snippets');
    assert.equal(movedSnip?.parentId, 'folder-notes');
    assert.equal(movedSnip?.path, 'Wissensbasis/Vorlagen & Bausteine');

    // Reject cycle: cannot move "Prompts" into its own child "Prompts/Architektur"
    const cycle = reparentOrReorderFolder(
      workspaceFolders,
      workspaceDocs,
      'folder-prompts' as any,
      'folder-prompts-arch' as any,
      'inside',
    );
    assert.equal(cycle.changed, false);

    // Promote nested "Architektur" back to root level and verify doc path updates
    const promoted = reparentOrReorderFolder(
      workspaceFolders,
      workspaceDocs,
      'folder-prompts-arch' as any,
      null,
      'inside',
    );
    assert.equal(promoted.changed, true);
    const archRoot = promoted.nextFolders.find((f) => f.id === 'folder-prompts-arch');
    assert.equal(archRoot?.parentId, null);
    assert.equal(archRoot?.path, 'Architektur');

    // Reorder "Wissensbasis" before "Prompts"
    const reordered = reparentOrReorderFolder(
      workspaceFolders,
      workspaceDocs,
      'folder-notes' as any,
      'folder-prompts' as any,
      'before',
    );
    assert.equal(reordered.changed, true);
    const notesIdx = reordered.nextFolders.findIndex((f) => f.id === 'folder-notes');
    const promptsIdx = reordered.nextFolders.findIndex((f) => f.id === 'folder-prompts');
    assert.ok(notesIdx < promptsIdx);
  });

  it('applies Obsidian-style Markdown formatting, callouts, tables, TOC, footnotes, and smart Enter', () => {
    // Bold wrap & unwrap toggle
    const bolded = toggleMarkdownInline('Hallo Welt', 6, 10, 'bold');
    assert.equal(bolded.text, 'Hallo **Welt**');
    const unbolded = toggleMarkdownInline(bolded.text, bolded.selectionStart, bolded.selectionEnd, 'bold');
    assert.equal(unbolded.text, 'Hallo Welt');

    // Obsidian Highlight ==text==
    const hi = toggleMarkdownInline('Wichtig', 0, 7, 'highlight');
    assert.equal(hi.text, '==Wichtig==');

    // Heading set & toggle off
    const h2 = toggleMarkdownHeading('Abschnitt', 0, 9, 2);
    assert.equal(h2.text, '## Abschnitt');
    const hOff = toggleMarkdownHeading(h2.text, 0, h2.text.length, 2);
    assert.equal(hOff.text, 'Abschnitt');

    // Task list toggle & cycle checkbox state
    const task = toggleMarkdownLinePrefix('Prüfen', 0, 6, 'task');
    assert.equal(task.text, '- [ ] Prüfen');
    const done = cycleMarkdownTaskState(task.text, 0, task.text.length);
    assert.equal(done.text, '- [x] Prüfen');

    // Obsidian Callout
    const callout = insertObsidianCallout('', 0, 0, 'tip', { foldable: '-' });
    assert.ok(callout.text.startsWith('> [!tip]- Praxis-Tipp\n> '));

    // Markdown Table insert & column alignment formatter
    const tbl = insertMarkdownTable('', 0, 0, 3, 2);
    assert.ok(tbl.text.includes('| Spalte 1 | Spalte 2 | Spalte 3 |'));
    const messy = '| A | LangerHeader |\n|---|---|\n| 1234 | x |';
    const aligned = formatMarkdownTables(messy);
    assert.ok(aligned.includes('| A    | LangerHeader |'));
    assert.ok(aligned.includes('| 1234 | x            |'));

    // Auto Table of Contents
    const docMd = '---\ntitle: Demo\n---\n\n# Haupttitel\n\n## Abschnitt A\n\n### Detail 1\n';
    const toc = buildMarkdownToc(docMd);
    assert.ok(toc.includes('- [[#Haupttitel|Haupttitel]]'));
    assert.ok(toc.includes('  - [[#Abschnitt A|Abschnitt A]]'));
    assert.ok(toc.includes('    - [[#Detail 1|Detail 1]]'));

    // Footnote
    const fn = insertMarkdownFootnote('Aussage.', 8, 8);
    assert.ok(fn.text.includes('Aussage.[^1]'));
    assert.ok(fn.text.includes('[^1]: Quellenangabe oder Anmerkung'));

    // Smart Enter continues tasks & increments ordered list
    const nextTask = handleMarkdownSmartEnter('- [ ] Erster Punkt', 18, 18);
    assert.equal(nextTask?.text, '- [ ] Erster Punkt\n- [ ] ');
    const nextOrd = handleMarkdownSmartEnter('1. Schritt eins', 15, 15);
    assert.equal(nextOrd?.text, '1. Schritt eins\n2. ');
  });
});

describe('CopyQ Power-User Queue, Grouped Copy, Filters & Deduplication', () => {
  it('enqueues unique docs, reorders by index and ID, and formats grouped copy across all separators', () => {
    const sampleDocs = SEED_DOCUMENTS.filter((d) => d.zone === 'workspace').slice(0, 3);
    const { nextQueue: q1, addedCount } = enqueueDocsToCopyGroup([], sampleDocs);
    assert.equal(addedCount, 3);
    assert.equal(q1.length, 3);

    // Duplicate docId is ignored cleanly
    const dupRes = enqueueDocsToCopyGroup(q1, [sampleDocs[0]]);
    assert.equal(dupRes.addedCount, 0);
    assert.equal(dupRes.nextQueue.length, 3);

    // Reorder by index: move index 2 -> 0
    const moved = reorderCopyQueue(q1, 2, 0);
    assert.equal(moved[0].id, q1[2].id);
    assert.equal(moved[1].id, q1[0].id);

    // Reorder by ID: move moved[0] after moved[2]
    const movedAfter = reorderCopyQueueById(moved, moved[0].id, moved[2].id, 'after');
    assert.equal(movedAfter[2].id, moved[0].id);

    // Resolve live doc edits
    const editedDocs = sampleDocs.map((d, i) =>
      i === 0 ? { ...d, title: 'Geändert', content: 'Alpha' } : { ...d, content: i === 1 ? 'Beta' : 'Gamma' },
    );
    const resolved = resolveCopyQueueContents(q1, editedDocs);
    assert.equal(resolved[0].title, 'Geändert');

    // All 6 separators
    assert.equal(formatGroupedCopyText(resolved, 'paragraphs'), 'Alpha\n\nBeta\n\nGamma');
    assert.equal(formatGroupedCopyText(resolved, 'newline'), 'Alpha\nBeta\nGamma');
    assert.equal(formatGroupedCopyText(resolved, 'divider'), 'Alpha\n\n---\n\nBeta\n\n---\n\nGamma');
    assert.equal(formatGroupedCopyText(resolved, 'comma'), 'Alpha, Beta, Gamma');
    assert.equal(formatGroupedCopyText(resolved, 'numbered'), '1. Alpha\n2. Beta\n3. Gamma');
    const xmlOut = formatGroupedCopyText(resolved, 'xml');
    assert.ok(xmlOut.includes('<item index="1" title="Geändert">\nAlpha\n</item>'));
    assert.ok(xmlOut.includes('<item index="3"'));
  });

  it('pops items sequentially in FIFO (1->N) and LIFO (Stack N->1) order', () => {
    const queue = [
      { id: 'q1', title: 'Eins', content: '1' },
      { id: 'q2', title: 'Zwei', content: '2' },
      { id: 'q3', title: 'Drei', content: '3' },
    ];

    const fifo1 = popSequentialCopyItem(queue, 'fifo');
    assert.equal(fifo1.popped?.id, 'q1');
    assert.equal(fifo1.nextQueue.length, 2);

    const lifo1 = popSequentialCopyItem(queue, 'lifo');
    assert.equal(lifo1.popped?.id, 'q3');
    assert.equal(lifo1.nextQueue.length, 2);

    const empty = popSequentialCopyItem([], 'fifo');
    assert.equal(empty.popped, null);
  });

  it('strips URL tracking parameters, appends clipboard text cleanly, and deduplicates workspace clips', () => {
    const dirty =
      'Siehe https://example.com/docs?id=42&utm_source=newsletter&fbclid=abc123&lang=de und https://a.de/?gclid=xyz';
    const { cleaned, removedCount } = stripUrlTrackingParams(dirty);
    assert.equal(removedCount, 3);
    assert.ok(cleaned.includes('id=42'));
    assert.ok(cleaned.includes('lang=de'));
    assert.equal(cleaned.includes('utm_source'), false);
    assert.equal(cleaned.includes('fbclid'), false);
    assert.equal(cleaned.includes('gclid'), false);

    assert.equal(appendClipboardText('Erster Clip\n', '\nZweiter Clip'), 'Erster Clip\n\nZweiter Clip');
    assert.equal(appendClipboardText('', 'Neu'), 'Neu');

    const baseDoc = SEED_DOCUMENTS.find((d) => d.zone === 'workspace')!;
    const dupDocs = [
      { ...baseDoc, id: 'dup-newest' as any, pinned: false, updatedAt: '2026-05-02T10:00:00Z', content: 'Identischer Inhalt' },
      { ...baseDoc, id: 'dup-older' as any, pinned: false, updatedAt: '2026-05-01T10:00:00Z', content: '  Identischer Inhalt  ' },
      { ...baseDoc, id: 'dup-pinned' as any, pinned: true, updatedAt: '2026-04-01T10:00:00Z', content: 'Identischer Inhalt' },
    ];
    const duplicateIds = findDuplicateWorkspaceDocIds(dupDocs);
    // Pinned copy wins; both unpinned duplicates are flagged while pinned is never removed
    assert.equal(duplicateIds.includes('dup-pinned' as any), false);
    assert.equal(duplicateIds.length, 2);
  });
});

describe('Dynamic Edge-Resizer Pane Layout Geometry', () => {
  it('clamps out-of-range and NaN pane dimensions safely within limits', () => {
    const clamped = clampPaneLayout({
      sidebarWidth: 50,
      explorerWidth: 999,
      inspectorWidth: Number.NaN,
      editorSplitRatio: 0.95,
      comparePaneRatio: 0.1,
      mountedPathsHeight: 800,
    });
    assert.equal(clamped.sidebarWidth, PANE_LIMITS.sidebarWidth.min);
    assert.equal(clamped.explorerWidth, PANE_LIMITS.explorerWidth.max);
    assert.equal(clamped.inspectorWidth, PANE_LIMITS.inspectorWidth.min);
    assert.equal(clamped.editorSplitRatio, PANE_LIMITS.editorSplitRatio.max);
    assert.equal(clamped.comparePaneRatio, PANE_LIMITS.comparePaneRatio.min);
    assert.equal(clamped.mountedPathsHeight, PANE_LIMITS.mountedPathsHeight.max);
  });

  it('protects minimum central editor width when resizing panes on narrower viewports', () => {
    const safeExplorer = computeSafePaneWidth(
      'explorerWidth',
      500,
      { ...DEFAULT_PANE_LAYOUT, sidebarWidth: 260, inspectorWidth: 320 },
      { sidebar: true, explorer: true, inspector: true },
      1280,
      340,
    );
    // Remaining budget: 1280 - 260 - 320 - 340 = 360px
    assert.equal(safeExplorer, 360);

    // When inspector is hidden, full max width up to 500 is allowed
    const wideExplorer = computeSafePaneWidth(
      'explorerWidth',
      500,
      { ...DEFAULT_PANE_LAYOUT, sidebarWidth: 260, inspectorWidth: 320 },
      { sidebar: true, explorer: true, inspector: false },
      1280,
      340,
    );
    assert.equal(wideExplorer, 500);
  });
});

describe('Obsidian Live-Preview Block Parser & Cursor-Revealed Editing Engine', () => {
  it('segments Markdown into atomic obsidian blocks (frontmatter, heading, callout, task items, table, code, paragraph)', () => {
    const md = [
      '---',
      'title: Demo',
      '---',
      '',
      '# Haupttitel',
      '',
      'Ein **fetter** Absatz mit [[Verweis]].',
      '',
      '- [ ] Aufgabe eins',
      '- [x] Aufgabe zwei',
      '',
      '> [!tip] Hinweis',
      '> Details hier',
      '',
      '| A | B |',
      '|---|---|',
      '| 1 | 2 |',
      '',
      '```ts',
      'const x = 1;',
      '```',
    ].join('\n');

    const blocks = parseLivePreviewBlocks(md, 'markdown');
    assert.deepEqual(
      blocks.map((b) => b.kind),
      ['frontmatter', 'heading', 'paragraph', 'list-item', 'list-item', 'callout', 'table', 'code-fence'],
    );
    // Exact lossless slice invariant for every single block
    for (const blk of blocks) {
      assert.equal(md.slice(blk.startOffset, blk.endOffset), blk.raw);
    }

    // Splicing an edit on ONLY the heading preserves every other section byte-for-byte
    const headingBlk = blocks[1];
    const updated = spliceBlockEdit(md, headingBlk, '## Neuer Titel');
    assert.ok(updated.includes('## Neuer Titel'));
    assert.ok(updated.includes('- [ ] Aufgabe eins'));
    assert.ok(updated.includes('> [!tip] Hinweis'));
    assert.ok(updated.includes('const x = 1;'));
  });

  it('segments XML, TOML, and YAML into independent semantic sections and computes cross-block cursor positions', () => {
    const xmlDoc = SEED_DOCUMENTS.find((d) => d.id === 'doc-xml-architect')!;
    const xmlBlocks = parseLivePreviewBlocks(xmlDoc.content, 'xml');
    assert.ok(xmlBlocks.length >= 4);
    assert.equal(xmlBlocks[0].kind, 'xml-section');
    assert.equal(xmlBlocks[0].badge, '<system>');
    assert.equal(xmlBlocks[1].badge, '<instructions>');

    // Line & offset lookup map back to exact block
    const line6Idx = findBlockIndexAtLine(xmlBlocks, xmlBlocks[1].startLine);
    assert.equal(line6Idx, 1);
    const offIdx = findBlockIndexAtOffset(xmlBlocks, xmlBlocks[1].startOffset + 5);
    assert.equal(offIdx, 1);

    // Cross-block cursor column preservation
    const multiLine = 'Zeile eins\nZeile zwei lang';
    const pos = computeLocalLineCol(multiLine, 16); // line 1, col 5
    assert.deepEqual(pos, { line: 1, col: 5, lineCount: 2 });
    const firstLineCol5 = computeLocalOffsetForLineCol(multiLine, 'first', 5);
    assert.equal(firstLineCol5, 5);
    const lastLineCol5 = computeLocalOffsetForLineCol(multiLine, 'last', 5);
    assert.equal(lastLineCol5, 16);

    // Backspace at block index 0 merges cleanly with previous block
    const docTwo = 'Erster Absatz\n\nZweiter Absatz';
    const twoBlocks = parseLivePreviewBlocks(docTwo, 'markdown');
    const merged1 = mergeBlockWithPrevious(docTwo, twoBlocks, 1);
    assert.ok(merged1);
    assert.equal(merged1.nextContent, 'Erster Absatz\nZweiter Absatz');
  });
});

describe('Obsidian CodeMirror 6 Line-Level Live Preview Decoration Engine', () => {
  it('hides Markdown syntax on inactive lines and reveals ONLY the active cursor line cleanly', () => {
    const sample = [
      '---',
      'title: Caching',
      '---',
      '',
      '# Haupttitel',
      'Text mit **fett**, *kursiv*, `code` und [[ZielNotiz|Alias]].',
      '- [ ] Offene Aufgabe',
      '- [x] Erledigte Aufgabe',
      '> [!tip] Hinweis',
      '> Zitat-Inhalt',
      '```json',
      '{ "ok": true }',
      '```',
    ].join('\n');

    const lines = splitToLiveDocLines(sample);

    // 1. Unfocused (empty activeLines) -> ALL syntax lines rendered as Live Preview
    const unfocused = computeLivePreviewDecorations(lines, 'markdown', new Set());
    assert.ok(
      unfocused.replaces.some(
        (r) => r.lineNumber === 5 && r.from === lines[4].from && r.to === lines[4].from + 2,
      ),
    );
    assert.ok(unfocused.replaces.filter((r) => r.lineNumber === 6).length >= 8);
    assert.ok(
      unfocused.replaces.some(
        (r) => r.lineNumber === 7 && r.widget?.kind === 'checkbox' && !r.widget.checked,
      ),
    );
    assert.ok(
      unfocused.replaces.some(
        (r) => r.lineNumber === 8 && r.widget?.kind === 'checkbox' && r.widget.checked,
      ),
    );
    assert.ok(
      unfocused.replaces.some((r) => r.lineNumber === 9 && r.widget?.kind === 'callout-header'),
    );
    assert.ok(
      unfocused.replaces.some(
        (r) => r.lineNumber === 11 && r.widget?.kind === 'code-open' && r.widget.lang === 'json',
      ),
    );

    // 2. Cursor on line 6 -> ZERO replaces on line 6, while line 5 & line 7 remain Live Preview!
    const line6Active = computeLivePreviewDecorations(lines, 'markdown', new Set([6]));
    assert.equal(line6Active.replaces.filter((r) => r.lineNumber === 6).length, 0);
    assert.ok(
      line6Active.lineClasses.some(
        (lc) => lc.lineNumber === 6 && lc.className.includes('cm-obs-active-line'),
      ),
    );
    assert.ok(line6Active.replaces.some((r) => r.lineNumber === 5));
    assert.ok(
      line6Active.replaces.some((r) => r.lineNumber === 7 && r.widget?.kind === 'checkbox'),
    );

    // 3. ArrowDown to line 7 -> line 6 snaps back to Live Preview, ONLY line 7 becomes raw normal text!
    const line7Active = computeLivePreviewDecorations(lines, 'markdown', new Set([7]));
    assert.equal(line7Active.replaces.filter((r) => r.lineNumber === 7).length, 0);
    assert.ok(line7Active.replaces.filter((r) => r.lineNumber === 6).length >= 8);
  });

  it('produces strictly non-overlapping replace ranges across all seeded Markdown and XML documents', () => {
    for (const doc of SEED_DOCUMENTS) {
      const lines = splitToLiveDocLines(doc.content);
      const plan = computeLivePreviewDecorations(lines, doc.format, new Set());
      const sorted = [...plan.replaces].sort((a, b) => a.from - b.from || a.to - b.to);
      for (let i = 0; i < sorted.length; i++) {
        assert.ok(sorted[i].from < sorted[i].to, `Invalid empty replace in ${doc.id}`);
        if (i > 0) {
          assert.ok(
            sorted[i - 1].to <= sorted[i].from,
            `Overlapping replace in ${doc.id}: [${sorted[i - 1].from},${sorted[i - 1].to}] vs [${sorted[i].from},${sorted[i].to}]`,
          );
        }
      }
    }

    const xmlDoc = SEED_DOCUMENTS.find((d) => d.id === 'doc-xml-architect')!;
    const xmlLines = splitToLiveDocLines(xmlDoc.content);
    const activeLine1 = computeLivePreviewDecorations(xmlLines, 'xml', new Set([1]));
    assert.equal(activeLine1.replaces.filter((r) => r.lineNumber === 1).length, 0);
    assert.ok(activeLine1.replaces.some((r) => r.lineNumber > 1 && r.widget?.kind === 'xml-tag'));
  });
});





