// Chooses the dashboard a view, chart or calendar goes to, or makes one.

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "../../components/prompt-dialog.css";
import { Icon } from "../../components/Icon";
import { Loading } from "../../components/Loading";
import { SearchField } from "../../components/SearchField";
import { syncDialog } from "../../lib/dialog";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import { PageGlyph } from "../pages/PageGlyph";
import "../editor/embeds.css";
import { MAX_WIDGETS, TOO_MANY_WIDGETS } from "./limits";
import { useAddToDashboard, type NewWidget } from "./addToDashboardStore";
import { openSectionOf } from "./viewMemory";
import "./embed.css";
import { slotFor } from "./layout";
import { listDashboards, matching, type DashboardChoice } from "./list";
import { openDashboard } from "./store";

export { useAddToDashboard };

const LOCKED = "That dashboard is locked. Unlock it, or choose another.";

const withWidget = <T extends { widgets: import("../../types").Widget[] }>(layout: T, made: NewWidget): T => {
  const { x, y } = slotFor(layout.widgets, made.w, made.h);
  return { ...layout, widgets: [...layout.widgets, { ...made, x, y }] };
};

/** Adds a widget to a dashboard: through its open copy when there is one, so no edit there is lost. */
export async function addToDashboard(pageId: string, make: () => NewWidget): Promise<void> {
  const made = make();
  const store = openDashboard(pageId);
  if (store?.state.layout) {
    if (store.state.locked) throw new Error(LOCKED);
    if (store.state.unreadable) throw new Error("That dashboard's layout is damaged. Open it to restore it first.");
    if (store.state.layout.widgets.length >= MAX_WIDGETS) throw new Error(TOO_MANY_WIDGETS);
    store.update(withWidget(store.state.layout, made), { immediate: true });
    openSectionOf(pageId, store.state.layout.widgets, made.id);
    if (!(await store.flush())) throw new Error(store.state.saveError ?? "The dashboard could not be saved.");
    return;
  }
  for (let tries = 0; ; tries++) {
    const now = await ipc.dashboardGet(pageId);
    if (now.page.locked) throw new Error(LOCKED);
    if (now.unreadable) throw new Error("That dashboard's layout is damaged. Open it to restore it first.");
    try {
      const next = withWidget(now.layout, made);
      await ipc.dashboardSave(pageId, next, now.revision);
      openSectionOf(pageId, next.widgets, made.id);
      // A copy that was still loading has to read this.
      void openDashboard(pageId)?.load();
      return;
    } catch (e) {
      if (tries > 0 || toAppError(e).code !== "conflict") throw e;
    }
  }
}

export function AddToDashboard() {
  const request = useAddToDashboard((s) => s.request);
  const close = useAddToDashboard((s) => s.close);
  const workspaceId = useWorkspace((s) => s.workspace?.id);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [list, setList] = useState<DashboardChoice[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (dialog.current) syncDialog(dialog.current, !!request);
  }, [request]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new request or a retry reads the list again
  useEffect(() => {
    if (!request || !workspaceId) return;
    let alive = true;
    setList(null);
    setListError(null);
    setError(null);
    setQuery("");
    setTitle("");
    setBusy(false);
    listDashboards(workspaceId)
      .then((found) => alive && setList(found))
      .catch((e) => alive && setListError(toAppError(e).message));
    return () => {
      alive = false;
    };
  }, [request, workspaceId, attempt]);

  const done = (pageId: string, name: string) => {
    close();
    useWorkspace.getState().notify(`Added to “${name || "Untitled"}”.`, () => useWorkspace.getState().openPage(pageId), "Open");
  };

  const run = async (work: () => Promise<void>) => {
    if (busy || !request) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const add = (d: DashboardChoice) =>
    run(async () => {
      await addToDashboard(d.id, request!.make);
      done(d.id, d.title);
    });

  const create = () =>
    run(async () => {
      if (!workspaceId) return;
      const layout = withWidget({ widgets: [], filters: [] }, request!.make());
      const made = await ipc.dashboardCreate(workspaceId, null, title.trim() || undefined, layout);
      await useWorkspace.getState().reloadTree();
      done(made.page.id, made.page.title);
    });

  const shown = matching(list ?? [], query);

  return createPortal(
    <dialog ref={dialog} className="prompt-dialog" aria-labelledby={titleId} onClose={close} onClick={(e) => e.target === dialog.current && close()}>
      <div className="prompt-dialog-form">
        <div className="prompt-dialog-head">
          <h3 id={titleId} className="prompt-dialog-title">
            Add to a dashboard
          </h3>
          <button type="button" className="icon-btn prompt-dialog-close" aria-label="Close" onClick={close}>
            <Icon name="close" size={14} />
          </button>
        </div>
        {request && <p className="prompt-dialog-desc">{request.label}</p>}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {listError ? (
          <p className="error-text" role="alert">
            Your dashboards could not be listed. {listError}{" "}
            <button type="button" className="link" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </button>
          </p>
        ) : list === null ? (
          <p className="picker-muted" aria-busy="true">
            <Loading />
          </p>
        ) : list.length > 0 ? (
          <>
            <SearchField value={query} placeholder="Search dashboards…" aria-label="Search dashboards" onChange={(e) => setQuery(e.target.value)} />
            <ul className="atd-list">
              {shown.map((d) => (
                <li key={d.id}>
                  <button type="button" className="dbv-pick" disabled={busy} onClick={() => void add(d)}>
                    <PageGlyph page={{ kind: "dashboard", icon: d.icon }} />
                    <span>{d.title || "Untitled"}</span>
                  </button>
                </li>
              ))}
              {shown.length === 0 && <li className="dbv-none">No dashboard matches “{query.trim()}”.</li>}
            </ul>
          </>
        ) : null}
        <form
          className="atd-new"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <input value={title} maxLength={200} placeholder="Name a new dashboard" aria-label="Name of the new dashboard" onChange={(e) => setTitle(e.target.value)} />
          <button type="submit" className="btn primary" disabled={busy}>
            New dashboard
          </button>
        </form>
      </div>
    </dialog>,
    document.body,
  );
}
