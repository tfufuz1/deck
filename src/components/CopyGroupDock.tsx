/**
 * @fileoverview CopyQ / Pastebot / Raycast Grouped Multi-Copy & Sequential Paste Dock.
 *
 * Lives cleanly at the bottom of the Clipboard Explorer Pane:
 * - Collapsed single-row bar by default (zero clutter!) showing active queue count,
 *   1-click "Gruppiert kopieren" (`Strg+⇧+G`), and 1-click "Nächstes" sequential copy (`Alt+Q`).
 * - Clicking expands the interactive Copy Queue Drawer where users can:
 *   1. Reorder queued clips via Drag-and-Drop (with crisp insertion indicator) OR `↑`/`↓` buttons
 *   2. Reverse the order (`Umkehren`) or clear the queue (`Leeren`)
 *   3. Pick the exact grouped separator (`Absatz`, `Zeile`, `---`, `1. 2. 3.`, `Komma`, `XML`)
 *   4. Switch Sequential Paste mode between **FIFO (1→N, Pastebot/Raycast)** and **LIFO (Stapel N→1, CopyQ)**
 *   5. Copy the entire reordered group in 1 click OR save the combined sequence as a new clip!
 *
 * @module components/CopyGroupDock
 */

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Copy,
  FilePlus2,
  GripVertical,
  Layers,
  ListOrdered,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { type DragEvent, useState } from 'react';
import { estimateTokensO200k } from '../core/aiAnalyzers.ts';
import {
  type CopyQueueEntry,
  formatGroupedCopyText,
  GROUPED_COPY_SEPARATORS,
  type GroupedCopySeparator,
  type SequentialQueueMode,
} from '../core/clipboardQueue.ts';
import { StudioTooltip } from './StudioPrimitives.tsx';

interface CopyGroupDockProps {
  queue: CopyQueueEntry[];
  separator: GroupedCopySeparator;
  onChangeSeparator: (sep: GroupedCopySeparator) => void;
  sequentialMode: SequentialQueueMode;
  onChangeSequentialMode: (mode: SequentialQueueMode) => void;
  expanded: boolean;
  onToggleExpanded: () => void;
  onAddActiveDoc: () => void;
  onRemoveEntry: (id: string) => void;
  onMoveEntry: (fromIndex: number, toIndex: number) => void;
  onReorderById: (sourceId: string, targetId: string, position: 'before' | 'after') => void;
  onReverseQueue: () => void;
  onClearQueue: () => void;
  onCopyGroupedAll: () => void;
  onSaveGroupedAsClip: () => void;
  onPopSequentialNext: () => void;
  /** Allow dropping clips directly from Explorer onto the Copy Group dock! */
  onDropDocIds?: (docIds: string[]) => void;
}

export function CopyGroupDock({
  queue,
  separator,
  onChangeSeparator,
  sequentialMode,
  onChangeSequentialMode,
  expanded,
  onToggleExpanded,
  onAddActiveDoc,
  onRemoveEntry,
  onMoveEntry,
  onReorderById,
  onReverseQueue,
  onClearQueue,
  onCopyGroupedAll,
  onSaveGroupedAsClip,
  onPopSequentialNext,
  onDropDocIds,
}: CopyGroupDockProps) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: 'before' | 'after' } | null>(
    null,
  );
  const [dockDropActive, setDockDropActive] = useState(false);

  const combinedPreview = queue.length > 0 ? formatGroupedCopyText(queue, separator) : '';
  const totalTokens = queue.length > 0 ? estimateTokensO200k(combinedPreview) : 0;

  const handleDockDragOver = (e: DragEvent<HTMLDivElement>) => {
    const types = Array.from(e.dataTransfer.types);
    if (
      types.includes('text/contextdeck-doc-id') ||
      types.includes('text/contextdeck-doc-ids')
    ) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setDockDropActive(true);
    }
  };

  const handleDockDrop = (e: DragEvent<HTMLDivElement>) => {
    setDockDropActive(false);
    const multiRaw = e.dataTransfer.getData('text/contextdeck-doc-ids');
    const single = e.dataTransfer.getData('text/contextdeck-doc-id');
    if (multiRaw) {
      try {
        const ids = JSON.parse(multiRaw) as string[];
        if (Array.isArray(ids) && ids.length > 0) {
          e.preventDefault();
          onDropDocIds?.(ids);
          return;
        }
      } catch {
        // fallback to single
      }
    }
    if (single) {
      e.preventDefault();
      onDropDocIds?.([single]);
    }
  };

  const nextSequentialEntry =
    queue.length === 0
      ? null
      : sequentialMode === 'fifo'
        ? queue[0]
        : queue[queue.length - 1];

  return (
    <div
      data-copy-group-dock="true"
      onDragOver={handleDockDragOver}
      onDragLeave={() => setDockDropActive(false)}
      onDrop={handleDockDrop}
      className="shrink-0 border-t transition-colors"
      style={{
        backgroundColor: dockDropActive ? 'var(--zone-a-tint)' : 'var(--bg-surface)',
        borderColor: dockDropActive ? 'var(--zone-a-accent)' : 'var(--border-hairline)',
      }}
    >
      {/* Expanded Reorderable Grouped Copy Queue Drawer */}
      {expanded && (
        <div
          className="flex flex-col border-b"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-hairline)',
          }}
        >
          {/* Drawer Header: Mode Switch (FIFO/LIFO) + Reverse + Clear */}
          <div
            className="flex items-center justify-between gap-1 border-b px-2 py-1"
            style={{ borderColor: 'var(--border-hairline)' }}
          >
            <div className="flex items-center gap-1">
              <StudioTooltip
                title="Sequenz-Reihenfolge (FIFO vs. LIFO)"
                hint="FIFO kopiert von oben nach unten (1→N wie Raycast/Pastebot); LIFO kopiert wie CopyQ-Stapel von unten nach oben"
                side="top"
              >
                <div
                  className="inline-flex rounded border p-0.5 text-[9.5px] font-semibold"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                  }}
                >
                  <button
                    type="button"
                    data-queue-mode="fifo"
                    aria-pressed={sequentialMode === 'fifo'}
                    onClick={() => onChangeSequentialMode('fifo')}
                    className="rounded px-1.5 py-0.5 transition-colors"
                    style={{
                      backgroundColor:
                        sequentialMode === 'fifo' ? 'var(--zone-a-tint)' : 'transparent',
                      color:
                        sequentialMode === 'fifo'
                          ? 'var(--zone-a-accent-strong)'
                          : 'var(--text-muted)',
                    }}
                  >
                    1→N
                  </button>
                  <button
                    type="button"
                    data-queue-mode="lifo"
                    aria-pressed={sequentialMode === 'lifo'}
                    onClick={() => onChangeSequentialMode('lifo')}
                    className="rounded px-1.5 py-0.5 transition-colors"
                    style={{
                      backgroundColor:
                        sequentialMode === 'lifo' ? 'var(--zone-a-tint)' : 'transparent',
                      color:
                        sequentialMode === 'lifo'
                          ? 'var(--zone-a-accent-strong)'
                          : 'var(--text-muted)',
                    }}
                  >
                    Stapel
                  </button>
                </div>
              </StudioTooltip>

              {queue.length > 0 && (
                <span
                  className="font-mono text-[9.5px] tabular-nums"
                  style={{ color: 'var(--text-muted)' }}
                >
                  ~{totalTokens} Tok
                </span>
              )}
            </div>

            <div className="flex items-center gap-0.5">
              <StudioTooltip
                title="Aktiven Eintrag hinzufügen"
                hint="Fügt den aktuell geöffneten Clip an das Ende der Kopier-Gruppe an"
                side="top"
              >
                <button
                  type="button"
                  data-queue-action="add-active"
                  aria-label="Aktiven Eintrag zur Kopier-Gruppe hinzufügen"
                  onClick={onAddActiveDoc}
                  className="flex h-5 w-5 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)]"
                  style={{ color: 'var(--zone-a-accent-strong)' }}
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </StudioTooltip>

              {queue.length >= 2 && (
                <StudioTooltip
                  title="Reihenfolge umkehren"
                  hint="Dreht die Kopier-Reihenfolge komplett um"
                  side="top"
                >
                  <button
                    type="button"
                    data-queue-action="reverse"
                    aria-label="Kopier-Reihenfolge umkehren"
                    onClick={onReverseQueue}
                    className="flex h-5 w-5 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </StudioTooltip>
              )}

              {queue.length > 0 && (
                <StudioTooltip
                  title="Als neuen Clip speichern"
                  hint="Speichert die kombinierte Gruppe dauerhaft als eigenen Eintrag"
                  side="top"
                >
                  <button
                    type="button"
                    data-queue-action="save-clip"
                    aria-label="Gruppierte Auswahl als neuen Clip speichern"
                    onClick={onSaveGroupedAsClip}
                    className="flex h-5 w-5 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <FilePlus2 className="h-3 w-3" />
                  </button>
                </StudioTooltip>
              )}

              {queue.length > 0 && (
                <StudioTooltip
                  title="Kopier-Gruppe leeren"
                  hint="Entfernt alle Einträge aus der Kopier-Gruppe (Originale bleiben erhalten)"
                  side="top"
                >
                  <button
                    type="button"
                    data-queue-action="clear"
                    aria-label="Kopier-Gruppe leeren"
                    onClick={onClearQueue}
                    className="flex h-5 w-5 items-center justify-center rounded transition-colors hover:bg-[var(--bg-surface-hover)]"
                    style={{ color: 'var(--status-err)' }}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </StudioTooltip>
              )}
            </div>
          </div>

          {/* Delimiter Selector Row (Compact segmented buttons) */}
          <div
            className="flex items-center gap-1 overflow-x-auto border-b px-2 py-1"
            style={{ borderColor: 'var(--border-hairline)' }}
          >
            <span className="shrink-0 text-[9.5px] font-semibold" style={{ color: 'var(--text-muted)' }}>
              Trenner:
            </span>
            {GROUPED_COPY_SEPARATORS.map((sep) => {
              const active = separator === sep.id;
              return (
                <StudioTooltip key={sep.id} title={sep.label} hint={sep.description} side="top">
                  <button
                    type="button"
                    data-queue-sep={sep.id}
                    aria-pressed={active}
                    onClick={() => onChangeSeparator(sep.id)}
                    className="shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9.5px] font-medium transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--zone-a-tint)' : 'var(--bg-surface)',
                      borderColor: active ? 'var(--zone-a-accent)' : 'var(--border-hairline)',
                      color: active ? 'var(--zone-a-accent-strong)' : 'var(--text-secondary)',
                    }}
                  >
                    {sep.shortLabel}
                  </button>
                </StudioTooltip>
              );
            })}
          </div>

          {/* Reorderable Queue Items List (Drag & Drop + Up/Down buttons) */}
          {queue.length === 0 ? (
            <div className="px-3 py-3 text-center">
              <p className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                Kopier-Gruppe ist leer
              </p>
              <p className="mt-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                Clips hierher ziehen oder per „+ Gruppe“ sammeln, sortieren &amp; gemeinsam kopieren.
              </p>
            </div>
          ) : (
            <div
              data-copy-group-list="true"
              className="max-h-40 divide-y overflow-y-auto"
              style={{ borderColor: 'var(--border-hairline)' }}
            >
              {queue.map((entry, idx) => {
                const isNext = nextSequentialEntry?.id === entry.id;
                const isDragging = draggingId === entry.id;
                const isDropBefore =
                  dropTarget?.id === entry.id && dropTarget.position === 'before';
                const isDropAfter = dropTarget?.id === entry.id && dropTarget.position === 'after';

                return (
                  <div
                    key={entry.id}
                    data-queue-item-id={entry.id}
                    data-queue-index={idx}
                    draggable
                    onDragStart={(e) => {
                      setDraggingId(entry.id);
                      e.dataTransfer.setData('text/contextdeck-queue-id', entry.id);
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    onDragEnd={() => {
                      setDraggingId(null);
                      setDropTarget(null);
                    }}
                    onDragOver={(e) => {
                      if (!draggingId || draggingId === entry.id) return;
                      e.preventDefault();
                      const rect = e.currentTarget.getBoundingClientRect();
                      const position: 'before' | 'after' =
                        e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                      setDropTarget({ id: entry.id, position });
                    }}
                    onDrop={(e) => {
                      const srcId = e.dataTransfer.getData('text/contextdeck-queue-id') || draggingId;
                      if (!srcId || srcId === entry.id) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      const position: 'before' | 'after' =
                        e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                      onReorderById(srcId, entry.id, position);
                      setDraggingId(null);
                      setDropTarget(null);
                    }}
                    className={`group relative flex items-center gap-1.5 px-2 py-1 text-[11px] transition-colors hover:bg-[var(--bg-surface-muted)] ${
                      isDragging ? 'opacity-40' : ''
                    }`}
                    style={{
                      backgroundColor: isNext ? 'var(--zone-a-tint)' : undefined,
                    }}
                  >
                    {isDropBefore && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute left-1.5 right-1.5 top-0 h-0.5 rounded-full"
                        style={{ backgroundColor: 'var(--zone-a-accent)' }}
                      />
                    )}
                    {isDropAfter && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute bottom-0 left-1.5 right-1.5 h-0.5 rounded-full"
                        style={{ backgroundColor: 'var(--zone-a-accent)' }}
                      />
                    )}

                    <GripVertical
                      className="h-3 w-3 shrink-0 cursor-grab opacity-50 group-hover:opacity-90"
                      style={{ color: 'var(--text-muted)' }}
                    />
                    <span
                      className="w-4 shrink-0 font-mono text-[9.5px] font-bold tabular-nums"
                      style={{
                        color: isNext ? 'var(--zone-a-accent-strong)' : 'var(--text-muted)',
                      }}
                    >
                      {idx + 1}.
                    </span>
                    <span
                      className="min-w-0 flex-1 truncate font-medium"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {entry.title}
                    </span>

                    {/* Explicit Up / Down / Remove controls (also great for keyboard users) */}
                    <div className="flex shrink-0 items-center gap-0.5">
                      <StudioTooltip title="Nach oben verschieben" side="top">
                        <button
                          type="button"
                          data-queue-move-up={entry.id}
                          disabled={idx === 0}
                          aria-label={`${entry.title} in der Kopier-Reihenfolge nach oben`}
                          onClick={() => onMoveEntry(idx, idx - 1)}
                          className="flex h-4 w-4 items-center justify-center rounded transition-opacity hover:bg-black/10 disabled:opacity-25 dark:hover:bg-white/10"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          <ArrowUp className="h-2.5 w-2.5" />
                        </button>
                      </StudioTooltip>
                      <StudioTooltip title="Nach unten verschieben" side="top">
                        <button
                          type="button"
                          data-queue-move-down={entry.id}
                          disabled={idx === queue.length - 1}
                          aria-label={`${entry.title} in der Kopier-Reihenfolge nach unten`}
                          onClick={() => onMoveEntry(idx, idx + 1)}
                          className="flex h-4 w-4 items-center justify-center rounded transition-opacity hover:bg-black/10 disabled:opacity-25 dark:hover:bg-white/10"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          <ArrowDown className="h-2.5 w-2.5" />
                        </button>
                      </StudioTooltip>
                      <StudioTooltip title="Aus Gruppe entfernen" side="top">
                        <button
                          type="button"
                          data-queue-remove={entry.id}
                          aria-label={`${entry.title} aus Kopier-Gruppe entfernen`}
                          onClick={() => onRemoveEntry(entry.id)}
                          className="flex h-4 w-4 items-center justify-center rounded transition-opacity hover:bg-black/10 dark:hover:bg-white/10"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </StudioTooltip>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Drawer Primary Action Footer */}
          {queue.length > 0 && (
            <div
              className="flex items-center gap-1.5 border-t px-2 py-1.5"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-hairline)',
              }}
            >
              <StudioTooltip
                title="Alle gruppiert kopieren"
                hint={`Kopiert alle ${queue.length} Einträge exakt in dieser Reihenfolge`}
                shortcut="Strg+⇧+G"
                side="top"
                className="flex-1"
              >
                <button
                  type="button"
                  data-queue-action="copy-all"
                  onClick={onCopyGroupedAll}
                  className="flex h-6 w-full items-center justify-center gap-1.5 rounded-md px-2 text-[11px] font-semibold transition-opacity hover:opacity-90"
                  style={{
                    backgroundColor: 'var(--zone-a-accent)',
                    color: '#ffffff',
                  }}
                >
                  <Copy className="h-3 w-3 shrink-0" />
                  <span className="truncate">Alle ({queue.length}) kopieren</span>
                </button>
              </StudioTooltip>

              <StudioTooltip
                title={
                  sequentialMode === 'fifo'
                    ? 'Sequenziell: Nächstes kopieren (FIFO)'
                    : 'Stapel: Oberstes kopieren (LIFO)'
                }
                hint={
                  nextSequentialEntry
                    ? `Kopiert „${nextSequentialEntry.title}“ und rückt automatisch weiter`
                    : 'Warteschlange ist leer'
                }
                shortcut="Alt+Q"
                side="top"
              >
                <button
                  type="button"
                  data-queue-action="pop-next"
                  onClick={onPopSequentialNext}
                  className="flex h-6 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <Play className="h-2.5 w-2.5 shrink-0" />
                  <span>Nächstes</span>
                </button>
              </StudioTooltip>
            </div>
          )}
        </div>
      )}

      {/* Always-Visible Compact Single-Row Summary Bar */}
      <div className="flex h-7 items-center justify-between gap-1 px-2">
        <StudioTooltip
          title="Kopier-Gruppe & Sequenz-Warteschlange"
          hint="Einträge sammeln, per Drag & Drop sortieren, gemeinsam oder sequenziell (1→N / Stapel) kopieren"
          side="top"
          className="min-w-0 flex-1"
        >
          <button
            type="button"
            data-queue-toggle="true"
            aria-expanded={expanded}
            onClick={onToggleExpanded}
            className="flex w-full min-w-0 items-center gap-1.5 rounded py-0.5 text-left text-[10.5px] font-semibold transition-colors hover:opacity-85"
            style={{
              color: queue.length > 0 ? 'var(--zone-a-accent-strong)' : 'var(--text-secondary)',
            }}
          >
            {queue.length > 0 ? (
              <ListOrdered className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <Layers className="h-3.5 w-3.5 shrink-0 opacity-75" />
            )}
            <span className="truncate">
              Kopier-Gruppe <span className="font-mono tabular-nums">({queue.length})</span>
            </span>
            {expanded ? (
              <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
            ) : (
              <ChevronUp className="h-3 w-3 shrink-0 opacity-70" />
            )}
          </button>
        </StudioTooltip>

        <div className="flex shrink-0 items-center gap-1">
          {queue.length > 0 ? (
            <>
              <StudioTooltip
                title="Alle gruppiert kopieren"
                hint={`Kopiert ${queue.length} Einträge in aktueller Reihenfolge`}
                shortcut="Strg+⇧+G"
                side="top"
              >
                <button
                  type="button"
                  data-queue-quick-copy="true"
                  aria-label="Kopier-Gruppe jetzt gesammelt kopieren"
                  onClick={onCopyGroupedAll}
                  className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[10px] font-semibold transition-opacity hover:opacity-90"
                  style={{
                    backgroundColor: 'var(--zone-a-accent)',
                    color: '#ffffff',
                  }}
                >
                  <Copy className="h-2.5 w-2.5" />
                  <span>Kopieren</span>
                </button>
              </StudioTooltip>

              <StudioTooltip
                title="Sequenziell: Nächstes kopieren"
                hint={
                  nextSequentialEntry
                    ? `Kopiert „${nextSequentialEntry.title}“ und rückt weiter`
                    : ''
                }
                shortcut="Alt+Q"
                side="top"
              >
                <button
                  type="button"
                  data-queue-quick-next="true"
                  aria-label="Nächstes Element der Kopier-Gruppe kopieren"
                  onClick={onPopSequentialNext}
                  className="inline-flex h-5 items-center gap-0.5 rounded border px-1.5 text-[10px] font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <Play className="h-2.5 w-2.5" />
                </button>
              </StudioTooltip>
            </>
          ) : (
            <StudioTooltip
              title="Aktiven Eintrag zur Kopier-Gruppe hinzufügen"
              hint="Sammelt Clips für gruppiertes oder sequenzielles Kopieren"
              side="top"
            >
              <button
                type="button"
                data-queue-quick-add="true"
                onClick={onAddActiveDoc}
                className="inline-flex h-5 items-center gap-0.5 rounded border px-1.5 text-[10px] font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-secondary)',
                }}
              >
                <Plus className="h-2.5 w-2.5" />
                <span>Hinzufügen</span>
              </button>
            </StudioTooltip>
          )}
        </div>
      </div>
    </div>
  );
}
