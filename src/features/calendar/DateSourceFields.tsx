import { useEffect, useRef, useState } from "react";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import type { DatabaseDetail, DatabaseRef } from "../../types";
import { readDatabase } from "../database/databaseSync";
import { sourceKey, type CalendarSource } from "./model";

/** Chooses a database, then which of its date properties the calendar shows. */
export function DateSourceFields({
  label,
  timezone,
  sources,
  add,
  remove,
  onError,
}: {
  label: string;
  timezone: string;
  sources: CalendarSource[];
  add: (source: CalendarSource) => void;
  remove: (source: CalendarSource) => void;
  onError: (message: string) => void;
}) {
  const workspaceId = useWorkspace((s) => s.workspace?.id);
  const [dbs, setDbs] = useState<DatabaseRef[]>([]);
  const [detail, setDetail] = useState<DatabaseDetail | null>(null);
  const request = useRef(0);
  useEffect(() => {
    if (!workspaceId) return;
    let alive = true;
    ipc
      .databaseList(workspaceId)
      .then((r) => alive && setDbs(r))
      .catch((e) => alive && onError(toAppError(e).message));
    return () => {
      alive = false;
    };
  }, [workspaceId, onError]);
  const choose = async (pageId: string) => {
    const current = ++request.current;
    setDetail(null);
    if (!pageId) return;
    try {
      const next = await readDatabase(pageId);
      if (current === request.current) setDetail(next);
    } catch (error) {
      if (current === request.current) onError(toAppError(error).message);
    }
  };
  const dates = detail?.properties.filter((p) => p.type === "date") ?? [];
  return (
    <>
      <label>
        {label}
        <select value={detail?.page.id ?? ""} onChange={(e) => void choose(e.target.value)}>
          <option value="">Choose a database…</option>
          {dbs.map((d) => (
            <option key={d.pageId} value={d.pageId}>
              {d.title || "Untitled"}
            </option>
          ))}
        </select>
      </label>
      {detail && (
        <fieldset className="calendar-date-sources">
          <legend>Date properties to show</legend>
          {dates.map((p) => {
            const source: CalendarSource = {
              kind: "database",
              pageId: detail.page.id,
              propertyId: p.id,
              timezone,
              label: `${detail.page.title} · ${p.name}`,
              writable: true,
            };
            const connected = sources.some((s) => sourceKey(s) === sourceKey(source));
            return (
              <label key={p.id} className="check-row">
                <input
                  type="checkbox"
                  checked={connected}
                  onChange={() => (connected ? remove(source) : add(source))}
                />
                {p.name}
              </label>
            );
          })}
          {!dates.length && <p className="set-hint">Add a date property to this database to show it here.</p>}
        </fieldset>
      )}
    </>
  );
}
