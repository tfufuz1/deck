/**
 * @fileoverview Unified Context-Aware Suite Top Bar.
 *
 * Clearly separates the 4 unmistakable Suite modules:
 * 1. `Zwischenablage` — Primary CopyQ-style Clipboard Manager + Permanent Dolphin/VSC Folder Tree
 * 2. `Dokumente` — Obsidian-style Vault & Knowledge Organizer (File Tree, Wiki-Links, Backlinks, Outline)
 * 3. `Bibliothek` — Reusable Library (Textbausteine, Code-Snippets & Vorlagen)
 * 4. `LLM & Coding` — Optional separated Agent Governance Studio
 *
 * Right-side toolbar controls adapt strictly to the opened page/view so no unrelated
 * controls ever clutter a section. Every button includes a complete portal `StudioTooltip`.
 *
 * @module components/TopBar
 */

import {
  BookMarked,
  ClipboardPaste,
  Columns2,
  Compass,
  Download,
  FilePlus2,
  FolderGit2,
  FolderTree,
  GitCompareArrows,
  Keyboard,
  ListTree,
  Moon,
  MoreHorizontal,
  Network,
  Package,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Sun,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { DOCUMENT_TEMPLATES, type DocumentTemplate } from '../core/seedData.ts';
import type { AppSection, WorkspaceSettings } from '../core/types.ts';
import {
  type DropdownSection,
  StudioCollapsibleGroup,
  StudioDropdown,
  StudioIconButton,
  StudioLogoSvg,
  StudioTooltip,
} from './StudioPrimitives.tsx';

interface TopBarProps {
  activeSection: AppSection;
  onSelectSection: (section: AppSection) => void;
  settings: WorkspaceSettings;
  activeContextLabel?: string;
  activeMountLabel?: string | null;
  onClearMountFilter?: () => void;
  mobileTreeOpen: boolean;
  onToggleMobileTree: () => void;
  explorerOpen: boolean;
  onToggleExplorer: () => void;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  obsidianPanelOpen: boolean;
  onToggleObsidianPanel: () => void;
  splitCompareOpen: boolean;
  onToggleSplitCompare: () => void;
  guidedMode: boolean;
  onToggleGuidedMode: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  capturePaused: boolean;
  onToggleCapturePaused: () => void;
  onDeduplicateHistory: () => void;
  onResetPaneLayout: () => void;
  onOpenCommandPalette: () => void;
  onOpenShortcutsModal: () => void;
  onOpenPromptPacker: () => void;
  onCaptureClipboard: () => void;
  onCreateBlankClip: () => void;
  onCreateObsidianNote: () => void;
  onCreateFromTemplate: (tpl: DocumentTemplate) => void;
  onImportFiles: (files: FileList) => void;
  onExportWorkspaceJson: () => void;
}

const SECTION_LABELS: Record<AppSection, string> = {
  clipboard: 'Zwischenablage',
  documents: 'Dokumente & Vault',
  library: 'Bibliothek',
  'llm-coding': 'LLM & Coding',
  settings: 'Einstellungen',
};

export function TopBar({
  activeSection,
  onSelectSection,
  settings,
  activeContextLabel,
  activeMountLabel,
  onClearMountFilter,
  mobileTreeOpen,
  onToggleMobileTree,
  explorerOpen,
  onToggleExplorer,
  inspectorOpen,
  onToggleInspector,
  obsidianPanelOpen,
  onToggleObsidianPanel,
  splitCompareOpen,
  onToggleSplitCompare,
  guidedMode,
  onToggleGuidedMode,
  isDark,
  onToggleTheme,
  capturePaused,
  onToggleCapturePaused,
  onDeduplicateHistory,
  onResetPaneLayout,
  onOpenCommandPalette,
  onOpenShortcutsModal,
  onOpenPromptPacker,
  onCaptureClipboard,
  onCreateBlankClip,
  onCreateObsidianNote,
  onCreateFromTemplate,
  onImportFiles,
  onExportWorkspaceJson,
}: TopBarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [panelsExpanded, setPanelsExpanded] = useState<boolean>(() => {
    try {
      return localStorage.getItem('contextdeck_topbar_panels_expanded_v1') === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('contextdeck_topbar_panels_expanded_v1', panelsExpanded ? '1' : '0');
    } catch {
      // ignore
    }
  }, [panelsExpanded]);

  const isCoding = activeSection === 'llm-coding';
  const isClipboard = activeSection === 'clipboard';
  const isDocuments = activeSection === 'documents';
  const hasWorkspaceActions = activeSection !== 'settings';
  const visualZone = isCoding ? 'governance' : 'workspace';

  const availableTemplates = DOCUMENT_TEMPLATES.filter((tpl) => {
    if (isCoding) {
      if (tpl.zone !== 'governance') return false;
      if (
        settings.showAllAgentConfigs ||
        !tpl.targetAgents ||
        settings.enabledAgents.length === 0
      ) {
        return true;
      }
      return tpl.targetAgents.some((a) => settings.enabledAgents.includes(a));
    }
    if (tpl.zone !== 'workspace') return false;
    if (tpl.format === 'xml' && !settings.enableXmlPromptTools) return false;
    return true;
  });

  const quickCreateSections: DropdownSection[] = [
    {
      title: isCoding
        ? `Neue Config (${settings.enabledAgents.slice(0, 2).join(', ') || 'Agenten'})`
        : isDocuments
          ? 'Neues Dokument oder Vorlage'
          : 'Neuer Clip oder Vorlage',
      items: [
        ...(!isCoding
          ? [
              {
                id: 'new-blank-instant',
                label: isDocuments ? 'Neue Markdown-Notiz' : 'Leerer Zwischenablage-Eintrag',
                description: isDocuments
                  ? 'Erstellt eine vernetzbare Notiz mit YAML-Frontmatter'
                  : 'Sofort tippen oder per Strg+V einfügen',
                icon: <FilePlus2 className="h-3.5 w-3.5" />,
                shortcut: 'Alt+N',
                onSelect: isDocuments ? onCreateObsidianNote : onCreateBlankClip,
              },
            ]
          : []),
        ...availableTemplates.map((tpl) => ({
          id: tpl.id,
          label: tpl.label,
          description: tpl.description,
          icon: <BookMarked className="h-3.5 w-3.5" />,
          onSelect: () => onCreateFromTemplate(tpl),
        })),
      ],
    },
    {
      title: 'Dateien & Datensicherung',
      items: [
        {
          id: 'import-disk',
          label: 'Lokale Dateien importieren',
          description: '.txt, .md, .xml, .json, .yaml, .toml',
          icon: <Upload className="h-3.5 w-3.5" />,
          onSelect: () => fileInputRef.current?.click(),
        },
        {
          id: 'export-backup',
          label: 'Workspace-Backup (.json)',
          description: 'Kompletten lokalen Stand sichern',
          icon: <Download className="h-3.5 w-3.5" />,
          onSelect: onExportWorkspaceJson,
        },
      ],
    },
  ];

  // Consolidated App & CopyQ Overflow Menu ("⋯") so only high-frequency controls stay in TopBar
  const appMenuSections: DropdownSection[] = [
    {
      title: 'CopyQ Zwischenablage-Steuerung',
      items: [
        {
          id: 'menu-pause-capture',
          label: capturePaused ? 'Aufzeichnung fortsetzen' : 'Aufzeichnung pausieren',
          description: capturePaused
            ? 'Zwischenablage-Erfassung ist pausiert — klicken zum Aktivieren'
            : 'Verhindert temporär neue automatische Erfassungen (CopyQ Pause)',
          icon: capturePaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />,
          active: capturePaused,
          tone: capturePaused ? 'accent' : 'default',
          onSelect: onToggleCapturePaused,
        },
        {
          id: 'menu-dedupe',
          label: 'Verlauf deduplizieren',
          description: 'Entfernt inhaltsgleiche Doppel-Einträge (mit Rückgängig)',
          icon: <Sparkles className="h-3.5 w-3.5" />,
          onSelect: onDeduplicateHistory,
        },
      ],
    },
    {
      title: 'Oberfläche & Layout',
      items: [
        {
          id: 'menu-guided',
          label: guidedMode ? 'Kompakte Symbolleiste' : 'Beschriftungen anzeigen',
          description: 'Textbeschriftungen neben wichtigen Symbolen umschalten',
          icon: <Compass className="h-3.5 w-3.5" />,
          active: guidedMode,
          onSelect: onToggleGuidedMode,
        },
        {
          id: 'menu-reset-layout',
          label: 'Panel-Größen zurücksetzen',
          description: 'Alle per Mausrand angepassten Breiten auf Standard stellen',
          icon: <RotateCcw className="h-3.5 w-3.5" />,
          onSelect: onResetPaneLayout,
        },
        {
          id: 'menu-theme',
          label: isDark ? 'Helles Design aktivieren' : 'Dunkles Design aktivieren',
          icon: isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />,
          onSelect: onToggleTheme,
        },
        {
          id: 'menu-shortcuts',
          label: 'Tastaturkürzel',
          description: 'Alle CopyQ-, Gruppen- & Editor-Shortcuts',
          icon: <Keyboard className="h-3.5 w-3.5" />,
          shortcut: '?',
          onSelect: onOpenShortcutsModal,
        },
      ],
    },
    {
      title: 'System',
      items: [
        {
          id: 'menu-settings',
          label: 'Einstellungen öffnen',
          description: 'Pfade, Module, aktive CLIs & CopyQ-Regeln',
          icon: <Settings className="h-3.5 w-3.5" />,
          shortcut: 'Strg+,',
          active: activeSection === 'settings',
          onSelect: () =>
            onSelectSection(activeSection === 'settings' ? 'clipboard' : 'settings'),
        },
      ],
    },
  ];

  const activePanelsCount = isDocuments
    ? (obsidianPanelOpen ? 1 : 0) + (splitCompareOpen ? 1 : 0)
    : (explorerOpen ? 1 : 0) + (inspectorOpen ? 1 : 0) + (splitCompareOpen ? 1 : 0);

  return (
    <header className="relative z-30 shrink-0 select-none">
      {/* Crisp 2px OKLCH Mode Accent Hairline */}
      <div
        className="h-[2px] w-full transition-colors duration-200"
        style={{
          background: isCoding
            ? 'linear-gradient(90deg, var(--zone-b-accent) 0%, oklch(0.78 0.14 68) 50%, var(--zone-b-accent) 100%)'
            : 'linear-gradient(90deg, var(--zone-a-accent) 0%, oklch(0.74 0.14 218) 50%, var(--zone-a-accent) 100%)',
        }}
      />

      <div
        className="flex h-9 items-center justify-between gap-2 border-b px-2 transition-colors duration-150"
        style={{
          backgroundColor: isCoding
            ? 'color-mix(in oklch, var(--bg-surface) 90%, var(--zone-b-tint))'
            : 'var(--bg-surface)',
          borderColor: isCoding ? 'var(--zone-b-border)' : 'var(--border-hairline)',
        }}
      >
        {/* LEFT: Mobile Left-Rail Toggle + Clean Brand Wordmark + Contextual Breadcrumb */}
        <div className="flex min-w-0 items-center gap-1.5">
          <div className="md:hidden">
            <StudioIconButton
              icon={<FolderTree className="h-3.5 w-3.5" />}
              label="Seitenleiste"
              hint="Linke Leiste mit Tabs, Ordnern, Pfaden & Bibliothek öffnen"
              active={mobileTreeOpen}
              size="sm"
              onClick={onToggleMobileTree}
            />
          </div>

          <button
            type="button"
            onClick={() => onSelectSection('clipboard')}
            className="flex shrink-0 items-center gap-1.5 pr-1 text-left"
          >
            <StudioLogoSvg zone={visualZone} size={19} />
            <span
              className="text-[12.5px] font-bold tracking-tight whitespace-nowrap"
              style={{ color: 'var(--text-primary)' }}
            >
              ContextDeck
            </span>
          </button>

          <span
            className="hidden h-4 w-px shrink-0 sm:inline-block"
            style={{ backgroundColor: 'var(--border-hairline)' }}
            aria-hidden="true"
          />

          {/* Quiet Typographic Breadcrumb */}
          <div className="hidden min-w-0 items-center gap-1.5 text-xs sm:flex">
            <span
              className="shrink-0 font-semibold whitespace-nowrap"
              style={{
                color: isCoding ? 'var(--zone-b-accent-strong)' : 'var(--text-primary)',
              }}
            >
              {SECTION_LABELS[activeSection]}
            </span>

            {(isClipboard || isDocuments) && activeMountLabel ? (
              <>
                <span aria-hidden="true" style={{ color: 'var(--text-muted)' }}>
                  /
                </span>
                <span
                  className="inline-flex min-w-0 items-center gap-1 truncate font-medium"
                  style={{ color: 'var(--zone-a-accent-strong)' }}
                >
                  <FolderGit2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{activeMountLabel}</span>
                </span>
                {onClearMountFilter && (
                  <StudioTooltip title="Pfad-Filter aufheben" side="bottom">
                    <button
                      type="button"
                      onClick={onClearMountFilter}
                      aria-label="Pfad-Filter aufheben"
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-[var(--bg-surface-hover)]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </StudioTooltip>
                )}
              </>
            ) : activeContextLabel ? (
              <>
                <span aria-hidden="true" style={{ color: 'var(--text-muted)' }}>
                  /
                </span>
                <span className="truncate" style={{ color: 'var(--text-muted)' }}>
                  {activeContextLabel}
                </span>
              </>
            ) : null}
          </div>
        </div>

        {/* CENTER: Unified Command & Quick Search Trigger */}
        <StudioTooltip
          title="Befehlspalette & Schnellsuche"
          hint="Einträge öffnen, Befehle mit '>' ausführen oder direkt zu '@' Symbolen springen"
          shortcut="Strg+K"
          side="bottom"
          className="hidden min-w-0 flex-1 max-w-xs xl:inline-flex"
        >
          <button
            type="button"
            onClick={onOpenCommandPalette}
            aria-label="Befehlspalette und Schnellsuche öffnen"
            className="studio-icon-btn flex h-7 w-full min-w-0 items-center justify-between gap-2 rounded-lg border px-2.5 text-xs"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-muted)',
            }}
          >
            <span className="flex min-w-0 items-center gap-1.5 truncate">
              <Search className="h-3.5 w-3.5 shrink-0 opacity-75" />
              <span className="truncate">Suchen, Befehle (&gt;) oder Symbole (@)...</span>
            </span>
            <kbd
              className="shrink-0 rounded border px-1 py-0.5 font-mono text-[9.5px]"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-muted)',
              }}
            >
              Strg+K
            </kbd>
          </button>
        </StudioTooltip>

        {/* RIGHT: Calm, Collapsible Essential Controls + Consolidated ⋯ Menü + Active Primary CTA */}
        <div className="flex shrink-0 items-center gap-1">
          {/* Compact Search Trigger below xl */}
          <div className="xl:hidden">
            <StudioIconButton
              icon={<Search className="h-3.5 w-3.5" />}
              label="Befehlspalette"
              hint="Einträge, Befehle (>) & Symbole (@) blitzschnell finden"
              shortcut="Strg+K"
              size="sm"
              onClick={onOpenCommandPalette}
            />
          </div>

          {/* CopyQ Quiet Pause Indicator (only visible when recording is paused) */}
          {capturePaused && (
            <StudioTooltip
              title="Aufzeichnung pausiert"
              hint="Klicken, um die Zwischenablage-Aufzeichnung wieder fortzusetzen"
              side="bottom"
            >
              <button
                type="button"
                onClick={onToggleCapturePaused}
                aria-label="Zwischenablage-Aufzeichnung fortsetzen"
                className="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: 'var(--zone-b-tint)',
                  borderColor: 'var(--zone-b-border)',
                  color: 'var(--zone-b-accent-strong)',
                }}
              >
                <Pause className="h-3 w-3" />
                <span className="hidden sm:inline">Pausiert</span>
              </button>
            </StudioTooltip>
          )}

          {/* COLLAPSIBLE INLINE ANSICHT CLUSTER: Expands Panel Toggles on demand */}
          {(isClipboard || isCoding || isDocuments) && (
            <div className="hidden sm:inline-flex">
              <StudioCollapsibleGroup
                id="topbar-panels"
                label="Ansicht"
                hint="Leisten ein-/ausblenden (Eintragsliste, Werkzeuge, Vergleich, Größen zurücksetzen)"
                icon={<Columns2 className="h-3 w-3" />}
                expanded={panelsExpanded}
                onToggle={() => setPanelsExpanded((v) => !v)}
                activeCount={activePanelsCount}
                tone={isCoding ? 'zone-b' : 'zone-a'}
                showLabel
              >
                {(isClipboard || isCoding) && (
                  <>
                    <StudioIconButton
                      icon={<ListTree className="h-3.5 w-3.5" />}
                      label="Eintragsliste"
                      hint={
                        explorerOpen
                          ? 'Mittlere Eintragsliste ausblenden'
                          : 'Mittlere CopyQ-Eintragsliste einblenden'
                      }
                      shortcut="Strg+B"
                      active={explorerOpen}
                      showLabel={guidedMode}
                      size="sm"
                      onClick={onToggleExplorer}
                    />
                    <StudioIconButton
                      icon={<Wrench className="h-3.5 w-3.5" />}
                      label="Werkzeuge"
                      hint={
                        inspectorOpen
                          ? 'Rechtes Werkzeug-Panel ausblenden'
                          : 'Rechtes Panel (Snippets, Konverter, Secrets, Tokens) öffnen'
                      }
                      shortcut="Strg+I"
                      active={inspectorOpen}
                      showLabel={guidedMode}
                      size="sm"
                      onClick={onToggleInspector}
                    />
                  </>
                )}

                {isDocuments && (
                  <StudioIconButton
                    icon={<Network className="h-3.5 w-3.5" />}
                    label="Wissens-Panel"
                    hint="Rechtes Obsidian-Panel (Backlinks, Gliederung & Metadaten) ein-/ausblenden"
                    shortcut="Strg+I"
                    active={obsidianPanelOpen}
                    showLabel={guidedMode}
                    size="sm"
                    onClick={onToggleObsidianPanel}
                  />
                )}

                <StudioIconButton
                  icon={<GitCompareArrows className="h-3.5 w-3.5" />}
                  label="Vergleich"
                  hint="Zwei Einträge nebeneinander anzeigen und vergleichen"
                  shortcut="F3"
                  active={splitCompareOpen}
                  showLabel={guidedMode}
                  size="sm"
                  onClick={onToggleSplitCompare}
                />

                {isCoding && settings.enablePromptPacker && (
                  <StudioIconButton
                    icon={<Package className="h-3.5 w-3.5" />}
                    label="Packer"
                    hint="Mehrere Dateien als strukturiertes Prompt-Paket bündeln"
                    shortcut="Strg+⇧+X"
                    showLabel={guidedMode}
                    size="sm"
                    onClick={onOpenPromptPacker}
                  />
                )}

                <StudioIconButton
                  icon={<RotateCcw className="h-3 w-3" />}
                  label="Größen zurücksetzen"
                  hint="Alle per Rand-Ziehen angepassten Panel-Breiten auf Standard stellen"
                  size="sm"
                  onClick={onResetPaneLayout}
                />
              </StudioCollapsibleGroup>
            </div>
          )}

          {/* Quick-Create & Import Dropdown */}
          {hasWorkspaceActions && (
            <div className="hidden sm:inline-flex">
              <StudioDropdown
                icon={<Plus className="h-3.5 w-3.5" />}
                label="Neu"
                hint="Neuen Eintrag anlegen, Vorlage starten, Dateien importieren oder Backup sichern"
                shortcut="Alt+N"
                showLabel
                align="right"
                size="sm"
                sections={quickCreateSections}
              />
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".txt,.md,.mdc,.xml,.json,.jsonc,.yaml,.yml,.toml"
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onImportFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />

          {/* Consolidated ⋯ App & CopyQ Overflow Menu */}
          <StudioDropdown
            icon={<MoreHorizontal className="h-3.5 w-3.5" />}
            label="Menü & CopyQ-Optionen"
            hint="Aufzeichnung pausieren, Verlauf deduplizieren, Design, Tastaturkürzel & Einstellungen"
            showChevron={false}
            align="right"
            size="sm"
            dataTestId="topbar-more-menu"
            sections={appMenuSections}
          />

          {/* Context-Matched Primary CTA */}
          {isDocuments ? (
            <StudioTooltip
              title="Neue Notiz anlegen"
              hint="Erstellt ein neues Markdown-Dokument im aktiven Ordner mit Frontmatter"
              shortcut="Alt+N"
              side="bottom"
            >
              <button
                type="button"
                onClick={onCreateObsidianNote}
                aria-label="Neue Notiz"
                className="studio-icon-btn inline-flex h-6 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-md border px-2 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--zone-a-accent)',
                  borderColor: 'var(--zone-a-accent)',
                  color: '#ffffff',
                }}
              >
                <FilePlus2 className="h-3 w-3 shrink-0" />
                <span className="hidden sm:inline">Neue Notiz</span>
              </button>
            </StudioTooltip>
          ) : activeSection === 'library' || activeSection === 'settings' ? (
            <StudioIconButton
              icon={<ClipboardPaste className="h-3.5 w-3.5" />}
              label="Zwischenablage erfassen"
              hint="Text direkt aus der Zwischenablage erfassen & in die Zwischenablage wechseln"
              shortcut="Alt+V"
              size="sm"
              onClick={onCaptureClipboard}
            />
          ) : (
            <StudioTooltip
              title="Zwischenablage erfassen"
              hint="Text aus der Zwischenablage einfügen, Format automatisch erkennen & prüfen"
              shortcut="Alt+V"
              side="bottom"
            >
              <button
                type="button"
                onClick={onCaptureClipboard}
                aria-label="Erfassen"
                className="studio-icon-btn inline-flex h-6 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-md border px-2 text-[11px] font-medium"
                style={{
                  backgroundColor: isCoding ? 'var(--zone-b-accent)' : 'var(--zone-a-accent)',
                  borderColor: isCoding ? 'var(--zone-b-accent)' : 'var(--zone-a-accent)',
                  color: '#ffffff',
                }}
              >
                <ClipboardPaste className="h-3 w-3 shrink-0" />
                <span className="hidden sm:inline">Erfassen</span>
              </button>
            </StudioTooltip>
          )}
        </div>
      </div>
    </header>
  );
}
