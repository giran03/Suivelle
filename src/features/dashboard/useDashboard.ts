import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ipc, toAppError } from "../../lib/ipc";
import { useLiveData } from "../../lib/liveData";
import type { DatabaseDetail, DatabaseRef, Widget } from "../../types";
import { mergeDetail, readDatabase } from "../database/databaseSync";
import { acquire } from "./store";

/** The open copy of a dashboard, shared with every other place that shows it. */
export function useDashboard(pageId: string) {
  const [held, setHeld] = useState(() => ({ pageId, ...acquire(pageId) }));
  const live = useLiveData();
  useEffect(() => {
    // Taken again here because a strict-mode or re-shown mount runs this after its own cleanup.
    const mine = { pageId, ...acquire(pageId) };
    setHeld((h) => {
      h.release();
      return mine;
    });
    return mine.release;
  }, [pageId]);
  // Locking, restoring a version, agents and imports all change data; only a new revision redraws anything.
  const { store } = held;
  useEffect(() => void store.load(), [store, live]);
  const state = useSyncExternalStore(store.subscribe, store.snapshot);
  return { store, ...state };
}

/** Where a widget's database stands. */
export type SourceState = { state: "ready" | "loading" | "gone" } | { state: "failed"; error: string } | { state: "trashed"; pageId: string; title: string };

/** Every database a set of widgets reads. */
export const databaseIdsOf = (widgets: Widget[]): string[] => widgets.flatMap((w) => [...(w.databaseId ? [w.databaseId] : []), ...(w.sources ?? []).map((s) => s.databaseId)]);

const LOADING: SourceState = { state: "loading" };
const READY: SourceState = { state: "ready" };

/** The databases a dashboard's widgets use: their names, properties and views, kept current as they change. */
export function useDashboardDatabases(workspaceId: string | undefined, databaseIds: string[]) {
  const [refs, setRefs] = useState<DatabaseRef[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, DatabaseDetail>>({});
  const [states, setStates] = useState<Record<string, SourceState>>({});
  const [attempt, setAttempt] = useState(0);
  const key = [...new Set(databaseIds)].sort().join(",");
  const live = useLiveData();
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: live and attempt ask for a fresh list
  useEffect(() => {
    if (!workspaceId) return;
    let alive = true;
    ipc
      .databaseList(workspaceId)
      .then((list) => {
        if (!alive) return;
        setRefs(list);
        setListError(null);
      })
      // The list already on screen stays: not being able to read it does not mean the databases are gone.
      .catch((e) => alive && setListError(toAppError(e).message));
    return () => {
      alive = false;
    };
  }, [workspaceId, live, attempt]);

  const mark = useCallback((id: string, state: SourceState) => setStates((s) => (JSON.stringify(s[id]) === JSON.stringify(state) ? s : { ...s, [id]: state })), []);
  const put = useCallback(
    (id: string, d: DatabaseDetail) => {
      setDetails((s) => {
        const next = s[id] ? mergeDetail(s[id], d) : d;
        return next === s[id] ? s : { ...s, [id]: next };
      });
      mark(id, READY);
    },
    [mark],
  );

  useEffect(() => {
    if (!refs) return;
    let alive = true;
    const missing: string[] = [];
    for (const id of key ? key.split(",") : []) {
      const ref = refs.find((r) => r.id === id);
      if (!ref) {
        missing.push(id);
        continue;
      }
      readDatabase(ref.pageId)
        .then((d) => alive && put(id, d))
        .catch((e) => alive && mark(id, { state: "failed", error: toAppError(e).message }));
    }
    if (missing.length)
      ipc
        .databaseWhereabouts(missing)
        .then((found) => {
          if (!alive) return;
          for (const id of missing) {
            const f = found.find((x) => x.id === id);
            mark(id, f?.deleted ? { state: "trashed", pageId: f.pageId, title: f.title } : { state: "gone" });
          }
        })
        .catch((e) => {
          if (alive) for (const id of missing) mark(id, { state: "failed", error: toAppError(e).message });
        });
    return () => {
      alive = false;
    };
  }, [refs, key, put, mark]);

  /** Fetches a database that is not part of the layout yet (the add-widget flow). */
  const fetchDetail = useCallback(
    async (ref: DatabaseRef) => {
      const d = await ipc.databaseGet(ref.pageId);
      put(ref.id, d);
      return d;
    },
    [put],
  );

  const failed = useMemo<SourceState | null>(() => (listError && !refs ? { state: "failed", error: listError } : null), [listError, refs]);
  const sourceOf = (id: string | null | undefined): SourceState => (id && (failed ?? states[id])) || LOADING;

  return { refs, details, sourceOf, fetchDetail, retry };
}
