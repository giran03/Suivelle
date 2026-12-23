import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "../../components/Icon";
import { Loading } from "../../components/Loading";
import { syncDialog } from "../../lib/dialog";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import type { DashboardDetail, DashboardLayout, DatabaseDetail, DatabaseRef, Page, Widget } from "../../types";
import { useNewDatabase } from "../database/create/store";
import { useTemplateGallery } from "../templates/store";
import { type CreateDashboardRequest, useCreateDashboard } from "./createStore";
import { listDashboardTemplates } from "./dashboardTemplates";
import { rowsOf } from "./layout";
import { remapLayout, type StartKind, startLayout, STARTS, type Targets, usedDatabases } from "./starters";
import "../database/database.css";
import "./settings.css";

export { useCreateDashboard } from "./createStore";

const LABELS: Record<Widget["type"], string> = { text: "Text", chart: "Chart", linked_view: "View", progress: "Progress", upcoming: "Coming up", quick_add: "Quick add", calendar: "Calendar", section: "Section", page: "Page", links: "Links", unsupported: "Widget" };
const labelOf = (w: Widget) => (w.type === "chart" && w.chart?.chartType === "kpi" ? "Number" : LABELS[w.type]);

/** The layout in miniature: where each widget will sit. */
function Schematic({ layout }: { layout: DashboardLayout }) {
  const rows = rowsOf(layout.widgets);
  if (!rows) return <p className="dw-schematic-empty">An empty dashboard.</p>;
  return (
    <div className="dw-schematic" role="img" aria-label={`Preview: ${layout.widgets.map(labelOf).join(", ")}`}>
      <div style={{ gridTemplateRows: `repeat(${rows}, 16px)` }}>
        {layout.widgets.map((w) => (
          <span key={w.id} style={{ gridColumn: `${w.x + 1} / span ${w.w}`, gridRow: `${w.y + 1} / span ${w.h}` }}>
            {labelOf(w)}
          </span>
        ))}
      </div>
    </div>
  );
}

type Choice = { start: StartKind } | { template: Page };

function Body({ request }: { request: CreateDashboardRequest }) {
  const workspaceId = useWorkspace((s) => s.workspace?.id);
  const close = useCreateDashboard((s) => s.close);
  const [title, setTitle] = useState("");
  const [choice, setChoice] = useState<Choice>({ start: "blank" });
  const [refs, setRefs] = useState<DatabaseRef[] | null>(null);
  const [templates, setTemplates] = useState<Page[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [template, setTemplate] = useState<DashboardLayout | null>(null);
  /** Template database id to the chosen one; "" leaves it out. */
  const [swaps, setSwaps] = useState<Record<string, string>>({});
  const [details, setDetails] = useState<Record<string, DatabaseDetail>>({});
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const start = "start" in choice ? STARTS.find((s) => s.id === choice.start)! : null;
  const templateId = "template" in choice ? choice.template.id : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt asks again
  useEffect(() => {
    if (!workspaceId) return;
    let alive = true;
    ipc
      .databaseList(workspaceId)
      .then((list) => alive && setRefs(list))
      .catch((e) => alive && setError(toAppError(e).message));
    // Templates are an extra: not being able to list them leaves the built-in starts.
    listDashboardTemplates()
      .then((list) => alive && setTemplates(list))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [workspaceId, attempt]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt asks again
  useEffect(() => {
    setTemplate(null);
    if (!templateId || !refs) return;
    let alive = true;
    ipc
      .dashboardGet(templateId)
      .then((d) => {
        if (!alive) return;
        setSwaps(Object.fromEntries(usedDatabases(d.layout).map((id) => [id, refs.some((r) => r.id === id) ? id : ""])));
        setTemplate(d.layout);
      })
      .catch((e) => alive && setError(toAppError(e).message));
    return () => {
      alive = false;
    };
  }, [templateId, refs, attempt]);

  // Read every database the choice involves, so the preview is built from real properties.
  const chosen = templateId ? Object.entries(swaps).flat() : picked;
  const needed = [...new Set(chosen)].filter((id) => !details[id] && refs?.some((r) => r.id === id)).join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: needed stands for the ids to read
  useEffect(() => {
    let alive = true;
    for (const id of needed ? needed.split(",") : []) {
      const ref = refs!.find((r) => r.id === id)!;
      ipc
        .databaseGet(ref.pageId)
        .then((d) => alive && setDetails((s) => ({ ...s, [id]: d })))
        .catch((e) => alive && setError(toAppError(e).message));
    }
    return () => {
      alive = false;
    };
  }, [needed, attempt]);

  const choose = (next: Choice) => {
    setChoice(next);
    setError(null);
    if ("start" in next) {
      const kind = STARTS.find((s) => s.id === next.start)!.databases;
      setPicked((p) => (kind === "one" ? [p[0] ?? refs?.[0]?.id].filter((x): x is string => !!x) : kind === "many" ? p : []));
    }
  };

  const reading = !!needed || (!!templateId && !template) || (!!start && start.databases !== "none" && !refs);
  let result: { layout: DashboardLayout; removed: number; changed: number } | null = null;
  if (!reading) {
    if (start) result = { layout: startLayout(start.id, picked.map((id) => details[id]).filter(Boolean)), removed: 0, changed: 0 };
    else if (template) {
      const targets: Targets = Object.fromEntries(Object.entries(swaps).map(([from, to]) => [from, { from: details[from], to: details[to] ?? null }]));
      result = remapLayout(template, targets);
    }
  }
  const missingDatabase = !!start && start.databases === "one" && !picked.length;

  const create = async () => {
    if (!workspaceId || !result || busy || missingDatabase) return;
    setBusy(true);
    setError(null);
    try {
      const fallback = "template" in choice ? choice.template.title : "";
      const made: DashboardDetail = await ipc.dashboardCreate(workspaceId, request.parentPageId, title.trim() || fallback || undefined, result.layout);
      close();
      const store = useWorkspace.getState();
      if (store.workspace?.id !== workspaceId) return;
      if (request.parentPageId) useWorkspace.setState((s) => ({ expanded: { ...s.expanded, [request.parentPageId!]: true } }));
      await store.reloadTree();
      if (request.onCreated) request.onCreated(made);
      else await store.selectPage(made.page.id);
    } catch (e) {
      setError(toAppError(e).message);
      setBusy(false);
    }
  };

  const option = (key: string, on: boolean, icon: IconName, label: string, blurb: string, pick: () => void) => (
    <li key={key}>
      <button type="button" className={`view-type${on ? " on" : ""}`} aria-pressed={on} onClick={pick}>
        <Icon name={icon} />
        <span>
          <b>{label}</b>
          <small>{blurb}</small>
        </span>
      </button>
    </li>
  );
  const name = (id: string) => refs?.find((r) => r.id === id)?.title || (refs?.some((r) => r.id === id) ? "Untitled" : "A deleted database");

  return (
    <form
      className="dw-create-body"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <header className="dw-panel-head">
        <h2>New dashboard</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
          <Icon name="close" />
        </button>
      </header>
      <label className="field">
        <span>Name</span>
        <input ref={input} value={title} maxLength={200} placeholder="Untitled" autoComplete="off" onChange={(e) => setTitle(e.target.value)} />
      </label>
      <ul className="dw-starts" aria-label="Start with">
        {STARTS.map((s) => option(s.id, start?.id === s.id, s.icon, s.label, s.blurb, () => choose({ start: s.id })))}
        {templates.map((t) => option(t.id, templateId === t.id, "layers", t.title || "Untitled", "Your template", () => choose({ template: t })))}
      </ul>
      {start && start.databases !== "none" && refs?.length === 0 && (
        <p className="picker-muted">
          There are no databases yet.{" "}
          <button
            type="button"
            className="link"
            onClick={() => {
              close();
              useNewDatabase.getState().show(request.parentPageId);
            }}
          >
            New database
          </button>{" "}
          or{" "}
          <button
            type="button"
            className="link"
            onClick={() => {
              close();
              useTemplateGallery.getState().show();
            }}
          >
            start from a template
          </button>{" "}
          that comes with both.
        </p>
      )}
      {start?.databases === "one" && !!refs?.length && (
        <label className="field">
          <span>Database</span>
          <select value={picked[0] ?? ""} onChange={(e) => setPicked(e.target.value ? [e.target.value] : [])}>
            {!picked.length && <option value="">Choose a database…</option>}
            {refs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title || "Untitled"}
                {r.parentTitle ? ` (in ${r.parentTitle})` : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {start?.databases === "many" && !!refs?.length && (
        <fieldset className="dw-checks dw-many">
          <legend>Databases to include</legend>
          {refs.map((r) => (
            <label key={r.id} className="check-row">
              <input type="checkbox" checked={picked.includes(r.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, r.id] : p.filter((x) => x !== r.id)))} />
              {r.title || "Untitled"}
            </label>
          ))}
        </fieldset>
      )}
      {templateId &&
        Object.entries(swaps).map(([from, to]) => (
          <label key={from} className="field">
            <span>In place of {name(from)}</span>
            <select value={to} onChange={(e) => setSwaps((s) => ({ ...s, [from]: e.target.value }))}>
              <option value="">Leave its widgets out</option>
              {refs?.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title || "Untitled"}
                  {r.parentTitle ? ` (in ${r.parentTitle})` : ""}
                </option>
              ))}
            </select>
          </label>
        ))}
      {result ? (
        <Schematic layout={result.layout} />
      ) : (
        !error && (
          <p className="picker-muted">
            <Loading />
          </p>
        )
      )}
      {!!result && result.removed + result.changed > 0 && (
        <p className="picker-muted" role="status">
          {result.removed > 0 && `${result.removed} ${result.removed === 1 ? "widget is" : "widgets are"} left out. `}
          {result.changed > 0 && `${result.changed} ${result.changed === 1 ? "widget loses" : "widgets lose"} a setting its database has no property for.`}
        </p>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}{" "}
          <button
            type="button"
            className="link"
            onClick={() => {
              setError(null);
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </button>
        </p>
      )}
      <div className="picker-actions">
        <button type="button" className="btn" onClick={close}>
          Cancel
        </button>
        <button type="submit" className="btn primary" disabled={!result || busy || missingDatabase}>
          Create dashboard
        </button>
      </div>
    </form>
  );
}

export function CreateDashboardDialog() {
  const request = useCreateDashboard((s) => s.request);
  const ref = useRef<HTMLDialogElement>(null);
  const open = !!request;
  useEffect(() => {
    if (ref.current) syncDialog(ref.current, open);
  }, [open]);
  const close = () => useCreateDashboard.getState().close();
  return (
    <dialog
      ref={ref}
      className="palette dw-create"
      aria-label="New dashboard"
      onClose={close}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      {request && <Body request={request} />}
    </dialog>
  );
}
