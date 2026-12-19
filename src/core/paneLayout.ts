/**
 * @fileoverview Pure Dynamic Pane Layout & Edge-Resizer Geometry Engine.
 *
 * Manages user-resizable dimensions for every pane & split view in ContextDeck Studio:
 * - Left Sidebar (`FolderTreeSidebar`): 184px – 420px (default 224px)
 * - Middle Explorer (`ExplorerPane`): 224px – 520px (default 284px)
 * - Right Inspector / Obsidian Panel: 240px – 480px (default 304px)
 * - Split Editor Source/Preview Ratio: 25% – 75% (default 50%)
 * - Compare Panel Ratio (F3): 24% – 58% (default 40%)
 * - Left Sidebar Bottom Mounted Paths Height: 96px – 340px (default 184px)
 *
 * Pure TypeScript so clamping, responsive safety budgets, and persistence are unit-tested.
 *
 * @module core/paneLayout
 */

export interface PaneLayoutSizes {
  sidebarWidth: number;
  explorerWidth: number;
  inspectorWidth: number;
  editorSplitRatio: number; // 0.25 .. 0.75
  comparePaneRatio: number; // 0.24 .. 0.58
  mountedPathsHeight: number; // 96 .. 340
}

export const PANE_LIMITS = {
  sidebarWidth: { min: 184, max: 420, default: 224 },
  explorerWidth: { min: 224, max: 520, default: 284 },
  inspectorWidth: { min: 240, max: 480, default: 304 },
  editorSplitRatio: { min: 0.25, max: 0.75, default: 0.5 },
  comparePaneRatio: { min: 0.24, max: 0.58, default: 0.4 },
  mountedPathsHeight: { min: 96, max: 340, default: 184 },
} as const;

export const DEFAULT_PANE_LAYOUT: PaneLayoutSizes = {
  sidebarWidth: PANE_LIMITS.sidebarWidth.default,
  explorerWidth: PANE_LIMITS.explorerWidth.default,
  inspectorWidth: PANE_LIMITS.inspectorWidth.default,
  editorSplitRatio: PANE_LIMITS.editorSplitRatio.default,
  comparePaneRatio: PANE_LIMITS.comparePaneRatio.default,
  mountedPathsHeight: PANE_LIMITS.mountedPathsHeight.default,
};

export const PANE_LAYOUT_STORAGE_KEY = 'contextdeck_pane_layout_v1';

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function clampPaneLayout(partial: Partial<PaneLayoutSizes>): PaneLayoutSizes {
  return {
    sidebarWidth: Math.round(
      clampNumber(
        partial.sidebarWidth ?? DEFAULT_PANE_LAYOUT.sidebarWidth,
        PANE_LIMITS.sidebarWidth.min,
        PANE_LIMITS.sidebarWidth.max,
      ),
    ),
    explorerWidth: Math.round(
      clampNumber(
        partial.explorerWidth ?? DEFAULT_PANE_LAYOUT.explorerWidth,
        PANE_LIMITS.explorerWidth.min,
        PANE_LIMITS.explorerWidth.max,
      ),
    ),
    inspectorWidth: Math.round(
      clampNumber(
        partial.inspectorWidth ?? DEFAULT_PANE_LAYOUT.inspectorWidth,
        PANE_LIMITS.inspectorWidth.min,
        PANE_LIMITS.inspectorWidth.max,
      ),
    ),
    editorSplitRatio: Number(
      clampNumber(
        partial.editorSplitRatio ?? DEFAULT_PANE_LAYOUT.editorSplitRatio,
        PANE_LIMITS.editorSplitRatio.min,
        PANE_LIMITS.editorSplitRatio.max,
      ).toFixed(4),
    ),
    comparePaneRatio: Number(
      clampNumber(
        partial.comparePaneRatio ?? DEFAULT_PANE_LAYOUT.comparePaneRatio,
        PANE_LIMITS.comparePaneRatio.min,
        PANE_LIMITS.comparePaneRatio.max,
      ).toFixed(4),
    ),
    mountedPathsHeight: Math.round(
      clampNumber(
        partial.mountedPathsHeight ?? DEFAULT_PANE_LAYOUT.mountedPathsHeight,
        PANE_LIMITS.mountedPathsHeight.min,
        PANE_LIMITS.mountedPathsHeight.max,
      ),
    ),
  };
}

/**
 * Ensures the central EditorWorkspace always keeps at least `minEditorWidth` pixels
 * when resizing horizontal side panels inside a given viewport width.
 */
export function computeSafePaneWidth(
  pane: 'sidebarWidth' | 'explorerWidth' | 'inspectorWidth',
  requestedWidth: number,
  currentLayout: PaneLayoutSizes,
  visiblePanes: {
    sidebar: boolean;
    explorer: boolean;
    inspector: boolean;
  },
  viewportWidth: number,
  minEditorWidth = 340,
): number {
  const limits = PANE_LIMITS[pane];
  const otherWidths =
    (pane !== 'sidebarWidth' && visiblePanes.sidebar ? currentLayout.sidebarWidth : 0) +
    (pane !== 'explorerWidth' && visiblePanes.explorer ? currentLayout.explorerWidth : 0) +
    (pane !== 'inspectorWidth' && visiblePanes.inspector ? currentLayout.inspectorWidth : 0);

  const dynamicMax = Math.max(
    limits.min,
    Math.min(limits.max, viewportWidth - otherWidths - minEditorWidth),
  );
  return Math.round(clampNumber(requestedWidth, limits.min, dynamicMax));
}

export function loadPaneLayout(): PaneLayoutSizes {
  try {
    const raw = localStorage.getItem(PANE_LAYOUT_STORAGE_KEY);
    if (raw) {
      return clampPaneLayout(JSON.parse(raw) as Partial<PaneLayoutSizes>);
    }
  } catch {
    // Fall back cleanly
  }
  return { ...DEFAULT_PANE_LAYOUT };
}
