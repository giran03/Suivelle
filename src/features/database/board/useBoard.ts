import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ipc, toAppError } from "../../../lib/ipc";
import type { CardReviewStatus, DbView, GroupCount, RecordPreview, RecordRow } from "../../../types";
import { useExtraFilter, useStable } from "../extraFilter";
import { computeInsertPosition } from "./boardOrder";

export const REVIEW_STATUS_LABEL: Record<CardReviewStatus, string> = {
  none: "Not requested",
  requested: "Needs review",
  approved: "Approved",
  changes_requested: "Changes requested",
  rejected: "Rejected",
  blocked: "Blocked",
};

export const CARD_PAGE = 30;
const PREVIEW_CHUNK = 100;

export interface BoardCell {
  rows: RecordRow[];
  positions: number[];
  next: string | null;
  loading: boolean;
}

export const cellKey = (g: string, s?: string | null) => `${g}|${s ?? ""}`;

function defaultPositions(len: number): number[] {
  return Array.from({ length: len }, (_, i) => (i + 1) * 1000);
}

/**
 * Group counts plus a paged list of cards per column (and lane), with stale-while-revalidate
 * reloads and batched card previews/provenance.
 */
export function useBoard(databaseId: string, view: DbView, queryVersion: number) {
  const extraFilter = useStable(useExtraFilter());
  const [groups, setGroups] = useState<GroupCount[] | null>(null);
  const [cells, setCells] = useState<Record<string, BoardCell>>({});
  const [previews, setPreviews] = useState<Record<string, RecordPreview>>({});
  const [error, setError] = useState<string | null>(null);

  const gen = useRef(0);
  const scopeRef = useRef("");
  const cellsRef = useRef(cells);
  cellsRef.current = cells;
  const viewId = view.id;
  const grouped = !!view.config.group;

  const fetchPreviews = useCallback(async (ids: string[], mine: number) => {
    const unique = [...new Set(ids)];
    for (let i = 0; i < unique.length; i += PREVIEW_CHUNK) {
      if (mine !== gen.current) return;
      try {
        const batch = await ipc.recordPreviews(unique.slice(i, i + PREVIEW_CHUNK));
        if (mine !== gen.current) return;
        setPreviews((prev) => {
          const next = { ...prev };
          for (const p of batch) next[p.recordId] = p;
          return next;
        });
      } catch {
        // Previews are progressive enhancements; keep cards interactive even if previews fail.
      }
    }
  }, []);

  const fetchCell = useCallback(
    async (g: string, s: string | null, more: boolean, mine: number, target?: Record<string, BoardCell>) => {
      const key = cellKey(g, s);
      const cur = cellsRef.current[key];
      if (more && (cur?.loading || !cur?.next)) return;
      if (more) {
        setCells((c) => ({ ...c, [key]: { ...(c[key] ?? { rows: [], positions: [], next: null }), loading: true } }));
      }
      try {
        const res = await ipc.queryRecords({
          databaseId,
          viewId,
          groupKey: g,
          subgroupKey: s,
          cursor: more ? cur?.next : null,
          limit: CARD_PAGE,
          skipTotal: true,
          extraFilter,
        });
        if (mine !== gen.current) return;
        if (more) {
          setCells((c) => {
            const existing = c[key]?.rows ?? [];
            const seen = new Set(existing.map((r) => r.id));
            const appended = res.rows.filter((r) => !seen.has(r.id));
            const merged = [...existing, ...appended];
            return {
              ...c,
              [key]: {
                rows: merged,
                positions: defaultPositions(merged.length),
                next: res.nextCursor,
                loading: false,
              },
            };
          });
        } else if (target) {
          target[key] = {
            rows: res.rows,
            positions: defaultPositions(res.rows.length),
            next: res.nextCursor,
            loading: false,
          };
        } else {
          setCells((c) => ({
            ...c,
            [key]: {
              rows: res.rows,
              positions: defaultPositions(res.rows.length),
              next: res.nextCursor,
              loading: false,
            },
          }));
        }
        if (res.rows.length) {
          void fetchPreviews(res.rows.map((r) => r.id), mine);
        }
      } catch (e) {
        if (mine !== gen.current) return;
        setError(toAppError(e).message);
        if (more) {
          setCells((c) => ({
            ...c,
            [key]: {
              rows: c[key]?.rows ?? [],
              positions: c[key]?.positions ?? [],
              next: c[key]?.next ?? null,
              loading: false,
            },
          }));
        }
      }
    },
    [databaseId, viewId, extraFilter, fetchPreviews],
  );

  const reload = useCallback(() => {
    const mine = ++gen.current;
    const scope = `${databaseId}|${viewId}`;
    const switched = scopeRef.current !== scope;
    scopeRef.current = scope;
    if (switched) {
      setCells({});
      setGroups(null);
      setPreviews({});
    }
    setError(null);
    if (!grouped) {
      setGroups([]);
      setCells({});
      return;
    }
    ipc
      .groupCounts(databaseId, viewId, extraFilter)
      .then(async (gs) => {
        if (mine !== gen.current) return;
        const needed: [string, string | null][] = [];
        for (const g of gs) {
          if (g.subgroups.length) g.subgroups.filter((s) => s.count > 0).forEach((s) => needed.push([g.key, s.key]));
          else if (g.count > 0) needed.push([g.key, null]);
        }
        if (switched) {
          setGroups(gs);
          for (let i = 0; i < needed.length; i += 4) {
            if (mine !== gen.current) return;
            await Promise.all(needed.slice(i, i + 4).map(([g, s]) => fetchCell(g, s, false, mine)));
          }
        } else {
          // Stale-while-revalidate: gather fresh cells, then swap in one update without blanking.
          const fresh: Record<string, BoardCell> = {};
          for (let i = 0; i < needed.length; i += 4) {
            if (mine !== gen.current) return;
            await Promise.all(needed.slice(i, i + 4).map(([g, s]) => fetchCell(g, s, false, mine, fresh)));
          }
          if (mine !== gen.current) return;
          setGroups(gs);
          setCells(fresh);
        }
      })
      .catch((e) => mine === gen.current && setError(toAppError(e).message));
  }, [databaseId, viewId, grouped, fetchCell, extraFilter]);

  useEffect(() => {
    reload();
    return () => {
      gen.current++;
    };
  }, [reload, queryVersion]);

  const loadMore = useCallback((g: string, s: string | null) => void fetchCell(g, s, true, gen.current), [fetchCell]);

  const adjust = useCallback(
    (g: string, s: string | null, by: number) =>
      setGroups((all) =>
        all?.map((x) =>
          x.key !== g
            ? x
            : {
                ...x,
                count: Math.max(0, x.count + by),
                subgroups: x.subgroups.map((y) =>
                  s !== null && y.key === s ? { ...y, count: Math.max(0, y.count + by) } : y,
                ),
              },
        ) ?? null,
      ),
    [],
  );

  /** Optimistically moves (or reorders) a card; returns the persisted `{ recordId, position }[]` entries. */
  const moveCard = useCallback(
    (
      row: RecordRow,
      from: [string, string | null],
      to: [string, string | null],
      toIndex = 0,
    ): { recordId: string; position: number }[] => {
      const fk = cellKey(...from);
      const tk = cellKey(...to);
      const sameCell = fk === tk;
      const c = cellsRef.current;

      const fromCell = c[fk] ?? { rows: [], positions: [], next: null, loading: false };
      const toCell = sameCell ? fromCell : (c[tk] ?? { rows: [], positions: [], next: null, loading: false });

      const fromIdx = fromCell.rows.findIndex((r) => r.id === row.id);
      const nextFromRows = fromCell.rows.filter((r) => r.id !== row.id);
      const nextFromPos = fromCell.positions.filter((_, i) => i !== fromIdx);

      const baseToRows = sameCell ? nextFromRows : toCell.rows;
      const baseToPos = sameCell ? nextFromPos : toCell.positions;
      const insertAt = Math.max(0, Math.min(toIndex, baseToRows.length));
      const { position, rebalance } = computeInsertPosition(baseToPos, insertAt);

      const nextToRows = [...baseToRows.slice(0, insertAt), row, ...baseToRows.slice(insertAt)];
      const nextToPos = rebalance ?? [...baseToPos.slice(0, insertAt), position, ...baseToPos.slice(insertAt)];

      const persisted = rebalance
        ? nextToRows.map((r, i) => ({ recordId: r.id, position: nextToPos[i] }))
        : [{ recordId: row.id, position }];

      const nextCells = sameCell
        ? { ...c, [tk]: { ...toCell, rows: nextToRows, positions: nextToPos } }
        : {
            ...c,
            [fk]: { ...fromCell, rows: nextFromRows, positions: nextFromPos },
            [tk]: { ...toCell, rows: nextToRows, positions: nextToPos },
          };
      cellsRef.current = nextCells;
      setCells(nextCells);

      if (!sameCell) {
        adjust(from[0], from[1], -1);
        adjust(to[0], to[1], 1);
      }
      return persisted;
    },
    [adjust],
  );

  const addCard = useCallback(
    (g: string, s: string | null, row: RecordRow, atEnd = false): { recordId: string; position: number }[] => {
      const key = cellKey(g, s);
      const c = cellsRef.current;
      const cur = c[key] ?? { rows: [], positions: [], next: null, loading: false };
      const idx = atEnd ? cur.rows.length : 0;
      const { position, rebalance } = computeInsertPosition(cur.positions, idx);
      const nextRows = atEnd ? [...cur.rows, row] : [row, ...cur.rows];
      const nextPos = rebalance ?? (atEnd ? [...cur.positions, position] : [position, ...cur.positions]);
      const persisted = rebalance
        ? nextRows.map((r, i) => ({ recordId: r.id, position: nextPos[i] }))
        : [{ recordId: row.id, position }];
      const nextCells = { ...c, [key]: { ...cur, rows: nextRows, positions: nextPos } };
      cellsRef.current = nextCells;
      setCells(nextCells);
      adjust(g, s, 1);
      return persisted;
    },
    [adjust],
  );

  const replaceRow = useCallback(
    (row: RecordRow) =>
      setCells((c) =>
        Object.fromEntries(
          Object.entries(c).map(([k, v]) => [k, { ...v, rows: v.rows.map((r) => (r.id === row.id ? row : r)) }]),
        ),
      ),
    [],
  );

  const refreshPreviews = useCallback(
    (recordIds: string[]) => {
      if (recordIds.length) void fetchPreviews(recordIds, gen.current);
    },
    [fetchPreviews],
  );

  return useMemo(
    () => ({ groups, cells, previews, error, reload, loadMore, moveCard, addCard, replaceRow, refreshPreviews }),
    [groups, cells, previews, error, reload, loadMore, moveCard, addCard, replaceRow, refreshPreviews],
  );
}
