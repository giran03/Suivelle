import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "../../components/Icon";
import { Loading } from "../../components/Loading";
import { Popover, type Anchor } from "../../components/Popover";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import type { DatabaseDetail, DatabaseRef, DatabaseStarter, Widget } from "../../types";
import { StarterList } from "../database/create/StarterList";
import { VIEW_META } from "../database/ViewTabs";
import { PagePicker } from "./PagePicker";
import { type Kind, makeWidget, MAX_WIDGETS, type NewWidget } from "./starters";
import { WidgetBody } from "./WidgetBody";
import { titleOf } from "./widgetTitle";
import "./settings.css";

export { newId, widgetsForCalendar, widgetsForDatabase } from "./starters";

type Source = "database" | "view" | "page" | "none";

const KINDS: { kind: Kind; icon: IconName; label: string; blurb: string; source: Source }[] = [
  { kind: "chart", icon: "chart", label: "Chart", blurb: "Bars, lines, pies from a database", source: "database" },
  { kind: "kpi", icon: "hash", label: "Number", blurb: "One figure: a count, sum or average", source: "database" },
  { kind: "linked_view", icon: "table", label: "Linked view", blurb: "A saved view of a database, live", source: "view" },
  { kind: "progress", icon: "target", label: "Progress", blurb: "How much of a database is done", source: "database" },
  { kind: "upcoming", icon: "clock", label: "Coming up", blurb: "Late, due today and next, by date", source: "database" },
  { kind: "quick_add", icon: "plus", label: "Quick add", blurb: "A field that makes a new record", source: "database" },
  { kind: "calendar", icon: "calendar", label: "Calendar", blurb: "Today and the next few events", source: "none" },
  { kind: "text", icon: "text", label: "Text", blurb: "A note", source: "none" },
  { kind: "section", icon: "divider", label: "Section", blurb: "A heading over the widgets below it", source: "none" },
  { kind: "page", icon: "page", label: "Page", blurb: "Another page, shown here", source: "page" },
  { kind: "links", icon: "link", label: "Links", blurb: "Recent, favourite or chosen pages", source: "none" },
];

/** What the preview cannot show of these. */
const CAPTIONS: Partial<Record<Kind, string>> = {
  section: "A heading. Name it in the widget settings.",
  page: "Shows the chosen page, editable in place.",
  links: "Lists recent pages. Change which in the widget settings.",
};

const ROW = 40;
const nothing = () => {};

interface Draft {
  widget: NewWidget;
  ref?: DatabaseRef;
  detail?: DatabaseDetail;
}

/** The widget as it will look, not usable: a quick-add field here must not make records. */
function Preview({ draft }: { draft: Draft }) {
  const widget: Widget = { ...draft.widget, x: 0, y: 0 };
  return (
    <div className="dw-preview" inert style={{ height: Math.min(260, Math.max(96, widget.h * ROW + 40)) }}>
      <p className="dw-preview-title">{titleOf(widget, draft.detail, draft.ref) || KINDS.find((k) => k.kind === widget.type)?.label}</p>
      <div className="dw-preview-body">
        <WidgetBody widget={widget} dbRef={draft.ref} detail={draft.detail} source={{ state: "ready" }} shared={null} actions={{ editable: false, settings: nothing, remove: nothing, retry: nothing }} />
      </div>
    </div>
  );
}

/** A database made from here stays off screen, so the dashboard and this panel stay open. */
function NewDatabase({ onMade }: { onMade: (made: DatabaseDetail) => void }) {
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState<DatabaseStarter | null>(null);
  const make = async (starter: DatabaseStarter) => {
    const { workspace, reloadTree, setError } = useWorkspace.getState();
    if (!workspace || busy) return;
    setBusy(starter);
    try {
      const made = await ipc.databaseCreate(workspace.id, null, title.trim() || undefined, { starter });
      await reloadTree();
      onMade(made);
    } catch (e) {
      setError(toAppError(e).message);
      setBusy(null);
    }
  };
  return (
    <>
      <label className="field">
        <span>Name</span>
        <input value={title} maxLength={200} placeholder="Untitled" autoComplete="off" onChange={(e) => setTitle(e.target.value)} />
      </label>
      <StarterList busy={busy} onPick={(s) => void make(s)} />
    </>
  );
}

/** Chooses a type, then what it shows, then adds it from a preview. The caller finds it a place. */
export function AddWidget({
  anchor,
  widgets,
  refs,
  details,
  fetchDetail,
  onAdd,
  onClose,
}: {
  anchor: Anchor;
  widgets: Widget[];
  refs: DatabaseRef[] | null;
  details: Record<string, DatabaseDetail>;
  fetchDetail: (ref: DatabaseRef) => Promise<DatabaseDetail>;
  onAdd: (w: NewWidget) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Kind | null>(null);
  const [making, setMaking] = useState(false);
  const [viewsOf, setViewsOf] = useState<{ ref: DatabaseRef; detail: DatabaseDetail } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const setError = useWorkspace((s) => s.setError);
  const meta = KINDS.find((k) => k.kind === kind);
  const source = meta?.source === "view" ? "database" : meta?.source;
  const step = draft ? "preview" : making ? "new" : viewsOf ? "view" : (source ?? "type");

  // Each step starts at its first control; the popover does this itself only when it opens.
  useEffect(() => {
    body.current?.querySelector<HTMLElement>(step === "preview" ? ".btn.primary" : ".dw-step input, .dw-step button")?.focus();
  }, [step]);

  const pickKind = (next: Kind, source: Source) => {
    setKind(next);
    setQuery("");
    if (source === "none") setDraft({ widget: makeWidget(next) });
  };
  const use = (ref: DatabaseRef, detail: DatabaseDetail) => {
    setMaking(false);
    if (kind === "linked_view") return setViewsOf({ ref, detail });
    setDraft({ widget: makeWidget(kind!, detail), ref, detail });
  };
  const choose = async (ref: DatabaseRef) => {
    setBusy(true);
    try {
      use(ref, details[ref.id] ?? (await fetchDetail(ref)));
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };
  const back = () => {
    if (draft) {
      setDraft(null);
      if (meta?.source === "none") setKind(null);
    } else if (making) setMaking(false);
    else if (viewsOf) setViewsOf(null);
    else {
      setKind(null);
      setQuery("");
    }
  };

  const q = query.trim().toLowerCase();
  const types = KINDS.filter((k) => !q || `${k.label} ${k.blurb}`.toLowerCase().includes(q));
  const databases = (refs ?? []).filter((r) => !q || (r.title || "Untitled").toLowerCase().includes(q));
  const full = widgets.length >= MAX_WIDGETS;
  const heading = step === "type" ? "Add a widget" : step === "preview" ? "Preview" : step === "new" ? "New database" : step === "view" ? "Which view?" : step === "page" ? "Which page?" : "Which database?";

  return (
    <Popover anchor={anchor} onClose={onClose} label="Add a widget" className="picker dw-picker">
      <div ref={body}>
        <div className="dw-picker-head">
          {step !== "type" && (
            <button type="button" className="icon-btn" aria-label="Back" onClick={back}>
              <Icon name="back" />
            </button>
          )}
          <h3>{heading}</h3>
        </div>
        <div className="dw-step">
          {full && <p className="picker-muted">A dashboard can hold {MAX_WIDGETS} widgets. Remove one to add another.</p>}
          {!full && step === "type" && (
            <>
              <input type="search" className="picker-search" value={query} aria-label="Search widgets" placeholder="Search widgets" onChange={(e) => setQuery(e.target.value)} />
              {types.map((k) => (
                <button key={k.kind} type="button" className="view-type" onClick={() => pickKind(k.kind, k.source)}>
                  <Icon name={k.icon} />
                  <span>
                    <b>{k.label}</b>
                    <small>{k.blurb}</small>
                  </span>
                </button>
              ))}
              {types.length === 0 && <p className="picker-muted">No widget matches.</p>}
            </>
          )}
          {!full && step === "database" && (
            <>
              {(refs?.length ?? 0) > 6 && <input type="search" className="picker-search" value={query} aria-label="Search databases" placeholder="Search databases" onChange={(e) => setQuery(e.target.value)} />}
              {refs === null && (
                <p className="picker-muted">
                  <Loading />
                </p>
              )}
              {refs?.length === 0 && <p className="picker-muted">There are no databases yet.</p>}
              {databases.map((r) => (
                <button key={r.id} type="button" className="view-type" disabled={busy} onClick={() => void choose(r)}>
                  <Icon name="table" />
                  <span>
                    <b>{r.title || "Untitled"}</b>
                    {r.parentTitle && <small>in {r.parentTitle}</small>}
                  </span>
                </button>
              ))}
              {refs !== null && (
                <button type="button" className="view-type" onClick={() => setMaking(true)}>
                  <Icon name="plus" />
                  <span>
                    <b>New database…</b>
                  </span>
                </button>
              )}
            </>
          )}
          {step === "new" && <NewDatabase onMade={(made) => use({ id: made.database.id, pageId: made.page.id, title: made.page.title, icon: made.page.icon }, made)} />}
          {step === "view" &&
            viewsOf?.detail.views.map((v) => (
              <button key={v.id} type="button" className="view-type" onClick={() => setDraft({ widget: makeWidget("linked_view", viewsOf.detail, { viewId: v.id }), ...viewsOf })}>
                <Icon name={VIEW_META[v.type].icon} />
                <span>
                  <b>{v.name}</b>
                  <small>{VIEW_META[v.type].label}</small>
                </span>
              </button>
            ))}
          {!full && step === "page" && <PagePicker label="Find a page" onPick={(pageId) => setDraft({ widget: makeWidget("page", undefined, { pageId }) })} />}
          {draft && (
            <>
              <Preview draft={draft} />
              {kind && CAPTIONS[kind] && <p className="picker-muted">{CAPTIONS[kind]}</p>}
              <div className="picker-actions">
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => {
                    onAdd(draft.widget);
                    onClose();
                  }}
                >
                  Add widget
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </Popover>
  );
}
