import "../../lib/legacy";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { registerFlusher } from "../editor/flushRegistry";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import { useLiveData } from "../../lib/liveData";
import { mergeDetail, readDatabase } from "./databaseSync";
import type { DatabaseDetail, DbView, Property, PropertyType, ViewColumn, ViewConfig, ViewType } from "../../types";
import { moveBeside } from "./columnOps";

export interface Column {
  property: Property;
  column: ViewColumn;
}

const activeKey = (databaseId: string) => `suivelle.view.${databaseId}`;

function readActive(databaseId: string): string | null {
  try {
    return localStorage.getItem(activeKey(databaseId));
  } catch {
    return null;
  }
}

const groupingOf = (v: DbView) => JSON.stringify([v.config.group ?? null, v.config.subgroup ?? null]);

/** Adds a view once: the live refresh may have brought it already. */
const withView = (d: DatabaseDetail | null, view: DbView) => (!d || d.views.some((v) => v.id === view.id) ? d : { ...d, views: [...d.views, view] });

/**
 * Loads a database and owns its schema and saved views. View edits apply immediately and are saved
 * (filters debounced); the server's normalized config replaces the local one when it comes back.
 * An embedded copy shows the view its host asks for and leaves the full page's remembered tab alone.
 */
export function useDatabase(pageId: string, forcedViewId?: string | null, embedded = false) {
  const [detail, setDetail] = useState<DatabaseDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  /** Bumped whenever the set of rows may have changed (filter, sort, grouping, schema). */
  const [queryVersion, setQueryVersion] = useState(0);
  const pendingSave = useRef<(() => Promise<void>) | null>(null);
  const saveChain = useRef<Promise<boolean>>(Promise.resolve(true));
  const saveVersion = useRef(0);
  const saving = useRef(0);
  const saveTimer = useRef<number | undefined>(undefined);
  const setGlobalError = useWorkspace((s) => s.setError);
  const forced = useRef(forcedViewId);
  forced.current = forcedViewId;

  const fail = useCallback((e: unknown) => setGlobalError(toAppError(e).message), [setGlobalError]);

  const flushView = useCallback(() => {
    window.clearTimeout(saveTimer.current);
    const job = pendingSave.current;
    if (!job) return saveChain.current;
    pendingSave.current = null;
    saving.current++;
    saveChain.current = saveChain.current.then(async () => {
      try { await job(); return true; }
      catch (e) { if (!pendingSave.current) pendingSave.current = job; fail(e); return false; }
      finally { saving.current--; }
    });
    return saveChain.current;
  }, [fail]);
  useEffect(() => {
    const unregister = registerFlusher(async () => { if (!await flushView() || pendingSave.current) throw new Error("Save the database view before switching workspaces. Try again to retry the save."); });
    return () => { unregister(); void flushView(); };
  }, [flushView]);

  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    setError(null);
    ipc
      .databaseGet(pageId)
      .then((d) => {
        if (cancelled) return;
        setDetail(d);
        const remembered = readActive(d.database.id);
        const wanted = embedded ? forced.current : remembered;
        setActiveId(wanted && d.views.some((v) => v.id === wanted) ? wanted : (d.views[0]?.id ?? null));
      })
      .catch((e) => !cancelled && setError(toAppError(e).message));
    return () => {
      cancelled = true;
    };
  }, [pageId, embedded]);

  // The host (a page block or a dashboard) chose another view of the same database: nothing to load again.
  useEffect(() => {
    if (forcedViewId) setActiveId(forcedViewId);
  }, [forcedViewId]);

  // Something changed this database's properties, views or name elsewhere: take the server's version, unless
  // this pane has a view edit that is not saved yet (saving it brings the next refresh).
  const live = useLiveData();
  const seenLive = useRef(live);
  const shownDetail = useRef(detail);
  shownDetail.current = detail;
  const ready = detail !== null;
  useEffect(() => {
    if (seenLive.current === live || !ready) return;
    let cancelled = false;
    const startedAt = saveVersion.current;
    const wasSaving = saving.current > 0;
    readDatabase(pageId).then((d) => {
      if (cancelled) return;
      seenLive.current = live;
      if (pendingSave.current || saving.current || wasSaving || startedAt !== saveVersion.current) return;
      const before = shownDetail.current;
      if (!before) return;
      const next = mergeDetail(before, d);
      if (next === before) return;
      setDetail(next);
      // Rows held under the old groups do not fit new ones, so a grouping changed elsewhere starts over.
      if (next.views.some((v) => { const old = before.views.find((x) => x.id === v.id); return !!old && groupingOf(old) !== groupingOf(v); })) setQueryVersion((v) => v + 1);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [live, pageId, ready]);

  const views = detail?.views;
  const view: DbView | undefined = useMemo(() => views?.find((v) => v.id === activeId) ?? views?.[0], [views, activeId]);
  const properties = detail?.properties;
  const config = view?.config;
  const viewId = view?.id;
  const byId = useMemo(() => new Map((properties ?? []).map((p) => [p.id, p])), [properties]);

  /** Columns in view order, each with its property, hidden ones included. */
  const allColumns = useMemo<Column[]>(
    () =>
      (config?.columns ?? []).flatMap((column) => {
        const property = byId.get(column.propertyId);
        return property ? [{ property, column }] : [];
      }),
    [config, byId],
  );
  const columns = useMemo(() => allColumns.filter((c) => !c.column.hidden), [allColumns]);

  const replaceView = useCallback((saved: DbView) => setDetail((d) => (d ? { ...d, views: d.views.map((v) => (v.id === saved.id ? saved : v)) } : d)), []);

  const setActiveView = useCallback(
    (id: string) => {
      setActiveId(id);
      if (detail && !embedded) {
        try {
          localStorage.setItem(activeKey(detail.database.id), id);
        } catch {
          // remembering the tab is a convenience only
        }
      }
    },
    [detail, embedded],
  );

  const saveView = useCallback(
    (next: ViewConfig, rowsChanged: boolean, debounce = 0) => {
      if (!viewId) return;
      setDetail((d) => (d ? { ...d, views: d.views.map((v) => (v.id === viewId ? { ...v, config: next } : v)) } : d));
      window.clearTimeout(saveTimer.current);
      const version = ++saveVersion.current;
      pendingSave.current = async () => {
        const saved = await ipc.viewUpdate(viewId, next);
        if (version === saveVersion.current) replaceView(saved);
        if (rowsChanged) setQueryVersion((v) => v + 1);
      };
      if (debounce) saveTimer.current = window.setTimeout(() => void flushView(), debounce);
      else void flushView();
    },
    [viewId, flushView, replaceView],
  );

  const updateView = useCallback(
    (patch: Partial<ViewConfig>, opts: { rows?: boolean; debounce?: number } = {}) => {
      if (!config) return;
      saveView({ ...config, ...patch }, opts.rows ?? false, opts.debounce ?? 0);
    },
    [config, saveView],
  );

  const patchColumn = useCallback(
    (propertyId: string, patch: Partial<ViewColumn>) => {
      if (!config) return;
      updateView({ columns: config.columns.map((c) => (c.propertyId === propertyId ? { ...c, ...patch } : c)) });
    },
    [config, updateView],
  );

  /** Swaps a column with its visible neighbour. */
  const moveColumn = useCallback(
    (propertyId: string, dir: -1 | 1) => {
      if (!config) return;
      const cols = [...config.columns];
      const i = cols.findIndex((c) => c.propertyId === propertyId);
      let j = i + dir;
      while (j >= 0 && j < cols.length && cols[j].hidden) j += dir;
      if (i < 0 || j < 0 || j >= cols.length) return;
      [cols[i], cols[j]] = [cols[j], cols[i]];
      updateView({ columns: cols });
    },
    [config, updateView],
  );

  const createView = useCallback(
    async (type: ViewType, name?: string): Promise<DbView | undefined> => {
      if (!detail) return;
      try {
        const created = await ipc.viewCreate(detail.database.id, type, name);
        setDetail((d) => withView(d, created));
        setActiveView(created.id);
        return created;
      } catch (e) {
        fail(e);
      }
    },
    [detail, fail, setActiveView],
  );

  const renameView = useCallback(
    async (id: string, name: string) => {
      const target = views?.find((v) => v.id === id);
      if (!target || !name.trim()) return;
      try {
        replaceView(await ipc.viewUpdate(id, target.config, name));
      } catch (e) {
        fail(e);
      }
    },
    [views, fail, replaceView],
  );

  const duplicateView = useCallback(
    async (id: string): Promise<DbView | undefined> => {
      try {
        const copy = await ipc.viewDuplicate(id);
        setDetail((d) => withView(d, copy));
        setActiveView(copy.id);
        return copy;
      } catch (e) {
        fail(e);
      }
    },
    [fail, setActiveView],
  );

  const deleteView = useCallback(
    async (id: string) => {
      if (!detail) return;
      try {
        await ipc.viewDelete(id);
        const remaining = detail.views.filter((v) => v.id !== id);
        setDetail((d) => (d ? { ...d, views: d.views.filter((v) => v.id !== id) } : d));
        if (activeId === id) setActiveView(remaining[0].id);
      } catch (e) {
        fail(e);
      }
    },
    [detail, activeId, fail, setActiveView],
  );

  const addProperty = useCallback(
    async (name: string, type: PropertyType, config?: unknown) => {
      if (!detail) return null;
      try {
        const prop = await ipc.propertyCreate({ databaseId: detail.database.id, name, type, config });
        // Other views learn about the new column too; refetch so every tab agrees with the server.
        setDetail(await ipc.databaseGet(pageId));
        // Calculated values are computed when rows load, so existing rows need another look.
        if (type === "formula" || type === "rollup") setQueryVersion((v) => v + 1);
        return prop;
      } catch (e) {
        fail(e);
        return null;
      }
    },
    [detail, pageId, fail],
  );

  const updateProperty = useCallback(
    async (id: string, patch: { name?: string; config?: unknown }) => {
      try {
        const prop = await ipc.propertyUpdate({ id, ...patch });
        setDetail((d) => (d ? { ...d, properties: d.properties.map((p) => (p.id === id ? prop : p)) } : d));
        // A rename rewrites formulas that use the name, and a formula or rollup edit changes values:
        // take the server's version of the schema and reload the rows.
        if (patch.name !== undefined || prop.type === "formula" || prop.type === "rollup") {
          setDetail(await ipc.databaseGet(pageId));
          setQueryVersion((v) => v + 1);
        }
        return prop;
      } catch (e) {
        fail(e);
        return null;
      }
    },
    [fail, pageId],
  );

  const deleteProperty = useCallback(
    async (id: string) => {
      try {
        await ipc.propertyDelete(id);
        setDetail(await ipc.databaseGet(pageId));
        setQueryVersion((v) => v + 1);
      } catch (e) {
        fail(e);
      }
    },
    [pageId, fail],
  );

  /** Adds a text property right beside another in this view (the other views get it at the end). */
  const insertProperty = useCallback(
    async (besideId: string, side: "left" | "right") => {
      if (!detail || !viewId) return null;
      try {
        const taken = new Set(detail.properties.map((p) => p.name.toLowerCase()));
        let name = "New property";
        for (let n = 2; taken.has(name.toLowerCase()); n++) name = `New property ${n}`;
        const prop = await ipc.propertyCreate({ databaseId: detail.database.id, name, type: "text" });
        const fresh = await ipc.databaseGet(pageId);
        const current = fresh.views.find((v) => v.id === viewId);
        if (current) {
          const saved = await ipc.viewUpdate(viewId, { ...current.config, columns: moveBeside(current.config.columns, prop.id, besideId, side) });
          setDetail({ ...fresh, views: fresh.views.map((v) => (v.id === saved.id ? saved : v)) });
        } else setDetail(fresh);
        return prop;
      } catch (e) {
        fail(e);
        return null;
      }
    },
    [detail, viewId, pageId, fail],
  );

  /** Copies a property with its settings and values; it appears at the end of every view. */
  const duplicateProperty = useCallback(
    async (id: string) => {
      try {
        const prop = await ipc.propertyDuplicate(id);
        setDetail(await ipc.databaseGet(pageId));
        setQueryVersion((v) => v + 1);
        return prop;
      } catch (e) {
        fail(e);
        return null;
      }
    },
    [pageId, fail],
  );

  return {
    insertProperty,
    duplicateProperty,
    detail,
    error,
    queryVersion,
    /** Reloads the records a view shows (after one was added elsewhere). */
    refreshRows: () => setQueryVersion((v) => v + 1),
    /** Resolves once pending view edits have been saved. */
    flushView,
    byId,
    views,
    view,
    columns,
    allColumns,
    updateView,
    patchColumn,
    moveColumn,
    setActiveView,
    createView,
    renameView,
    duplicateView,
    deleteView,
    addProperty,
    updateProperty,
    deleteProperty,
  };
}
