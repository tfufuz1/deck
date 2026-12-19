/**
 * @fileoverview Bespoke SVG Studio Primitives & Ergonomic Control Components:
 * - `StudioLogoSvg`: Unique dual-zone geometric SVG brand emblem morphing between
 *   Zone A (sapphire layered context deck) and Zone B (amber-copper governance vault shield).
 * - `StudioBackdropSvg`: Architectural SVG surface sheen & micro-dot texture with smooth
 *   OKLCH zone aura gradients.
 * - `FormatGlyphSvg`: Distinct geometric SVG shape + OKLCH color signature per LLM format
 *   so users recognize XML, Markdown, JSON, JSONC, YAML, TOML, and Plain-Text at a glance.
 * - `TokenRingSvg`: Animated radial SVG gauge communicating token/32-KiB capacity visually.
 * - `StudioIconButton`: Icon-first ergonomic control with rich mouse-active floating tooltip
 *   (title, hint, keyboard shortcut) and optional Guided Mode text label.
 * - `StudioDropdown`: Click-outside & Escape-aware quick-options dropdown with categorized actions.
 *
 * @module components/StudioPrimitives
 */

import { ChevronDown } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  type ComputedTooltipCoords,
  computeTooltipPosition,
} from '../core/editorEditing.ts';
import type { DocumentFormat, WorkspaceZone } from '../core/types.ts';

/* -------------------------------------------------------------------------- */
/* Universal Portal-Rendered Studio Tooltip                                   */
/* -------------------------------------------------------------------------- */

export interface StudioTooltipProps {
  /** Primary short title shown in bold at top of tooltip. */
  title: string;
  /** Helpful 1-line explanation of what the control does. */
  hint?: string;
  /** Optional keyboard shortcut displayed as a crisp `<kbd>` pill. */
  shortcut?: string;
  /** Optional status/meta note (e.g. "Aktiv" or "3 Einträge"). */
  status?: string;
  /** Optional explanation shown when the wrapped control is disabled. */
  disabledHint?: string;
  /** Whether the wrapped control is disabled. */
  disabled?: boolean;
  /** Preferred side relative to anchor (auto-flips at viewport edges). */
  side?: 'top' | 'bottom' | 'left' | 'right';
  /** Suppress tooltip completely (e.g. while a dropdown menu is open). */
  suppressed?: boolean;
  /** Optional delay in ms before showing on mouse hover (default 140ms). */
  delayMs?: number;
  className?: string;
  children: React.ReactNode;
}

/**
 * Universal, high-contrast portal-rendered Studio Tooltip.
 * Replaces slow/inconsistent native browser `title="..."` attributes across the entire UI
 * so every button, tab, filter chip, and status element explains its exact action & shortcut.
 */
export function StudioTooltip({
  title,
  hint,
  shortcut,
  status,
  disabledHint,
  disabled = false,
  side = 'bottom',
  suppressed = false,
  delayMs = 130,
  className = 'inline-flex shrink-0',
  children,
}: StudioTooltipProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<ComputedTooltipCoords | null>(null);
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const tooltipId = useId();

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const updateCoords = useCallback(() => {
    const el = anchorRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setCoords(computeTooltipPosition(rect, side, window.innerWidth, window.innerHeight));
  }, [side]);

  const scheduleOpen = useCallback(
    (immediate = false) => {
      if (suppressed) return;
      clearTimer();
      if (immediate || delayMs <= 0) {
        updateCoords();
        setOpen(true);
        return;
      }
      timerRef.current = window.setTimeout(() => {
        updateCoords();
        setOpen(true);
      }, delayMs);
    },
    [suppressed, clearTimer, delayMs, updateCoords],
  );

  const closeTooltip = useCallback(() => {
    clearTimer();
    setOpen(false);
  }, [clearTimer]);

  useEffect(() => {
    if (suppressed) closeTooltip();
  }, [suppressed, closeTooltip]);

  useEffect(() => () => clearTimer(), [clearTimer]);

  useLayoutEffect(() => {
    if (!open) return;
    updateCoords();
  }, [open, updateCoords]);

  useEffect(() => {
    if (!open) return;
    const dismiss = () => setOpen(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const effectiveHint = disabled && disabledHint ? disabledHint : hint;

  return (
    <span
      ref={anchorRef}
      className={`relative ${className}`}
      onMouseEnter={() => scheduleOpen(false)}
      onMouseLeave={closeTooltip}
      onPointerDown={closeTooltip}
      onFocusCapture={(e) => {
        if (e.target instanceof HTMLElement && e.target.matches(':focus-visible')) {
          scheduleOpen(true);
        }
      }}
      onBlurCapture={closeTooltip}
    >
      {children}

      {open && !suppressed && coords &&
        createPortal(
          <div
            id={tooltipId}
            role="tooltip"
            className="studio-tooltip-surface pointer-events-none fixed z-[95] w-max max-w-64 rounded-lg border px-2.5 py-1.5 text-left"
            style={{
              top: coords.top,
              left: coords.left,
              transform: coords.transform,
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <div className="flex items-center justify-between gap-2.5">
              <span
                className="text-[11px] font-semibold leading-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                {title}
              </span>
              {shortcut && (
                <kbd
                  className="shrink-0 rounded border px-1 py-0.5 font-mono text-[9.5px] font-semibold leading-none"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {shortcut}
                </kbd>
              )}
            </div>
            {effectiveHint && (
              <p
                className="mt-0.5 text-[10.5px] leading-snug"
                style={{ color: disabled && disabledHint ? 'var(--status-warn)' : 'var(--text-secondary)' }}
              >
                {effectiveHint}
              </p>
            )}
            {status && (
              <div
                className="mt-1 border-t pt-1 font-mono text-[9.5px]"
                style={{
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-muted)',
                }}
              >
                {status}
              </div>
            )}
          </div>,
          document.body,
        )}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* 1. Bespoke Dual-Zone Geometric SVG Brand Emblem                            */
/* -------------------------------------------------------------------------- */

interface StudioLogoSvgProps {
  zone: WorkspaceZone;
  size?: number;
}

/**
 * Custom geometric SVG emblem that visually shifts form and OKLCH gradient
 * between Zone A (layered sapphire deck) and Zone B (amber-copper vault shield).
 */
export function StudioLogoSvg({ zone, size = 28 }: StudioLogoSvgProps) {
  const gradId = useId();
  const isGov = zone === 'governance';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="shrink-0 transition-transform duration-300"
    >
      <defs>
        <linearGradient id={gradId} x1="4" y1="3" x2="28" y2="29" gradientUnits="userSpaceOnUse">
          <stop
            offset="0%"
            stopColor={isGov ? 'oklch(0.82 0.15 65)' : 'oklch(0.78 0.15 230)'}
          />
          <stop
            offset="100%"
            stopColor={isGov ? 'oklch(0.58 0.17 42)' : 'oklch(0.55 0.18 258)'}
          />
        </linearGradient>
      </defs>

      {/* Outer precision squircle */}
      <rect
        x="1.5"
        y="1.5"
        width="29"
        height="29"
        rx="8"
        fill={isGov ? 'var(--zone-b-tint)' : 'var(--zone-a-tint)'}
        stroke={`url(#${gradId})`}
        strokeWidth="1.5"
      />

      {isGov ? (
        /* Zone B: Vault Shield with geometric lock core */
        <g>
          <path
            d="M16 6.5L23.5 9.6V15.4C23.5 20.1 20.3 23.7 16 25.5C11.7 23.7 8.5 20.1 8.5 15.4V9.6L16 6.5Z"
            stroke={`url(#${gradId})`}
            strokeWidth="1.8"
            strokeLinejoin="round"
            fill="oklch(0.70 0.15 55 / 0.16)"
          />
          <circle cx="16" cy="14.5" r="2.2" fill={`url(#${gradId})`} />
          <path
            d="M16 16.7V20"
            stroke={`url(#${gradId})`}
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </g>
      ) : (
        /* Zone A: Layered Precision Context Deck */
        <g>
          <path
            d="M16 7.5L24.5 12L16 16.5L7.5 12L16 7.5Z"
            fill="oklch(0.68 0.16 245 / 0.22)"
            stroke={`url(#${gradId})`}
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
          <path
            d="M8.5 16.5L16 20.5L23.5 16.5"
            stroke={`url(#${gradId})`}
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M10.5 21L16 24L21.5 21"
            stroke={`url(#${gradId})`}
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.7"
          />
        </g>
      )}
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Architectural SVG Aura & Micro-Grid Backdrop                            */
/* -------------------------------------------------------------------------- */

export function StudioBackdropSvg({ zone }: { zone: WorkspaceZone }) {
  const patternId = useId();
  const auraId = useId();
  const isGov = zone === 'governance';

  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-full w-full opacity-90 transition-opacity duration-300"
      preserveAspectRatio="none"
    >
      <defs>
        <pattern id={patternId} width="24" height="24" patternUnits="userSpaceOnUse">
          <circle cx="1.5" cy="1.5" r="0.85" fill="var(--border-hairline)" opacity="0.32" />
        </pattern>
        <radialGradient id={auraId} cx="50%" cy="0%" r="72%" fx="50%" fy="0%">
          <stop
            offset="0%"
            stopColor={isGov ? 'var(--zone-b-glow)' : 'var(--zone-a-glow)'}
          />
          <stop offset="100%" stopColor="transparent" />
        </radialGradient>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${patternId})`} />
      <rect width="100%" height="44%" fill={`url(#${auraId})`} />
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Distinct Geometric SVG Format Glyphs (Shape + OKLCH Color Coding)       */
/* -------------------------------------------------------------------------- */

interface FormatGlyphSvgProps {
  format: DocumentFormat;
  size?: number;
}

const FORMAT_HUE: Record<DocumentFormat, number> = {
  xml: 292,
  markdown: 222,
  json: 152,
  jsonc: 172,
  yaml: 42,
  toml: 22,
  plaintext: 252,
};

/**
 * Renders a distinct geometric SVG glyph per LLM format so documents are
 * instantly recognizable by silhouette and OKLCH hue without reading text badges.
 */
export function FormatGlyphSvg({ format, size = 18 }: FormatGlyphSvgProps) {
  const hue = FORMAT_HUE[format];
  const stroke = `oklch(0.75 0.14 ${hue})`;
  const fill = `oklch(0.62 0.14 ${hue} / 0.14)`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      {format === 'xml' && (
        /* Hexagon prism with angle brackets */
        <g>
          <polygon
            points="10,1.5 17.5,5.7 17.5,14.3 10,18.5 2.5,14.3 2.5,5.7"
            fill={fill}
            stroke={stroke}
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <path
            d="M8 7.5L5.5 10L8 12.5M12 7.5L14.5 10L12 12.5"
            stroke={stroke}
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      )}

      {format === 'markdown' && (
        /* Rounded square with crisp editorial M/heading bars */
        <g>
          <rect x="2" y="2" width="16" height="16" rx="4" fill={fill} stroke={stroke} strokeWidth="1.35" />
          <path
            d="M5.5 13V7L8.5 10.5L11.5 7V13M14.5 7.5V12.5M13 11L14.5 12.5L16 11"
            stroke={stroke}
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      )}

      {(format === 'json' || format === 'jsonc') && (
        /* Circle-framed curly braces (+ comment dot for JSONC) */
        <g>
          <rect x="2" y="2" width="16" height="16" rx="8" fill={fill} stroke={stroke} strokeWidth="1.35" />
          <path
            d="M8.5 6.5C7.3 6.5 7.3 8.8 6.2 10C7.3 11.2 7.3 13.5 8.5 13.5M11.5 6.5C12.7 6.5 12.7 8.8 13.8 10C12.7 11.2 12.7 13.5 11.5 13.5"
            stroke={stroke}
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          {format === 'jsonc' && (
            <circle cx="15.5" cy="4.5" r="2" fill={stroke} />
          )}
        </g>
      )}

      {format === 'yaml' && (
        /* Indented hierarchy tree nodes */
        <g>
          <rect x="2" y="2" width="16" height="16" rx="4" fill={fill} stroke={stroke} strokeWidth="1.35" />
          <path
            d="M6 6.5H14M8.5 10H14M8.5 13.5H12.5"
            stroke={stroke}
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <circle cx="6" cy="10" r="1" fill={stroke} />
          <circle cx="6" cy="13.5" r="1" fill={stroke} />
        </g>
      )}

      {format === 'toml' && (
        /* Precision table bracket header */
        <g>
          <rect x="2" y="2" width="16" height="16" rx="3" fill={fill} stroke={stroke} strokeWidth="1.35" />
          <path
            d="M6.5 6H5.2V14H6.5M13.5 6H14.8V14H13.5M8 8.5H12M8 11.5H11"
            stroke={stroke}
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      )}

      {format === 'plaintext' && (
        /* Minimal prose lines */
        <g>
          <rect x="2" y="2" width="16" height="16" rx="4" fill={fill} stroke={stroke} strokeWidth="1.35" />
          <path
            d="M5.5 7.2H14.5M5.5 10.2H14.5M5.5 13.2H10.5"
            stroke={stroke}
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </g>
      )}
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Radial SVG Token / Budget Micro-Ring                                    */
/* -------------------------------------------------------------------------- */

interface TokenRingSvgProps {
  /** Normalized fill ratio `[0..1]`. */
  ratio: number;
  size?: number;
  status?: 'ok' | 'warn' | 'err';
  zone: WorkspaceZone;
}

/**
 * Compact SVG radial ring visualizing token budget or Codex 32-KiB capacity
 * without heavy progress bars or text clutter.
 */
export function TokenRingSvg({
  ratio,
  size = 20,
  status = 'ok',
  zone,
}: TokenRingSvgProps) {
  const clamped = Math.max(0.08, Math.min(1, ratio));
  const r = 7.5;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ * (1 - clamped);

  const color =
    status === 'err'
      ? 'var(--status-err)'
      : status === 'warn'
        ? 'var(--status-warn)'
        : zone === 'governance'
          ? 'var(--zone-b-accent)'
          : 'var(--zone-a-accent)';

  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" className="shrink-0 -rotate-90">
      <circle
        cx="10"
        cy="10"
        r={r}
        fill="none"
        stroke="var(--border-strong)"
        strokeOpacity="0.45"
        strokeWidth="2.3"
      />
      <circle
        cx="10"
        cy="10"
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeDasharray={circ}
        strokeDashoffset={dashOffset}
        className="transition-all duration-300"
      />
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. Mouse-Active Ergonomic Icon Button with Universal Studio Tooltip        */
/* -------------------------------------------------------------------------- */

export interface StudioIconButtonProps {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  shortcut?: string;
  status?: string;
  disabledHint?: string;
  onClick?: () => void;
  active?: boolean;
  disabled?: boolean;
  tone?: 'neutral' | 'zone-a' | 'zone-b' | 'danger' | 'success';
  badgeCount?: number;
  /** Optional text label rendered beside the icon (used in Guided mode or primary CTAs). */
  showLabel?: boolean;
  tooltipSide?: 'top' | 'bottom' | 'right' | 'left';
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Core ergonomic icon-first button with tactile micro-motion, semantic tone styling,
 * optional compact counter indicator, disabled-state explanation, and portal tooltip.
 */
export function StudioIconButton({
  icon,
  label,
  hint,
  shortcut,
  status,
  disabledHint,
  onClick,
  active = false,
  disabled = false,
  tone = 'neutral',
  badgeCount,
  showLabel = false,
  tooltipSide = 'bottom',
  size = 'md',
  className = '',
}: StudioIconButtonProps) {
  const toneStyles = (() => {
    if (tone === 'zone-a') {
      return active
        ? {
            backgroundColor: 'var(--zone-a-accent)',
            borderColor: 'var(--zone-a-accent)',
            color: '#ffffff',
          }
        : {
            backgroundColor: 'var(--zone-a-tint)',
            borderColor: 'var(--zone-a-border)',
            color: 'var(--zone-a-accent-strong)',
          };
    }
    if (tone === 'zone-b') {
      return active
        ? {
            backgroundColor: 'var(--zone-b-accent)',
            borderColor: 'var(--zone-b-accent)',
            color: '#ffffff',
          }
        : {
            backgroundColor: 'var(--zone-b-tint)',
            borderColor: 'var(--zone-b-border)',
            color: 'var(--zone-b-accent-strong)',
          };
    }
    if (tone === 'danger') {
      return {
        backgroundColor: 'oklch(0.56 0.21 25 / 0.14)',
        borderColor: 'var(--status-err)',
        color: 'var(--status-err)',
      };
    }
    if (tone === 'success') {
      return {
        backgroundColor: 'oklch(0.56 0.16 148 / 0.14)',
        borderColor: 'var(--status-ok)',
        color: 'var(--status-ok)',
      };
    }
    return active
      ? {
          backgroundColor: 'var(--bg-surface-hover)',
          borderColor: 'var(--border-strong)',
          color: 'var(--text-primary)',
        }
      : {
          backgroundColor: 'transparent',
          borderColor: 'transparent',
          color: 'var(--text-secondary)',
        };
  })();

  const padClass =
    size === 'sm'
      ? showLabel
        ? 'h-6 px-1.5 gap-1 text-[11px]'
        : 'h-6 w-6 justify-center'
      : showLabel
        ? 'h-7 px-2 gap-1.5 text-xs'
        : 'h-7 w-7 justify-center';

  return (
    <StudioTooltip
      title={label}
      hint={hint}
      shortcut={shortcut}
      status={status}
      disabled={disabled}
      disabledHint={disabledHint}
      side={tooltipSide}
    >
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        aria-label={label}
        aria-pressed={active || undefined}
        className={`studio-icon-btn relative inline-flex shrink-0 items-center whitespace-nowrap rounded-lg border font-medium disabled:cursor-not-allowed disabled:opacity-40 ${padClass} ${className}`}
        style={toneStyles}
      >
        <span className="flex shrink-0 items-center justify-center">{icon}</span>
        {showLabel && <span>{label}</span>}
        {typeof badgeCount === 'number' && badgeCount > 0 && (
          <span
            className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-mono text-[9px] font-bold text-white tabular-nums"
            style={{
              backgroundColor:
                tone === 'danger'
                  ? 'var(--status-err)'
                  : tone === 'zone-b'
                    ? 'var(--zone-b-accent)'
                    : 'var(--zone-a-accent)',
            }}
          >
            {badgeCount > 99 ? '99+' : badgeCount}
          </span>
        )}
      </button>
    </StudioTooltip>
  );
}

/* -------------------------------------------------------------------------- */
/* 6. Portal-Rendered Keyboard-Navigable Ergonomic Quick-Options Dropdown     */
/* -------------------------------------------------------------------------- */

export interface DropdownOption {
  id: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
  shortcut?: string;
  active?: boolean;
  tone?: 'default' | 'danger' | 'accent';
  onSelect: () => void;
}

export interface DropdownSection {
  title?: string;
  items: DropdownOption[];
}

interface StudioDropdownProps {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  shortcut?: string;
  showLabel?: boolean;
  showChevron?: boolean;
  tone?: 'neutral' | 'zone-a' | 'zone-b';
  align?: 'left' | 'right';
  size?: 'xs' | 'sm' | 'md';
  dataTestId?: string;
  triggerClassName?: string;
  sections: DropdownSection[];
}

/**
 * Icon-first quick-action trigger that reveals grouped secondary options inside a
 * portal-rendered floating studio menu with ArrowUp/ArrowDown/Enter/Escape keyboard support
 * and automatic viewport flip (using `bottom` instead of transforms so popover animations stay crisp).
 */
export function StudioDropdown({
  icon,
  label,
  hint,
  shortcut,
  showLabel = false,
  showChevron = true,
  tone = 'neutral',
  align = 'left',
  size = 'sm',
  dataTestId,
  triggerClassName = '',
  sections,
}: StudioDropdownProps) {
  const [open, setOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState<number>(-1);
  const [menuPos, setMenuPos] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    maxHeight: number;
  } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const flatItems = sections.flatMap((s) => s.items);

  const computeMenuPosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const menuWidth = 264;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;

    let left = align === 'right' ? rect.right - menuWidth : rect.left;
    left = Math.max(margin, Math.min(vw - menuWidth - margin, left));

    const spaceBelow = vh - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    if (spaceBelow < 220 && spaceAbove > spaceBelow) {
      setMenuPos({
        bottom: vh - rect.top + 6,
        left,
        maxHeight: Math.max(160, Math.min(420, spaceAbove)),
      });
    } else {
      setMenuPos({
        top: rect.bottom + 6,
        left,
        maxHeight: Math.max(180, Math.min(440, spaceBelow)),
      });
    }
  }, [align]);

  useLayoutEffect(() => {
    if (!open) return;
    computeMenuPosition();
    setHighlightedIdx(-1);
  }, [open, computeMenuPosition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        menuRef.current &&
        !menuRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightedIdx((prev) => (flatItems.length === 0 ? -1 : (prev + 1) % flatItems.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightedIdx((prev) =>
          flatItems.length === 0 ? -1 : (prev - 1 + flatItems.length) % flatItems.length,
        );
      } else if (e.key === 'Enter' && highlightedIdx >= 0 && flatItems[highlightedIdx]) {
        e.preventDefault();
        flatItems[highlightedIdx].onSelect();
        setOpen(false);
      }
    };
    const onResize = () => computeMenuPosition();
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    };
  }, [open, computeMenuPosition, flatItems, highlightedIdx]);

  const triggerStyle =
    tone === 'zone-a'
      ? {
          backgroundColor: 'var(--zone-a-accent)',
          borderColor: 'var(--zone-a-accent)',
          color: '#ffffff',
        }
      : tone === 'zone-b'
        ? {
            backgroundColor: 'var(--zone-b-accent)',
            borderColor: 'var(--zone-b-accent)',
            color: '#ffffff',
          }
        : open
          ? {
              backgroundColor: 'var(--bg-surface-hover)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }
          : {
              backgroundColor: 'var(--bg-surface-muted)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)',
            };

  let runningIndex = -1;

  const sizeClass =
    size === 'xs'
      ? 'h-5 px-1 text-[10.5px]'
      : size === 'sm'
        ? 'h-6 px-1.5 text-[11px]'
        : 'h-7 px-2 text-xs';

  return (
    <StudioTooltip title={label} hint={hint} shortcut={shortcut} suppressed={open} side="bottom">
      <button
        ref={triggerRef}
        type="button"
        data-testid={dataTestId}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="menu"
        className={`studio-icon-btn inline-flex items-center gap-1 whitespace-nowrap rounded-md border font-semibold ${sizeClass} ${triggerClassName}`}
        style={triggerStyle}
      >
        <span className="flex shrink-0 items-center">{icon}</span>
        {showLabel && <span>{label}</span>}
        {showChevron && (
          <ChevronDown
            className={`h-3 w-3 opacity-75 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          />
        )}
      </button>

      {/* Portal Floating Dropdown Panel */}
      {open && menuPos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            className="studio-popover fixed z-[85] w-[264px] overflow-y-auto rounded-xl border p-1.5"
            style={{
              top: menuPos.top,
              bottom: menuPos.bottom,
              left: menuPos.left,
              maxHeight: menuPos.maxHeight,
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
            }}
          >
            {sections.map((section, sIdx) => (
              <div
                key={sIdx}
                className={sIdx > 0 ? 'mt-1.5 border-t pt-1.5' : ''}
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                {section.title && (
                  <div
                    className="px-2 pb-1 pt-0.5 text-[10px] font-semibold tracking-wide"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {section.title}
                  </div>
                )}
                <div className="space-y-0.5">
                  {section.items.map((item) => {
                    runningIndex += 1;
                    const itemIdx = runningIndex;
                    const isHighlighted = itemIdx === highlightedIdx;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        onMouseEnter={() => setHighlightedIdx(itemIdx)}
                        onClick={(e) => {
                          e.stopPropagation();
                          item.onSelect();
                          setOpen(false);
                        }}
                        className="flex w-full items-start justify-between gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors"
                        style={{
                          backgroundColor: isHighlighted
                            ? 'var(--bg-surface-hover)'
                            : item.active
                              ? 'var(--bg-surface-muted)'
                              : undefined,
                        }}
                      >
                        <div className="flex min-w-0 items-start gap-2">
                          {item.icon && (
                            <span
                              className="mt-0.5 shrink-0"
                              style={{
                                color:
                                  item.tone === 'danger'
                                    ? 'var(--status-err)'
                                    : item.tone === 'accent' || item.active
                                      ? 'var(--zone-a-accent-strong)'
                                      : 'var(--text-secondary)',
                              }}
                            >
                              {item.icon}
                            </span>
                          )}
                          <div className="min-w-0">
                            <div
                              className="flex items-center gap-1.5 text-xs font-medium leading-tight"
                              style={{
                                color:
                                  item.tone === 'danger'
                                    ? 'var(--status-err)'
                                    : 'var(--text-primary)',
                              }}
                            >
                              <span>{item.label}</span>
                              {item.active && (
                                <span
                                  className="text-[10px] font-bold"
                                  style={{ color: 'var(--zone-a-accent-strong)' }}
                                  aria-label="Aktiv"
                                >
                                  ✓
                                </span>
                              )}
                            </div>
                            {item.description && (
                              <div
                                className="mt-0.5 text-[10px] leading-snug"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                {item.description}
                              </div>
                            )}
                          </div>
                        </div>
                        {item.shortcut && (
                          <kbd
                            className="shrink-0 rounded border px-1 py-0.5 font-mono text-[9.5px]"
                            style={{
                              backgroundColor: 'var(--bg-canvas)',
                              borderColor: 'var(--border-hairline)',
                              color: 'var(--text-muted)',
                            }}
                          >
                            {item.shortcut}
                          </kbd>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </StudioTooltip>
  );
}

/* -------------------------------------------------------------------------- */
/* 7. Collapsible Inline Button Group (Compact Expandable Toolbar Cluster)    */
/* -------------------------------------------------------------------------- */

interface StudioCollapsibleGroupProps {
  /** Stable identifier for testing and accessibility (`data-collapsible-group={id}`). */
  id: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  expanded: boolean;
  onToggle: () => void;
  /** Optional subtle counter when one or more tools inside are active while collapsed. */
  activeCount?: number;
  tone?: 'zone-a' | 'zone-b';
  showLabel?: boolean;
  children: React.ReactNode;
}

/**
 * Compact inline toolbar disclosure cluster:
 * - Collapsed: renders a single unobtrusive toggle trigger (`Icon + Label + ▸`).
 * - Expanded: smoothly opens a hairline-framed inline container revealing grouped secondary buttons.
 */
export function StudioCollapsibleGroup({
  id,
  label,
  hint,
  icon,
  expanded,
  onToggle,
  activeCount = 0,
  tone = 'zone-a',
  showLabel = true,
  children,
}: StudioCollapsibleGroupProps) {
  const accentColor = tone === 'zone-b' ? 'var(--zone-b-accent-strong)' : 'var(--zone-a-accent-strong)';
  const accentBg = tone === 'zone-b' ? 'var(--zone-b-tint)' : 'var(--zone-a-tint)';

  return (
    <div
      data-collapsible-group={id}
      className="inline-flex shrink-0 items-center rounded-md border transition-all"
      style={{
        backgroundColor: expanded ? 'var(--bg-surface-muted)' : 'transparent',
        borderColor: expanded ? 'var(--border-strong)' : 'var(--border-hairline)',
      }}
    >
      <StudioTooltip
        title={expanded ? `${label} einklappen` : `${label} ausklappen`}
        hint={hint ?? 'Zeigt oder verbirgt kompakte Zusatz-Werkzeuge direkt in der Leiste'}
        side="bottom"
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-label={expanded ? `${label} einklappen` : `${label} ausklappen`}
          className="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-md px-1.5 text-[11px] font-semibold transition-colors hover:bg-[var(--bg-surface-hover)]"
          style={{
            backgroundColor: !expanded && activeCount > 0 ? accentBg : 'transparent',
            color: expanded || activeCount > 0 ? accentColor : 'var(--text-secondary)',
          }}
        >
          <span className="flex shrink-0 items-center">{icon}</span>
          {showLabel && <span>{label}</span>}
          {!expanded && activeCount > 0 && (
            <span className="font-mono text-[9.5px] font-bold tabular-nums">{activeCount}</span>
          )}
          <ChevronDown
            className={`h-3 w-3 opacity-70 transition-transform duration-150 ${
              expanded ? 'rotate-90' : '-rotate-90'
            }`}
          />
        </button>
      </StudioTooltip>

      {expanded && (
        <div
          className="flex items-center gap-0.5 border-l px-1 py-0.5"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          {children}
        </div>
      )}
    </div>
  );
}



