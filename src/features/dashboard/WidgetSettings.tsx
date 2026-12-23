import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import { EmojiPicker } from "../../components/LazyEmojiPicker";
import { Loading } from "../../components/Loading";
import { anchorOf, type Anchor } from "../../components/Popover";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import type { DatabaseDetail, DatabaseRef, FilterNode, Page, Property, SharedFilter, Threshold, Widget, WidgetTone } from "../../types";
import { ChartSettings } from "../charts/ChartView";
import { defaultChartSpec } from "../charts/chartModel";
import { isFilterable } from "../database/model";
import { FilterPanel } from "../database/Panels";
import { VIEW_META } from "../database/ViewTabs";
import { PageGlyph } from "../pages/PageGlyph";
import { PagePicker } from "./PagePicker";
import { dateProps, type Kind, makeWidget, MAX_SOURCES } from "./starters";
import { DAYS_AHEAD, daysLabel, doneRule, isoDay } from "./widgetRules";
import "../database/database.css";
import "./settings.css";

type Change = (patch: Partial<Widget>) => void;

const NAMES: Record<Widget["type"], string> = {
  text: "Text",
  chart: "Chart",
  linked_view: "Linked view",
  progress: "Progress",
  upcoming: "Coming up",
  quick_add: "Quick add",
  calendar: "Calendar",
  section: "Section",
  page: "Page",
  links: "Links",
  unsupported: "Widget",
};

const TONES: { value: WidgetTone; label: string }[] = [
  { value: "gray", label: "Gray" },
  { value: "blue", label: "Blue" },
  { value: "green", label: "Green" },
  { value: "orange", label: "Orange" },
  { value: "red", label: "Red" },
  { value: "violet", label: "Violet" },
];

const FILLABLE = ["text", "number", "select", "multi_select", "status", "date", "checkbox", "url", "email", "phone"];
const MAX_SHOWN = 6;

const filterUses = (f: FilterNode | null | undefined): string[] => (!f ? [] : "children" in f ? f.children.flatMap(filterUses) : [f.propertyId]);

/** Whether a setting names a property the database no longer has. */
const gone = (props: Property[], ...ids: (string | null | undefined)[]) => ids.some((id) => !!id && !props.some((p) => p.id === id));

function Deleted({ children }: { children: string }) {
  return (
    <p className="dw-lost" role="status">
      {children}
    </p>
  );
}

function Check({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="check-row">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function Pick({ label, value, onChange, children }: { label: string; value: string | number; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
    </label>
  );
}

/** A date property to go by; says so when the chosen one is gone. */
function DatePick({ label, props, value, none, onChange }: { label: string; props: Property[]; value: string | null | undefined; none?: string; onChange: (id: string | null) => void }) {
  const lost = gone(props, value);
  return (
    <>
      {lost && <Deleted>The date property this used was deleted. Choose another.</Deleted>}
      <Pick label={label} value={lost ? "" : (value ?? (none ? "" : (props[0]?.id ?? "")))} onChange={(v) => onChange(v || null)}>
        {(lost || none || !props.length) && <option value="">{none ?? (props.length ? "Choose a date…" : "No date property yet")}</option>}
        {props.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </Pick>
    </>
  );
}

function FilterButton({ label, filter, props, onChange }: { label: string; filter: FilterNode | null | undefined; props: Property[]; onChange: (f: FilterNode | null) => void }) {
  const [at, setAt] = useState<Anchor | null>(null);
  const lost = gone(props, ...filterUses(filter));
  return (
    <>
      {lost && (
        <>
          <Deleted>A property this condition used was deleted. Clear it and choose another.</Deleted>
          <button type="button" className="link" onClick={() => onChange(null)}>
            Clear condition
          </button>
        </>
      )}
      <button type="button" className={`tbtn${filter ? " on" : ""}`} aria-haspopup="dialog" onClick={(e) => setAt(anchorOf(e.currentTarget))}>
        <Icon name="filter" size={14} />
        {label}
      </button>
      {at && <FilterPanel anchor={at} onClose={() => setAt(null)} props={props.filter(isFilterable)} filter={filter ?? null} onChange={onChange} />}
    </>
  );
}

/** Up to six properties, ticked in the order they were chosen. */
function PropertyChecks({ label, choices, props, value, onChange }: { label: string; choices: Property[]; props: Property[]; value: string[]; onChange: (ids: string[]) => void }) {
  const known = value.filter((id) => !gone(props, id));
  return (
    <fieldset className="dw-checks">
      <legend>{label}</legend>
      {known.length < value.length && (
        <>
          <Deleted>A chosen property was deleted.</Deleted>
          <button type="button" className="link" onClick={() => onChange(known)}>
            Remove it
          </button>
        </>
      )}
      {choices.length === 0 && <p className="picker-muted">This database has no other properties yet.</p>}
      {choices.map((p) => (
        <Check key={p.id} label={p.name} checked={value.includes(p.id)} disabled={!value.includes(p.id) && value.length >= MAX_SHOWN} onChange={(on) => onChange(on ? [...known, p.id] : known.filter((id) => id !== p.id))} />
      ))}
    </fieldset>
  );
}

function CalendarSource({ widget, onChange }: { widget: Widget; onChange: Change }) {
  const workspaceId = useWorkspace((s) => s.workspace?.id);
  const [calendars, setCalendars] = useState<Page[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt asks again
  useEffect(() => {
    if (!workspaceId) return;
    let alive = true;
    const today = isoDay(new Date());
    ipc
      .calendarSnapshot(workspaceId, today, today)
      .then((s) => {
        if (!alive) return;
        setCalendars(s.collections);
        setError(null);
      })
      .catch((e) => alive && setError(toAppError(e).message));
    return () => {
      alive = false;
    };
  }, [workspaceId, attempt]);
  const lost = !!widget.calendarId && !!calendars && !calendars.some((c) => c.id === widget.calendarId);
  return (
    <>
      {error && (
        <p className="error-text" role="alert">
          Calendars could not be listed. {error}{" "}
          <button type="button" className="link" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </p>
      )}
      {lost && <Deleted>The calendar this showed is no longer available. Choose another.</Deleted>}
      <Pick label="Calendar" value={widget.calendarId ?? ""} onChange={(v) => onChange({ calendarId: v || null })}>
        <option value="">All calendars</option>
        {lost && <option value={widget.calendarId!}>Missing calendar</option>}
        {calendars?.map((c) => (
          <option key={c.id} value={c.id}>
            {c.title || "Untitled"}
          </option>
        ))}
      </Pick>
    </>
  );
}

/** The other databases listed together with the first. */
function ExtraSources({ widget, refs, details, fetchDetail, onChange }: { widget: Widget; refs: DatabaseRef[]; details: Record<string, DatabaseDetail>; fetchDetail: (ref: DatabaseRef) => Promise<DatabaseDetail>; onChange: Change }) {
  const sources = widget.sources ?? [];
  const setError = useWorkspace((s) => s.setError);
  const missing = sources.filter((s) => !details[s.databaseId]).map((s) => s.databaseId).join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: asks once for each database not read yet
  useEffect(() => {
    for (const id of missing ? missing.split(",") : []) {
      const ref = refs.find((r) => r.id === id);
      if (ref) void fetchDetail(ref).catch((e) => setError(toAppError(e).message));
    }
  }, [missing]);
  const free = refs.filter((r) => r.id !== widget.databaseId && !sources.some((s) => s.databaseId === r.id));
  const add = async (ref: DatabaseRef) => {
    try {
      const d = details[ref.id] ?? (await fetchDetail(ref));
      onChange({ sources: [...sources, { databaseId: ref.id, datePropertyId: dateProps(d.properties)[0]?.id ?? null }] });
    } catch (e) {
      setError(toAppError(e).message);
    }
  };
  const nameOf = (id: string) => refs.find((r) => r.id === id)?.title || (refs.some((r) => r.id === id) ? "Untitled" : "Missing database");
  return (
    <>
      {sources.map((s) => (
        <div key={s.databaseId} className="dw-source">
          <span>{nameOf(s.databaseId)}</span>
          <button type="button" className="icon-btn" aria-label={`Remove ${nameOf(s.databaseId)}`} onClick={() => onChange({ sources: sources.filter((x) => x !== s) })}>
            <Icon name="close" size={14} />
          </button>
          {details[s.databaseId] && (
            <DatePick
              label={`Date in ${nameOf(s.databaseId)}`}
              props={dateProps(details[s.databaseId].properties)}
              value={s.datePropertyId}
              onChange={(datePropertyId) => onChange({ sources: sources.map((x) => (x === s ? { ...x, datePropertyId } : x)) })}
            />
          )}
        </div>
      ))}
      {sources.length < MAX_SOURCES && free.length > 0 && (
        <Pick
          label="Also list"
          value=""
          onChange={(id) => {
            const ref = free.find((r) => r.id === id);
            if (ref) void add(ref);
          }}
        >
          <option value="">Add a database…</option>
          {free.map((r) => (
            <option key={r.id} value={r.id}>
              {r.title || "Untitled"}
            </option>
          ))}
        </Pick>
      )}
    </>
  );
}

function DatabaseSource({ widget, detail, refs, fetchDetail, onChange }: { widget: Widget; detail: DatabaseDetail | undefined; refs: DatabaseRef[] | null; fetchDetail: (ref: DatabaseRef) => Promise<DatabaseDetail>; onChange: Change }) {
  const setError = useWorkspace((s) => s.setError);
  const missing = !!refs && !refs.some((r) => r.id === widget.databaseId);
  // Settings that name the old database's properties or views go with it.
  const change = async (id: string) => {
    const ref = refs?.find((r) => r.id === id);
    if (!ref) return;
    try {
      const next = await fetchDetail(ref);
      const fresh = makeWidget(widget.type as Kind, next);
      const type = widget.chart?.chartType;
      onChange({
        databaseId: ref.id,
        filter: null,
        ...(widget.type === "chart" ? { chart: type === "kpi" ? { chartType: "kpi", aggregation: "count", sort: "x" } : { ...fresh.chart!, chartType: type ?? "bar" }, compare: null, trend: false } : {}),
        ...(widget.type === "linked_view" ? { viewId: fresh.viewId } : {}),
        ...(widget.type === "progress" ? { goal: null, datePropertyId: null } : {}),
        ...(widget.type === "upcoming" ? { datePropertyId: fresh.datePropertyId, propertyIds: [], sources: (widget.sources ?? []).filter((s) => s.databaseId !== ref.id) } : {}),
        ...(widget.type === "quick_add" ? { propertyIds: [] } : {}),
      });
    } catch (e) {
      setError(toAppError(e).message);
    }
  };
  if (!refs)
    return (
      <p className="picker-muted">
        <Loading />
      </p>
    );
  const lostView = widget.type === "linked_view" && !!detail && !detail.views.some((v) => v.id === widget.viewId);
  return (
    <>
      {missing && <Deleted>The database this used is gone. Choose another.</Deleted>}
      <Pick label="Database" value={widget.databaseId ?? ""} onChange={(id) => void change(id)}>
        {missing && <option value={widget.databaseId ?? ""}>Missing database</option>}
        {refs.map((r) => (
          <option key={r.id} value={r.id}>
            {r.title || "Untitled"}
            {r.parentTitle ? ` (in ${r.parentTitle})` : ""}
          </option>
        ))}
      </Pick>
      {lostView && <Deleted>The view this showed was deleted. Choose another.</Deleted>}
      {widget.type === "linked_view" && detail && (
        <Pick label="View" value={lostView ? "" : (widget.viewId ?? "")} onChange={(viewId) => onChange({ viewId })}>
          {lostView && <option value="">Choose a view…</option>}
          {detail.views.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name} ({VIEW_META[v.type].label})
            </option>
          ))}
        </Pick>
      )}
    </>
  );
}

/** A number typed freely, saved whenever it reads as one; half-typed text such as "-" is left alone. */
function NumberInput({ label, value, onChange }: { label: string; value: number | null | undefined; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(value?.toString() ?? "");
  // Undo and restore change the value from outside.
  useEffect(() => setText((t) => (t !== "" && Number(t) === value ? t : (value?.toString() ?? ""))), [value]);
  return (
    <input
      type="number"
      step="any"
      aria-label={label}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value === "") {
          if (!e.target.validity.badInput) onChange(null);
        } else if (Number.isFinite(n)) onChange(n);
      }}
    />
  );
}

function NumberShow({ widget, props, onChange }: { widget: Widget; props: Property[]; onChange: Change }) {
  const dates = props.filter((p) => p.type === "date" || p.type === "created_time" || p.type === "updated_time");
  const rules = widget.thresholds ?? [];
  const setRule = (i: number, patch: Partial<Threshold>) => onChange({ thresholds: rules.map((r, n) => (n === i ? { ...r, ...patch } : r)) });
  return (
    <>
      <label className="field">
        <span>Target</span>
        <NumberInput label="Target" value={widget.target} onChange={(target) => onChange({ target })} />
      </label>
      <DatePick
        label="Compare with the period before, by"
        props={dates}
        none="No comparison"
        value={widget.compare?.datePropertyId}
        onChange={(id) => onChange({ compare: id ? { datePropertyId: id, days: widget.compare?.days ?? 30 } : null })}
      />
      {widget.compare && (
        <Pick label="Period" value={widget.compare.days} onChange={(v) => onChange({ compare: { ...widget.compare!, days: Number(v) } })}>
          {[...new Set([7, 30, 90, 365, widget.compare.days])].sort((a, b) => a - b).map((n) => (
            <option key={n} value={n}>
              Last {n} days
            </option>
          ))}
        </Pick>
      )}
      <Check label="Show a trend line" checked={!!widget.trend} onChange={(trend) => onChange({ trend })} />
      <fieldset className="dw-checks">
        <legend>Color by value</legend>
        {rules.map((r, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rules have no id and keep their order
          <div key={i} className="dw-rule">
            <select aria-label={`Rule ${i + 1}: when`} value={r.op} onChange={(e) => setRule(i, { op: e.target.value as Threshold["op"] })}>
              <option value=">=">At least</option>
              <option value="<=">At most</option>
            </select>
            <NumberInput label={`Rule ${i + 1}: value`} value={r.value} onChange={(value) => value !== null && setRule(i, { value })} />
            <select aria-label={`Rule ${i + 1}: color`} value={r.tone} onChange={(e) => setRule(i, { tone: e.target.value as WidgetTone })}>
              {TONES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            <button type="button" className="icon-btn" aria-label={`Remove rule ${i + 1}`} onClick={() => onChange({ thresholds: rules.filter((_, n) => n !== i) })}>
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
        {rules.length < 5 && (
          <button type="button" className="link" onClick={() => onChange({ thresholds: [...rules, { op: ">=", value: 0, tone: "green" }] })}>
            Add a color rule
          </button>
        )}
      </fieldset>
    </>
  );
}

function DaysPick({ widget, onChange }: { widget: Widget; onChange: Change }) {
  const days = widget.days ?? 7;
  return (
    <Pick label="Look ahead" value={days} onChange={(v) => onChange({ days: Number(v) })}>
      {[...new Set([...DAYS_AHEAD, days])].sort((a, b) => a - b).map((n) => (
        <option key={n} value={n}>
          {daysLabel(n)}
        </option>
      ))}
    </Pick>
  );
}

/** Page titles for ids, for the settings that only keep ids. */
function usePages(ids: string[]) {
  const [pages, setPages] = useState<Record<string, Page | null>>({});
  const key = ids.join();
  useEffect(() => {
    let alive = true;
    for (const id of key ? key.split(",") : [])
      ipc
        .pageGet(id)
        .then((p) => alive && setPages((s) => ({ ...s, [id]: p.deletedAt ? null : p })))
        .catch(() => alive && setPages((s) => ({ ...s, [id]: null })));
    return () => {
      alive = false;
    };
  }, [key]);
  return pages;
}

function PageName({ page }: { page: Page | null | undefined }) {
  if (page === undefined) return <Loading />;
  if (!page) return <span className="dw-lost">Page no longer available</span>;
  return (
    <span className="dw-page-name">
      <PageGlyph page={page} size={14} />
      {page.title || "Untitled"}
    </span>
  );
}

function PageSource({ widget, onChange }: { widget: Widget; onChange: Change }) {
  const pages = usePages(widget.pageId ? [widget.pageId] : []);
  return (
    <>
      <p>
        <PageName page={widget.pageId ? pages[widget.pageId] : null} />
      </p>
      <PagePicker label="Show another page" exclude={widget.pageId ? [widget.pageId] : []} onPick={(pageId) => onChange({ pageId })} />
    </>
  );
}

function LinksShow({ widget, onChange }: { widget: Widget; onChange: Change }) {
  const mode = widget.linksMode ?? "chosen";
  const ids = widget.pageIds ?? [];
  const pages = usePages(mode === "chosen" ? ids : []);
  return (
    <>
      <Pick label="List" value={mode} onChange={(v) => onChange({ linksMode: v as Widget["linksMode"] })}>
        <option value="recent">Recent pages</option>
        <option value="favorites">Favourite pages</option>
        <option value="chosen">Chosen pages</option>
      </Pick>
      {mode === "chosen" && (
        <>
          <ul className="dw-chosen">
            {ids.map((id) => (
              <li key={id}>
                <PageName page={pages[id]} />
                <button type="button" className="icon-btn" aria-label={`Remove ${pages[id]?.title || "page"}`} onClick={() => onChange({ pageIds: ids.filter((x) => x !== id) })}>
                  <Icon name="close" size={14} />
                </button>
              </li>
            ))}
          </ul>
          {ids.length < 50 && <PagePicker label="Add a page" exclude={ids} onPick={(id) => onChange({ pageIds: [...ids, id] })} />}
        </>
      )}
    </>
  );
}

function Appearance({ widget, onChange }: { widget: Widget; onChange: Change }) {
  const [choosing, setChoosing] = useState(false);
  const section = widget.type === "section";
  return (
    <section aria-label="Appearance">
      <h3>Appearance</h3>
      <label className="field">
        <span>Title</span>
        <input value={widget.title ?? ""} maxLength={80} placeholder={widget.type === "text" || section ? "None" : "Automatic"} onChange={(e) => onChange({ title: e.target.value })} />
      </label>
      {!section && <Check label="Hide the title" checked={!!widget.hideTitle} onChange={(hideTitle) => onChange({ hideTitle })} />}
      <div className="dw-icon-row">
        <button type="button" className="btn" aria-expanded={choosing} onClick={() => setChoosing((v) => !v)}>
          {widget.icon && <PageGlyph page={{ kind: "dashboard", icon: widget.icon }} />}
          {widget.icon ? "Change icon" : "Add icon"}
        </button>
        {widget.icon && (
          <button type="button" className="link" onClick={() => onChange({ icon: null })}>
            Remove icon
          </button>
        )}
      </div>
      {choosing && (
        <EmojiPicker
          scrollable
          value={widget.icon}
          onSelect={(icon) => {
            onChange({ icon });
            setChoosing(false);
          }}
        />
      )}
      <fieldset className="dw-tones">
        <legend>Accent color</legend>
        {[{ value: null, label: "None" }, ...TONES].map((t) => (
          <label key={t.label}>
            <input type="radio" name={`tone-${widget.id}`} checked={(widget.tone ?? null) === t.value} onChange={() => onChange({ tone: t.value })} />
            {t.value && <span className="dw-swatch" style={{ background: `var(--tone-${t.value})` }} aria-hidden="true" />}
            {t.label}
          </label>
        ))}
      </fieldset>
      {!section && <Check label="Plain background, without a card" checked={!!widget.plain} onChange={(plain) => onChange({ plain })} />}
    </section>
  );
}

/** Edits one widget beside the grid; every change shows at once. */
export function WidgetSettings({
  widget,
  detail,
  refs,
  details,
  fetchDetail,
  filters,
  onChange,
  onRemove,
  onClose,
}: {
  widget: Widget;
  detail: DatabaseDetail | undefined;
  refs: DatabaseRef[] | null;
  details: Record<string, DatabaseDetail>;
  fetchDetail: (ref: DatabaseRef) => Promise<DatabaseDetail>;
  filters: SharedFilter[];
  onChange: Change;
  onRemove: () => void;
  onClose: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  // Focus moves in when the panel opens or turns to another widget, and goes back when it closes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: widget.id is the trigger
  useEffect(() => {
    if (panel.current?.contains(document.activeElement)) return;
    opener.current = document.activeElement as HTMLElement | null;
    close.current?.focus();
  }, [widget.id]);
  useEffect(
    () => () => {
      const now = document.activeElement;
      // A click elsewhere already chose where focus goes.
      if ((!now || now === document.body || panel.current?.contains(now)) && opener.current?.isConnected) opener.current.focus();
    },
    [],
  );

  const type = widget.type;
  const props = detail?.properties;
  const fromDatabase = type === "chart" || type === "linked_view" || type === "progress" || type === "upcoming" || type === "quick_add";
  const filtered = type === "chart" || type === "linked_view" || type === "progress" || type === "upcoming";
  const spec = type === "chart" && props ? (widget.chart ?? defaultChartSpec(props)) : null;
  const rule = props ? doneRule(props) : null;
  const auto = rule ? (rule.kind === "status" ? `${rule.property.name} is finished` : `${rule.property.name} is checked`) : null;
  const waiting = fromDatabase && !detail && (
    <p className="picker-muted">
      <Loading />
    </p>
  );
  const hasShow = type !== "page" && type !== "section" && type !== "unsupported";

  return (
    <aside
      ref={panel}
      className="dw-panel"
      aria-label="Widget settings"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.stopPropagation();
        onClose();
      }}
    >
      <header className="dw-panel-head">
        <h2>{type === "chart" && widget.chart?.chartType === "kpi" ? "Number" : NAMES[type]}</h2>
        <button ref={close} type="button" className="icon-btn" aria-label="Close widget settings" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>

      {(fromDatabase || type === "calendar" || type === "page") && (
        <section aria-label="Source">
          <h3>Source</h3>
          {fromDatabase && <DatabaseSource widget={widget} detail={detail} refs={refs} fetchDetail={fetchDetail} onChange={onChange} />}
          {type === "upcoming" && refs && <ExtraSources widget={widget} refs={refs} details={details} fetchDetail={fetchDetail} onChange={onChange} />}
          {type === "calendar" && <CalendarSource widget={widget} onChange={onChange} />}
          {type === "page" && <PageSource widget={widget} onChange={onChange} />}
        </section>
      )}

      {hasShow && (
        <section aria-label="Display">
          <h3>Display</h3>
          {waiting}
          {type === "text" && (
            <label className="field">
              <span>Text</span>
              <textarea rows={8} maxLength={5000} value={widget.text ?? ""} onChange={(e) => onChange({ text: e.target.value })} />
            </label>
          )}
          {spec && props && (
            <>
              {gone(props, spec.xPropertyId, spec.groupPropertyId, spec.aggregation === "count" ? null : spec.yPropertyId) && <Deleted>A property this chart used was deleted. Choose another.</Deleted>}
              <ChartSettings spec={spec} props={props} onChange={(chart) => onChange({ chart })} />
              {spec.chartType === "kpi" && <NumberShow widget={widget} props={props} onChange={onChange} />}
            </>
          )}
          {type === "progress" && props && (
            <>
              <FilterButton label="What counts as done" filter={widget.goal} props={props} onChange={(goal) => onChange({ goal })} />
              {!widget.goal && <p className="picker-muted">{auto ? `Done means ${auto}.` : "Choose what counts as done to start."}</p>}
              <DatePick label="Due by" props={dateProps(props)} none="No target date" value={widget.datePropertyId} onChange={(datePropertyId) => onChange({ datePropertyId })} />
            </>
          )}
          {type === "upcoming" && props && (
            <>
              <DatePick label="Date" props={dateProps(props)} value={widget.datePropertyId} onChange={(datePropertyId) => onChange({ datePropertyId })} />
              <DaysPick widget={widget} onChange={onChange} />
              <Check label="Include calendar events" checked={!!widget.events} onChange={(events) => onChange({ events })} />
              <PropertyChecks label="Show on each row" choices={props.filter((p) => p.type !== "title")} props={props} value={widget.propertyIds ?? []} onChange={(propertyIds) => onChange({ propertyIds })} />
              <p className="picker-muted">{auto ? `Late records stay listed until ${auto}.` : "Add a status or checkbox property to tick records off here."}</p>
            </>
          )}
          {type === "quick_add" && props && <PropertyChecks label="Extra fields to fill in" choices={props.filter((p) => FILLABLE.includes(p.type))} props={props} value={widget.propertyIds ?? []} onChange={(propertyIds) => onChange({ propertyIds })} />}
          {type === "calendar" && <DaysPick widget={widget} onChange={onChange} />}
          {type === "linked_view" && <Check label="Show the toolbar and New button" checked={!!widget.tools} onChange={(tools) => onChange({ tools })} />}
          {type === "links" && <LinksShow widget={widget} onChange={onChange} />}
        </section>
      )}

      {(filtered || type === "quick_add") && (
        <section aria-label="Filter">
          <h3>Filter</h3>
          {filtered && props && <FilterButton label="Only include" filter={widget.filter} props={props} onChange={(filter) => onChange({ filter })} />}
          <Check label={type === "quick_add" ? "Don't fill in the dashboard's filters" : "Ignore the dashboard's filters"} checked={!!widget.ignoreFilters} onChange={(ignoreFilters) => onChange({ ignoreFilters })} />
          {filters.length === 0 && <p className="picker-muted">The dashboard has no filters now.</p>}
        </section>
      )}

      <Appearance widget={widget} onChange={onChange} />

      <button type="button" className="btn danger" onClick={onRemove}>
        Remove widget
      </button>
    </aside>
  );
}
