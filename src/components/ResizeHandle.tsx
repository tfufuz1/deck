/**
 * @fileoverview Precision Edge-Resize Splitter Handle (`ResizeHandle`).
 *
 * Designed for native-desktop IDE / Dolphin / Obsidian ergonomics:
 * - Zero visual clutter at rest: sits directly on the 1px hairline border between panes
 * - Generous 7px invisible pointer hit zone so moving the mouse right onto any edge
 *   immediately switches cursor to `col-resize` (vertical split) or `row-resize` (horizontal split)
 *   and illuminates a subtle 2px OKLCH accent guide line
 * - Uses `setPointerCapture` so fast drags never slip over textareas or iframes
 * - Double-click resets the pane immediately to its ergonomic default size
 * - Full keyboard accessibility (`role="separator"`, ArrowLeft/Right or ArrowUp/Down)
 *
 * @module components/ResizeHandle
 */

import { type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, useRef, useState } from 'react';

interface ResizeHandleProps {
  /** Unique test/DOM handle identifier (e.g. `sidebar`, `explorer`, `inspector`, `editor-split`, `compare`, `mounted-paths`). */
  handleId: string;
  /** `vertical` = left/right splitter (col-resize); `horizontal` = top/bottom splitter (row-resize). */
  orientation?: 'vertical' | 'horizontal';
  /** Accessible label for screen readers & native tooltip. */
  label: string;
  /** Called continuously during pointer drag with incremental delta pixels since last event. */
  onResizeDelta: (deltaPx: number) => void;
  /** Called on double-click (or Home/Enter key) to restore default size. */
  onReset?: () => void;
  /** Optional keyboard step in pixels (default 16). */
  keyboardStep?: number;
  /** Accent tone (`zone-a` blue or `zone-b` amber). */
  tone?: 'zone-a' | 'zone-b';
  /** Optional extra classes (e.g. `hidden md:flex`). */
  className?: string;
}

export function ResizeHandle({
  handleId,
  orientation = 'vertical',
  label,
  onResizeDelta,
  onReset,
  keyboardStep = 16,
  tone = 'zone-a',
  className = '',
}: ResizeHandleProps) {
  const [hovered, setHovered] = useState(false);
  const [dragging, setDragging] = useState(false);
  const lastCoordRef = useRef<number | null>(null);

  const isVertical = orientation === 'vertical';
  const accentColor = tone === 'zone-b' ? 'var(--zone-b-accent)' : 'var(--zone-a-accent)';

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    lastCoordRef.current = isVertical ? e.clientX : e.clientY;
    setDragging(true);
    document.body.style.cursor = isVertical ? 'col-resize' : 'row-resize';
    document.body.style.userSelect = 'none';
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (lastCoordRef.current === null) return;
    const current = isVertical ? e.clientX : e.clientY;
    const delta = current - lastCoordRef.current;
    if (delta !== 0) {
      lastCoordRef.current = current;
      onResizeDelta(delta);
    }
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (lastCoordRef.current === null) return;
    lastCoordRef.current = null;
    setDragging(false);
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (isVertical) {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onResizeDelta(-keyboardStep);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onResizeDelta(keyboardStep);
      }
    } else {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        onResizeDelta(-keyboardStep);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        onResizeDelta(keyboardStep);
      }
    }
    if ((e.key === 'Home' || e.key === 'Enter') && onReset) {
      e.preventDefault();
      onReset();
    }
  };

  const active = hovered || dragging;

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={orientation}
      data-resize-handle={handleId}
      data-resizing={dragging ? 'true' : 'false'}
      title={label}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={(e) => {
        e.preventDefault();
        onReset?.();
      }}
      onKeyDown={handleKeyDown}
      className={`group relative shrink-0 select-none outline-none ${
        isVertical
          ? 'z-20 -mx-[3px] w-[7px] cursor-col-resize'
          : 'z-20 -my-[3px] h-[7px] w-full cursor-row-resize'
      } ${className}`}
    >
      {/* Crisp hairline guide that illuminates cleanly to 2px when hovering/dragging */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute transition-all duration-150 ${
          isVertical
            ? 'bottom-0 left-1/2 top-0 -translate-x-1/2'
            : 'left-0 right-0 top-1/2 -translate-y-1/2'
        }`}
        style={{
          width: isVertical ? (active ? '2px' : '1px') : '100%',
          height: isVertical ? '100%' : active ? '2px' : '1px',
          backgroundColor: active ? accentColor : 'transparent',
          opacity: dragging ? 1 : hovered ? 0.85 : 0,
        }}
      />

      {/* Subtle centered grip indicator visible only on hover or drag */}
      {active && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ${
            isVertical ? 'h-7 w-[3px]' : 'h-[3px] w-7'
          }`}
          style={{
            backgroundColor: accentColor,
            boxShadow: dragging ? `0 0 0 2px color-mix(in oklch, ${accentColor} 25%, transparent)` : undefined,
          }}
        />
      )}
    </div>
  );
}
