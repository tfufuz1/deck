/**
 * @fileoverview Pure, DOM-free engines for ContextDeck Studio Suite:
 * 1. Dolphin / VS Code Hierarchical Folder Tree (nested folders, recursive counts,
 *    sorting, cycle-safe reparenting, cascading deletion with safe document re-homing).
 * 2. Obsidian-Style Document Knowledge Engine (Wiki-Link extraction `[[Target|Alias]]`,
 *    Backlinks discovery, YAML Frontmatter properties parser, Vault Tag Index).
 *
 * Strictly pure TypeScript with zero React/DOM dependencies for deterministic `node:test` coverage.
 *
 * @module core/suiteHierarchy
 */

import type {
  DocId,
  DocumentRecord,
  FolderId,
  FolderNode,
  FolderTreeSortMode,
  MountedPathConfig,
  SnippetDefinition,
  SnippetKind,
} from './types.ts';

/* -------------------------------------------------------------------------- */
/* 1. Dolphin / VS Code Hierarchical Folder Tree Engine                       */
/* -------------------------------------------------------------------------- */

export interface FolderTreeItem {
  folder: FolderNode;
  depth: number;
  directDocCount: number;
  totalDocCount: number;
  children: FolderTreeItem[];
}

/**
 * Returns a Set containing `rootId` and all nested descendant FolderIds.
 * Used when clicking a parent folder in the Dolphin/VSC tree so all documents
 * inside nested subfolders are also shown.
 */
export function getDescendantFolderIds(
  folders: readonly FolderNode[],
  rootId: FolderId,
): Set<FolderId> {
  const result = new Set<FolderId>([rootId]);
  const childrenByParent = new Map<FolderId, FolderId[]>();

  for (const f of folders) {
    if (f.parentId) {
      const list = childrenByParent.get(f.parentId) ?? [];
      list.push(f.id);
      childrenByParent.set(f.parentId, list);
    }
  }

  const queue: FolderId[] = [rootId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const kids = childrenByParent.get(current) ?? [];
    for (const kid of kids) {
      if (!result.has(kid)) {
        result.add(kid);
        queue.push(kid);
      }
    }
  }

  return result;
}

/**
 * Computes the canonical slash-separated path of a folder by walking its ancestors.
 */
export function computeFolderPath(folders: readonly FolderNode[], folderId: FolderId): string {
  const byId = new Map<FolderId, FolderNode>(folders.map((f) => [f.id, f]));
  const segments: string[] = [];
  const visited = new Set<FolderId>();
  let curr: FolderNode | undefined = byId.get(folderId);

  while (curr && !visited.has(curr.id)) {
    visited.add(curr.id);
    segments.unshift(curr.name);
    curr = curr.parentId ? byId.get(curr.parentId) : undefined;
  }
  return segments.join('/');
}

/**
 * Checks whether moving `folderId` under `targetParentId` is valid (no self-parenting or cycles).
 */
export function isValidParentMove(
  folders: readonly FolderNode[],
  folderId: FolderId,
  targetParentId: FolderId | null,
): boolean {
  if (targetParentId === null) return true;
  if (targetParentId === folderId) return false;
  const descendants = getDescendantFolderIds(folders, folderId);
  return !descendants.has(targetParentId);
}

export type FolderDropPlacement = 'before' | 'inside' | 'after';

/**
 * Pure, cycle-safe Dolphin/VS Code/Obsidian sidebar Drag-and-Drop engine for folders:
 * - `placement === 'inside'`: Nests `sourceFolderId` inside `targetFolderId` (or promotes to root if `targetFolderId === null`)
 * - `placement === 'before' | 'after'`: Moves `sourceFolderId` to the same parent level as `targetFolderId`
 *   and reorders it directly before or after `targetFolderId`
 * Automatically recalculates canonical slash-paths for all moved folders and updates document paths.
 */
export function reparentOrReorderFolder(
  folders: readonly FolderNode[],
  docs: readonly DocumentRecord[],
  sourceFolderId: FolderId,
  targetFolderId: FolderId | null,
  placement: FolderDropPlacement = 'inside',
): {
  changed: boolean;
  nextFolders: FolderNode[];
  nextDocs: DocumentRecord[];
} {
  const source = folders.find((f) => f.id === sourceFolderId);
  if (!source || source.kind === 'clipboard') {
    return { changed: false, nextFolders: [...folders], nextDocs: [...docs] };
  }

  if (targetFolderId === sourceFolderId) {
    return { changed: false, nextFolders: [...folders], nextDocs: [...docs] };
  }

  const target: FolderNode | null = targetFolderId
    ? (folders.find((f) => f.id === targetFolderId) ?? null)
    : null;
  if (targetFolderId && !target) {
    return { changed: false, nextFolders: [...folders], nextDocs: [...docs] };
  }
  if (target && target.zone !== source.zone) {
    return { changed: false, nextFolders: [...folders], nextDocs: [...docs] };
  }

  const nextParentId: FolderId | null =
    target === null
      ? null
      : placement === 'inside'
        ? target.id
        : target.parentId;

  if (!isValidParentMove(folders, sourceFolderId, nextParentId)) {
    return { changed: false, nextFolders: [...folders], nextDocs: [...docs] };
  }

  // Prevent moving before the anchored clipboard inbox at root level
  if (target?.kind === 'clipboard' && placement === 'before') {
    return { changed: false, nextFolders: [...folders], nextDocs: [...docs] };
  }

  const movedNode: FolderNode = { ...source, parentId: nextParentId };
  const withoutSource = folders.filter((f) => f.id !== sourceFolderId);

  let reordered: FolderNode[];
  if (target && (placement === 'before' || placement === 'after')) {
    const targetIdx = withoutSource.findIndex((f) => f.id === target.id);
    if (targetIdx === -1) {
      reordered = [...withoutSource, movedNode];
    } else {
      const insertIdx = placement === 'before' ? targetIdx : targetIdx + 1;
      reordered = [
        ...withoutSource.slice(0, insertIdx),
        movedNode,
        ...withoutSource.slice(insertIdx),
      ];
    }
  } else {
    // 'inside' or root promotion: append cleanly after siblings
    reordered = [...withoutSource, movedNode];
  }

  // Recompute canonical paths for all folders
  const nextFolders = reordered.map((f) => ({
    ...f,
    path: computeFolderPath(reordered, f.id),
  }));

  const pathById = new Map<FolderId, string>(nextFolders.map((f) => [f.id, f.path]));
  const movedSubtreeIds = getDescendantFolderIds(nextFolders, sourceFolderId);

  const nextDocs = docs.map((d) => {
    if (!movedSubtreeIds.has(d.folderId)) return d;
    const newFolderPath = pathById.get(d.folderId);
    if (!newFolderPath) return d;
    const filename = d.path.split('/').pop() ?? `${d.title}.txt`;
    return {
      ...d,
      path: `${newFolderPath}/${filename}`,
    };
  });

  // Check if anything actually changed (order or parentId)
  const sameOrder =
    folders.length === nextFolders.length &&
    folders.every(
      (f, i) => f.id === nextFolders[i].id && f.parentId === nextFolders[i].parentId,
    );

  if (sameOrder) {
    return { changed: false, nextFolders: [...folders], nextDocs: [...docs] };
  }

  return { changed: true, nextFolders, nextDocs };
}

function compareTreeItems(a: FolderTreeItem, b: FolderTreeItem, sortMode: FolderTreeSortMode): number {
  if (sortMode === 'default') {
    // Keep primary Clipboard Inbox pinned first, then preserve natural order / name
    if (a.folder.kind === 'clipboard' && b.folder.kind !== 'clipboard') return -1;
    if (b.folder.kind === 'clipboard' && a.folder.kind !== 'clipboard') return 1;
    return 0;
  }
  if (sortMode === 'name-asc') {
    return a.folder.name.localeCompare(b.folder.name, 'de', { sensitivity: 'base' });
  }
  if (sortMode === 'name-desc') {
    return b.folder.name.localeCompare(a.folder.name, 'de', { sensitivity: 'base' });
  }
  // count-desc
  if (b.totalDocCount !== a.totalDocCount) {
    return b.totalDocCount - a.totalDocCount;
  }
  return a.folder.name.localeCompare(b.folder.name, 'de', { sensitivity: 'base' });
}

/**
 * Builds a nested Dolphin / VS Code-style folder tree with direct and recursive document counts,
 * sorted according to `sortMode`. Orphaned folders whose `parentId` no longer exists are
 * promoted safely to root level.
 */
export function buildFolderTree(
  folders: readonly FolderNode[],
  docs: readonly DocumentRecord[],
  sortMode: FolderTreeSortMode = 'default',
): FolderTreeItem[] {
  const folderIds = new Set<FolderId>(folders.map((f) => f.id));
  const directCounts = new Map<FolderId, number>();

  for (const doc of docs) {
    directCounts.set(doc.folderId, (directCounts.get(doc.folderId) ?? 0) + 1);
  }

  const childrenMap = new Map<FolderId | null, FolderNode[]>();
  for (const folder of folders) {
    const effectiveParent =
      folder.parentId && folderIds.has(folder.parentId) && folder.parentId !== folder.id
        ? folder.parentId
        : null;
    const list = childrenMap.get(effectiveParent) ?? [];
    list.push(folder);
    childrenMap.set(effectiveParent, list);
  }

  const visited = new Set<FolderId>();

  const buildLevel = (parentId: FolderId | null, depth: number): FolderTreeItem[] => {
    const rawList = childrenMap.get(parentId) ?? [];
    const items: FolderTreeItem[] = [];

    for (const folder of rawList) {
      if (visited.has(folder.id)) continue;
      visited.add(folder.id);

      const children = buildLevel(folder.id, depth + 1);
      const directDocCount = directCounts.get(folder.id) ?? 0;
      const totalDocCount =
        directDocCount + children.reduce((acc, child) => acc + child.totalDocCount, 0);

      items.push({
        folder,
        depth,
        directDocCount,
        totalDocCount,
        children,
      });
    }

    if (sortMode !== 'default') {
      items.sort((a, b) => compareTreeItems(a, b, sortMode));
    } else if (depth === 0) {
      // Clipboard inbox always anchors at top of root level
      items.sort((a, b) => compareTreeItems(a, b, 'default'));
    }

    return items;
  };

  return buildLevel(null, 0);
}

/**
 * Flattens a folder tree into indentation-ordered select options (e.g. `Prompts / Architektur`).
 */
export function flattenFolderTree(
  tree: readonly FolderTreeItem[],
): Array<{ folder: FolderNode; depth: number; displayPath: string }> {
  const out: Array<{ folder: FolderNode; depth: number; displayPath: string }> = [];
  const walk = (nodes: readonly FolderTreeItem[], prefix: string[]) => {
    for (const item of nodes) {
      const trail = [...prefix, item.folder.name];
      out.push({
        folder: item.folder,
        depth: item.depth,
        displayPath: trail.join(' / '),
      });
      if (item.children.length > 0) {
        walk(item.children, trail);
      }
    }
  };
  walk(tree, []);
  return out;
}

/**
 * Safely removes a folder and its nested subfolders, moving all affected documents into
 * `fallbackFolderId` so no user content is ever lost.
 */
export function deleteFolderWithRehome(
  folders: readonly FolderNode[],
  docs: readonly DocumentRecord[],
  targetFolderId: FolderId,
  fallbackFolderId: FolderId,
): {
  nextFolders: FolderNode[];
  nextDocs: DocumentRecord[];
  removedFolderIds: Set<FolderId>;
  rehomedDocCount: number;
} {
  const removedFolderIds = getDescendantFolderIds(folders, targetFolderId);
  // Never delete the fallback folder itself
  removedFolderIds.delete(fallbackFolderId);

  const nextFolders = folders.filter((f) => !removedFolderIds.has(f.id));
  const fallbackFolder = nextFolders.find((f) => f.id === fallbackFolderId);
  let rehomedDocCount = 0;

  const nextDocs = docs.map((d) => {
    if (!removedFolderIds.has(d.folderId)) return d;
    rehomedDocCount += 1;
    const filename = d.path.split('/').pop() ?? `${d.title}.txt`;
    return {
      ...d,
      folderId: fallbackFolderId,
      path: fallbackFolder ? `${fallbackFolder.path}/${filename}` : d.path,
    };
  });

  return { nextFolders, nextDocs, removedFolderIds, rehomedDocCount };
}

/* -------------------------------------------------------------------------- */
/* 2. Obsidian-Style Knowledge Graph: Wiki-Links, Backlinks & Frontmatter     */
/* -------------------------------------------------------------------------- */

export interface WikiLinkRef {
  raw: string;
  target: string;
  alias: string;
  line: number;
}

export interface DocumentBacklink {
  sourceDocId: DocId;
  sourceTitle: string;
  sourceFolderId: FolderId;
  line: number;
  excerpt: string;
  matchType: 'wikilink' | 'shared-tag';
  sharedTag?: string;
}

export interface FrontmatterProperty {
  key: string;
  value: string;
}

/**
 * Extracts all Obsidian-style `[[Target]]` and `[[Target|Alias]]` wiki-links from content.
 */
export function extractWikiLinks(content: string): WikiLinkRef[] {
  const links: WikiLinkRef[] = [];
  const lines = content.split(/\r?\n/);
  const rx = /\[\[([^[\]|]+?)(?:\|([^[\]]+?))?\]\]/g;

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    rx.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rx.exec(lineText)) !== null) {
      const target = m[1].trim();
      if (!target) continue;
      const alias = (m[2] ?? target).trim();
      links.push({
        raw: m[0],
        target,
        alias,
        line: i + 1,
      });
    }
  }
  return links;
}

/**
 * Resolves a Wiki-Link target string against existing documents (case-insensitive title or filename stem).
 */
export function resolveWikiLinkTarget(
  target: string,
  docs: readonly DocumentRecord[],
): DocumentRecord | null {
  const needle = target.trim().toLowerCase();
  if (!needle) return null;

  // 1. Exact title match
  const exact = docs.find((d) => d.title.trim().toLowerCase() === needle);
  if (exact) return exact;

  // 2. Filename stem match
  const byStem = docs.find((d) => {
    const file = (d.path.split('/').pop() ?? '').toLowerCase();
    const stem = file.replace(/\.[^.]+$/, '');
    return stem === needle || file === needle;
  });
  if (byStem) return byStem;

  // 3. Substring title match (only if unambiguous / short query >= 4 chars)
  if (needle.length >= 4) {
    const partial = docs.find((d) => d.title.toLowerCase().includes(needle));
    if (partial) return partial;
  }

  return null;
}

/**
 * Discovers all Obsidian-style Backlinks referencing `targetDoc` via explicit `[[Wiki-Links]]`.
 */
export function findDocumentBacklinks(
  targetDoc: DocumentRecord,
  allDocs: readonly DocumentRecord[],
): DocumentBacklink[] {
  const results: DocumentBacklink[] = [];
  const targetTitleLower = targetDoc.title.trim().toLowerCase();
  const targetFile = (targetDoc.path.split('/').pop() ?? '').toLowerCase();
  const targetStem = targetFile.replace(/\.[^.]+$/, '');

  for (const doc of allDocs) {
    if (doc.id === targetDoc.id) continue;
    const links = extractWikiLinks(doc.content);
    const lines = doc.content.split(/\r?\n/);

    let matchedLink: WikiLinkRef | null = null;
    for (const link of links) {
      const norm = link.target.toLowerCase();
      if (
        norm === targetTitleLower ||
        norm === targetStem ||
        norm === targetFile ||
        (norm.length >= 4 && targetTitleLower.includes(norm))
      ) {
        matchedLink = link;
        break;
      }
    }

    if (matchedLink) {
      const lineStr = (lines[matchedLink.line - 1] ?? '').trim();
      results.push({
        sourceDocId: doc.id,
        sourceTitle: doc.title,
        sourceFolderId: doc.folderId,
        line: matchedLink.line,
        excerpt: lineStr.length > 110 ? `${lineStr.slice(0, 107)}…` : lineStr,
        matchType: 'wikilink',
      });
    }
  }

  return results;
}

/**
 * Parses leading YAML frontmatter (`---\nkey: value\n---`) into structured Obsidian properties.
 */
export function parseFrontmatterProperties(content: string): FrontmatterProperty[] {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!match) return [];

  const props: FrontmatterProperty[] = [];
  const lines = match[1].split(/\r?\n/);
  for (const line of lines) {
    const kv = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim());
    if (kv) {
      props.push({
        key: kv[1].trim(),
        value: kv[2].trim().replace(/^["']|["']$/g, ''),
      });
    }
  }
  return props;
}

/**
 * Aggregates all tags across documents with descending frequency count (Obsidian Tag Pane).
 */
export function computeVaultTagIndex(
  docs: readonly DocumentRecord[],
): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>();
  for (const doc of docs) {
    for (const raw of doc.tags) {
      const tag = raw.trim().toLowerCase();
      if (!tag) continue;
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'de'));
}

/* -------------------------------------------------------------------------- */
/* 3. Library Classification Helper (Textbausteine vs. Code-Snippets)         */
/* -------------------------------------------------------------------------- */

/**
 * Resolves the library pillar kind of a snippet (backward-compatible with legacy saved snippets).
 */
export function resolveSnippetKind(snippet: SnippetDefinition): SnippetKind {
  if (snippet.kind) return snippet.kind;
  if (snippet.language) return 'code-snippet';
  if (
    snippet.format === 'json' ||
    snippet.format === 'jsonc' ||
    snippet.format === 'yaml' ||
    snippet.format === 'toml'
  ) {
    return 'code-snippet';
  }
  return 'textblock';
}

/* -------------------------------------------------------------------------- */
/* 4. Mounted Paths & File-Extension Filter Engine                            */
/* -------------------------------------------------------------------------- */

/**
 * Normalizes a folder path string (`\` -> `/`, trims whitespace and trailing slashes).
 */
export function normalizePathPrefix(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/\\/g, '/').replace(/\/+/g, '/');
  if (cleaned === '/') return '/';
  return cleaned.replace(/\/+$/, '');
}

/**
 * Parses a comma/space/semicolon separated list of extensions into canonical `.ext` or `'*'` tokens.
 * Examples: `".md, *.txt, yaml"` -> `['.md', '.txt', '.yaml']`; `""` or `"*"` -> `['*']`.
 */
export function parseExtensionList(raw: string): string[] {
  const tokens = raw
    .split(/[\s,;]+/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0 || tokens.some((t) => t === '*' || t === '*.*' || t === 'all')) {
    return ['*'];
  }
  const normalized = tokens
    .map((t) => t.replace(/^\*+/, ''))
    .map((t) => (t.startsWith('.') ? t : `.${t}`))
    .filter((t) => t.length > 1);
  return normalized.length > 0 ? Array.from(new Set(normalized)) : ['*'];
}

/**
 * Formats an extension filter list for quiet unboxed metadata labels (e.g. `*.md` or `*.md, *.txt`).
 */
export function formatExtensionsSummary(extensions: readonly string[]): string {
  if (!extensions || extensions.length === 0 || extensions.includes('*')) {
    return 'Alle Dateien';
  }
  return extensions
    .map((ext) => {
      const clean = ext.startsWith('.') ? ext : `.${ext}`;
      return `*${clean}`;
    })
    .join(', ');
}

/**
 * Checks whether a document's path matches a configured MountedPathConfig
 * (enabled check, normalized prefix check, recursive depth check, and case-insensitive extension filter).
 */
export function matchesMountedPathFilter(docPath: string, config: MountedPathConfig): boolean {
  if (!config.enabled) return false;
  const prefix = normalizePathPrefix(config.path).toLowerCase();
  const normDoc = normalizePathPrefix(docPath).toLowerCase();
  if (!prefix || !normDoc) return false;

  const expectedPrefix = prefix === '/' ? '/' : `${prefix}/`;
  if (!normDoc.startsWith(expectedPrefix)) return false;

  const remainder = normDoc.slice(expectedPrefix.length);
  if (!remainder) return false;
  if (!config.recursive && remainder.includes('/')) return false;

  const exts = config.extensions.length > 0 ? config.extensions : ['*'];
  if (exts.includes('*') || exts.includes('*.*')) return true;

  const filename = remainder.split('/').pop() ?? remainder;
  return exts.some((ext) => {
    const clean = ext.trim().toLowerCase().replace(/^\*+/, '');
    const suffix = clean.startsWith('.') ? clean : `.${clean}`;
    return suffix.length > 1 && filename.endsWith(suffix);
  });
}

/**
 * Returns all documents belonging to a configured mounted path, sorted newest first.
 */
export function resolveMountedPathDocuments(
  config: MountedPathConfig,
  docs: readonly DocumentRecord[],
): DocumentRecord[] {
  return docs
    .filter((d) => matchesMountedPathFilter(d.path, config))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title, 'de'));
}

