/**
 * @fileoverview Pure CopyQ / Pastebot / Raycast / Ditto Clipboard Power-User Engine.
 *
 * Implements:
 * - Grouped Multi-Copy Queue with custom sequence ordering (drag-reorder, up/down, reverse)
 * - Combined grouped copy formatting (`paragraphs`, `newline`, `divider`, `comma`, `xml`, `numbered`)
 * - Sequential Paste Queue stepping in both FIFO (Raycast/Pastebot 1->N) and LIFO (CopyQ Stack N->1)
 * - CopyQ/Pastebot Paste Filters (URL tracking parameter stripping, append-to-clipboard, quote/code wrap)
 * - History deduplication helper (Ditto/CopyQ style)
 *
 * Pure TypeScript with zero DOM dependencies for deterministic `node:test` verification.
 *
 * @module core/clipboardQueue
 */

import type { DocId, DocumentRecord } from './types.ts';

export type GroupedCopySeparator =
  | 'paragraphs'
  | 'newline'
  | 'divider'
  | 'comma'
  | 'xml'
  | 'numbered';

export type SequentialQueueMode = 'fifo' | 'lifo';

export interface CopyQueueEntry {
  /** Unique entry ID inside the queue (allows adding snapshots or doc links). */
  id: string;
  /** Optional linked document ID so live content updates stay in sync. */
  docId?: DocId;
  /** Display title in the grouped copy sequence list. */
  title: string;
  /** Fallback text snapshot (used if doc is deleted or text was pushed directly). */
  content: string;
}

export const GROUPED_COPY_SEPARATORS: Array<{
  id: GroupedCopySeparator;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    id: 'paragraphs',
    label: 'Leerzeile (Absätze)',
    shortLabel: 'Absatz',
    description: 'Trennt Elemente durch eine doppelte Zeilenschaltung',
  },
  {
    id: 'newline',
    label: 'Neue Zeile',
    shortLabel: 'Zeile',
    description: 'Fügt jedes Element direkt in einer neuen Zeile an',
  },
  {
    id: 'divider',
    label: 'Trennlinie (---)',
    shortLabel: '---',
    description: 'Trennt Blöcke mit einer Markdown-Trennlinie',
  },
  {
    id: 'numbered',
    label: 'Nummerierte Liste',
    shortLabel: '1. 2. 3.',
    description: 'Nummeriert alle Elemente in der gewählten Reihenfolge',
  },
  {
    id: 'comma',
    label: 'Komma-getrennt',
    shortLabel: 'Komma',
    description: 'Verbindet kompakte Werte in einer Zeile mit Komma',
  },
  {
    id: 'xml',
    label: 'XML-Blöcke (<item>)',
    shortLabel: 'XML',
    description: 'Verpackt jedes Element als strukturierten <item>-Block',
  },
];

/**
 * Adds one or more documents to the grouped copy queue without duplicating already-queued docIds.
 */
export function enqueueDocsToCopyGroup(
  queue: readonly CopyQueueEntry[],
  docs: readonly Pick<DocumentRecord, 'id' | 'title' | 'content'>[],
): { nextQueue: CopyQueueEntry[]; addedCount: number } {
  const existingDocIds = new Set(queue.map((e) => e.docId).filter(Boolean));
  const next = [...queue];
  let addedCount = 0;

  for (const doc of docs) {
    if (existingDocIds.has(doc.id)) continue;
    existingDocIds.add(doc.id);
    next.push({
      id: `q-${doc.id}`,
      docId: doc.id,
      title: doc.title,
      content: doc.content,
    });
    addedCount += 1;
  }

  return { nextQueue: next, addedCount };
}

/**
 * Reorders a queue entry from `fromIndex` to `toIndex` cleanly without mutation.
 */
export function reorderCopyQueue(
  queue: readonly CopyQueueEntry[],
  fromIndex: number,
  toIndex: number,
): CopyQueueEntry[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= queue.length ||
    toIndex >= queue.length
  ) {
    return [...queue];
  }
  const next = [...queue];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

/**
 * Reorders a queue entry by ID relative to a target entry ID (`before` or `after`).
 */
export function reorderCopyQueueById(
  queue: readonly CopyQueueEntry[],
  sourceId: string,
  targetId: string,
  position: 'before' | 'after' = 'before',
): CopyQueueEntry[] {
  if (sourceId === targetId) return [...queue];
  const fromIdx = queue.findIndex((item) => item.id === sourceId);
  if (fromIdx === -1) return [...queue];
  const withoutSource = queue.filter((item) => item.id !== sourceId);
  const targetIdx = withoutSource.findIndex((item) => item.id === targetId);
  if (targetIdx === -1) return [...queue];
  const insertIdx = position === 'before' ? targetIdx : targetIdx + 1;
  return [
    ...withoutSource.slice(0, insertIdx),
    queue[fromIdx],
    ...withoutSource.slice(insertIdx),
  ];
}

/**
 * Resolves live document content for queued items (falling back to snapshot if doc was removed).
 */
export function resolveCopyQueueContents(
  queue: readonly CopyQueueEntry[],
  docs: readonly Pick<DocumentRecord, 'id' | 'title' | 'content'>[],
): CopyQueueEntry[] {
  const byId = new Map(docs.map((d) => [d.id, d]));
  return queue.map((entry) => {
    if (!entry.docId) return entry;
    const live = byId.get(entry.docId);
    if (!live) return entry;
    return { ...entry, title: live.title, content: live.content };
  });
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Compiles all queued items in their exact user-defined order into a single grouped clipboard string.
 */
export function formatGroupedCopyText(
  queue: readonly CopyQueueEntry[],
  separator: GroupedCopySeparator = 'paragraphs',
): string {
  if (queue.length === 0) return '';

  switch (separator) {
    case 'paragraphs':
      return queue.map((item) => item.content.trimEnd()).join('\n\n');
    case 'newline':
      return queue.map((item) => item.content.trimEnd()).join('\n');
    case 'divider':
      return queue.map((item) => item.content.trimEnd()).join('\n\n---\n\n');
    case 'comma':
      return queue.map((item) => item.content.replace(/\s+/g, ' ').trim()).join(', ');
    case 'numbered':
      return queue
        .map((item, idx) => `${idx + 1}. ${item.content.trim()}`)
        .join('\n');
    case 'xml':
      return queue
        .map(
          (item, idx) =>
            `<item index="${idx + 1}" title="${escapeXmlAttr(item.title)}">\n${item.content.trimEnd()}\n</item>`,
        )
        .join('\n\n');
  }
}

/**
 * Pops the next item from the queue in either:
 * - `fifo`: Sequential Paste (Pastebot / Raycast — index 0 first, order 1 -> N)
 * - `lifo`: Stack Paste (CopyQ Stack — last index first, order N -> 1)
 */
export function popSequentialCopyItem(
  queue: readonly CopyQueueEntry[],
  mode: SequentialQueueMode,
): { popped: CopyQueueEntry | null; nextQueue: CopyQueueEntry[] } {
  if (queue.length === 0) {
    return { popped: null, nextQueue: [] };
  }
  if (mode === 'fifo') {
    const [first, ...rest] = queue;
    return { popped: first, nextQueue: rest };
  }
  const last = queue[queue.length - 1];
  return { popped: last, nextQueue: queue.slice(0, -1) };
}

/**
 * CopyQ / Pastebot URL Cleaner: strips common tracking query parameters
 * (`utm_*`, `fbclid`, `gclid`, `mc_cid`, `mc_eid`, `igshid`, `si`, `ref_src`)
 * from all http(s) URLs inside the given text while keeping valid parameters intact.
 */
const TRACKING_PARAM_PREFIXES = ['utm_'];
const TRACKING_PARAM_EXACT = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'igshid',
  'si',
  'ref_src',
  'ref_url',
  'spm',
]);

export function stripUrlTrackingParams(text: string): { cleaned: string; removedCount: number } {
  let removedCount = 0;
  const cleaned = text.replace(/https?:\/\/[^\s<>"'`)\]]+/gi, (rawUrl) => {
    try {
      const parsed = new URL(rawUrl);
      const keysToDelete: string[] = [];
      parsed.searchParams.forEach((_val, key) => {
        const lower = key.toLowerCase();
        if (
          TRACKING_PARAM_EXACT.has(lower) ||
          TRACKING_PARAM_PREFIXES.some((prefix) => lower.startsWith(prefix))
        ) {
          keysToDelete.push(key);
        }
      });
      if (keysToDelete.length === 0) return rawUrl;
      for (const k of keysToDelete) {
        parsed.searchParams.delete(k);
        removedCount += 1;
      }
      return parsed.toString();
    } catch {
      return rawUrl;
    }
  });
  return { cleaned, removedCount };
}

/**
 * CopyQ Append-Copy helper: appends new text cleanly onto the previously copied clipboard text.
 */
export function appendClipboardText(
  previousText: string,
  addition: string,
  separator = '\n\n',
): string {
  const prevTrimmed = previousText.trimEnd();
  const addTrimmed = addition.trimStart();
  if (!prevTrimmed) return addition;
  if (!addTrimmed) return previousText;
  return `${prevTrimmed}${separator}${addTrimmed}`;
}

/**
 * CopyQ / Ditto History Deduplicator: identifies duplicate clipboard documents in Zone A
 * (keeping pinned items and the most recently updated entry for identical normalized content).
 */
export function findDuplicateWorkspaceDocIds(docs: readonly DocumentRecord[]): DocId[] {
  const workspaceDocs = docs
    .filter((d) => d.zone === 'workspace')
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    });

  const seenContent = new Set<string>();
  const duplicateIds: DocId[] = [];

  for (const doc of workspaceDocs) {
    const normalized = doc.content.trim();
    if (!normalized) continue;
    if (seenContent.has(normalized)) {
      if (!doc.pinned) duplicateIds.push(doc.id);
    } else {
      seenContent.add(normalized);
    }
  }

  return duplicateIds;
}
