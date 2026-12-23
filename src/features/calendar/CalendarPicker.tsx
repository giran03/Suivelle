import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import type { Page } from "../../types";
import "../editor/embeds.css";
import { DateSourceFields } from "./DateSourceFields";
import type { CalendarSource } from "./model";
import { calendarChanged } from "./store";

/** A calendar block with nothing to show yet: make a calendar here, show one you have, or a database's dates. */
export function CalendarPicker({
  collections,
  timezone,
  hostPageId,
  add,
}: {
  collections: Page[];
  timezone: string;
  hostPageId: () => string | null;
  add: (source: CalendarSource) => void;
}) {
  const workspaceId = useWorkspace((s) => s.workspace?.id);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const create = async () => {
    if (!workspaceId || busy) return;
    setBusy(true);
    setError("");
    try {
      const made = await ipc.calendarCreate(workspaceId, name.trim() || "Calendar", hostPageId());
      // If the block went away meanwhile, the sidebar shows the new calendar because no block does.
      if (alive.current) add({ kind: "calendar", pageId: made.id, label: made.title });
      calendarChanged();
      await useWorkspace.getState().reloadTree();
    } catch (e) {
      if (alive.current) setError(toAppError(e).message);
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  return (
    <div className="dbv-picker calendar-picker" onKeyDown={(e) => e.stopPropagation()}>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <section className="dbv-make" aria-label="New calendar">
        <form
          className="dbv-picker-head"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <Icon name="calendar" size={16} />
          <input
            autoFocus
            value={name}
            maxLength={200}
            placeholder="Name the new calendar"
            aria-label="Name of the new calendar"
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className="btn primary" disabled={busy}>
            Create calendar
          </button>
        </form>
      </section>
      {collections.length > 0 && (
        <section className="dbv-link" aria-label="Existing calendars">
          <h4>Or show one you have</h4>
          <ul className="dbv-picker-list">
            {collections.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className="dbv-pick"
                  onClick={() => add({ kind: "calendar", pageId: p.id, label: p.title })}
                >
                  <Icon name="calendar" size={14} />
                  <span>{p.title || "Untitled"}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="dbv-link" aria-label="Database dates">
        <DateSourceFields
          label="Or show a database’s dates"
          timezone={timezone}
          sources={[]}
          add={add}
          remove={() => {}}
          onError={setError}
        />
      </section>
    </div>
  );
}
