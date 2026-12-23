// A dashboard shown inside a page: the picker that chooses or makes one, then the live grid in a frame.

import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import { ContextMenu, type MenuItem } from "../../components/ContextMenu";
import { Icon } from "../../components/Icon";
import { Loading } from "../../components/Loading";
import { SearchField } from "../../components/SearchField";
import { READ_ONLY } from "../../lib/access";
import { ipc, toAppError } from "../../lib/ipc";
import { useLiveData } from "../../lib/liveData";
import { useWorkspace } from "../../stores/workspace";
import { hostPageOf, settleSidebar } from "../database/create/inline";
import "../editor/embeds.css";
import { docHas, useSidebarCare, type Placement } from "../editor/useSidebarCare";
import { PageGlyph } from "../pages/PageGlyph";
import { usePeek } from "../peek/store";
import { ShownInContext } from "./context";
import { DashboardView } from "./DashboardView";
import "./embed.css";
import { listDashboards, matching, type DashboardChoice } from "./list";
import { openFrom } from "./openFrom";
import { nesting } from "./nesting";

const DEFAULT_HEIGHT = 480;
const MIN_HEIGHT = 240;
const MAX_HEIGHT = 1000;
const STEP = 40;
const SEARCH_FROM = 6;

const clampHeight = (h: number) => Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(h)));

const showsDashboard = (doc: Parameters<typeof docHas>[0], pageId: string) => docHas(doc, (n) => n.type.name === "dashboard" && n.attrs.pageId === pageId);

/** Makes a dashboard in this page, or chooses one that already exists. */
function Picker({ editor, shownIn, onPick, onCancel }: { editor: Editor; shownIn: readonly string[]; onPick: (pageId: string) => void; onCancel?: () => void }) {
  const [list, setList] = useState<DashboardChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const workspaceId = useWorkspace((s) => s.workspace?.id);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  useEffect(() => {
    if (!workspaceId) return;
    listDashboards(workspaceId)
      .then((found) => alive.current && setList(found))
      .catch((e) => alive.current && setError(`Your dashboards could not be listed. ${toAppError(e).message}`));
  }, [workspaceId]);

  const create = async () => {
    const host = hostPageOf(editor);
    if (busy || !workspaceId || !host) return;
    setBusy(true);
    setError(null);
    try {
      const made = await ipc.dashboardCreate(workspaceId, host, title.trim() || undefined);
      await ipc.dashboardSetPlacement(made.page.id, host);
      if (alive.current) onPick(made.page.id);
      // The block went away while the dashboard was being made: show it in the sidebar instead of losing it.
      else await ipc.dashboardSetPlacement(made.page.id, null).then(() => useWorkspace.getState().reloadTree());
    } catch (e) {
      if (!alive.current) return;
      setError(toAppError(e).message);
      setBusy(false);
    }
  };
  const shown = matching(list ?? [], query).filter((d) => !shownIn.includes(d.id));

  return (
    <div
      className="dbv-picker"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onCancel?.();
      }}
    >
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <section className="dbv-make" aria-label="New dashboard">
        <form
          className="dbv-picker-head"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <input autoFocus value={title} maxLength={200} placeholder="Name the new dashboard" aria-label="Name of the new dashboard" onChange={(e) => setTitle(e.target.value)} />
          <button type="submit" className="btn primary" disabled={busy}>
            New dashboard
          </button>
          {onCancel && (
            <button type="button" className="btn ghost" onClick={onCancel}>
              Cancel
            </button>
          )}
        </form>
      </section>
      {list && list.length > 0 && (
        <section className="dbv-link" aria-label="Existing dashboards">
          <h4>Or show one you have</h4>
          {list.length >= SEARCH_FROM && <SearchField value={query} placeholder="Search dashboards…" aria-label="Search dashboards" onChange={(e) => setQuery(e.target.value)} />}
          <ul className="dbv-picker-list">
            {shown.map((d) => (
              <li key={d.id}>
                <button type="button" className="dbv-pick" onClick={() => onPick(d.id)}>
                  <PageGlyph page={{ kind: "dashboard", icon: d.icon }} />
                  <span>{d.title || "Untitled"}</span>
                </button>
              </li>
            ))}
            {shown.length === 0 && <li className="dbv-none">No other dashboard matches.</li>}
          </ul>
        </section>
      )}
    </div>
  );
}

export function DashboardBlock({ editor, pageId, height: saved, onPick, onHeight, onRemove }: { editor: Editor; pageId: string | null; height: number | null; onPick: (pageId: string) => void; onHeight: (height: number) => void; onRemove: () => void }) {
  const editable = editor.isEditable;
  const host = hostPageOf(editor);
  const outer = useContext(ShownInContext);
  const { chain, blocked } = nesting(outer, host, pageId);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the chain by value, so the views inside keep theirs
  const inner = useMemo(() => (pageId ? [...chain, pageId] : chain), [chain.join(), pageId]);
  const [changing, setChanging] = useState(false);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [height, setHeight] = useState(saved ?? DEFAULT_HEIGHT);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const dragging = useRef(false);
  const live = useLiveData();

  useEffect(() => {
    if (!dragging.current) setHeight(saved ?? DEFAULT_HEIGHT);
  }, [saved]);

  useEffect(() => {
    if (!pageId) return;
    let alive = true;
    ipc
      .dashboardPlacement(pageId)
      .then((next) => {
        if (!alive) return;
        setPlacement(next);
        setFailed(null);
      })
      .catch((e) => alive && setFailed(toAppError(e).message));
    return () => {
      alive = false;
    };
  }, [pageId, live, attempt]);
  const known = placement?.page.id === pageId ? placement : null;
  useSidebarCare({ editor, pageId, state: known, shows: showsDashboard, read: ipc.dashboardPlacement });

  if (!pageId || changing) {
    if (!editable) return <p className="dbv-none">No dashboard chosen.</p>;
    return (
      <Picker
        editor={editor}
        shownIn={chain}
        onPick={(next) => {
          onPick(next);
          setChanging(false);
        }}
        onCancel={pageId ? () => setChanging(false) : undefined}
      />
    );
  }

  const title = known?.page.title || "Untitled";
  const trashed = !!known?.page.deletedAt;
  const place = async (to: string | null) => {
    try {
      // The page must be saved with this block in it before the sidebar can leave the dashboard out.
      await settleSidebar();
      setPlacement(await ipc.dashboardSetPlacement(pageId, to));
      await useWorkspace.getState().reloadTree();
      useWorkspace.getState().notify(to ? "Kept in this page. The sidebar no longer lists it." : "Shown in the sidebar.");
    } catch (e) {
      useWorkspace.getState().setError(toAppError(e).message);
    }
  };
  const items: MenuItem[] = [
    { label: "Open", onSelect: () => void useWorkspace.getState().openPage(pageId) },
    { label: "Open beside", onSelect: () => usePeek.getState().show(pageId) },
    ...(editable && !READ_ONLY
      ? [
          { label: "Choose another…", onSelect: () => setChanging(true) },
          known?.inline ? { label: "Keep in sidebar", onSelect: () => void place(null) } : { label: "Hide from sidebar", onSelect: () => void place(host) },
          { label: "Remove from page", separated: true, onSelect: onRemove },
        ]
      : []),
  ];

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    dragging.current = true;
    const startY = e.clientY;
    const startH = height;
    let latest = startH;
    const move = (ev: PointerEvent) => {
      latest = clampHeight(startH + ev.clientY - startY);
      setHeight(latest);
    };
    const stop = () => {
      dragging.current = false;
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", stop);
      el.removeEventListener("pointercancel", stop);
      onHeight(latest);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", stop);
    el.addEventListener("pointercancel", stop);
  };

  const notice = failed ? (
    <p className="dbd-note" role="alert">
      This dashboard can't be shown. {failed}
      <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>
        Try again
      </button>
      {editable && (
        <button type="button" className="btn" onClick={() => setChanging(true)}>
          Choose another
        </button>
      )}
    </p>
  ) : trashed ? (
    <p className="dbd-note" role="status">
      “{title}” is in the trash.
      <button
        type="button"
        className="btn"
        onClick={() =>
          void ipc
            .pageRestore(pageId)
            .then(() => useWorkspace.getState().reloadTree())
            .catch((e) => useWorkspace.getState().setError(toAppError(e).message))
        }
      >
        Restore it
      </button>
    </p>
  ) : blocked ? (
    <p className="dbd-note">
      A dashboard shown this far inside other pages opens on its own.
      <button type="button" className="link" onClick={(e) => openFrom(pageId, e)}>
        Open {title}
      </button>
    </p>
  ) : null;

  return (
    <>
      <div
        className="dbv-head"
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
      >
        {known ? <PageGlyph page={known.page} /> : <Icon name="dashboard" />}
        <button type="button" className="dbv-title" title="Open this dashboard" onClick={(e) => openFrom(pageId, e)}>
          {known ? title : failed ? "Dashboard" : "Loading…"}
        </button>
        <span className="dbv-spacer" />
        <button type="button" className="icon-btn" aria-label={`Open ${title} as a page`} title="Open as page" onClick={() => void useWorkspace.getState().openPage(pageId)}>
          <Icon name="open" />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-haspopup="menu"
          aria-label={`Options for ${title}`}
          title="Options"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.left, y: r.bottom + 2 });
          }}
        >
          <Icon name="more" />
        </button>
      </div>
      {notice ?? (
        <>
          <div className="dbd-body" style={{ height }}>
            {known ? (
              <ShownInContext.Provider value={inner}>
                <DashboardView key={pageId} pageId={pageId} embedded />
              </ShownInContext.Provider>
            ) : (
              <p className="dbd-note" aria-busy="true">
                <Loading />
              </p>
            )}
          </div>
          {editable && (
            <div
              className="dbv-resize"
              role="separator"
              tabIndex={0}
              aria-orientation="horizontal"
              aria-label="Height of the dashboard block"
              aria-valuenow={height}
              aria-valuemin={MIN_HEIGHT}
              aria-valuemax={MAX_HEIGHT}
              title="Drag to resize"
              onPointerDown={startResize}
              onKeyDown={(e) => {
                const by = e.key === "ArrowDown" ? STEP : e.key === "ArrowUp" ? -STEP : 0;
                if (!by) return;
                e.preventDefault();
                onHeight(clampHeight(height + by));
              }}
            />
          )}
        </>
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} />}
    </>
  );
}
