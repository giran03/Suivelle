import type { AgentSettingsTab } from "../agents/AgentsSettings";
import { ACTIONS } from "../shortcuts/bindings";
import { PALETTE_PRESETS } from "./presets";
import type { CanonicalSettingsPageId } from "./store";

export interface SettingsSearchItem {
  id: string;
  page: CanonicalSettingsPageId;
  subtab?: AgentSettingsTab;
  title: string;
  hint: string;
  keywords: string;
  scope?: "workspace" | "device";
  selector?: string;
}

const STATIC_ITEMS: SettingsSearchItem[] = [
  // General
  { id: "startup", page: "general", title: "Start with Windows & start minimized", hint: "Launch when signing in and start in the tray.", keywords: "general startup windows boot launch minimized", scope: "device", selector: '[aria-label="Start with Windows"]' },
  { id: "tray", page: "general", title: "System tray behavior", hint: "Tray icon, close to tray, and minimize to tray.", keywords: "general tray close minimize background notification area", scope: "device", selector: '[aria-label="Show a tray icon"]' },
  { id: "week-start", page: "general", title: "Start of week", hint: "Monday or Sunday for new calendars.", keywords: "general week start monday sunday calendar", scope: "device", selector: '[aria-label="Start of week"]' },
  { id: "date-format", page: "general", title: "Date format", hint: "Short month name or ISO YYYY-MM-DD.", keywords: "general date format iso yyyy-mm-dd short timestamp", scope: "device", selector: '[aria-label="Date format"]' },
  { id: "time-format", page: "general", title: "Time format", hint: "24-hour or 12-hour AM/PM clocks.", keywords: "general time format 12h 24h am pm clock", scope: "device", selector: '[aria-label="Time format"]' },
  { id: "open-links-in", page: "general", title: "Internal page links", hint: "Open clicked page links in the current view or peek preview.", keywords: "general links navigation peek current view shift click", scope: "device", selector: '[aria-label="Internal page links"]' },

  // Appearance
  { id: "theme-mode", page: "appearance", title: "Theme mode", hint: "System, Light, or Dark for the whole application.", keywords: "theme dark light system appearance mode", scope: "device", selector: '[aria-label="Theme"]' },
  { id: "accent-preset", page: "appearance", title: "Accent preset", hint: "One color for buttons, links, selection and focus.", keywords: "accent sapphire cyan violet green rose color", scope: "device", selector: '[aria-label="Accent preset"]' },
  { id: "custom-colors", page: "appearance", title: "Custom colors & presets", hint: "Edit Light and Dark palettes independently.", keywords: "palette preset theme gallery custom colors", scope: "device", selector: ".theme-toolbar" },
  { id: "fine-tune-colors", page: "appearance", title: "Fine-tune individual colors", hint: "Backgrounds, text, accent, and state color roles.", keywords: "hex color picker contrast fine-tune", scope: "device", selector: ".theme-fine-tune > summary" },
  { id: "saved-themes", page: "appearance", title: "Saved themes (import & export)", hint: "Save, import, or export theme JSON files.", keywords: "import export saved theme library profile", scope: "device", selector: "#saved-theme" },

  // Interface & Window
  { id: "corners", page: "interface", title: "Corners & lines", hint: "Border roundness and border contrast.", keywords: "layout shape sharp round soft borders lines", scope: "device", selector: '[aria-label="Corners"]' },
  { id: "icons", page: "interface", title: "Icon style, weight & fill", hint: "Outlined, rounded, sharp, weight, and fill.", keywords: "icons outlined rounded sharp weight bold fill", scope: "device", selector: '[aria-label="Icon style"]' },
  { id: "density", page: "interface", title: "Interface spacing", hint: "Compact, normal, or relaxed spacing.", keywords: "density compact normal relaxed spacing", scope: "device", selector: '[aria-label="Interface spacing"]' },
  { id: "ui-scale", page: "interface", title: "Interface size (zoom)", hint: "90%–150% presets or custom 50–200%.", keywords: "zoom scale size font custom percentage", scope: "device", selector: "#custom-ui-scale" },
  { id: "motion", page: "interface", title: "Motion", hint: "System, subtle, or reduced animations.", keywords: "animation reduced motion transitions", scope: "device", selector: '[aria-label="Motion"]' },
  { id: "window-frame", page: "interface", title: "Window corners & buttons", hint: "Windows 11 corners and macOS/Windows titlebar buttons.", keywords: "window corners traffic lights titlebar macos windows", scope: "device", selector: '[aria-label="Window corners"]' },

  // Editor & Canvas
  { id: "text-size-font", page: "editor", title: "Text size & page font", hint: "Small to Extra large; Sans, Serif, Mono, or Google Fonts.", keywords: "editor font size sans serif mono google font download save pc typography reading", scope: "device", selector: '[aria-label="Text size"]' },
  { id: "page-layout", page: "editor", title: "Page width & spacing", hint: "Column width and vertical block spacing.", keywords: "editor width narrow standard wide full spacing line height", scope: "device", selector: '[aria-label="Page width"]' },
  { id: "spellcheck", page: "editor", title: "Spellcheck", hint: "Check spelling as you write in pages and synced blocks.", keywords: "spellcheck spelling grammar editor writing", scope: "device", selector: '[aria-label="Spellcheck"]' },
  { id: "canvas-sticky", page: "editor", title: "Double-click to create a sticky note", hint: "Create a sticky note on empty canvas space.", keywords: "canvas sticky note double click board", scope: "device", selector: '[aria-label="Double-click to create a sticky note"]' },
  { id: "canvas-zoom", page: "editor", title: "Zoom-out skeletons and placeholders", hint: "Simplify distant canvas items when zoomed out.", keywords: "canvas zoom placeholders skeletons performance", scope: "device", selector: '[aria-label="Zoom-out skeletons and placeholders"]' },
  { id: "node-map-hops", page: "editor", title: "Neighborhood depth (hops)", hint: "How many connection steps away from a focused page stay lit in the Node Map.", keywords: "node map hops neighborhood depth focus graph connections", scope: "device", selector: '[aria-label="Neighborhood depth"]' },
  { id: "node-map-overlap", page: "editor", title: "Prevent overlapping workspaces", hint: "Dynamically space workspace galaxies apart in the Node Map.", keywords: "node map overlap spacing gap galaxies workspaces separate collision", scope: "device", selector: '[aria-label="Prevent overlapping workspaces"]' },

  // Shortcuts & Input
  { id: "shortcuts-overview", page: "keyboard", title: "Keyboard & mouse shortcuts", hint: "Customize bindings, conflicts, and test input.", keywords: "shortcuts keybindings hotkeys mouse buttons focus", scope: "device", selector: '[aria-label="Filter shortcuts"]' },
  { id: "shortcut-test", page: "keyboard", title: "Test input diagnostic", hint: "Check which keys and mouse buttons reach Suivelle.", keywords: "test input diagnostic logical physical key", scope: "device", selector: ".shortcut-diagnostic > summary" },

  // Data & Backups
  { id: "auto-backup", page: "data", title: "Back up automatically", hint: "Keep a verified daily backup for this workspace.", keywords: "backup automatic daily restore safety", scope: "workspace", selector: '[aria-label="Back up automatically"]' },
  { id: "manage-files", page: "data", title: "Manage workspace files", hint: "Inspect attachments and clear unused files.", keywords: "files attachments images cleanup unused", scope: "workspace", selector: '[data-search-id="manage-files"]' },
  { id: "plain-text-mirror", page: "data", title: "Plain-text mirror", hint: "Sync Markdown files with [[wikilinks]] to a local folder.", keywords: "mirror markdown folder sync git wikilinks plain text", scope: "workspace", selector: '[aria-label="Mirror this workspace"]' },
  { id: "backup-mirror", page: "data", title: "Second backup copy", hint: "Mirror automatic backups to an external drive or NAS.", keywords: "second copy mirror external drive nas backup", scope: "device", selector: ".backup-mirror" },
  { id: "open-backups", page: "data", title: "Open backups", hint: "Create, check, or restore a backup.", keywords: "restore backup snapshot archive", scope: "device", selector: '[data-search-id="open-backups"]' },
  { id: "storage-health", page: "data", title: "Storage health & compact database", hint: "Inspect sizes, clean leftovers, check integrity, rebuild search index.", keywords: "storage health database compact vacuum integrity rebuild search index", scope: "device", selector: ".health" },
  { id: "network-privacy", page: "data", title: "Network & privacy", hint: "Local-first storage and optional network surfaces.", keywords: "privacy offline network github jev local-first", scope: "device", selector: '[data-search-id="network-privacy"]' },

  // Agents
  { id: "agents-api", page: "agents", subtab: "connection", title: "Let local agents connect", hint: "Local MCP server on 127.0.0.1 for token-authenticated clients.", keywords: "agents mcp local api 127.0.0.1 server", scope: "device", selector: '[aria-label="Let local agents connect"]' },
  { id: "agents-default-mode", page: "agents", subtab: "connection", title: "New agents start in", hint: "Default change mode (propose, write, auto).", keywords: "agents default mode propose write auto", scope: "device", selector: '[aria-label="New agents start in"]' },
  { id: "agents-inbox", page: "agents", subtab: "connection", title: "Review inbox & active session links", hint: "Review pending agent proposals and temporary session grants.", keywords: "review inbox proposals session links revoke", scope: "device", selector: ".agx-sessions-card" },
  { id: "agents-asset-folders", page: "agents", subtab: "connection", title: "Approved asset folders", hint: "Folders agents can attach files from by path.", keywords: "asset folders attach local_path screenshot upload approve", scope: "device", selector: ".agx-asset-folders" },
  { id: "agents-md", page: "agents", subtab: "connection", title: "Export AGENTS.md", hint: "Write agent instructions into a project AGENTS.md.", keywords: "agents.md export codex claude code", scope: "workspace", selector: ".agx-tabpanel" },
  { id: "agents-connected", page: "agents", subtab: "agents", title: "Connected apps & agent tokens", hint: "Detect Claude Code, Codex, and manage agent tokens.", keywords: "claude code codex zed token rotate revoke add agent", scope: "device", selector: ".agx-tabpanel" },
  { id: "agents-usage", page: "agents", subtab: "extensions", title: "Agent token usage", hint: "Inspect token counts and context savings.", keywords: "usage tokens metrics statistics", scope: "device", selector: ".agx-tabpanel" },
  { id: "agents-jev", page: "agents", subtab: "extensions", title: "Jev memory filter (External API)", hint: "Optional TypeSafe AI semantic memory ranking.", keywords: "jev memory filter typesafe api external key", scope: "device", selector: '[aria-label="Jev API key"]' },
  { id: "agents-rea", page: "agents", subtab: "extensions", title: "REA workflow", hint: "Install or update the bundled REA workflow skill.", keywords: "rea workflow reverse engineering skill", scope: "device", selector: ".agx-tabpanel" },

  // Updates & About
  { id: "updates-check", page: "updates", title: "Check for updates & auto-update", hint: "Signed GitHub updates and download preferences.", keywords: "updates version check download install github", scope: "device", selector: ".updates-section" },
  { id: "updates-changelog", page: "updates", title: "What's new & changelogs", hint: "Release notes for this version and past releases.", keywords: "changelog release notes what's new version", scope: "device", selector: ".update-whatsnew" },
  { id: "startup-wizard", page: "updates", title: "Startup wizard", hint: "Walk through appearance, shortcuts, and local agents.", keywords: "wizard onboarding welcome setup", scope: "device", selector: '[data-search-id="startup-wizard"]' },
  { id: "getting-started", page: "updates", title: "Add Getting started page", hint: "Create a fresh introductory checklist in this workspace.", keywords: "getting started checklist help guide", scope: "workspace", selector: '[data-search-id="getting-started"]' },
  { id: "diagnostics", page: "updates", title: "Diagnostic report", hint: "Copy versions, storage sizes, and recent log.", keywords: "diagnostic report bug support log", scope: "device", selector: '[data-search-id="diagnostics"]' },
];

const DEV_ITEMS: SettingsSearchItem[] = import.meta.env.DEV
  ? [
      { id: "dev-runtime", page: "dev", title: "Developer runtime & IDs", hint: "Reload window, copy workspace/page ID, reset UI state.", keywords: "developer runtime reload workspace id reset", scope: "device", selector: ".set-panel[data-settings-page='dev']" },
      { id: "dev-flags", page: "dev", title: "Debug flags (verbose logs & layout outlines)", hint: "Toggle verbose console logs and CSS layout outlines.", keywords: "developer debug flags verbose logging layout outlines", scope: "device", selector: '[aria-label="Layout outlines"]' },
    ]
  : [];

const PRESET_ITEMS: SettingsSearchItem[] = (["dark", "light"] as const).flatMap((mode) =>
  PALETTE_PRESETS[mode].map((preset) => ({
    id: `preset-${mode}-${preset.id}`,
    page: "appearance" as const,
    title: `${preset.name} (${mode} theme)`,
    hint: preset.description || `Built-in ${mode} color palette`,
    keywords: `theme preset palette ${mode} ${preset.name} ${preset.family}`,
    scope: "device" as const,
    selector: ".theme-gallery",
  })),
);

const SHORTCUT_ITEMS: SettingsSearchItem[] = ACTIONS.map((a) => ({
  id: `shortcut-${a.id}`,
  page: "keyboard" as const,
  title: a.title,
  hint: `Shortcut (${a.scope})`,
  keywords: `shortcut keybinding ${a.title} ${a.scope}`,
  scope: "device" as const,
  selector: `[data-action-id="${a.id}"]`,
}));

export const SETTINGS_SEARCH_INDEX: SettingsSearchItem[] = [
  ...STATIC_ITEMS,
  ...PRESET_ITEMS,
  ...SHORTCUT_ITEMS,
  ...DEV_ITEMS,
];

export function searchSettings(query: string, limit = 20): SettingsSearchItem[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [];
  const terms = trimmed.split(/\s+/);
  const scored: { item: SettingsSearchItem; score: number }[] = [];
  for (const item of SETTINGS_SEARCH_INDEX) {
    const titleLower = item.title.toLowerCase();
    const haystack = `${titleLower} ${item.hint.toLowerCase()} ${item.keywords.toLowerCase()}`;
    if (!terms.every((t) => haystack.includes(t))) continue;
    let score = 0;
    if (titleLower.startsWith(trimmed)) score += 4;
    else if (titleLower.includes(trimmed)) score += 2;
    else if (terms.every((t) => titleLower.includes(t))) score += 1;
    scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.item);
}
