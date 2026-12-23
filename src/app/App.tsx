import { installInputRouter } from "../features/shortcuts/runtime";
import { resolve } from "../features/shortcuts/bindings";
import { useShortcuts } from "../features/shortcuts/store";
import { useActiveEditor } from "../stores/activeEditor";
import { COMMANDS } from "../features/palette/commands";
import { useFilesDialog } from "../features/files/store";
const UpdatesRoot = lazy(() => import("../features/updates/Updates").then((m) => ({ default: m.UpdatesRoot })));
import { isPreparing, useUpdates } from "../features/updates/store";
import { READ_ONLY, READ_ONLY_COMMANDS } from "../lib/access";
import { safeModeReason } from "../lib/safeMode";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useWorkspaceDialog } from "../features/workspaces/store";
import { useMediaPaste } from "../features/editor/mediaPasteStore";
import { useCalendarComposer } from "../features/calendar/store";
import { useOutline } from "../features/outline/store";
import { useExplore } from "../features/explore/store";
import { installSplit } from "../features/split/store";
import { installDockHint } from "../features/split/dropOnSplit";
import { installNativeKeyBlock } from "../lib/nativeKeys";
import { installDragScroll } from "../lib/dragScroll";
import { SplitFrame } from "../features/split/SplitFrame";
import { installReminderToasts } from "../features/explore/events";
import { installAgentEvents } from "../features/agents/events";
import { useAgentSessions } from "../features/agents/sessionStore";
import { useAgents } from "../features/agents/store";
import { installTrayRecent } from "../features/session/trayRecent";
import { installDeepLinks } from "../features/session/deepLinks";
import { registerFlusher } from "../features/editor/flushRegistry";
import { AppContextMenu } from "../components/AppContextMenu";
import { Titlebar } from "../components/Titlebar";
import { Toast } from "../components/Toast";
const Palette = lazy(() => import("../features/palette/Palette").then((m) => ({ default: m.Palette })));
import { useBackupsDialog } from "../features/backup/store";
import { useHistoryPanel } from "../features/history/store";
import { useAddToDashboard } from "../features/dashboard/addToDashboardStore";
import { useRecordsPanel } from "../features/dashboard/recordsStore";
import { usePalette } from "../features/palette/store";
import { Sidebar } from "../features/pages/Sidebar";
import { Topbar } from "../features/pages/Topbar";
const TrashView = lazy(() => import("../features/pages/TrashView").then((m) => ({ default: m.TrashView })));
const WorkspaceCanvas = lazy(() => import("../features/canvas/WorkspaceCanvas").then((m) => ({ default: m.WorkspaceCanvas })));
const PageCollabRail = lazy(() => import("../features/agents/PageCollabRail").then((m) => ({ default: m.PageCollabRail })));
const SendToCanvasModal = lazy(() => import("../features/canvas/SendToCanvasModal").then((m) => ({ default: m.SendToCanvasModal })));
import { useSendToCanvas } from "../features/canvas/sendToCanvasStore";
import { BrandMark } from "../components/BrandMark";
import { Icon } from "../components/Icon";
import { ErrorBoundary } from "./ErrorBoundary";
import { useShortcut } from "../features/shortcuts/useShortcut";
import { useTemplateGallery } from "../features/templates/store";
import { useNewDatabase } from "../features/database/create/store";
import { useCreateDashboard } from "../features/dashboard/createStore";
import { useTransferDialog } from "../features/transfer/store";
import { PageCover, PageIconRow } from "../features/pages/PageHeader";
import { SidebarResizer } from "../features/pages/SidebarResizer";
import { installSessionPersistence } from "../features/session/persist";
import { installFileDropGuard } from "../features/session/fileDropGuard";
import { installModalScrollGuard } from "../lib/dialog";
const ShortcutSheet = lazy(() => import("../features/shortcuts/ShortcutSheet").then((m) => ({ default: m.ShortcutSheet })));
const PageTransferDialog = lazy(() => import("../features/pages/PageTransferDialog").then((m) => ({ default: m.PageTransferDialog })));
import { usePageTransfer } from "../features/pages/pageTransferStore";
import { useShortcutSheet } from "../features/shortcuts/sheetStore";
import { useSettingsDialog } from "../features/settings/store";
import { useAgentsWizard } from "../features/agents/agentsWizardStore";
import { hasCompletedOnboarding, useStartupWizard } from "../features/onboarding/wizardStore";
import { useQuickCapture } from "../features/capture/store";
const QuickCapture = lazy(() => import("../features/capture/QuickCapture").then((m) => ({ default: m.QuickCapture })));
import { ipc, toAppError } from "../lib/ipc";
import { useFindBar } from "../features/find/store";
import { closeTab, cycleTab, installTabs, useTabs } from "../features/tabs/tabs";
import { installMotion } from "../features/motion/install";
import { installTooltips } from "../features/tooltip/tooltip";
import { usePreviewCard } from "../features/preview/store";
import { installPagePreview } from "../features/preview/install";
import { useAppIcon } from "../lib/appIcon";
import { useAppearance } from "../lib/appearance";
import { useThemes } from "../features/settings/themes";
import { usePreferences } from "../stores/preferences";
import { useSaveStatus } from "../stores/saveStatus";
import { sidebarHidden, sidebarRail, useLayout } from "../stores/layout";
import { useWorkspace } from "../stores/workspace";
import { Loading } from "../components/Loading";

// The editor (TipTap, KaTeX, syntax highlighting) is the heavy part; load it after the shell is up.
const RecordProperties = lazy(() => import("../features/database/RecordProperties").then((m) => ({ default: m.RecordProperties })));
const Editor = lazy(() => import("../features/editor/Editor").then((m) => ({ default: m.Editor })));
const TabBar = lazy(() => import("../features/tabs/TabBar").then((m) => ({ default: m.TabBar })));

const SettingsDialog = lazy(() => import("../features/settings/SettingsDialog").then((m) => ({ default: m.SettingsDialog })));
const AgentsStartupWizardHost = lazy(() => import("../features/agents/AgentsStartupWizard").then((m) => ({ default: m.AgentsStartupWizardHost })));
const StartupWizard = lazy(() => import("../features/onboarding/StartupWizard").then((m) => ({ default: m.StartupWizard })));
const WorkspaceDialog = lazy(() => import("../features/workspaces/WorkspaceDialog").then((m) => ({ default: m.WorkspaceDialog })));
const MediaPasteDialog = lazy(() => import("../features/editor/MediaPasteDialog"));
const CalendarComposer = lazy(() => import("../features/calendar/CalendarComposer").then((m) => ({ default: m.CalendarComposer })));
const NodeMap = lazy(() => import("../features/node-map/NodeMap").then(m => ({ default: m.NodeMap })));
const ExploreDialog = lazy(() => import("../features/explore/ExploreDialog").then((m) => ({ default: m.ExploreDialog })));
const OutlinePanel = lazy(() => import("../features/outline/OutlinePanel").then((m) => ({ default: m.OutlinePanel })));
const ReviewDialog = lazy(() => import("../features/agents/ReviewDialog").then((m) => ({ default: m.ReviewDialog })));
const BackupsDialog = lazy(() => import("../features/backup/BackupsDialog").then((m) => ({ default: m.BackupsDialog })));
const TransferDialog = lazy(() => import("../features/transfer/TransferDialog").then((m) => ({ default: m.TransferDialog })));
const HistoryPanel = lazy(() => import("../features/history/HistoryPanel").then((m) => ({ default: m.HistoryPanel })));
const TemplateGallery = lazy(() => import("../features/templates/TemplateGallery").then((m) => ({ default: m.TemplateGallery })));
const NewDatabaseDialog = lazy(() => import("../features/database/create/NewDatabaseDialog").then((m) => ({ default: m.NewDatabaseDialog })));
const FilesDialog = lazy(() => import("../features/files/FilesDialog").then((m) => ({ default: m.FilesDialog })));
const FindBar = lazy(() => import("../features/find/FindBar").then((m) => ({ default: m.FindBar })));
const DatabaseView = lazy(() => import("../features/database/DatabaseView").then((m) => ({ default: m.DatabaseView })));
const CreateDashboardDialog = lazy(() => import("../features/dashboard/CreateDashboard").then((m) => ({ default: m.CreateDashboardDialog })));
const DashboardView = lazy(() => import("../features/dashboard/DashboardView").then((m) => ({ default: m.DashboardView })));
const RecordsPanel = lazy(() => import("../features/dashboard/RecordsPanel").then((m) => ({ default: m.RecordsPanel })));
const AddToDashboard = lazy(() => import("../features/dashboard/AddToDashboard").then((m) => ({ default: m.AddToDashboard })));
const PagePreviewCard = lazy(() => import("../features/preview/PagePreviewCard").then((m) => ({ default: m.PagePreviewCard })));

/** Load a feature on first use, then keep its shell so dialog exit and focus restoration still run. */
/** Shown when the workspace opened read-only because its check or upgrade failed. */
function SafeModeBanner() {
  const reason = safeModeReason();
  if (!reason) return null;
  return <div className="safe-mode-banner" role="alert">
    <p><strong>Opened read-only to protect your data.</strong> {reason}. Nothing has been changed. Save a copy with Export, or restore an earlier backup.</p>
    <div className="safe-mode-actions">
      <button type="button" className="btn" onClick={() => useTransferDialog.getState().show("export", "workspace")}>Export workspace…</button>
      <button type="button" className="btn" onClick={() => useBackupsDialog.getState().show()}>Backups…</button>
    </div>
  </div>;
}

function OnDemand({ open, children }: { open: boolean; children: React.ReactNode }) {
  const [loaded, setLoaded] = useState(open);
  useEffect(() => { if (open) setLoaded(true); }, [open]);
  return loaded || open ? <Suspense fallback={null}>{children}</Suspense> : null;
}

/** True while focus is somewhere the user types, where single-key shortcuts must not fire. */


export function PageSaveDot() {
  const status = useSaveStatus((s) => s.status);
  const detail = useSaveStatus((s) => s.detail);
  const retry = useSaveStatus((s) => s.retry);

  if (status === "error") {
    const label = detail ? `Save failed: ${detail}. Click to retry` : "Save failed. Click to retry";
    return (
      <button
        type="button"
        className="page-save-dot error"
        role="status"
        aria-label={label}
        title={label}
        onClick={() => retry?.()}
      >
        <span className="page-save-dot-pip" aria-hidden="true" />
        <span>Save failed · Retry</span>
      </button>
    );
  }

  const label = status === "saving" ? "Saving changes" : status === "saved" ? "All changes saved" : "Up to date";
  const title = status === "saving" ? "Saving…" : status === "saved" ? "Saved" : undefined;

  return (
    <span
      className={`page-save-dot ${status}`}
      role={status === "idle" ? undefined : "status"}
      aria-label={status === "idle" ? undefined : label}
      title={title}
    />
  );
}

export function PageTitle() {
  const page = useWorkspace((s) => s.selectedPage);
  const renamePage = useWorkspace((s) => s.renamePage);
  const [title, setTitle] = useState("");
  const timer = useRef<number | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);
  const id = page?.id;
  const draft = useRef(title);
  draft.current = title;

  useEffect(() => setTitle(page?.title ?? ""), [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (document.activeElement !== inputRef.current) {
      setTitle(page?.title ?? "");
    }
  }, [page?.title]);
  useEffect(() => {
    const unregister = registerFlusher(async () => {
      window.clearTimeout(timer.current);
      const current = useWorkspace.getState().selectedPage;
      if (id && !READ_ONLY && !current?.locked && draft.current !== current?.title) {
        await renamePage(id, draft.current, { strict: true });
      }
    });
    return () => { window.clearTimeout(timer.current); unregister(); };
  }, [id, renamePage]);
  if (!page) return null;

  const isReadOnly = READ_ONLY || page.locked;
  const commit = (t: string) => {
    if (isReadOnly) return;
    window.clearTimeout(timer.current);
    if (t !== page.title) void renamePage(page.id, t);
  };

  return (
    <>
    <PageCover page={page} />
    <div className="page-title" data-context-page={page.id}>
      <PageIconRow page={page} />
      <div className="page-title-row">
        <input
          ref={inputRef}
          readOnly={isReadOnly}
          value={title}
          placeholder="Untitled"
          aria-label="Page title"
          maxLength={500}
          onChange={(e) => {
            setTitle(e.target.value);
            window.clearTimeout(timer.current);
            const v = e.target.value;
            timer.current = window.setTimeout(() => commit(v), 500);
          }}
          onBlur={() => commit(title)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit(title);
              document.querySelector<HTMLElement>(".doc")?.focus();
            }
          }}
        />
        <PageSaveDot />
      </div>
    </div>
    </>
  );
}

function Content() {
  const searchBinding = useShortcut("search");
  const newPageBinding = useShortcut("new-page");
  const view = useWorkspace((s) => s.view);
  const selectedPageId = useWorkspace((s) => s.selectedPageId);
  const selectedPage = useWorkspace((s) => s.selectedPage);
  const kind = selectedPage?.kind ?? "page";
  const hasPages = useWorkspace((s) => (s.children.root?.length ?? 0) > 0);
  const ready = useWorkspace((s) => s.ready);
  const createPage = useWorkspace((s) => s.createPage);
  const epoch = useWorkspace((s) => s.editorEpoch);
  const showCollabRail = useAgents((s) => s.hasActiveAgents || s.pending > 0);
  const hasPageGrant = useAgentSessions((s) => !!selectedPageId && s.grants.some((g) => g.targetId === selectedPageId));

  if (view === "trash") return <Suspense fallback={<Loading label="Loading trash…" />}><TrashView /></Suspense>;
  if (view === "node-map") return <Suspense fallback={<Loading label="Loading map…" />}><NodeMap /></Suspense>;
  if (selectedPageId && selectedPage && kind === "canvas") {
    return <Suspense fallback={<Loading label="Loading canvas…" />}><WorkspaceCanvas key={selectedPageId} page={selectedPage} /></Suspense>;
  }
  if (selectedPageId && kind === "dashboard") {
    return (
      <>
        <PageTitle />
        <DashboardView key={selectedPageId} pageId={selectedPageId} />
      </>
    );
  }
  if (selectedPageId && kind === "database") {
    return (
      <>
        <PageTitle />
        <DatabaseView key={selectedPageId} pageId={selectedPageId} />
      </>
    );
  }
  if (selectedPageId) {
    return (
      <>
        <PageTitle />
        <Suspense fallback={<Loading label="Loading editor…" />}>
          {kind === "record" && <RecordProperties key={`props-${selectedPageId}`} pageId={selectedPageId} />}
          {(showCollabRail || hasPageGrant) && <PageCollabRail key={`collab-${selectedPageId}`} pageId={selectedPageId} />}
          <Editor key={`${selectedPageId}:${epoch}`} pageId={selectedPageId} />
        </Suspense>
      </>
    );
  }
  if (!ready) return <Loading label="Opening workspace…" />;
  return hasPages ? (
    <p className="empty">Select a page from the sidebar{searchBinding.label ? `, or press ${searchBinding.label} to search.` : "."}</p>
  ) : (
    <div className="empty-start">
      <ConstellationArt />
      <h1>Welcome to Suivelle</h1>
      <p className="empty-tagline">A universe for your thoughts.</p>
      <p>Pages nest inside pages. Create notes, docs and plans, and connect them as your workspace grows.</p>
      <button className="btn primary" onClick={() => void createPage(null)}>
        <Icon name="page" />
        Create a new page
        <Icon name="forward" />
      </button>
      <div className="empty-actions">
        <button className="btn" onClick={() => useNewDatabase.getState().show(null)}>
          <Icon name="table" />
          New database
        </button>
        <button className="btn" onClick={() => void useWorkspace.getState().createDashboard(null)}>
          <Icon name="dashboard" />
          New dashboard
        </button>
        <button className="btn" onClick={() => useTemplateGallery.getState().show()}>
          <Icon name="layers" />
          From template
        </button>
        <button className="btn" onClick={() => useTransferDialog.getState().show()}>
          <Icon name="download" />
          Import
        </button>
        <button className="btn" onClick={() => useTransferDialog.getState().show("import", "workspace")}>
          <Icon name="layers" />
          Import workspace…
        </button>
      </div>
      <p className="empty-hint">
        {newPageBinding.label && <><kbd className="kbd">{newPageBinding.label}</kbd> new page </>}{searchBinding.label && <><kbd className="kbd">{searchBinding.label}</kbd> search</>}
      </p>
    </div>
  );
}

/** A quiet constellation around the mark: a few stars joined by hairlines, nothing that moves or glows. */
function ConstellationArt() {
  return (
    <div className="empty-art" aria-hidden="true">
      <svg viewBox="0 0 260 168" width="260" height="168" fill="none">
        <g stroke="var(--border-strong)" strokeWidth="1">
          <path d="M20 118 L62 70 L104 96" />
          <path d="M156 92 L196 52 L240 74" />
          <path d="M196 52 L214 126" />
        </g>
        <g fill="var(--text-muted)">
          <circle cx="20" cy="118" r="2.5" />
          <circle cx="62" cy="70" r="3" />
          <circle cx="104" cy="96" r="2" />
          <circle cx="156" cy="92" r="2" />
          <circle cx="196" cy="52" r="3.5" />
          <circle cx="240" cy="74" r="2.5" />
          <circle cx="214" cy="126" r="2" />
        </g>
      </svg>
      <span className="empty-mark"><BrandMark size={64} tile={false} /></span>
    </div>
  );
}

export function App() {
  const captureOpen = useQuickCapture((s) => s.open);
  const previewOpen = usePreviewCard((s) => s.pageId !== null);
  const updatePreparing = useUpdates((s) => isPreparing(s.phase));
  const SettingsDialogOpen = useSettingsDialog((s) => s.open);
  const AgentsWizardOpen = useAgentsWizard((s) => s.open);
  const StartupWizardOpen = useStartupWizard((s) => s.open);
  const BackupsDialogOpen = useBackupsDialog((s) => s.open);
  const ReviewDialogOpen = useAgents((s) => s.open);
  const WorkspaceDialogOpen = useWorkspaceDialog((s) => s.open);
  const MediaPasteDialogOpen = useMediaPaste((s) => s.requests.length > 0);
  const CalendarComposerOpen = useCalendarComposer((s) => s.request !== null);
  const outlineOpen = useOutline((s) => s.open);
  const exploreOpen = useExplore((s) => !!s.panel);
  const TransferDialogOpen = useTransferDialog((s) => s.open);
  const HistoryPanelOpen = useHistoryPanel((s) => s.open);
  const TemplateGalleryOpen = useTemplateGallery((s) => s.open);
  const NewDatabaseOpen = useNewDatabase((s) => s.open);
  const createDashboardOpen = useCreateDashboard((s) => !!s.request);
  const FilesDialogOpen = useFilesDialog((s) => s.open);
  const SendToCanvasOpen = useSendToCanvas((s) => s.page !== null);
  const PaletteOpen = usePalette((s) => s.open);
  const recordsOpen = useRecordsPanel((s) => s.request !== null);
  const addToDashboardOpen = useAddToDashboard((s) => s.request !== null);
  const FindBarOpen = useFindBar((s) => s.open);
  const pageTransferOpen = usePageTransfer((s) => s.open);
  const shortcutSheetOpen = useShortcutSheet((s) => s.open);

  const workspaceId = useWorkspace((s) => s.workspace?.id);
  const ready = useWorkspace((s) => s.ready);
  const workspaceBusy = useWorkspace((s) => s.workspaceBusy);
  const init = useWorkspace((s) => s.init);
  useEffect(() => {
    if (ready && !READ_ONLY && !hasCompletedOnboarding()) {
      useStartupWizard.getState().show({ firstRun: true });
    }
  }, [ready]);
  const legacyTheme = useWorkspace((s) => s.settings.theme);
  const appTheme = usePreferences((s) => s.theme);
  const previewMode = useThemes((s) => s.previewMode);
  const theme = previewMode ?? appTheme ?? legacyTheme;
  const error = useWorkspace((s) => s.error);
  const view = useWorkspace((s) => s.view);
  const clearError = useWorkspace((s) => s.clearError);
  const visibleError = error && !(view === "page" && error === "canvas not found") ? error : null;
  const isDatabase = useWorkspace((s) => s.view === "canvas" || s.view === "node-map" || (s.view === "page" && (s.selectedPage?.kind === "database" || s.selectedPage?.kind === "dashboard" || s.selectedPage?.kind === "canvas")));

  useEffect(() => void init(), [init]);
  useEffect(() => {
    if (ready) usePreferences.getState().adoptTheme(legacyTheme);
  }, [ready, legacyTheme]);
  useEffect(() => {
    usePalette.getState().hide();
    useHistoryPanel.getState().hide();
    useBackupsDialog.getState().hide();
    useTransferDialog.getState().hide();
    useTemplateGallery.getState().hide();
    useNewDatabase.getState().hide();
    useCreateDashboard.getState().close();
    usePageTransfer.getState().hide();
    useRecordsPanel.getState().close();
    useAddToDashboard.getState().close();
  }, [workspaceId]);
  useEffect(() => installSessionPersistence(), []);
  useEffect(() => installFileDropGuard(), []);
  useEffect(() => installModalScrollGuard(), []);
  useEffect(() => installTabs(), []);
  useEffect(() => { const a = installSplit(); const b = installDockHint(); const c = installNativeKeyBlock();
    // Hold the middle button anywhere in a page and drag to scroll it, with easing and momentum.
    const d = installDragScroll(undefined, { button: 1, accept: (t) => !!t.closest(".editor, .page-title, .page-cover, .board, .grid-scroll, .tl-scroll, .gallery-wrap, .cal-grid") });
    // Hold the left button on empty space in a board and drag to scroll it.
    const e = installDragScroll(undefined, { accept: (t) => !!t.closest(".board") });
    return () => { a(); b(); c(); d(); e(); }; }, []);
  useEffect(() => installReminderToasts(), []);
  useEffect(() => installAgentEvents(), []);
  useEffect(() => installTrayRecent(), []);
  useEffect(() => installDeepLinks(), []);

  // Keep the desktop shell in step with this device's window choices, and show what is really set.
  useEffect(() => {
    void ipc
      .shellGetBehavior().then(shell => { usePreferences.getState().setShell(shell); })
      .catch(() => undefined); // not running inside the desktop app
  }, []);
  const sidebarWidth = useLayout((s) => s.width);
  const selectedPageId = useWorkspace((s) => s.selectedPageId);
  const collapsed = useLayout(sidebarHidden);
  const rail = useLayout(sidebarRail);
  const compact = useLayout((s) => s.compact);
  const focus = useLayout((s) => s.focus);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 760px)");
    const update = () => useLayout.getState().setCompact(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    // Keep keyboard focus on a visible control when either panel is hidden.
    const active = document.activeElement;
    if (collapsed && active?.closest(".sidebar")) document.querySelector<HTMLButtonElement>(rail ? ".sidebar-collapse" : ".sidebar-toggle")?.focus();
    else if (compact && !collapsed) document.querySelector<HTMLButtonElement>(".sidebar-collapse")?.focus();
  }, [collapsed, compact, rail]);
  useEffect(() => useWorkspace.subscribe((state, previous) => {
    if (state.selectedPageId !== previous.selectedPageId || state.view !== previous.view) {
      useLayout.setState({ compactOpen: false });
    }
  }), []);
  useAppearance();
  useEffect(() => installTooltips(), []);
  useEffect(() => installPagePreview(), []);
  useEffect(() => installMotion(), []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
  }, [theme]);
  useAppIcon(theme);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useWorkspace.getState();
      if (isPreparing(useUpdates.getState().phase) || s.workspaceBusy || (document.querySelector("dialog[open]") && !usePalette.getState().open)) return;
      if (e.key === "Escape" && useLayout.getState().compact && !sidebarHidden(useLayout.getState()) && !document.querySelector("dialog[open], [data-popover]")) {
        e.preventDefault();
        useLayout.setState({ compactOpen: false });

      }
    };
    const run = (id: string) => {
      const command = COMMANDS.find(c => c.id === id);
      if (!command || (command.when && !command.when())) return false;
      if (READ_ONLY && !READ_ONLY_COMMANDS.has(id)) return false;
      void Promise.resolve(command.run()).catch(e => useWorkspace.getState().setError(toAppError(e).message));
      return true;
    };
    const stop = installInputRouter({
      ...Object.fromEntries(COMMANDS.map(c => [c.id, () => run(c.id)])),
      search: () => { usePalette.getState().toggle(); },
      "next-tab": () => { if (useTabs.getState().ids.length < 2) return false; void cycleTab(1); },
      "previous-tab": () => { if (useTabs.getState().ids.length < 2) return false; void cycleTab(-1); },
      "close-tab": () => { const s = useWorkspace.getState(); if (!s.selectedPageId || useTabs.getState().ids.length < 2) return false; void closeTab(s.selectedPageId); },
    }, () => !isPreparing(useUpdates.getState().phase) && !useWorkspace.getState().workspaceBusy);
    const onFindFallback = (e: KeyboardEvent) => {
      if (e.defaultPrevented || useShortcuts.getState().recording) return;
      if (isPreparing(useUpdates.getState().phase) || useWorkspace.getState().workspaceBusy) return;
      if (document.querySelector("dialog[open], [data-popover]")) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('[role="menu"], .grid-scroll')) return;
      if (!useActiveEditor.getState().editor) return;
      if (resolve(e, "editor", useShortcuts.getState().overrides)?.id === "find") {
        e.preventDefault();
        e.stopImmediatePropagation();
        useFindBar.getState().show();
      }
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keydown", onFindFallback);
    return () => { stop(); window.removeEventListener("keydown", onKey, true); window.removeEventListener("keydown", onFindFallback); };
  }, []);

  return (
    <div className="app-frame">
    <Titlebar />
    <div
      className="shell"
      key={workspaceId}
      inert={workspaceBusy || updatePreparing}
      aria-busy={workspaceBusy || updatePreparing}
      data-collapsed={collapsed && !rail ? "" : undefined}
      data-rail={rail ? "" : undefined}
      data-focus={focus ? "" : undefined}
      data-compact={compact ? "" : undefined}
      style={sidebarWidth ? ({ "--sidebar-w": `min(${sidebarWidth}px, 45vw)` } as React.CSSProperties) : undefined}
    >
      <Sidebar />
      {!focus && !compact && <SidebarResizer />}
      <main>
        <SafeModeBanner />
        <Topbar />
        <Suspense fallback={null}><TabBar /></Suspense>
        <div className="page-panes">
        <SplitFrame>
        <div className="main-scroll" data-fill={isDatabase ? "" : undefined}>
          {visibleError && (
            <div className="error" role="alert">
              <span>{visibleError}</span>
              <button onClick={() => { clearError(); if (!ready) void init(); }}>{ready ? "Dismiss" : "Try again"}</button>
            </div>
          )}
          <ErrorBoundary label="This view could not be shown." resetKey={`${view}:${selectedPageId ?? ""}`}>
            <Suspense fallback={<Loading label="Loading page…" />}><Content /></Suspense>
          </ErrorBoundary>
        </div>
        </SplitFrame>
        <OnDemand open={recordsOpen}><RecordsPanel /></OnDemand>
        </div>
        <OnDemand open={FindBarOpen}><FindBar /></OnDemand>
        <Toast />
      </main>
      <AppContextMenu />
      <OnDemand open={PaletteOpen}><Palette /></OnDemand>
      <OnDemand open={CalendarComposerOpen}><CalendarComposer /></OnDemand>
      <OnDemand open={addToDashboardOpen}><AddToDashboard /></OnDemand>
      <OnDemand open={TemplateGalleryOpen}><TemplateGallery /></OnDemand>
      <OnDemand open={NewDatabaseOpen}><NewDatabaseDialog /></OnDemand>
      <OnDemand open={createDashboardOpen}><CreateDashboardDialog /></OnDemand>
      <OnDemand open={BackupsDialogOpen}><BackupsDialog /></OnDemand>
      <OnDemand open={ReviewDialogOpen}><ReviewDialog /></OnDemand>
      <OnDemand open={pageTransferOpen}><PageTransferDialog /></OnDemand>
      <OnDemand open={SendToCanvasOpen}><SendToCanvasModal /></OnDemand>
      <OnDemand open={TransferDialogOpen}><TransferDialog /></OnDemand>
      <OnDemand open={HistoryPanelOpen}><HistoryPanel /></OnDemand>
      <OnDemand open={shortcutSheetOpen}><ShortcutSheet /></OnDemand>
      <OnDemand open={SettingsDialogOpen}><SettingsDialog /></OnDemand>
      <OnDemand open={AgentsWizardOpen}><AgentsStartupWizardHost /></OnDemand>
      <OnDemand open={StartupWizardOpen}><StartupWizard /></OnDemand>
      <OnDemand open={FilesDialogOpen}><FilesDialog /></OnDemand>
      <OnDemand open={captureOpen}><QuickCapture /></OnDemand>
      <OnDemand open={previewOpen}><PagePreviewCard /></OnDemand>
    </div>
    <OnDemand open={WorkspaceDialogOpen}><WorkspaceDialog /></OnDemand>
    <OnDemand open={MediaPasteDialogOpen}><MediaPasteDialog /></OnDemand>
    <OnDemand open={outlineOpen}><OutlinePanel /></OnDemand>
    <OnDemand open={exploreOpen}><ExploreDialog /></OnDemand>
    <Suspense fallback={null}><UpdatesRoot /></Suspense>
    {workspaceBusy && <div className="workspace-pending" role="status"><Loading variant="orbit" label="Saving changes and preparing workspace…" /></div>}
    </div>
  );
}
