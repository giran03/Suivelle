import { useCallback, useEffect, useRef, useState } from "react";
import { ipc, toAppError } from "../../lib/ipc";
import type { RecordPage, RecordPreview, RecordRange, RecordRow } from "../../types";
import { useExtraFilter, useStable } from "./extraFilter";

/** The most records a calendar or timeline window loads. */
export const WINDOW_LIMIT = 1000;

interface Options {
  databaseId: string;
  viewId: string;
  queryVersion: number;
  /** Fetch only records dated in this window (or, with no bounds, undated records). */
  range?: RecordRange | null;
  pageSize: number;
  /** Keep fetching until every record (up to WINDOW_LIMIT) is loaded. */
  loadAll?: boolean;
  /** Also fetch gallery previews for the records as they arrive. */
  previews?: boolean;
  /** Skip loading entirely (for views that are not configured yet). */
  enabled?: boolean;
}

/** An append-only list of one view's records, fetched page by page. */
export function usePagedRecords({ databaseId, viewId, queryVersion, range, pageSize, loadAll = false, previews = false, enabled = true }: Options) {
  const extraFilter = useStable(useExtraFilter());
  const [rows, setRows] = useState<RecordRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewMap, setPreviewMap] = useState<Record<string, RecordPreview>>({});
  const gen = useRef(0);
  const shown = useRef(0);
  shown.current = rows.length;
  const settled = useRef(false);
  settled.current = done;
  const rangeKey = range ? `${range.propertyId}|${range.from ?? ""}|${range.to ?? ""}` : "";

  const fetchPreviews = useCallback(async (batch: RecordRow[], mine: number) => {
    for (let i = 0; i < batch.length; i += 100) {
      if (mine !== gen.current) return;
      try {
        const got = await ipc.recordPreviews(batch.slice(i, i + 100).map((r) => r.id));
        if (mine !== gen.current) return;
        setPreviewMap((m) => ({ ...m, ...Object.fromEntries(got.map((p) => [p.recordId, p])) }));
      } catch {
        // previews are decoration; a failure leaves the card without one
      }
    }
  }, []);

  const fetchPage = useCallback(
    async (cursor: string | null, mine: number, already: number) => {
      setLoading(true);
      try {
        const res = await ipc.queryRecords({ databaseId, viewId, cursor, limit: pageSize, skipTotal: true, range, extraFilter });
        if (mine !== gen.current) return;
        let got = res.rows;
        let more = res.nextCursor;
        if (already + got.length >= WINDOW_LIMIT && loadAll) {
          got = got.slice(0, WINDOW_LIMIT - already);
          if (more || got.length < res.rows.length) setTruncated(true);
          more = null;
        }
        setRows((r) => (cursor ? [...r, ...got] : got));
        setNext(more);
        if (previews) void fetchPreviews(got, mine);
        if (loadAll && more) return void fetchPage(more, mine, already + got.length);
        setLoading(false);
        setDone(true);
      } catch (e) {
        if (mine !== gen.current) return;
        setError(toAppError(e).message);
        setLoading(false);
        setDone(true);
      }
    },
    // rangeKey stands in for range's identity
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [databaseId, viewId, pageSize, loadAll, previews, rangeKey, fetchPreviews, extraFilter],
  );

  /**
   * Fetches what is on screen again and swaps it in once it has all arrived, so a change made elsewhere
   * never blanks the view. Previews of records that are still there stay until their new ones come.
   */
  const refresh = useCallback(async () => {
    const mine = ++gen.current;
    const target = loadAll ? WINDOW_LIMIT : Math.max(pageSize, shown.current);
    try {
      const got: RecordRow[] = [];
      let cursor: string | null = null;
      do {
        const res: RecordPage = await ipc.queryRecords({ databaseId, viewId, cursor, limit: pageSize, skipTotal: true, range, extraFilter });
        if (mine !== gen.current) return;
        got.push(...res.rows);
        cursor = res.nextCursor;
      } while (cursor && got.length < target);
      const over = loadAll && (!!cursor || got.length > WINDOW_LIMIT);
      const list = loadAll ? got.slice(0, WINDOW_LIMIT) : got;
      setRows(list);
      setNext(loadAll ? null : cursor);
      setTruncated(over);
      setError(null);
      setLoading(false);
      setDone(true);
      if (previews) {
        const ids = new Set(list.map((r) => r.id));
        setPreviewMap((m) => Object.fromEntries(Object.entries(m).filter(([id]) => ids.has(id))));
        void fetchPreviews(list, mine);
      }
    } catch (e) {
      if (mine !== gen.current) return;
      setError(toAppError(e).message);
      setLoading(false);
      setDone(true);
    }
    // rangeKey stands in for range's identity
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [databaseId, viewId, pageSize, loadAll, previews, rangeKey, fetchPreviews, extraFilter]);

  const reload = useCallback(() => {
    const mine = ++gen.current;
    setRows([]);
    setPreviewMap({});
    setNext(null);
    setDone(false);
    setTruncated(false);
    setError(null);
    if (!enabled) return void setLoading(false);
    void fetchPage(null, mine, 0);
  }, [enabled, fetchPage]);

  // A different database, view, window or filter starts over; the same one with newer data refreshes in place.
  const loaded = useRef<typeof reload | null>(null);
  useEffect(() => {
    if (loaded.current === reload && enabled && settled.current) void refresh();
    else reload();
    loaded.current = reload;
    return () => { gen.current++; };
  }, [reload, refresh, enabled, queryVersion]);

  const loadMore = useCallback(() => {
    if (next && !loading) void fetchPage(next, gen.current, rows.length);
  }, [next, loading, fetchPage, rows.length]);

  const replaceRow = useCallback((row: RecordRow) => setRows((r) => r.map((x) => (x.id === row.id ? row : x))), []);
  const removeRow = useCallback((id: string) => setRows((r) => r.filter((x) => x.id !== id)), []);
  const addRow = useCallback((row: RecordRow) => setRows((r) => [row, ...r]), []);

  return { rows, hasMore: !!next, loading, done, truncated, error, previews: previewMap, loadMore, reload, refresh, replaceRow, removeRow, addRow };
}
