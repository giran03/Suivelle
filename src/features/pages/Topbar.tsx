import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { ContextMenu, type MenuItem } from "../../components/ContextMenu";
import { Icon } from "../../components/Icon";
import { useOutline } from "../outline/store";
import { useActiveEditor } from "../../stores/activeEditor";
import { useShortcut } from "../shortcuts/useShortcut";
import { READ_ONLY } from "../../lib/access";
import { canBack, canForward } from "../../lib/history";
import { ipc } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import type { Page } from "../../types";
import { useHistoryPanel } from "../history/store";
import { usePalette } from "../palette/store";
import { sidebarInvisible, useLayout } from "../../stores/layout";
import { IconSwap } from "../../components/Swap";
const LayoutButton = lazy(() => import("../split/LayoutButton").then((m) => ({ default: m.LayoutButton })));
const ShareWithAgentPopover = lazy(() => import("../agents/ShareWithAgentPopover").then((m) => ({ default: m.ShareWithAgentPopover })));

const label = (p: Page) => p.title || "Untitled";

function HistoryButton() {
  const open = useHistoryPanel((s) => s.open);
  const toggle = useHistoryPanel((s) => s.toggle);
  return (
    <button className={`icon-btn${open ? " on" : ""}`} aria-label="Version history" aria-pressed={open} title="Version history" onClick={toggle}>
      <Icon name="clock" />
    </button>
  );
}

function OutlineButton() {
  const open = useOutline((s) => s.open);
  const hasEditor = useActiveEditor((s) => !!s.editor);
  if (!hasEditor) return null;
  return (
    <button className={`icon-btn${open ? " on" : ""}`} aria-label="Outline and word count" aria-pressed={open} title="Outline and word count" onClick={() => useOutline.getState().toggle()}>
      <Icon name="bullet" />
    </button>
  );
}

function LockIcon({ locked }: { locked: boolean }) {
  return (
    <svg
      className="app-icon-svg"
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4.5" y="10.5" width="15" height="10" rx="2.5" />
      {locked ? (
        <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
      ) : (
        <path d="M8 10.5V7.5a4 4 0 0 1 7.6-1.7" />
      )}
    </svg>
  );
}

function CanvasKindSwitch({ page }: { page: Page }) {
  const [canvasItemCount, setCanvasItemCount] = useState(0);

  const pageId = page.id;
  const pageKind = page.kind;
  useEffect(() => {
    if (pageKind !== "page") {
      setCanvasItemCount(0);
      return;
    }
    let cancelled = false;
    void ipc
      .canvasBoardItemCount(pageId)
      .then((count) => {
        if (!cancelled) setCanvasItemCount(count);
      })
      .catch(() => {
        if (!cancelled) setCanvasItemCount(0);
      });
    return () => {
      cancelled = true;
    };
  }, [pageId, pageKind]);

  if (READ_ONLY || page.locked || (page.kind !== "page" && page.kind !== "canvas")) {
    return null;
  }
  const isCanvas = page.kind === "canvas";
  const hasCanvasItems = !isCanvas && canvasItemCount > 0;
  const label = isCanvas
    ? "Open as page"
    : hasCanvasItems
      ? `Open in canvas (${canvasItemCount} item${canvasItemCount === 1 ? "" : "s"} on board)`
      : "Open in canvas";
  return (
    <button
      type="button"
      className={`topbar-canvas-switch${hasCanvasItems ? " has-canvas" : ""}`}
      data-canvas={isCanvas ? "" : undefined}
      aria-label={label}
      title={label}
      onClick={() => void useWorkspace.getState().convertPageKind(page.id, isCanvas ? "page" : "canvas")}
    >
      <Icon name={isCanvas ? "page" : "canvas"} size={14} />
      <span>{isCanvas ? "Open as page" : "Open in canvas"}</span>
      {hasCanvasItems && (
        <span className="topbar-canvas-count" aria-hidden="true">
          {canvasItemCount}
        </span>
      )}
    </button>
  );
}

export function Topbar() {
  const searchShortcut = useShortcut("search");
  const backShortcut = useShortcut("back");
  const forwardShortcut = useShortcut("forward");
  const hidden = useLayout(sidebarInvisible);
  const sidebarAction = hidden ? "Show sidebar" : "Hide sidebar";
  const history = useWorkspace((s) => s.history);
  const view = useWorkspace((s) => s.view);
  const page = useWorkspace((s) => s.selectedPage);
  const ancestors = useWorkspace((s) => s.ancestors);
  const { goBack, goForward, selectPage, toggleFavorite, toggleLocked, trashPage } = useWorkspace.getState();
  const [moreMenu, setMoreMenu] = useState<{ x: number; y: number } | null>(null);

  const hasEditor = useActiveEditor((s) => !!s.editor);
  const pageOverflowItems = useMemo((): MenuItem[] => {
    if (!page) return [];
    const hasDocExtras = page.kind !== "database" && page.kind !== "dashboard" && page.kind !== "canvas";
    const items: MenuItem[] = [
      {
        label: page.locked ? "Unlock page" : "Lock page (read-only)",
        disabled: READ_ONLY,
        onSelect: () => void toggleLocked(page),
      },
      {
        label: page.favorite ? "Remove from favorites" : "Add to favorites",
        onSelect: () => void toggleFavorite(page),
      },
    ];
    if (hasDocExtras || page.kind === "dashboard") {
      if (hasDocExtras && hasEditor) {
        items.push({ label: "Outline and word count", onSelect: () => useOutline.getState().toggle(), separated: true });
      }
      items.push({ label: "Version history", onSelect: () => useHistoryPanel.getState().toggle(), separated: !(hasDocExtras && hasEditor) });
    }
    if (!READ_ONLY && !page.locked && (page.kind === "page" || page.kind === "canvas")) {
      items.push({
        label: page.kind === "canvas" ? "Open as page" : "Open in canvas",
        onSelect: () => void useWorkspace.getState().convertPageKind(page.id, page.kind === "canvas" ? "page" : "canvas"),
        separated: true,
      });
    }
    items.push({
      label: "Move to trash",
      danger: true,
      separated: true,
      onSelect: () => void trashPage(page),
    });
    return items;
  }, [page, hasEditor, toggleLocked, toggleFavorite, trashPage]);

  // Long paths keep the root and the nearest parent; the middle collapses.
  const crumbs: (Page | "gap")[] = ancestors.length > 3 ? [ancestors[0], "gap", ancestors[ancestors.length - 1]] : ancestors;

  return (
    <div className="topbar" data-context-page={view === "page" ? page?.id : undefined}>
      <div className="nav-buttons">
        <button
          type="button"
          className={`icon-btn sidebar-toggle${hidden ? " on" : ""}`}
          aria-label={sidebarAction}
          aria-expanded={!hidden}
          aria-controls="workspace-sidebar"
          title={sidebarAction}
          onClick={() => useLayout.getState().toggleSidebarVisibility()}
        >
          <IconSwap name={hidden ? "expandSidebar" : "sidebar"} />
        </button>
        <button className="icon-btn" aria-label="Back" title={`Back${backShortcut.label ? ` (${backShortcut.label})` : ""}`} disabled={!canBack(history)} onClick={() => void goBack()}>
          <Icon name="back" />
        </button>
        <button className="icon-btn" aria-label="Forward" title={`Forward${forwardShortcut.label ? ` (${forwardShortcut.label})` : ""}`} disabled={!canForward(history)} onClick={() => void goForward()}>
          <Icon name="forward" />
        </button>
      </div>

      {view === "trash" ? (
        <span className="crumbs"><span className="crumb-current">Trash</span></span>
      ) : view === "node-map" ? (
        <nav className="crumbs" aria-label="Breadcrumb"><ol><li><span className="crumb-current" aria-current="page">Node Map</span></li></ol></nav>
      ) : (
        page && (
          <>
            <nav className="crumbs" aria-label="Breadcrumb">
              <ol>
                {crumbs.map((c, i) => (
                  <li key={c === "gap" ? `gap${i}` : c.id}>
                    {c === "gap" ? (
                      <span className="crumb-gap" title={ancestors.slice(1, -1).map(label).join(" / ")}>…</span>
                    ) : (
                      <button data-context-page={c.id} className="crumb" onClick={() => void selectPage(c.id)}>
                        {label(c)}
                      </button>
                    )}
                    <span className="crumb-sep" aria-hidden="true">/</span>
                  </li>
                ))}
                <li>
                  <span className="crumb-current" aria-current="page">{label(page)}</span>
                </li>
              </ol>
            </nav>
            <div className="topbar-actions">
              <CanvasKindSwitch page={page} />
              <Suspense fallback={null}><LayoutButton /></Suspense>
              {page.locked && (
                <button
                  className="icon-btn on"
                  aria-label="Unlock page"
                  aria-pressed={true}
                  title="Unlock page"
                  disabled={READ_ONLY}
                  onClick={() => void toggleLocked(page)}
                >
                  <LockIcon locked={true} />
                </button>
              )}
              <button
                className={`icon-btn${page.favorite ? " on" : ""}`}
                aria-label={page.favorite ? "Remove from favorites" : "Add to favorites"}
                aria-pressed={page.favorite}
                title={page.favorite ? "Remove from favorites" : "Add to favorites"}
                onClick={() => void toggleFavorite(page)}
              >
                <Icon name="star" filled={page.favorite} />
              </button>
              {page.kind !== "database" && page.kind !== "dashboard" && page.kind !== "canvas" && (
                <>
                  <OutlineButton />
                  <HistoryButton />
                </>
              )}
              {(page.kind === "page" || page.kind === "record" || page.kind === "canvas") && (
                <Suspense fallback={null}>
                  <ShareWithAgentPopover targetKind={page.kind === "canvas" ? "board" : "page"} targetId={page.id} compact />
                </Suspense>
              )}
              <button
                type="button"
                className="icon-btn topbar-more"
                aria-label="Page actions"
                aria-haspopup="menu"
                aria-expanded={!!moreMenu}
                title="Page actions"
                onPointerDown={(e) => {
                  if (moreMenu) e.stopPropagation();
                }}
                onClick={(e) => {
                  if (moreMenu) {
                    setMoreMenu(null);
                    return;
                  }
                  const r = e.currentTarget.getBoundingClientRect();
                  setMoreMenu({ x: r.right, y: r.bottom + 6 });
                }}
              >
                <Icon name="more" />
              </button>
            </div>
            {moreMenu && <ContextMenu x={moreMenu.x} y={moreMenu.y} items={pageOverflowItems} onClose={() => setMoreMenu(null)} />}
          </>
        )
      )}
      {(view !== "page" || !page) && <div className="topbar-actions"><Suspense fallback={null}><LayoutButton /></Suspense></div>}
      {READ_ONLY && <span className="showcase-access" title="Browse pages, search, and explore views. Content is read-only.">Read-only showcase</span>}
      <button type="button" className="topbar-search" onClick={() => usePalette.getState().show()} aria-label={READ_ONLY ? "Search pages" : "Search or create a page"} aria-keyshortcuts={searchShortcut.aria}>
        <Icon name="search" />
        <span>{READ_ONLY ? "Search pages…" : "Search or create a page…"}</span>
        {searchShortcut.label && <kbd className="kbd">{searchShortcut.label}</kbd>}
      </button>
    </div>
  );
}
