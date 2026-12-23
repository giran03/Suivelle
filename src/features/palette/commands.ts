import { ACTIONS, label } from "../shortcuts/bindings";
import { fuzzyMatch } from "../../lib/fuzzy";
import { frecencyReader } from "../../lib/frecency";
import { useShortcuts } from "../shortcuts/store";
import { useWorkspaceDialog } from "../workspaces/store";
import { READ_ONLY, READ_ONLY_COMMANDS } from "../../lib/access";
import { canBack, canForward } from "../../lib/history";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import { useBackupsDialog } from "../backup/store";
import { useHistoryPanel } from "../history/store";
import { useTransferDialog } from "../transfer/store";
import { useTemplateGallery } from "../templates/store";
import { useNewDatabase } from "../database/create/store";
import { useLayout } from "../../stores/layout";
import { useAppearanceUi } from "../pages/pageAppearance";
import { useShortcutSheet } from "../shortcuts/sheetStore";
import { useSettingsDialog } from "../settings/store";
import { useFilesDialog } from "../files/store";
import { useQuickCapture } from "../capture/store";
import { duplicatePage, saveAsTemplate, templatesContainer } from "../templates/pageTemplates";
import { useFindBar } from "../find/store";
import { useActiveEditor } from "../../stores/activeEditor";
import { modKey } from "./store";
import { openDailyNote } from "../journal/journal";
import { reopenClosedTab } from "../tabs/tabs";
import { useOutline } from "../outline/store";
import { useExplore } from "../explore/store";
import { createSavedBackup } from "../backup/create";
import { usePalette } from "./store";
import { useSplit } from "../split/store";
import { familyHint, presetId, PRESET_NAMES } from "../settings/presetNames";
import { useThemes } from "../settings/themes";
import { usePreferences } from "../../stores/preferences";
import { useAddToDashboard, viewWidget } from "../dashboard/addToDashboardStore";


export interface PaletteCommand {
  id: string;
  title: string;
  keywords: string;
  shortcut?: string;
  /** Hidden when it makes no sense right now (for example, no page is open). */
  when?: () => boolean;
  run: () => void | Promise<void>;
}

const st = () => useWorkspace.getState();
const hasPage = () => !!st().selectedPage && st().view === "page";
let backingUp = false;

const onDatabase = () => hasPage() && st().selectedPage!.kind === "database";

/** Offers the open database's view (the one on screen, or its first) to a dashboard. */
async function addViewToDashboard(current: boolean) {
  try {
    const { readDatabase } = await import("../database/databaseSync");
    const detail = await readDatabase(st().selectedPage!.id);
    let shown: string | null = null;
    try { if (current) shown = localStorage.getItem(`suivelle.view.${detail.database.id}`); } catch { /* The first view stands in. */ }
    const view = detail.views.find((v) => v.id === shown) ?? detail.views[0];
    if (!view) return;
    useAddToDashboard.getState().open({ make: () => viewWidget(view), label: `${detail.page.title || "Untitled"} · ${view.name}` });
  } catch (e) {
    st().setError(toAppError(e).message);
  }
}

export const INTERNAL_PAGE_LINK = "suivelle://page/";

export const COMMANDS: PaletteCommand[] = [
  { id: "updates", title: "Updates and changelog", keywords: "version release download install restart what's new", run: () => useSettingsDialog.getState().show("updates") },
  { id: "new-workspace", title: "New workspace…", keywords: "create space personal work project", run: () => useWorkspaceDialog.getState().show("create") },
  { id: "import-workspace", title: "Import workspace…", keywords: "archive zip separate space move computer", run: () => useTransferDialog.getState().show("import", "workspace") },
  { id: "export-workspace", title: "Export workspace…", keywords: "archive zip portable save transfer computer", run: () => useTransferDialog.getState().show("export", "workspace") },
  { id: "workspace-settings", title: "Workspace settings…", keywords: "rename icon color description spacing delete", run: () => useWorkspaceDialog.getState().show("manage") },
  { id: "switch-workspace", title: "Switch workspace…", keywords: "open space work personal", run: () => useWorkspaceDialog.getState().show("manage") },
  { id: "split-single", title: "Split view: single page", keywords: "split screen panes side by side tile quad columns rows master detail layout", run: () => { useSplit.getState().closeAll(); } },
  { id: "split-columns", title: "Split view: side by side", keywords: "split screen panes side by side tile quad columns rows master detail layout", run: () => { useSplit.getState().setLayout("columns"); } },
  { id: "split-rows", title: "Split view: stacked", keywords: "split screen panes side by side tile quad columns rows master detail layout", run: () => { useSplit.getState().setLayout("rows"); } },
  { id: "split-quad", title: "Split view: four corners", keywords: "split screen panes side by side tile quad columns rows master detail layout", run: () => { useSplit.getState().setLayout("quad"); } },
  { id: "split-master-detail", title: "Split view: master and detail", keywords: "split screen panes side by side tile quad columns rows master detail layout", run: () => { useSplit.getState().setLayout("master-detail"); } },
  { id: "split-tiled", title: "Split view: tiles", keywords: "split screen panes side by side tile quad columns rows master detail layout", run: () => { useSplit.getState().setLayout("tiled"); } },
  { id: "new-page", title: "New page", keywords: "create add page", shortcut: `${modKey}+N`, run: () => st().createPage(null) },
  { id: "daily-note", title: "Open today's note", keywords: "journal daily diary today date log", run: () => openDailyNote() },
  { id: "remind", title: "Remind me about this page…", keywords: "reminder alarm notify later due schedule", when: hasPage, run: () => useExplore.getState().show("remind") },
  { id: "reminders", title: "Reminders…", keywords: "reminder list upcoming due alarms", run: () => useExplore.getState().show("reminders") },
  { id: "tags", title: "Browse tags…", keywords: "tag hashtag # labels topics", run: () => useExplore.getState().show("tags") },
  { id: "agents-inbox", title: "Agents: review inbox", keywords: "ai agents proposals review approve reject inbox claude codex mcp", run: () => void import("../agents/store").then((m) => m.useAgents.getState().show("review")) },
  { id: "agents-activity", title: "Agents: activity and revert", keywords: "ai agents changes history revert undo changeset", run: () => void import("../agents/store").then((m) => m.useAgents.getState().show("activity")) },
  { id: "vault-health", title: "Vault health", keywords: "janitor broken links orphans duplicates tags cleanup tidy maintenance", run: () => void import("../agents/store").then((m) => m.useAgents.getState().show("health")) },
  { id: "graph", title: "Node Map", keywords: "3d 2d global workspaces graph map links connections network backlinks", run: () => useWorkspace.setState({ view: "node-map" }) },
  { id: "new-canvas", title: "New canvas", keywords: "create add whiteboard board draw notes", run: () => st().createCanvas(null) },
  { id: "new-database", title: "New database", keywords: "create add table records tasks", run: () => useNewDatabase.getState().show(null) },
  { id: "new-dashboard", title: "New dashboard", keywords: "create add charts widgets overview kpi report", run: () => st().createDashboard(null) },
  { id: "add-view-to-dashboard", title: "Add this view to a dashboard…", keywords: "widget chart live pin report", when: onDatabase, run: () => addViewToDashboard(true) },
  { id: "add-database-to-dashboard", title: "Add this database to a dashboard…", keywords: "widget table live pin report", when: onDatabase, run: () => addViewToDashboard(false) },
  { id: "new-from-template", title: "New from template…", keywords: "project manager tasks tracker sprint milestone software bugs starter example sample preview planner budget trip student client hiring event workout home daily weekly review meeting brief decision", run: () => useTemplateGallery.getState().show() },
  {
    id: "new-subpage",
    title: "New page inside this page",
    keywords: "create add subpage child nested",
    when: () => hasPage() && (st().selectedPage!.kind === "page" || st().selectedPage!.kind === "canvas"),
    run: () => st().createPage(st().selectedPage!.id),
  },
  {
    id: "convert-to-canvas",
    title: "Open page in canvas",
    keywords: "whiteboard board switch view",
    when: () => hasPage() && !st().selectedPage!.locked && st().selectedPage!.kind === "page",
    run: () => st().convertPageKind(st().selectedPage!.id, "canvas"),
  },
  {
    id: "convert-to-page",
    title: "Open canvas as page",
    keywords: "document editor switch view",
    when: () => hasPage() && !st().selectedPage!.locked && st().selectedPage!.kind === "canvas",
    run: () => st().convertPageKind(st().selectedPage!.id, "page"),
  },
  {
    id: "send-to-canvas",
    title: "Send page to canvas…",
    keywords: "add place whiteboard board",
    when: () => hasPage() && st().selectedPage!.kind !== "canvas",
    run: () => void import("../canvas/SendToCanvasModal").then((m) => m.useSendToCanvas.getState().show(st().selectedPage!)),
  },
  { id: "history", title: "Page history", keywords: "versions restore previous undo changes", when: () => hasPage() && ["page", "record"].includes(st().selectedPage!.kind), run: () => useHistoryPanel.getState().toggle() },
  { id: "import", title: "Import…", keywords: "markdown csv html text files folder archive notion obsidian", run: () => useTransferDialog.getState().show("import") },
  { id: "export", title: "Export…", keywords: "markdown html csv archive zip save page database workspace", run: () => useTransferDialog.getState().show("export") },
  { id: "export-pdf", title: "Export current page as PDF", keywords: "save print document", when: () => hasPage() && ["page", "record"].includes(st().selectedPage!.kind), run: () => { const s = st(); if (s.selectedPage && s.workspace) useTransferDialog.getState().showPdf(s.selectedPage, s.workspace.id); } },
  { id: "create-project-task", title: "Create task in project…", keywords: "add todo project tasks", run: () => usePalette.getState().showTask() },
  { id: "backups", title: "Backups…", keywords: "backup restore export import safety copy data", run: () => useBackupsDialog.getState().show() },
  {
    id: "backup-now",
    title: "Back up now",
    keywords: "backup workspace now save copy data",
    run: async () => {
      if (backingUp) return;
      backingUp = true;
      try {
        st().notify("Saving edits and backing up…");
        const b = await createSavedBackup();
        st().notify(`Backed up ${b.manifest.pages} ${b.manifest.pages === 1 ? "page" : "pages"}`);
      } catch (e) {
        st().setError(toAppError(e).message);
      } finally {
        backingUp = false;
      }
    },
  },
  { id: "capture", title: "Quick capture…", keywords: "inbox jot note todo add fast thought", shortcut: `${modKey}+Shift+N`, run: () => useQuickCapture.getState().show() },
  { id: "duplicate", title: "Duplicate this page", keywords: "copy clone", when: () => hasPage() && ["page", "dashboard"].includes(st().selectedPage!.kind), run: () => duplicatePage(st().selectedPage!) },
  { id: "import-templates", title: "Import templates…", keywords: "template share file markdown html archive gallery", run: async () => {
    // Templates are the pages inside Templates: open it, then import "Inside" it.
    const container = await templatesContainer(true);
    if (!container) return;
    await st().selectPage(container.id);
    useTransferDialog.getState().show("import");
  } },
  { id: "save-template", title: "Save this page as a template", keywords: "template reuse copy blueprint", when: () => hasPage() && st().selectedPage!.kind === "page", run: () => saveAsTemplate(st().selectedPage!) },
  { id: "find", title: "Find in page", keywords: "search text replace within this page", shortcut: `${modKey}+F`, when: () => !!useActiveEditor.getState().editor, run: () => useFindBar.getState().show() },
  { id: "replace", title: "Find and replace in page", keywords: "substitute change text", shortcut: `${modKey}+H`, when: () => !!useActiveEditor.getState().editor?.isEditable, run: () => useFindBar.getState().show({ replace: true }) },
  { id: "files", title: "Manage files…", keywords: "attachments images unused storage space delete cleanup", run: () => useFilesDialog.getState().show() },
  { id: "settings", title: "Settings", keywords: "preferences options theme text size width backup", shortcut: `${modKey}+,`, run: () => useSettingsDialog.getState().show() },
  { id: "shortcuts", title: "Keyboard shortcuts", keywords: "keys hotkeys help cheatsheet reference", shortcut: `${modKey}+/`, run: () => useShortcutSheet.getState().show() },
  { id: "sidebar", title: "Collapse or expand the sidebar", keywords: "toggle collapse panel navigation", shortcut: `${modKey}+\\`, run: () => useLayout.getState().toggleSidebar() },
  { id: "outline", title: "Show or hide the outline", keywords: "headings contents toc word count words characters reading time statistics", when: () => !!useActiveEditor.getState().editor, run: () => useOutline.getState().toggle() },
  { id: "focus", title: "Focus mode", keywords: "distraction free zen write hide sidebar toolbar", shortcut: `${modKey}+Shift+\\`, run: () => useLayout.getState().toggleFocus() },
  { id: "page-icon", title: "Change page icon…", keywords: "emoji symbol picture avatar", when: () => hasPage() && !st().selectedPage!.locked, run: () => useAppearanceUi.getState().show("icon") },
  { id: "page-cover", title: "Change page cover…", keywords: "banner header image gradient picture", when: () => hasPage() && !st().selectedPage!.locked, run: () => useAppearanceUi.getState().show("cover") },
  { id: "trash", title: "Open trash", keywords: "deleted restore bin", run: () => st().showTrash() },
  { id: "reopen-tab", title: "Reopen closed tab", keywords: "undo close tab restore recent", run: async () => { if (!(await reopenClosedTab())) st().notify("No closed tab to reopen."); } },
  { id: "back", title: "Go back", keywords: "previous history", shortcut: "Alt+←", when: () => canBack(st().history), run: () => st().goBack() },
  { id: "forward", title: "Go forward", keywords: "next history", shortcut: "Alt+→", when: () => canForward(st().history), run: () => st().goForward() },
  {
    id: "favorite",
    title: "Add to favorites",
    keywords: "star pin bookmark",
    when: () => hasPage() && !st().selectedPage!.favorite,
    run: () => st().toggleFavorite(st().selectedPage!),
  },
  {
    id: "unfavorite",
    title: "Remove from favorites",
    keywords: "star unpin bookmark",
    when: () => hasPage() && st().selectedPage!.favorite,
    run: () => st().toggleFavorite(st().selectedPage!),
  },
  {
    id: "copy-link",
    title: "Copy link to this page",
    keywords: "share url reference",
    when: hasPage,
    run: async () => {
      try {
        await navigator.clipboard.writeText(`${INTERNAL_PAGE_LINK}${st().selectedPage!.id}`);
        st().notify("Link copied. Paste it into a page to link here.");
      } catch {
        st().setError("Could not copy to the clipboard.");
      }
    },
  },
  {
    id: "share-with-agent-session",
    title: "Share with agent (this session)",
    keywords: "ai agent session link share board canvas page collaborate mcp",
    when: hasPage,
    run: async () => {
      const page = st().selectedPage;
      if (!page) return;
      const targetKind = page.kind === "canvas" ? "board" : "page";
      const { copyAgentSessionLink } = await import("../agents/ShareWithAgentPopover");
      await copyAgentSessionLink(targetKind, page.id, page.title || undefined);
    },
  },
  { id: "theme-light", title: "Switch to light theme", keywords: "appearance color mode", run: () => st().setTheme("light") },
  { id: "theme-dark", title: "Switch to dark theme", keywords: "appearance color mode night", run: () => st().setTheme("dark") },
  { id: "theme-system", title: "Use system theme", keywords: "appearance color mode auto", run: () => st().setTheme("system") },
  ...(["light", "dark"] as const).flatMap(mode => PRESET_NAMES.filter(([, of]) => of === mode).map(([name, , family]) => ({
    id: `theme-preset-${presetId(name)}`,
    title: `Switch to ${name} theme (${mode})`,
    keywords: `appearance colors palette presets ${mode} ${familyHint(family)}`,
    run: async () => {
      try {
        const { PALETTE_PRESETS } = await import("../settings/presets");
        const preset = PALETTE_PRESETS[mode].find(p => p.id === presetId(name))!;
        const { config, apply } = useThemes.getState();
        apply({ ...config, palettes: { ...config.palettes, [mode]: { ...preset.colors } } });
        usePreferences.getState().setTheme(mode);
      } catch (error) { st().setError(error instanceof Error ? error.message : toAppError(error).message); }
    },
  }))),
  {
    id: "rebuild-index",
    title: "Rebuild search index",
    keywords: "repair reindex maintenance fix search",
    run: async () => {
      const ws = st().workspace;
      if (!ws) return;
      try {
        st().notify("Rebuilding the search index…");
        const n = await ipc.searchRebuild(ws.id);
        st().notify(`Search index rebuilt (${n.toLocaleString()} items).`);
      } catch (e) {
        st().setError(toAppError(e).message);
      }
    },
  },
];

for (const command of COMMANDS) {
  if (!ACTIONS.some(a => a.id === command.id)) ACTIONS.push({ id: command.id, title: command.title, scope: "workspace", defaults: [] });
}

/** Commands that apply right now and match the query (empty query lists them all). */
export function matchCommands(query: string): PaletteCommand[] {
  const q = query.trim().toLowerCase();
  // Library entries are local appearance choices, available even in read-only workspaces.
  // Build them on demand so saved/imported themes never need static registration.
  const profiles: PaletteCommand[] = useThemes.getState().profiles.map(profile => ({
    id: `theme-profile-${profile.id}`,
    title: `Switch to ${profile.name} theme (saved)`,
    keywords: "appearance colors palette presets custom saved imported library",
    run: () => {
      const current = useThemes.getState().profiles.find(p => p.id === profile.id);
      if (!current) return;
      try { useThemes.getState().apply(current.config); }
      catch (error) { st().setError(error instanceof Error ? error.message : toAppError(error).message); }
    },
  }));
  const available: PaletteCommand[] = [
    ...COMMANDS.map(c => ({ ...c, shortcut: label(c.id, useShortcuts.getState().overrides) || undefined })).filter((c) => (!READ_ONLY || READ_ONLY_COMMANDS.has(c.id)) && (!c.when || c.when())),
    ...profiles,
  ];
  const used = frecencyReader();
  const boost = (c: PaletteCommand) => Math.min(used(`cmd:${c.id}`), 8) * 6;
  // With nothing typed, what you use most comes first and the rest keeps its order.
  if (!q) return available.map((c, i) => ({ c, i, b: used(`cmd:${c.id}`) })).sort((a, b) => b.b - a.b || a.i - b.i).map((x) => x.c);
  // Typed: fuzzy match on title and keywords, best match first, nudged by how often you run the command.
  return available
    .map((c, i) => ({ c, i, score: fuzzyMatch(q, c.title, c.keywords) }))
    .filter((x): x is { c: PaletteCommand; i: number; score: number } => x.score !== null)
    .map((x) => ({ ...x, score: x.score + boost(x.c) }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.c);
}
