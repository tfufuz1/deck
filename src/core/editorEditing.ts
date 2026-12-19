/**
 * @fileoverview Pure Fast-Editing, Undo/Redo History, and Find/Replace Utilities.
 *
 * Decoupled from React UI components so every editing gesture (`Ctrl+Z`/`Ctrl+Y`,
 * `Tab`/`Shift+Tab` indent, `Alt+Up`/`Alt+Down` line swap, `Ctrl+D` line duplicate,
 * and Find & Replace) is 100% deterministic and unit-tested via `node:test`.
 *
 * @module core/editorEditing
 */

/* -------------------------------------------------------------------------- */
/* 1. Bounded Undo / Redo History Stack                                       */
/* -------------------------------------------------------------------------- */

export interface TextHistoryState {
  past: string[];
  present: string;
  future: string[];
}

const DEFAULT_MAX_HISTORY = 80;

export function createTextHistory(initial: string): TextHistoryState {
  return { past: [], present: initial, future: [] };
}

export function pushTextHistory(
  state: TextHistoryState,
  next: string,
  maxDepth = DEFAULT_MAX_HISTORY,
): TextHistoryState {
  if (next === state.present) return state;
  const past = [...state.past, state.present];
  if (past.length > maxDepth) {
    past.splice(0, past.length - maxDepth);
  }
  return { past, present: next, future: [] };
}

export function undoTextHistory(state: TextHistoryState): TextHistoryState {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
  };
}

export function redoTextHistory(state: TextHistoryState): TextHistoryState {
  if (state.future.length === 0) return state;
  const [next, ...rest] = state.future;
  return {
    past: [...state.past, state.present],
    present: next,
    future: rest,
  };
}

/* -------------------------------------------------------------------------- */
/* 2. Fast Find & Replace Engine                                              */
/* -------------------------------------------------------------------------- */

export interface FindMatch {
  start: number;
  end: number;
  line: number;
}

export interface FindOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function findTextMatches(
  text: string,
  query: string,
  options: FindOptions = {},
): FindMatch[] {
  if (!query) return [];
  const escaped = escapeRegExp(query);
  const pattern = options.wholeWord ? `\\b${escaped}\\b` : escaped;
  const flags = options.caseSensitive ? 'g' : 'gi';
  const regex = new RegExp(pattern, flags);

  const matches: FindMatch[] = [];
  let line = 1;
  let lastScanIdx = 0;

  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    if (m[0].length === 0) {
      regex.lastIndex += 1;
      continue;
    }
    for (let i = lastScanIdx; i < m.index; i++) {
      if (text.charCodeAt(i) === 10) line += 1;
    }
    lastScanIdx = m.index;
    matches.push({
      start: m.index,
      end: m.index + m[0].length,
      line,
    });
  }

  return matches;
}

export function replaceSingleMatch(
  text: string,
  match: FindMatch,
  replacement: string,
): string {
  return text.slice(0, match.start) + replacement + text.slice(match.end);
}

export function replaceAllMatches(
  text: string,
  query: string,
  replacement: string,
  options: FindOptions = {},
): { text: string; count: number } {
  const matches = findTextMatches(text, query, options);
  if (matches.length === 0) return { text, count: 0 };

  let result = '';
  let cursor = 0;
  for (const m of matches) {
    result += text.slice(cursor, m.start) + replacement;
    cursor = m.end;
  }
  result += text.slice(cursor);
  return { text: result, count: matches.length };
}

/* -------------------------------------------------------------------------- */
/* 3. Fast Code/Text Line & Indentation Transforms                            */
/* -------------------------------------------------------------------------- */

export interface SelectionEditResult {
  text: string;
  selectionStart: number;
  selectionEnd: number;
}

/**
 * Indents (`Tab`) or outdents (`Shift+Tab`) the current line or multi-line selection
 * by 2 spaces while keeping the selection cleanly anchored.
 */
export function adjustSelectionIndent(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  outdent: boolean,
  indentUnit = '  ',
): SelectionEditResult {
  const lineStart = text.lastIndexOf('\n', Math.max(0, selectionStart - 1)) + 1;
  const endSearchFrom = selectionEnd > selectionStart && text[selectionEnd - 1] === '\n'
    ? selectionEnd - 1
    : selectionEnd;
  const nextNewline = text.indexOf('\n', endSearchFrom);
  const blockEnd = nextNewline === -1 ? text.length : nextNewline;

  // Single-cursor Tab inserts spaces directly at caret
  if (!outdent && selectionStart === selectionEnd) {
    const nextText = text.slice(0, selectionStart) + indentUnit + text.slice(selectionEnd);
    return {
      text: nextText,
      selectionStart: selectionStart + indentUnit.length,
      selectionEnd: selectionStart + indentUnit.length,
    };
  }

  const block = text.slice(lineStart, blockEnd);
  const lines = block.split('\n');
  let firstLineDelta = 0;
  let totalDelta = 0;

  const transformed = lines.map((line, idx) => {
    if (!outdent) {
      if (idx === 0) firstLineDelta = indentUnit.length;
      totalDelta += indentUnit.length;
      return indentUnit + line;
    }
    if (line.startsWith(indentUnit)) {
      if (idx === 0) firstLineDelta = -indentUnit.length;
      totalDelta -= indentUnit.length;
      return line.slice(indentUnit.length);
    }
    if (line.startsWith('\t') || line.startsWith(' ')) {
      if (idx === 0) firstLineDelta = -1;
      totalDelta -= 1;
      return line.slice(1);
    }
    return line;
  });

  const nextText = text.slice(0, lineStart) + transformed.join('\n') + text.slice(blockEnd);
  return {
    text: nextText,
    selectionStart: Math.max(lineStart, selectionStart + firstLineDelta),
    selectionEnd: Math.max(lineStart, selectionEnd + totalDelta),
  };
}

/**
 * Duplicates the line under the cursor (`Ctrl+D`) and moves the cursor onto the duplicate.
 */
export function duplicateCurrentLine(
  text: string,
  selectionStart: number,
): SelectionEditResult {
  const lineStart = text.lastIndexOf('\n', Math.max(0, selectionStart - 1)) + 1;
  const nextNewline = text.indexOf('\n', selectionStart);
  const lineEnd = nextNewline === -1 ? text.length : nextNewline;
  const lineText = text.slice(lineStart, lineEnd);

  const inserted = `\n${lineText}`;
  const nextText = text.slice(0, lineEnd) + inserted + text.slice(lineEnd);
  const offsetInLine = selectionStart - lineStart;
  const nextPos = lineEnd + 1 + offsetInLine;
  return {
    text: nextText,
    selectionStart: nextPos,
    selectionEnd: nextPos,
  };
}

/**
 * Moves the active line up (`Alt+ArrowUp`) or down (`Alt+ArrowDown`) by one row.
 */
export function moveCurrentLine(
  text: string,
  selectionStart: number,
  direction: 'up' | 'down',
): SelectionEditResult {
  const lines = text.split('\n');
  const before = text.slice(0, selectionStart);
  const lineIdx = before.split('\n').length - 1;
  const col = selectionStart - (before.lastIndexOf('\n') + 1);

  const targetIdx = direction === 'up' ? lineIdx - 1 : lineIdx + 1;
  if (targetIdx < 0 || targetIdx >= lines.length) {
    return { text, selectionStart, selectionEnd: selectionStart };
  }

  const nextLines = [...lines];
  const [moved] = nextLines.splice(lineIdx, 1);
  nextLines.splice(targetIdx, 0, moved);
  const nextText = nextLines.join('\n');

  let newLineStart = 0;
  for (let i = 0; i < targetIdx; i++) {
    newLineStart += nextLines[i].length + 1;
  }
  const nextPos = newLineStart + Math.min(col, moved.length);
  return {
    text: nextText,
    selectionStart: nextPos,
    selectionEnd: nextPos,
  };
}

/**
 * Clamps and auto-flips floating tooltip coordinates so tooltips never clip off-screen.
 */
export interface ViewportRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

export interface ComputedTooltipCoords {
  top: number;
  left: number;
  transform: string;
  effectiveSide: 'top' | 'bottom' | 'left' | 'right';
}

export function computeTooltipPosition(
  rect: ViewportRect,
  preferredSide: 'top' | 'bottom' | 'left' | 'right',
  viewportWidth: number,
  viewportHeight: number,
): ComputedTooltipCoords {
  const pad = 8;
  let effectiveSide = preferredSide;

  if (preferredSide === 'bottom' && rect.bottom + 84 > viewportHeight) effectiveSide = 'top';
  if (preferredSide === 'top' && rect.top - 84 < 0) effectiveSide = 'bottom';
  if (preferredSide === 'right' && rect.right + 240 > viewportWidth) effectiveSide = 'left';
  if (preferredSide === 'left' && rect.left - 240 < 0) effectiveSide = 'right';

  if (effectiveSide === 'right') {
    return {
      top: Math.max(28, Math.min(viewportHeight - 28, rect.top + rect.height / 2)),
      left: Math.min(viewportWidth - 16, rect.right + pad),
      transform: 'translateY(-50%)',
      effectiveSide,
    };
  }
  if (effectiveSide === 'left') {
    return {
      top: Math.max(28, Math.min(viewportHeight - 28, rect.top + rect.height / 2)),
      left: Math.max(16, rect.left - pad),
      transform: 'translate(-100%, -50%)',
      effectiveSide,
    };
  }
  if (effectiveSide === 'top') {
    const center = rect.left + rect.width / 2;
    const clampedX = Math.max(128, Math.min(viewportWidth - 128, center));
    return {
      top: Math.max(12, rect.top - pad),
      left: clampedX,
      transform: 'translate(-50%, -100%)',
      effectiveSide,
    };
  }
  const center = rect.left + rect.width / 2;
  const clampedX = Math.max(128, Math.min(viewportWidth - 128, center));
  return {
    top: Math.min(viewportHeight - 12, rect.bottom + pad),
    left: clampedX,
    transform: 'translateX(-50%)',
    effectiveSide,
  };
}

/* -------------------------------------------------------------------------- */
/* 4. Clipboard-Manager Keyboard List Navigation                              */
/* -------------------------------------------------------------------------- */

export type ListNavAction = 'next' | 'prev' | 'first' | 'last' | 'pageDown' | 'pageUp';

export interface ListNavResult<T extends string = string> {
  index: number;
  id: T | null;
}

/**
 * Computes the next active item in a clipboard/document list following
 * desktop clipboard manager ergonomics (CopyQ / Ditto / Raycast / Maccy):
 * - `next` / `prev`: steps by 1 with wrap-around at list boundaries (configurable)
 * - `first` / `last`: jumps to Home / End
 * - `pageDown` / `pageUp`: jumps by `pageSize` (clamped cleanly to list bounds)
 */
export function resolveNextListIndex<T extends string>(
  ids: readonly T[],
  currentId: T | null,
  action: ListNavAction,
  options: { wrap?: boolean; pageSize?: number } = {},
): ListNavResult<T> {
  const len = ids.length;
  if (len === 0) return { index: -1, id: null };

  const wrap = options.wrap ?? true;
  const pageSize = Math.max(1, options.pageSize ?? 5);
  const currentIdx = currentId ? ids.indexOf(currentId) : -1;

  let nextIdx: number;
  switch (action) {
    case 'first':
      nextIdx = 0;
      break;
    case 'last':
      nextIdx = len - 1;
      break;
    case 'next':
      if (currentIdx === -1) nextIdx = 0;
      else if (currentIdx + 1 >= len) nextIdx = wrap ? 0 : len - 1;
      else nextIdx = currentIdx + 1;
      break;
    case 'prev':
      if (currentIdx === -1) nextIdx = len - 1;
      else if (currentIdx - 1 < 0) nextIdx = wrap ? len - 1 : 0;
      else nextIdx = currentIdx - 1;
      break;
    case 'pageDown':
      nextIdx = currentIdx === -1 ? 0 : Math.min(len - 1, currentIdx + pageSize);
      break;
    case 'pageUp':
      nextIdx = currentIdx === -1 ? 0 : Math.max(0, currentIdx - pageSize);
      break;
  }

  return { index: nextIdx, id: ids[nextIdx] ?? null };
}
