import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./dashboard.css";
import { ContextMenu, type MenuItem } from "../../components/ContextMenu";
import { Icon } from "../../components/Icon";
import { Loading } from "../../components/Loading";
import { anchorOf, type Anchor } from "../../components/Popover";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import type { SharedFilter, Widget } from "../../types";
import { useHistoryPanel } from "../history/store";
import { usePeek } from "../peek/store";
import { AddWidget, newId, widgetsForCalendar, widgetsForDatabase } from "./AddWidget";
import { useAddToDashboard } from "./addToDashboardStore";
import { DashboardContext, type DashboardInfo } from "./context";
import { DashboardSettings } from "./DashboardSettings";
import { saveDashboardTemplate } from "./dashboardTemplates";
import { usePageDrop } from "./dropOnDashboard";
import { FiltersBar } from "./FiltersBar";
import { besideSlot, boxOf, collapse, columnsFor, groupsOf, reading, reflow, rowsOf, settle, slotFor, tidy } from "./layout";
import { openFrom } from "./openFrom";
import { bindAll, filterFor } from "./sharedFilters";
import { useRecordsPanel } from "./recordsStore";
import { acquire, type UpdateOptions } from "./store";
import { databaseIdsOf, useDashboard, useDashboardDatabases } from "./useDashboard";
import { useGridEditing } from "./useGridEditing";
import { useToday } from "./useToday";
import { openSectionOf, rememberScroll, scrollOf, useCollapsed } from "./viewMemory";
import { type FrameActions, WidgetFrame } from "./WidgetFrame";
import { WidgetSettings } from "./WidgetSettings";
import { titleOf } from "./widgetTitle";

/** Row height and gap, in pixels. */
const ROOMY = { row: 64, gap: 12 };
const COMPACT = { row: 52, gap: 8 };
/** Under this width the settings lie over the grid: beside it, they would leave too little for twelve columns. */
const OVERLAY_BELOW = 1250;
const NO_WIDGETS: Widget[] = [];
const NO_FILTERS: SharedFilter[] = [];

/** The element and its width, tracked from the moment it mounts. */
function useWidth<T extends HTMLElement>() {
  const [el, setEl] = useState<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!el) return void setWidth(0);
    const read = () => setWidth(Math.round(el.clientWidth));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, width, el] as const;
}

const at = (p: { x: number; y: number }): Anchor => ({ left: p.x, right: p.x, top: p.y, bottom: p.y });
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** A dashboard: a page that is a grid of live widgets, with filters shared by all of them. */
export function DashboardView({ pageId, embedded = false }: { pageId: string; embedded?: boolean }) {
  const { store, layout, locked, error, unreadable, saveError, temporary, canUndo, canRedo } = useDashboard(pageId);
  const workspace = useWorkspace((s) => s.workspace);
  const widgets = layout?.widgets ?? NO_WIDGETS;
  const filters = temporary ?? layout?.filters ?? NO_FILTERS;
  const { refs, details, sourceOf, fetchDetail, retry } = useDashboardDatabases(workspace?.id, databaseIdsOf(widgets));
  const [menu, setMenu] = useState<{ x: number; y: number; id?: string } | null>(null);
  const [arranging, setArranging] = useState(false);
  const [adding, setAdding] = useState<Anchor | null>(null);
  const [settingsId, setSettingsId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [pageSettings, setPageSettings] = useState<Anchor | null>(null);
  const [dropMenu, setDropMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [gridRef, width, gridEl] = useWidth<HTMLDivElement>();
  const [rootRef, rootWidth, rootEl] = useWidth<HTMLDivElement>();
  const [collapsedIds, toggleSection] = useCollapsed(pageId);
  const { row, gap } = layout?.density === "compact" ? COMPACT : ROOMY;

  const setWidgets = (next: Widget[], options: UpdateOptions = { immediate: true }) => layout && store.update({ ...layout, widgets: next }, options);
  const grid = useGridEditing({ grid: gridEl, widgets, width, rowHeight: row, gap, commit: setWidgets, announce: setSaid });
  // "This week" and "Today" in a filter move on at midnight.
  useToday();
  const usedDatabases = useMemo(() => Object.values(details), [details]);
  const columns = columnsFor(width);
  const editing = arranging && !locked;
  /** Moving things needs the full grid; a narrower one is worked out from it. */
  const movable = editing && columns === 12;

  useEffect(() => {
    if (!fresh) return;
    const t = window.setTimeout(() => setFresh(null), 1800);
    return () => window.clearTimeout(t);
  }, [fresh]);

  // Coming back to a dashboard returns to where it was left, once its grid is tall enough to scroll there.
  const ready = !!layout && (width > 0 || widgets.length === 0);
  useEffect(() => {
    if (!rootEl || !ready || embedded) return;
    rootEl.scrollTop = scrollOf(pageId);
    const keep = () => rememberScroll(pageId, rootEl.scrollTop);
    rootEl.addEventListener("scroll", keep, { passive: true });
    return () => rootEl.removeEventListener("scroll", keep);
  }, [rootEl, ready, pageId, embedded]);

  // A backlink or search result names the widget it came from.
  const target = useWorkspace((s) => (s.focusTarget?.pageId === pageId ? s.focusTarget.blockId : null));
  useEffect(() => {
    if (!target || !ready || !rootEl || embedded) return;
    openSectionOf(pageId, widgets, target);
    const frame = requestAnimationFrame(() => {
      useWorkspace.setState({ focusTarget: null });
      const el = rootEl.querySelector(`[data-widget="${CSS.escape(target)}"]`);
      if (!el) return;
      el.scrollIntoView({ block: "center" });
      setFresh(target);
    });
    return () => cancelAnimationFrame(frame);
  }, [target, ready, rootEl, embedded, pageId, widgets]);

  const nameOf = (w: Widget) => titleOf(w, details[w.databaseId ?? ""], refs?.find((r) => r.id === w.databaseId));
  const patch = (id: string, p: Partial<Widget>) => {
    const { layout: now } = store.state;
    if (now) store.update({ ...now, widgets: now.widgets.map((w) => (w.id === id ? { ...w, ...p } : w)) }, { burst: `${id}:${Object.keys(p).join()}` });
  };
  const add = (w: Omit<Widget, "x" | "y">) => {
    const slot = w.type === "section" ? { x: 0, y: rowsOf(widgets) } : slotFor(widgets, w.w, w.h);
    const next = settle([...widgets, { ...w, x: slot.x, y: slot.y }]);
    if (!setWidgets(next)) return;
    openSectionOf(pageId, next, w.id);
    setFresh(w.id);
  };
  const duplicate = (w: Widget) => {
    const copy = { ...w, id: newId(), ...besideSlot(widgets, w) };
    if (setWidgets(settle([...widgets, copy]))) setFresh(copy.id);
  };
  const remove = (w: Widget) => {
    const name = nameOf(w);
    if (settingsId === w.id) setSettingsId(null);
    setWidgets(settle(widgets.filter((x) => x.id !== w.id)));
    useWorkspace.getState().notify(`Removed ${name ? `“${name}”` : "the widget"}.`, () => {
      // The dashboard may have been left and opened again since.
      const again = acquire(pageId);
      void again.store.load().then(() => again.store.restore(w)).finally(again.release);
    });
    // The focus was in the widget. Keep it in the dashboard, where Ctrl+Z is heard.
    requestAnimationFrame(() => document.activeElement === document.body && rootEl?.focus({ preventScroll: true }));
  };

  // A page let go over the dashboard: choose what it becomes here.
  const dropped = usePageDrop((s) => (s.drop?.dashboardId === pageId ? s.drop : null));
  const addLatest = useRef(add);
  addLatest.current = add;
  useEffect(() => {
    if (!dropped || !workspace) return;
    usePageDrop.getState().clear();
    void (async () => {
      const calendars = (await ipc.calendarSnapshot(workspace.id, "2000-01-01", "2000-01-02")).collections.map((p) => p.id);
      const items: MenuItem[] = [];
      for (const id of dropped.pageIds.slice(0, 5)) {
        const page = await ipc.pageGet(id);
        const offers = page.kind === "database" ? widgetsForDatabase(await ipc.databaseGet(id)) : calendars.includes(id) ? widgetsForCalendar(page) : [];
        const plain = page.kind === "page" || page.kind === "record";
        if (plain) offers.push({ label: "Page", icon: "page", make: () => ({ id: newId(), type: "page", pageId: id, w: 6, h: 6 }) });
        if (plain || !offers.length) offers.push({ label: "Link", icon: "link", make: () => ({ id: newId(), type: "links", linksMode: "chosen", pageIds: [id], w: 3, h: 2 }) });
        const own = offers.map((o): MenuItem => ({ label: o.label, onSelect: () => addLatest.current(o.make()) }));
        items.push(...(dropped.pageIds.length > 1 ? [{ label: page.title || "Untitled", onSelect: () => {}, children: own }] : own));
      }
      setDropMenu({ x: dropped.x, y: dropped.y, items });
    })().catch((e) => useWorkspace.getState().setError(toAppError(e).message));
  }, [dropped, workspace]);

  // Frames and bodies get one stable object, so a drag redraws positions and nothing inside.
  const latest = useRef({ widgets, remove, patch });
  latest.current = { widgets, remove, patch };
  const actions = useMemo<FrameActions>(() => {
    const withWidget = (id: string, run: (w: Widget) => void) => {
      const w = latest.current.widgets.find((x) => x.id === id);
      if (w) run(w);
    };
    return {
      menu: (id, p) => setMenu({ ...p, id }),
      settings: setSettingsId,
      remove: (id) => withWidget(id, latest.current.remove),
      retry,
      startRenaming: setRenaming,
      rename: (id, title) => withWidget(id, (w) => (w.title ?? "") !== title && latest.current.patch(id, { title: title || null })),
      doneRenaming: () => setRenaming(null),
      toggle: toggleSection,
    };
  }, [retry, toggleSection]);
  const patchStable = useCallback((id: string, p: Partial<Widget>) => latest.current.patch(id, p), []);
  const applyFilter = useCallback((f: SharedFilter) => store.setTemporary([...(store.state.temporary ?? store.state.layout?.filters ?? []).filter((x) => x.propertyName !== f.propertyName), f]), [store]);
  // A list of records can outlive its dashboard; filtering one that is gone would do nothing.
  useEffect(
    () => () => {
      const { request } = useRecordsPanel.getState();
      if (request?.applyFilter === applyFilter) useRecordsPanel.setState({ request: { ...request, applyFilter: undefined } });
    },
    [applyFilter],
  );
  const info = useMemo<DashboardInfo>(
    () => ({ pageId, filters, editable: !locked, refs, details, patch: patchStable, filterFor: applyFilter }),
    [pageId, filters, locked, refs, details, patchStable, applyFilter],
  );

  if (error) {
    return (
      <div className="dash">
        <p className="error-text" role="alert">
          This dashboard could not be loaded. {error}{" "}
          <button type="button" className="link" onClick={() => void store.load()}>
            Try again
          </button>
        </p>
      </div>
    );
  }
  if (!layout) {
    return (
      <div className="dash" aria-busy="true">
        <p className="empty">
          <Loading />
        </p>
      </div>
    );
  }
  if (unreadable) {
    return (
      <div className="dash">
        <div className="view-empty" role="alert">
          <p>This dashboard's layout is damaged and could not be read. Nothing has been replaced.</p>
          <div className="dash-choices">
            <button type="button" className="btn primary" onClick={() => useHistoryPanel.getState().toggle()}>
              Restore an earlier version
            </button>
            {!locked && (
              <button type="button" className="btn" onClick={() => void store.startOver().catch((e) => useWorkspace.getState().setError(toAppError(e).message))}>
                Start over
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const sizeItems = (w: Widget): MenuItem[] => {
    const step = (label: string, dx: number, dy: number): MenuItem => ({ label, keepOpen: true, onSelect: () => grid.step(w.id, dx, dy, true) });
    return [step("Wider", 1, 0), step("Narrower", -1, 0), step("Taller", 0, 1), step("Shorter", 0, -1)];
  };
  const menuItems = (id?: string): MenuItem[] => {
    const w = id ? widgets.find((x) => x.id === id) : undefined;
    const arrange: MenuItem = { label: editing ? "Finish editing layout" : "Edit layout", onSelect: () => setArranging(!editing) };
    if (!w) return locked ? [] : [{ label: "Add widget…", onSelect: () => setAdding(at(menu ?? { x: 0, y: 0 })) }, { ...arrange }, { label: "Tidy up", disabled: !widgets.length, onSelect: () => setWidgets(tidy(widgets)) }];
    const dbRef = refs?.find((r) => r.id === w.databaseId);
    const pageOf = dbRef?.pageId ?? w.calendarId ?? w.pageId;
    const what = dbRef ? "database" : w.calendarId ? "calendar" : "page";
    const open: MenuItem[] = pageOf
      ? [
          { label: `Open the ${what}`, onSelect: () => openFrom(pageOf) },
          { label: `Open the ${what} beside`, onSelect: () => usePeek.getState().show(pageOf) },
        ]
      : [];
    if (locked) return open;
    const known = w.type !== "unsupported";
    return [
      ...(known ? [{ label: "Settings…", onSelect: () => setSettingsId(w.id) }, { label: "Rename", onSelect: () => setRenaming(w.id) }] : []),
      ...open.map((o, i) => ({ ...o, separated: i === 0 })),
      ...(known ? [{ label: "Duplicate", separated: true, onSelect: () => duplicate(w) }, { label: "Copy to another dashboard…", onSelect: () => useAddToDashboard.getState().open({ label: nameOf(w) || "Widget", make: () => ({ ...w, id: newId() }) }) }] : []),
      ...(movable && w.type !== "section" ? [{ label: "Size", onSelect: () => {}, children: sizeItems(w) }] : []),
      arrange,
      { label: "Remove", separated: true, danger: true, onSelect: () => remove(w) },
    ];
  };

  // Every section is open while arranging: a widget cannot be dropped into one that is closed.
  const base = grid.preview ?? widgets;
  const shown = reflow(editing ? base : collapse(base, collapsedIds), columns);
  const landing = grid.dragging ? shown.find((w) => w.id === grid.dragging) : undefined;
  // The page reads in the order it looks, whatever order widgets were added in. A drag keeps the order it began with.
  const order = [...widgets].sort(reading);
  const placed = new Map(shown.map((w) => [w.id, w]));
  const counts = new Map(groupsOf(widgets).map((g) => [g.section?.id, g.items.length]));
  const settingsWidget = settingsId && !locked ? widgets.find((w) => w.id === settingsId) : undefined;
  const overlay = rootWidth > 0 && rootWidth < OVERLAY_BELOW;
  /** Lying over the grid, the settings keep to the side their widget is not on. */
  const settingsPlace = settingsWidget && shown.find((w) => w.id === settingsWidget.id);
  const onLeft = overlay && columns === 12 && !!settingsPlace && settingsPlace.x + settingsPlace.w / 2 > 6;
  const items = menu ? menuItems(menu.id) : [];

  return (
    <DashboardContext.Provider value={info}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: shortcuts and the background menu, both reachable from the toolbar */}
      <div
        ref={rootRef}
        tabIndex={-1}
        data-dashboard={pageId}
        data-editable={!locked}
        className={["dash", embedded && "embedded", layout.density === "compact" && "compact", layout.width && `dash-${layout.width}`].filter(Boolean).join(" ")}
        onKeyDown={(e) => {
          if (!(e.ctrlKey || e.metaKey) || e.altKey || typing(e.target) || e.defaultPrevented) return;
          const key = e.key.toLowerCase();
          const redo = key === "y" || (key === "z" && e.shiftKey);
          if (!redo && key !== "z") return;
          // A table or page inside a widget has its own undo.
          if (e.target instanceof Element && e.target.closest(".dw .db-wrap, .dw-t-page .dw-body")) return;
          e.preventDefault();
          e.stopPropagation();
          if (redo) store.redo();
          else store.undo();
        }}
        onContextMenu={(e) => {
          if (e.defaultPrevented || locked || !(e.target instanceof Element) || !e.target.matches(".dash, .dash-main, .dash-grid, .view-empty")) return;
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
      >
        {menu && items.length > 0 && <ContextMenu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} />}
        {dropMenu && <ContextMenu x={dropMenu.x} y={dropMenu.y} items={dropMenu.items} onClose={() => setDropMenu(null)} />}
        <span className="sr-only" role="status">
          {said}
        </span>
        <div className="dash-toolbar" role="toolbar" aria-label="Dashboard">
          <FiltersBar
            filters={filters}
            databases={usedDatabases}
            widgets={widgets}
            temporary={temporary !== null}
            editable={!locked}
            onChange={(next) => store.setFilters(next)}
            onSave={() => store.keepFilters(bindAll(filters, usedDatabases))}
            onReset={() => store.setTemporary(null)}
            onKeep={(f) => store.keepFilter(f)}
          />
          <span className="dash-spacer" />
          {saveError && (
            <span className="error-text" role="alert">
              Not saved.{" "}
              <button type="button" className="link" title={saveError} onClick={() => void store.flush()}>
                Try again
              </button>
            </span>
          )}
          {editing && (
            <>
              <button type="button" className="icon-btn" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={store.undo}>
                <Icon name="undo" />
              </button>
              <button type="button" className="icon-btn" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={store.redo}>
                <Icon name="redo" />
              </button>
              <button type="button" className="btn" disabled={!widgets.length} title="Close the gaps between widgets" onClick={() => setWidgets(tidy(widgets))}>
                Tidy up
              </button>
              <button type="button" className="btn" aria-haspopup="dialog" onClick={(e) => setAdding(anchorOf(e.currentTarget))}>
                <Icon name="plus" size={14} />
                Add widget
              </button>
            </>
          )}
          {editing && (
            <button type="button" className="icon-btn" aria-label="Dashboard settings" aria-haspopup="dialog" title="Dashboard settings" onClick={(e) => setPageSettings(anchorOf(e.currentTarget))}>
              <Icon name="gear" />
            </button>
          )}
          {!locked && widgets.length > 0 && (
            <button type="button" className={`btn${editing ? " primary" : ""}`} aria-pressed={editing} onClick={() => setArranging((v) => !v)}>
              {editing ? "Done" : "Edit layout"}
            </button>
          )}
        </div>

        <div className="dash-body">
          <div className="dash-main">
            {widgets.length === 0 ? (
              <div className="view-empty">
                <p>{locked ? "This dashboard is empty." : "This dashboard is empty. Add charts, progress, what is due next, or a live view of any database."}</p>
                {!locked && (
                  <button type="button" className="btn primary" onClick={(e) => setAdding(anchorOf(e.currentTarget))}>
                    <Icon name="plus" size={14} />
                    Add a widget
                  </button>
                )}
              </div>
            ) : (
              <div className={`dash-grid${movable ? " editing" : ""}${grid.dragging ? " dragging" : ""}`} ref={gridRef} style={{ height: Math.max(1, rowsOf(shown)) * (row + gap) - gap }}>
                {landing && <div className="dash-landing" aria-hidden="true" style={boxOf(landing, width, row, gap, columns)} />}
                {width > 0 &&
                  order.map((o) => {
                    const w = placed.get(o.id);
                    if (!w) return null;
                    const detail = details[w.databaseId ?? ""];
                    const isSection = w.type === "section";
                    return (
                      <WidgetFrame
                        key={w.id}
                        widget={w}
                        style={grid.floating(w) ?? boxOf(w, width, row, gap, columns)}
                        dbRef={refs?.find((r) => r.id === w.databaseId)}
                        detail={detail}
                        source={sourceOf(w.databaseId)}
                        shared={w.ignoreFilters ? null : filterFor(filters, detail?.properties ?? [], w.databaseId ?? "")}
                        arranging={movable}
                        editable={!locked}
                        selected={settingsWidget?.id === w.id}
                        fresh={fresh === w.id}
                        renaming={renaming === w.id}
                        collapsed={isSection && !editing && collapsedIds.has(w.id)}
                        count={isSection ? counts.get(w.id) : undefined}
                        grid={grid}
                        actions={actions}
                      />
                    );
                  })}
              </div>
            )}
            {widgets.length > 0 && editing && <p className="picker-muted dash-hint">{movable ? "Drag a widget by its header, or drag its edges to resize. Escape cancels a drag." : "Moving and resizing need more room. Widen the window or close the pane beside this one."}</p>}
          </div>
          {settingsWidget && (
            <div className={`dash-side${overlay ? " overlay" : ""}${onLeft ? " left" : ""}`}>
              <WidgetSettings key={settingsWidget.id} widget={settingsWidget} detail={details[settingsWidget.databaseId ?? ""]} refs={refs} details={details} fetchDetail={fetchDetail} filters={filters} onChange={(p) => patch(settingsWidget.id, p)} onRemove={() => remove(settingsWidget)} onClose={() => setSettingsId(null)} />
            </div>
          )}
        </div>

        {pageSettings && (
          <DashboardSettings
            anchor={pageSettings}
            layout={layout}
            onChange={(p) => store.update({ ...layout, ...p }, { immediate: true })}
            onSaveTemplate={() => {
              const { selectedPage } = useWorkspace.getState();
              const title = selectedPage?.id === pageId ? selectedPage.title : "";
              void saveDashboardTemplate(title || "Dashboard", layout);
            }}
            onClose={() => setPageSettings(null)}
          />
        )}
        {adding && <AddWidget anchor={adding} widgets={widgets} refs={refs} details={details} fetchDetail={fetchDetail} onAdd={add} onClose={() => setAdding(null)} />}
      </div>
    </DashboardContext.Provider>
  );
}
