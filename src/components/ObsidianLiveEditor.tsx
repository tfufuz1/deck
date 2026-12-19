/**
 * @fileoverview Authentic Obsidian Live Preview Editor powered by CodeMirror 6.
 *
 * Uses Obsidian's exact technical architecture:
 * - Single unified CodeMirror 6 text buffer (`EditorView`) — native click-anywhere cursor placement,
 *   seamless multi-line drag selection, and silky-smooth line-by-line ArrowUp/ArrowDown navigation.
 * - Dynamic `ViewPlugin` using `Decoration.replace`, `Decoration.mark`, `Decoration.line`, and
 *   `WidgetType` driven by `computeLivePreviewDecorations`.
 * - Inactive lines (and the entire document when unfocused) render as refined Live Preview.
 * - ONLY the line(s) containing the active cursor/selection display clean, normal raw text with
 *   subtle syntax tinting — zero heavy boxes, zero floating badges, zero jarring layout shifts.
 *
 * @module components/ObsidianLiveEditor
 */

import { defaultKeymap } from '@codemirror/commands';
import { EditorState, type Range, StateEffect } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import {
  adjustSelectionIndent,
  duplicateCurrentLine,
  moveCurrentLine,
} from '../core/editorEditing.ts';
import { handleMarkdownSmartEnter, type MarkdownInlineKind } from '../core/markdownEditing.ts';
import {
  type CalloutTone,
  computeLivePreviewDecorations,
  type LiveDocLine,
  type LiveWidgetSpec,
} from '../core/obsidianLiveDecorations.ts';
import type { DocumentFormat, TagStyleRule } from '../core/types.ts';

export interface ObsidianLiveEditorHandle {
  /** Focuses & reveals the exact 1-based line number. */
  focusLine: (lineNumber: number) => void;
  /** Focuses & selects a global character range in the unified document. */
  focusGlobalRange: (startOffset: number, endOffset?: number) => void;
  /** Focuses the editor at the current cursor (or line 1 if unfocused). */
  focusCurrentOrFirst: () => void;
  /** Returns the current global selection range (remembered across toolbar clicks). */
  getGlobalSelection: () => { start: number; end: number } | null;
}

interface ObsidianLiveEditorProps {
  docId: string;
  content: string;
  format: DocumentFormat;
  isDark: boolean;
  isGov: boolean;
  customTagRules: Record<string, TagStyleRule>;
  onUpdateTagRule: (rule: TagStyleRule) => void;
  onResetTagRule: (tagName: string) => void;
  onApplyContent: (nextText: string, nextGlobalSelection?: { start: number; end: number }) => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleMarkdownTask: (globalLineIndex: number) => void;
  onOpenWikiLink?: (target: string) => void;
  onCursorStateChange: (lineNumber: number, globalSelection: { start: number; end: number }) => void;
  onTriggerMarkdownInline?: (kind: MarkdownInlineKind) => void;
  onTriggerMarkdownCycleTask?: () => void;
}

const refreshDecorationsEffect = StateEffect.define<null>();

// ---------------------------------------------------------------------------
// CodeMirror 6 Inline Live Preview Widgets
// ---------------------------------------------------------------------------

class CheckboxWidget extends WidgetType {
  constructor(
    private readonly checked: boolean,
    private readonly lineIndex: number,
    private readonly onToggle: (lineIndex: number) => void,
  ) {
    super();
  }

  eq(other: CheckboxWidget): boolean {
    return this.checked === other.checked && this.lineIndex === other.lineIndex;
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = 'cm-obs-checkbox-wrap';

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = this.checked;
    input.className = 'cm-obs-checkbox';
    input.setAttribute('aria-label', `Aufgabe Zeile ${this.lineIndex + 1} umschalten`);

    // Toggle task directly without pulling the line into raw editing mode
    input.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    input.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onToggle(this.lineIndex);
    });

    wrap.appendChild(input);
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class BulletWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-obs-bullet';
    span.setAttribute('aria-hidden', 'true');
    span.textContent = '•';
    return span;
  }
}

class HorizontalRuleWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const hr = document.createElement('span');
    hr.className = 'cm-obs-hr-bar';
    hr.setAttribute('aria-hidden', 'true');
    return hr;
  }
}

class FrontmatterHeaderWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = 'cm-obs-fm-header-label';
    el.textContent = 'Eigenschaften';
    return el;
  }
}

class FrontmatterCloseWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = 'cm-obs-fm-close-bar';
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
}

class CodeFenceHeaderWidget extends WidgetType {
  constructor(private readonly lang: string) {
    super();
  }

  eq(other: CodeFenceHeaderWidget): boolean {
    return this.lang === other.lang;
  }

  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = 'cm-obs-code-header-badge';
    el.textContent = this.lang ? this.lang : 'code';
    return el;
  }
}

class CodeFenceCloseWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = 'cm-obs-code-close-cap';
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
}

class TableSepWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = 'cm-obs-table-sep-bar';
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
}

class CalloutHeaderWidget extends WidgetType {
  constructor(
    private readonly calloutType: string,
    private readonly title: string,
    private readonly tone: CalloutTone,
  ) {
    super();
  }

  eq(other: CalloutHeaderWidget): boolean {
    return (
      this.calloutType === other.calloutType &&
      this.title === other.title &&
      this.tone === other.tone
    );
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = `cm-obs-callout-title cm-obs-callout-title-${this.tone}`;

    const glyph = document.createElement('span');
    glyph.className = 'cm-obs-callout-glyph';
    glyph.setAttribute('aria-hidden', 'true');
    glyph.textContent =
      this.tone === 'tip'
        ? '✦'
        : this.tone === 'warn'
          ? '▲'
          : this.tone === 'danger'
            ? '!'
            : 'ℹ';

    const label = document.createElement('span');
    label.textContent = this.title || this.calloutType;

    wrap.appendChild(glyph);
    wrap.appendChild(label);
    return wrap;
  }
}

class XmlTagWidget extends WidgetType {
  constructor(
    private readonly tagName: string,
    private readonly closing: boolean,
    private readonly label?: string,
    private readonly color?: string,
  ) {
    super();
  }

  eq(other: XmlTagWidget): boolean {
    return (
      this.tagName === other.tagName &&
      this.closing === other.closing &&
      this.label === other.label &&
      this.color === other.color
    );
  }

  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = this.closing ? 'cm-obs-xml-chip cm-obs-xml-chip-close' : 'cm-obs-xml-chip';
    if (this.color) {
      el.style.setProperty('--xml-chip-color', this.color);
    }

    const code = document.createElement('span');
    code.className = 'cm-obs-xml-chip-tag';
    code.textContent = this.closing ? `</${this.tagName}>` : `<${this.tagName}>`;
    el.appendChild(code);

    if (!this.closing && this.label) {
      const sep = document.createElement('span');
      sep.className = 'cm-obs-xml-chip-sep';
      sep.textContent = ' · ';
      const desc = document.createElement('span');
      desc.className = 'cm-obs-xml-chip-label';
      desc.textContent = this.label;
      el.appendChild(sep);
      el.appendChild(desc);
    }

    return el;
  }
}

function createWidgetForSpec(
  spec: LiveWidgetSpec,
  lineNumber: number,
  onToggleTask: (lineIndex: number) => void,
): WidgetType {
  let widget: WidgetType;
  switch (spec.kind) {
    case 'checkbox':
      return new CheckboxWidget(spec.checked, spec.lineIndex, onToggleTask);
    case 'bullet':
      return new BulletWidget();
    case 'hr':
      widget = new HorizontalRuleWidget();
      break;
    case 'frontmatter-open':
      widget = new FrontmatterHeaderWidget();
      break;
    case 'frontmatter-close':
      widget = new FrontmatterCloseWidget();
      break;
    case 'code-open':
      widget = new CodeFenceHeaderWidget(spec.lang);
      break;
    case 'code-close':
      widget = new CodeFenceCloseWidget();
      break;
    case 'table-sep':
      widget = new TableSepWidget();
      break;
    case 'callout-header':
      widget = new CalloutHeaderWidget(spec.calloutType, spec.title, spec.tone);
      break;
    case 'xml-tag':
      widget = new XmlTagWidget(spec.tagName, spec.closing, spec.label, spec.color);
      break;
  }

  // Bind exact line-focus mousedown directly on full-line widgets (same reliable pattern as CheckboxWidget)
  const origToDOM = widget.toDOM.bind(widget);
  widget.toDOM = (view: EditorView) => {
    const dom = origToDOM(view);
    dom.setAttribute('data-obs-line', String(lineNumber));
    dom.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const clampedLn = Math.max(1, Math.min(view.state.doc.lines, lineNumber));
      const line = view.state.doc.line(clampedLn);
      view.focus();
      view.dispatch({
        selection: { anchor: line.to, head: line.to },
      });
    });
    return dom;
  };
  widget.ignoreEvent = () => true;
  return widget;
}

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

export const ObsidianLiveEditor = forwardRef<ObsidianLiveEditorHandle, ObsidianLiveEditorProps>(
  function ObsidianLiveEditor(props, ref) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const propsRef = useRef(props);
    propsRef.current = props;

    // Suppress echo loops when syncing external `props.content` into CodeMirror
    const isSyncingExternalRef = useRef(false);
    const lastSelectionRef = useRef<{ start: number; end: number } | null>(null);
    const lastDocIdRef = useRef<string>(props.docId);

    useImperativeHandle(
      ref,
      () => ({
        focusLine: (lineNumber: number) => {
          const view = viewRef.current;
          if (!view) return;
          const clamped = Math.max(1, Math.min(view.state.doc.lines, lineNumber));
          const line = view.state.doc.line(clamped);
          view.focus();
          view.dispatch({
            selection: { anchor: line.from, head: line.from },
            effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
          });
        },
        focusGlobalRange: (startOffset: number, endOffset?: number) => {
          const view = viewRef.current;
          if (!view) return;
          const len = view.state.doc.length;
          const anchor = Math.max(0, Math.min(len, startOffset));
          const head = Math.max(0, Math.min(len, endOffset ?? startOffset));
          view.focus();
          view.dispatch({
            selection: { anchor, head },
            effects: EditorView.scrollIntoView(anchor, { y: 'nearest' }),
          });
        },
        focusCurrentOrFirst: () => {
          const view = viewRef.current;
          if (!view) return;
          view.focus();
          const sel = view.state.selection.main;
          const lineNo = view.state.doc.lineAt(sel.head).number;
          lastSelectionRef.current = { start: sel.from, end: sel.to };
          propsRef.current.onCursorStateChange(lineNo, { start: sel.from, end: sel.to });
        },
        getGlobalSelection: () => {
          const view = viewRef.current;
          if (view && view.hasFocus) {
            const sel = view.state.selection.main;
            return { start: sel.from, end: sel.to };
          }
          return lastSelectionRef.current;
        },
      }),
      [],
    );

    // Mount single persistent CodeMirror 6 EditorView once
    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;

      const buildDecorations = (view: EditorView): DecorationSet => {
        const doc = view.state.doc;
        const lines: LiveDocLine[] = new Array(doc.lines);
        for (let i = 1; i <= doc.lines; i++) {
          const l = doc.line(i);
          lines[i - 1] = { number: l.number, from: l.from, to: l.to, text: l.text };
        }

        // Exact Obsidian rule: ONLY lines with cursor/selection while focused show normal raw text;
        // every other line (and all lines when blurred) renders cleanly as Live Preview!
        const activeLines = new Set<number>();
        if (view.hasFocus) {
          for (const range of view.state.selection.ranges) {
            const startLn = doc.lineAt(range.from).number;
            const endLn = doc.lineAt(range.to).number;
            for (let ln = startLn; ln <= endLn; ln++) {
              activeLines.add(ln);
            }
          }
        }

        // Expose active line attribute on host for crisp CSS & inspection
        if (host) {
          if (activeLines.size > 0) {
            host.setAttribute('data-active-line', String(doc.lineAt(view.state.selection.main.head).number));
            host.setAttribute('data-editor-focused', 'true');
          } else {
            host.removeAttribute('data-active-line');
            host.setAttribute('data-editor-focused', 'false');
          }
        }

        const plan = computeLivePreviewDecorations(
          lines,
          propsRef.current.format,
          activeLines,
          propsRef.current.customTagRules,
        );

        const decos: Range<Decoration>[] = [];

        for (const lc of plan.lineClasses) {
          decos.push(
            Decoration.line({
              class: lc.className,
              attributes: lc.attributes,
            }).range(lc.lineFrom),
          );
        }

        const toggleTask = (lineIdx: number) => {
          propsRef.current.onToggleMarkdownTask(lineIdx);
        };

        for (const rep of plan.replaces) {
          if (rep.from < rep.to) {
            decos.push(
              Decoration.replace(
                rep.widget
                  ? { widget: createWidgetForSpec(rep.widget, rep.lineNumber, toggleTask) }
                  : {},
              ).range(rep.from, rep.to),
            );
          }
        }

        for (const mk of plan.marks) {
          if (mk.from < mk.to) {
            decos.push(
              Decoration.mark({
                class: mk.className,
                attributes: mk.attributes,
              }).range(mk.from, mk.to),
            );
          }
        }

        return Decoration.set(decos, true);
      };

      const livePreviewPlugin = ViewPlugin.fromClass(
        class {
          decorations: DecorationSet;

          constructor(view: EditorView) {
            this.decorations = buildDecorations(view);
          }

          update(update: ViewUpdate) {
            const needsRefresh =
              update.docChanged ||
              update.selectionSet ||
              update.focusChanged ||
              update.viewportChanged ||
              update.transactions.some((tr) =>
                tr.effects.some((e) => e.is(refreshDecorationsEffect)),
              );
            if (needsRefresh) {
              this.decorations = buildDecorations(update.view);
            }
          }
        },
        {
          decorations: (v) => v.decorations,
        },
      );

      // Helper to apply pure string edits cleanly through CM6 + parent history
      const applyWholeDocTransform = (
        view: EditorView,
        nextText: string,
        nextStart: number,
        nextEnd: number,
      ) => {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: nextText },
          selection: { anchor: nextStart, head: nextEnd },
        });
      };

      const studioKeymap = keymap.of([
        {
          key: 'Escape',
          run: (view) => {
            view.contentDOM.blur();
            return true;
          },
        },
        {
          key: 'Mod-z',
          run: () => {
            propsRef.current.onUndo();
            return true;
          },
        },
        {
          key: 'Mod-y',
          mac: 'Mod-Shift-z',
          run: () => {
            propsRef.current.onRedo();
            return true;
          },
        },
        {
          key: 'Mod-Shift-z',
          run: () => {
            propsRef.current.onRedo();
            return true;
          },
        },
        {
          key: 'Mod-b',
          run: () => {
            if (propsRef.current.format === 'markdown' && propsRef.current.onTriggerMarkdownInline) {
              propsRef.current.onTriggerMarkdownInline('bold');
              return true;
            }
            return false;
          },
        },
        {
          key: 'Mod-i',
          run: () => {
            if (propsRef.current.format === 'markdown' && propsRef.current.onTriggerMarkdownInline) {
              propsRef.current.onTriggerMarkdownInline('italic');
              return true;
            }
            return false;
          },
        },
        {
          key: 'Mod-l',
          run: () => {
            if (propsRef.current.format === 'markdown' && propsRef.current.onTriggerMarkdownCycleTask) {
              propsRef.current.onTriggerMarkdownCycleTask();
              return true;
            }
            return false;
          },
        },
        {
          key: 'Alt-h',
          run: () => {
            if (propsRef.current.format === 'markdown' && propsRef.current.onTriggerMarkdownInline) {
              propsRef.current.onTriggerMarkdownInline('highlight');
              return true;
            }
            return false;
          },
        },
        {
          key: 'Alt-l',
          run: () => {
            if (propsRef.current.format === 'markdown' && propsRef.current.onTriggerMarkdownInline) {
              propsRef.current.onTriggerMarkdownInline('link');
              return true;
            }
            return false;
          },
        },
        {
          key: 'Mod-d',
          run: (view) => {
            const text = view.state.doc.toString();
            const sel = view.state.selection.main;
            const res = duplicateCurrentLine(text, sel.from);
            applyWholeDocTransform(view, res.text, res.selectionStart, res.selectionEnd);
            return true;
          },
        },
        {
          key: 'Alt-ArrowUp',
          run: (view) => {
            const text = view.state.doc.toString();
            const sel = view.state.selection.main;
            const res = moveCurrentLine(text, sel.from, 'up');
            if (res.text !== text) {
              applyWholeDocTransform(view, res.text, res.selectionStart, res.selectionEnd);
            }
            return true;
          },
        },
        {
          key: 'Alt-ArrowDown',
          run: (view) => {
            const text = view.state.doc.toString();
            const sel = view.state.selection.main;
            const res = moveCurrentLine(text, sel.from, 'down');
            if (res.text !== text) {
              applyWholeDocTransform(view, res.text, res.selectionStart, res.selectionEnd);
            }
            return true;
          },
        },
        {
          key: 'Tab',
          run: (view) => {
            const text = view.state.doc.toString();
            const sel = view.state.selection.main;
            const res = adjustSelectionIndent(text, sel.from, sel.to, false);
            applyWholeDocTransform(view, res.text, res.selectionStart, res.selectionEnd);
            return true;
          },
        },
        {
          key: 'Shift-Tab',
          run: (view) => {
            const text = view.state.doc.toString();
            const sel = view.state.selection.main;
            const res = adjustSelectionIndent(text, sel.from, sel.to, true);
            applyWholeDocTransform(view, res.text, res.selectionStart, res.selectionEnd);
            return true;
          },
        },
        {
          key: 'Enter',
          run: (view) => {
            if (propsRef.current.format !== 'markdown') return false;
            const text = view.state.doc.toString();
            const sel = view.state.selection.main;
            const smart = handleMarkdownSmartEnter(text, sel.from, sel.to);
            if (!smart) return false;
            applyWholeDocTransform(view, smart.text, smart.selectionStart, smart.selectionEnd);
            return true;
          },
        },
      ]);

      const clickHandlers = EditorView.domEventHandlers({
        mousedown: (event, view) => {
          const target = event.target as HTMLElement | null;
          if (!target) return false;

          // Clicking an inactive [[WikiLink]] opens the linked note (Alt+Click edits the line instead)
          const wikiEl = target.closest('.cm-obs-wikilink') as HTMLElement | null;
          if (wikiEl && !event.altKey && propsRef.current.onOpenWikiLink) {
            const linkTarget = wikiEl.getAttribute('data-wikilink');
            if (linkTarget) {
              event.preventDefault();
              event.stopPropagation();
              propsRef.current.onOpenWikiLink(linkTarget);
              return true;
            }
          }

          // Clicking a full-line replaced widget (XML tag chip, callout header, code fence header,
          // frontmatter header/close, HR, table separator) places cursor precisely on THAT line
          const widgetEl = target.closest('[data-obs-line]') as HTMLElement | null;
          if (widgetEl) {
            const rawLn = Number(widgetEl.getAttribute('data-obs-line'));
            if (Number.isFinite(rawLn) && rawLn >= 1) {
              const clampedLn = Math.max(1, Math.min(view.state.doc.lines, rawLn));
              const line = view.state.doc.line(clampedLn);
              event.preventDefault();
              view.dispatch({
                selection: { anchor: line.to, head: line.to },
              });
              view.focus();
              return true;
            }
          }

          return false;
        },
      });

      const updateListener = EditorView.updateListener.of((update) => {
        if (isSyncingExternalRef.current) return;

        const sel = update.state.selection.main;
        const lineNo = update.state.doc.lineAt(sel.head).number;

        if (update.selectionSet || update.focusChanged) {
          if (update.view.hasFocus) {
            lastSelectionRef.current = { start: sel.from, end: sel.to };
            propsRef.current.onCursorStateChange(lineNo, { start: sel.from, end: sel.to });
          }
        }

        if (update.docChanged) {
          const nextText = update.state.doc.toString();
          lastSelectionRef.current = { start: sel.from, end: sel.to };
          propsRef.current.onApplyContent(nextText, { start: sel.from, end: sel.to });
        }
      });

      const state = EditorState.create({
        doc: propsRef.current.content,
        extensions: [
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({
            'aria-label': 'Obsidian Live-Vorschau Editor',
            spellcheck: 'false',
          }),
          studioKeymap,
          keymap.of(defaultKeymap),
          livePreviewPlugin,
          clickHandlers,
          updateListener,
        ],
      });

      const view = new EditorView({
        state,
        parent: host,
      });

      viewRef.current = view;

      return () => {
        view.destroy();
        viewRef.current = null;
      };
    }, []);

    // Sync external content changes (switching doc, Undo/Redo, toolbar actions, task checkbox toggle)
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;

      const docSwitched = lastDocIdRef.current !== props.docId;
      lastDocIdRef.current = props.docId;

      const currentText = view.state.doc.toString();
      if (currentText !== props.content) {
        isSyncingExternalRef.current = true;
        try {
          const prevSel = view.state.selection.main;
          const clampedAnchor = Math.min(prevSel.anchor, props.content.length);
          const clampedHead = Math.min(prevSel.head, props.content.length);

          view.dispatch({
            changes: { from: 0, to: currentText.length, insert: props.content },
            selection: docSwitched
              ? { anchor: 0, head: 0 }
              : { anchor: clampedAnchor, head: clampedHead },
            effects: refreshDecorationsEffect.of(null),
          });

          if (docSwitched) {
            lastSelectionRef.current = null;
            view.contentDOM.blur();
          }
        } finally {
          isSyncingExternalRef.current = false;
        }
      } else if (docSwitched) {
        lastSelectionRef.current = null;
        view.contentDOM.blur();
        view.dispatch({ effects: refreshDecorationsEffect.of(null) });
      }
    }, [props.docId, props.content]);

    // Recompute decorations when format or custom XML tag rules change
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({ effects: refreshDecorationsEffect.of(null) });
    }, [props.format, props.customTagRules, props.isDark, props.isGov]);

    return (
      <div
        ref={hostRef}
        data-obsidian-live-editor="true"
        data-zone={props.isGov ? 'governance' : 'workspace'}
        data-format={props.format}
        className="obsidian-cm-host min-h-full w-full"
      />
    );
  },
);
