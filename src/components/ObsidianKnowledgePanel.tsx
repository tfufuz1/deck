/**
 * @fileoverview Obsidian-Style Knowledge & Document Organizer Right Panel.
 *
 * Exclusively rendered inside the dedicated `Dokumente` suite view so document
 * organization tools are unmistakable and completely separated from clipboard utilities:
 * 1. `Verknüpfungen` (Links & Backlinks): Incoming backlinks, outgoing `[[Wiki-Links]]`
 *    (with 1-click jump or create missing note), and 1-click Wiki-Link insertion.
 * 2. `Gliederung` (Outline): Clickable structural document headings & sections.
 * 3. `Eigenschaften` (Properties & Frontmatter): YAML frontmatter key/value table,
 *    quick property adder, reading time, word count, and folder location.
 *
 * @module components/ObsidianKnowledgePanel
 */

import {
  ArrowUpRight,
  FilePlus2,
  Link2,
  ListTree,
  Network,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { extractOutlineSymbols, FORMAT_META } from '../core/formatEngine.ts';
import {
  computeFolderPath,
  extractWikiLinks,
  findDocumentBacklinks,
  parseFrontmatterProperties,
  resolveWikiLinkTarget,
} from '../core/suiteHierarchy.ts';
import type { DocId, DocumentRecord, FolderNode } from '../core/types.ts';
import { FormatGlyphSvg, StudioTooltip } from './StudioPrimitives.tsx';

export type ObsidianPanelTab = 'links' | 'outline' | 'properties';

interface ObsidianKnowledgePanelProps {
  doc: DocumentRecord | null;
  draftContent: string;
  allDocs: DocumentRecord[];
  folders: FolderNode[];
  onSelectDoc: (id: DocId) => void;
  onOpenWikiLink: (target: string) => void;
  onInsertWikiLink: (targetTitle: string) => void;
  onAddFrontmatterProperty: (key: string, value: string) => void;
  onJumpToLine: (line: number) => void;
}

export function ObsidianKnowledgePanel({
  doc,
  draftContent,
  allDocs,
  folders,
  onSelectDoc,
  onOpenWikiLink,
  onInsertWikiLink,
  onAddFrontmatterProperty,
  onJumpToLine,
}: ObsidianKnowledgePanelProps) {
  const [activeTab, setActiveTab] = useState<ObsidianPanelTab>('links');
  const [propKey, setPropKey] = useState('');
  const [propValue, setPropValue] = useState('');
  const [addingProp, setAddingProp] = useState(false);

  const outgoingLinks = useMemo(
    () => (doc ? extractWikiLinks(draftContent) : []),
    [doc, draftContent],
  );

  const backlinks = useMemo(
    () => (doc ? findDocumentBacklinks(doc, allDocs) : []),
    [doc, allDocs],
  );

  const outline = useMemo(
    () => (doc ? extractOutlineSymbols(draftContent, doc.format) : []),
    [doc, draftContent],
  );

  const frontmatterProps = useMemo(
    () => (doc ? parseFrontmatterProperties(draftContent) : []),
    [doc, draftContent],
  );

  const otherDocs = useMemo(
    () => allDocs.filter((d) => d.id !== doc?.id).slice(0, 8),
    [allDocs, doc?.id],
  );

  const wordCount = useMemo(() => {
    const trimmed = draftContent.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [draftContent]);

  const readingMinutes = Math.max(1, Math.ceil(wordCount / 210));
  const folderPath = doc ? computeFolderPath(folders, doc.folderId) : '';

  const handleSaveProperty = () => {
    const k = propKey.trim().replace(/[^a-zA-Z0-9_-]/g, '');
    const v = propValue.trim();
    if (!k || !v) return;
    onAddFrontmatterProperty(k, v);
    setPropKey('');
    setPropValue('');
    setAddingProp(false);
  };

  return (
    <aside
      aria-label="Obsidian Wissens- und Dokumenten-Inspektor"
      className="studio-panel flex h-full w-full shrink-0 flex-col border-l"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-hairline)',
      }}
    >
      {/* Clean 3-Tab Knowledge Switcher */}
      <div
        role="tablist"
        aria-label="Dokument-Ansichten"
        className="flex h-9 shrink-0 items-stretch border-b"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-hairline)',
        }}
      >
        {(
          [
            {
              id: 'links' as const,
              label: 'Links',
              count: backlinks.length + outgoingLinks.length,
              icon: <Network className="h-3.5 w-3.5 shrink-0" />,
              hint: 'Eingehende Backlinks und ausgehende [[Wiki-Links]]',
            },
            {
              id: 'outline' as const,
              label: 'Gliederung',
              count: outline.length,
              icon: <ListTree className="h-3.5 w-3.5 shrink-0" />,
              hint: 'Überschriften & Sektionen direkt anspringen',
            },
            {
              id: 'properties' as const,
              label: 'Metadaten',
              count: frontmatterProps.length,
              icon: <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />,
              hint: 'YAML-Frontmatter, Speicherort & Lesestatistik',
            },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <StudioTooltip
              key={tab.id}
              title={tab.label}
              hint={tab.hint}
              side="bottom"
              className="flex flex-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className="flex h-full w-full items-center justify-center gap-1 whitespace-nowrap border-b-2 px-2 text-[11px] font-semibold transition-colors"
                style={{
                  borderBottomColor: active ? 'var(--zone-a-accent)' : 'transparent',
                  color: active ? 'var(--zone-a-accent-strong)' : 'var(--text-muted)',
                  backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                }}
              >
                {tab.icon}
                <span>{tab.label}</span>
                {tab.count > 0 && (
                  <span className="font-mono text-[10px] opacity-75 tabular-nums">{tab.count}</span>
                )}
              </button>
            </StudioTooltip>
          );
        })}
      </div>

      {/* Scrollable Tab Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {!doc ? (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Wähle links im Dateibaum ein Dokument aus, um Verknüpfungen, Gliederung und Metadaten zu sehen.
          </p>
        ) : activeTab === 'links' ? (
          <>
            {/* Incoming Backlinks */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-bold" style={{ color: 'var(--text-primary)' }}>
                  Backlinks (Verlinkt von)
                </h3>
                <span className="font-mono text-[10px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  {backlinks.length}
                </span>
              </div>

              {backlinks.length === 0 ? (
                <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  Noch kein anderes Dokument verweist per{' '}
                  <code className="font-mono">[[{doc.title}]]</code> auf diese Notiz.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {backlinks.map((bl) => (
                    <button
                      key={`${bl.sourceDocId}-${bl.line}`}
                      type="button"
                      onClick={() => onSelectDoc(bl.sourceDocId)}
                      className="flex w-full flex-col gap-1 rounded-md border p-2 text-left transition-colors hover:border-[var(--zone-a-accent)]"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-hairline)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="truncate text-[11.5px] font-semibold"
                          style={{ color: 'var(--zone-a-accent-strong)' }}
                        >
                          {bl.sourceTitle}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                          Z.{bl.line}
                        </span>
                      </div>
                      <p className="line-clamp-2 font-mono text-[10px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                        {bl.excerpt}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </section>

            <div className="h-px" style={{ backgroundColor: 'var(--border-hairline)' }} />

            {/* Outgoing Wiki-Links */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-bold" style={{ color: 'var(--text-primary)' }}>
                  Ausgehende Wiki-Links
                </h3>
                <span className="font-mono text-[10px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  {outgoingLinks.length}
                </span>
              </div>

              {outgoingLinks.length === 0 ? (
                <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  Nutze <code className="font-mono">[[Notiztitel]]</code> im Text, um Dokumente zu vernetzen.
                </p>
              ) : (
                <div className="space-y-1">
                  {outgoingLinks.map((link, i) => {
                    const resolved = resolveWikiLinkTarget(link.target, allDocs);
                    return (
                      <button
                        key={`${link.target}-${i}`}
                        type="button"
                        onClick={() => onOpenWikiLink(link.target)}
                        className="flex w-full items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-left text-[11.5px] transition-colors hover:border-[var(--zone-a-accent)]"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          borderColor: 'var(--border-hairline)',
                        }}
                      >
                        <span className="flex min-w-0 items-center gap-1.5 truncate">
                          {resolved ? (
                            <FormatGlyphSvg format={resolved.format} size={13} />
                          ) : (
                            <FilePlus2 className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--status-warn)' }} />
                          )}
                          <span
                            className="truncate font-medium"
                            style={{ color: resolved ? 'var(--text-primary)' : 'var(--status-warn)' }}
                          >
                            {link.alias}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          {resolved ? 'Öffnen' : 'Neu'}
                          <ArrowUpRight className="h-3 w-3" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <div className="h-px" style={{ backgroundColor: 'var(--border-hairline)' }} />

            {/* 1-Click Quick Wiki-Link Insert */}
            <section className="space-y-2">
              <h3 className="text-[11px] font-bold" style={{ color: 'var(--text-primary)' }}>
                Verknüpfung einfügen
              </h3>
              <div className="space-y-1">
                {otherDocs.map((candidate) => (
                  <button
                    key={candidate.id}
                    type="button"
                    onClick={() => onInsertWikiLink(candidate.title)}
                    className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[11px] transition-colors hover:bg-[var(--bg-surface-hover)]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <span className="flex min-w-0 items-center gap-1.5 truncate">
                      <Link2 className="h-3 w-3 shrink-0 opacity-65" />
                      <span className="truncate">{candidate.title}</span>
                    </span>
                    <Plus className="h-3 w-3 shrink-0 opacity-65" />
                  </button>
                ))}
              </div>
            </section>
          </>
        ) : activeTab === 'outline' ? (
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-bold" style={{ color: 'var(--text-primary)' }}>
                Dokument-Gliederung
              </h3>
              <span className="font-mono text-[10px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                {outline.length} Abschnitte
              </span>
            </div>

            {outline.length === 0 ? (
              <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                Füge Markdown-Überschriften (<code className="font-mono"># Titel</code>) oder XML-Tags hinzu, um eine klickbare Gliederung zu erzeugen.
              </p>
            ) : (
              <div className="space-y-0.5">
                {outline.map((sym) => (
                  <button
                    key={sym.id}
                    type="button"
                    onClick={() => onJumpToLine(sym.line)}
                    className="flex w-full items-center justify-between gap-2 rounded-md py-1 pr-2 text-left text-[11.5px] transition-colors hover:bg-[var(--bg-surface-hover)]"
                    style={{
                      paddingLeft: `${Math.min(3, Math.max(0, sym.depth - 1)) * 12 + 8}px`,
                      color: sym.depth <= 1 ? 'var(--text-primary)' : 'var(--text-secondary)',
                      fontWeight: sym.depth <= 1 ? 600 : 400,
                    }}
                  >
                    <span className="truncate">{sym.label}</span>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      Z.{sym.line}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        ) : (
          <>
            {/* YAML Frontmatter Properties */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-bold" style={{ color: 'var(--text-primary)' }}>
                  Dokument-Eigenschaften
                </h3>
                <button
                  type="button"
                  onClick={() => setAddingProp((v) => !v)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-semibold transition-colors hover:bg-[var(--bg-surface-hover)]"
                  style={{ color: 'var(--zone-a-accent-strong)' }}
                >
                  <Plus className="h-3 w-3" />
                  <span>Eigenschaft</span>
                </button>
              </div>

              {addingProp && (
                <div
                  className="rounded-md border p-2 space-y-1.5"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--zone-a-border)',
                  }}
                >
                  <input
                    type="text"
                    value={propKey}
                    onChange={(e) => setPropKey(e.target.value)}
                    placeholder="Schlüssel (z. B. status)"
                    className="h-6 w-full rounded border px-2 font-mono text-[11px] outline-none"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-primary)',
                    }}
                  />
                  <input
                    type="text"
                    value={propValue}
                    onChange={(e) => setPropValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveProperty();
                    }}
                    placeholder="Wert (z. B. entwurf)"
                    className="h-6 w-full rounded border px-2 text-[11px] outline-none"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-primary)',
                    }}
                  />
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setAddingProp(false)}
                      className="rounded px-2 py-0.5 text-[10.5px]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      Abbrechen
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveProperty}
                      disabled={!propKey.trim() || !propValue.trim()}
                      className="rounded px-2 py-0.5 text-[10.5px] font-semibold text-white disabled:opacity-40"
                      style={{ backgroundColor: 'var(--zone-a-accent)' }}
                    >
                      Hinzufügen
                    </button>
                  </div>
                </div>
              )}

              {frontmatterProps.length === 0 ? (
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Keine YAML-Frontmatter-Eigenschaften hinterlegt.
                </p>
              ) : (
                <dl className="divide-y rounded-md border" style={{ borderColor: 'var(--border-hairline)' }}>
                  {frontmatterProps.map((prop) => (
                    <div
                      key={prop.key}
                      className="flex items-baseline justify-between gap-2 px-2.5 py-1.5 text-[11px]"
                      style={{ borderColor: 'var(--border-hairline)' }}
                    >
                      <dt className="shrink-0 font-mono" style={{ color: 'var(--text-muted)' }}>
                        {prop.key}
                      </dt>
                      <dd className="truncate font-medium text-right" style={{ color: 'var(--text-primary)' }}>
                        {prop.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </section>

            <div className="h-px" style={{ backgroundColor: 'var(--border-hairline)' }} />

            {/* Clean Unboxed Document Metadata */}
            <section className="space-y-1.5">
              <h3 className="text-[11px] font-bold" style={{ color: 'var(--text-primary)' }}>
                Datei-Informationen
              </h3>
              <dl className="space-y-1 text-[11px]">
                <div className="flex justify-between gap-2">
                  <dt style={{ color: 'var(--text-muted)' }}>Ordner</dt>
                  <dd className="truncate font-mono text-right" style={{ color: 'var(--text-primary)' }}>
                    {folderPath || '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt style={{ color: 'var(--text-muted)' }}>Format</dt>
                  <dd style={{ color: 'var(--text-primary)' }}>{FORMAT_META[doc.format].label}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt style={{ color: 'var(--text-muted)' }}>Umfang</dt>
                  <dd className="font-mono tabular-nums" style={{ color: 'var(--text-primary)' }}>
                    {wordCount} Wörter · ~{readingMinutes} Min.
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt style={{ color: 'var(--text-muted)' }}>Tags</dt>
                  <dd className="truncate text-right" style={{ color: 'var(--text-secondary)' }}>
                    {doc.tags.length > 0 ? doc.tags.map((t) => `#${t}`).join(' · ') : 'Keine'}
                  </dd>
                </div>
              </dl>
            </section>
          </>
        )}
      </div>
    </aside>
  );
}
