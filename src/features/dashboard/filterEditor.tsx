import { useEffect, useState } from "react";
import { DateField } from "../../components/DateField";
import { DateRangeField } from "../../components/DateRangeField";
import { Popover, type Anchor } from "../../components/Popover";
import { SearchField } from "../../components/SearchField";
import { ipc, toAppError } from "../../lib/ipc";
import type { DatabaseDetail, DatabaseRef, DatePreset, Property, RecordLink, SharedFilter, Widget } from "../../types";
import { optionsOf } from "../database/model";
import { bind, compatibleProperties, coverage, currentName, DATE_PRESETS, DAY_PRESETS, hasValue, MAX_VALUES, namesOf, recordsOf, withValue, type DateValue, type FilterChoice } from "./sharedFilters";
import { titleOf } from "./widgetTitle";
import { isoDay } from "./widgetRules";

/** Long lists get a search field. */
const SEARCH_OVER = 8;

function Checks({ items, chosen, onToggle, empty }: { items: { key: string; label: string }[]; chosen: string[]; onToggle: (key: string) => void; empty: string }) {
  const full = chosen.length >= MAX_VALUES;
  return (
    <>
      <div className="dash-checks">
        {items.length === 0 && <p className="picker-empty">{empty}</p>}
        {items.map((i) => (
          <label key={i.key} className="dash-check">
            <input type="checkbox" checked={chosen.includes(i.key)} disabled={full && !chosen.includes(i.key)} onChange={() => onToggle(i.key)} />
            <span>{i.label}</span>
          </label>
        ))}
      </div>
      {full && <p className="picker-muted">A filter takes at most {MAX_VALUES} values.</p>}
    </>
  );
}

const toggled = <T,>(list: T[], item: T, is: (x: T) => boolean) => (list.some(is) ? list.filter((x) => !is(x)) : [...list, item]);

function OptionValues({ names, options, onChange }: { names: string[]; options: string[]; onChange: (names: string[]) => void }) {
  const [query, setQuery] = useState("");
  const shown = options.filter((o) => o.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      {options.length > SEARCH_OVER && <SearchField className="picker-search" value={query} placeholder="Search options" aria-label="Search options" onChange={(e) => setQuery(e.target.value)} />}
      <Checks items={shown.map((o) => ({ key: o, label: o }))} chosen={names} empty={options.length ? "No options match." : "There are no options yet."} onToggle={(o) => onChange(toggled(names, o, (x) => x === o))} />
    </>
  );
}

function RecordValues({ filter, target, onChange }: { filter: SharedFilter; target: string; onChange: (value: unknown) => void }) {
  const chosen = recordsOf(filter);
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [found, setFound] = useState<RecordLink[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const t = window.setTimeout(() => {
      ipc
        .recordLookup(target, query, 20)
        .then((r) => !cancelled && (setFound(r), setFailed(null)))
        .catch((e) => !cancelled && setFailed(toAppError(e).message));
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [target, query, attempt]);

  // Chosen records stay listed whatever is searched, so they can always be unticked.
  const items = [...chosen.map((r) => ({ id: r.id, title: r.title })), ...(found ?? []).filter((r) => !chosen.some((c) => c.id === r.id))];
  return (
    <>
      <SearchField className="picker-search" value={query} placeholder="Search records" aria-label="Search records" onChange={(e) => setQuery(e.target.value)} />
      {failed && (
        <p className="error-text" role="alert">
          Records could not be searched. {failed}{" "}
          <button type="button" className="link" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </p>
      )}
      <Checks
        items={items.map((r) => ({ key: r.id, label: r.title || "Untitled" }))}
        chosen={chosen.map((r) => r.id)}
        empty={found === null ? "Loading…" : query ? "No records match." : "The related database has no records."}
        onToggle={(id) => onChange(toggled(chosen, { id, title: items.find((r) => r.id === id)?.title ?? "", databaseId: target }, (x) => x.id === id))}
      />
    </>
  );
}

const modeOf = (v: DateValue): string => {
  if (typeof v === "number") return `days:${v}`;
  if ("preset" in v) return `preset:${v.preset}`;
  return "from" in v && "to" in v ? "range" : "from" in v ? "from" : "until";
};

function DateValues({ value, onChange }: { value: DateValue; onChange: (value: DateValue) => void }) {
  const mode = modeOf(value);
  const today = isoDay(new Date());
  const range = typeof value === "number" || "preset" in value ? {} : value;
  const days = typeof value === "number" && !DAY_PRESETS.some((d) => d.value === value) ? [{ value, label: `${value > 0 ? "Last" : "Next"} ${Math.abs(value)} days` }] : [];
  const pick = (m: string) => {
    const [kind, arg] = m.split(":");
    if (kind === "days") onChange(Number(arg));
    else if (kind === "preset") onChange({ preset: arg as DatePreset });
    else if (kind === "range") onChange({ from: range.from || today, to: range.to || range.from || today });
    else if (kind === "from") onChange({ from: range.from || today });
    else onChange({ to: range.to || today });
  };
  return (
    <>
      <select aria-label="Time range" value={mode} onChange={(e) => pick(e.target.value)}>
        {DATE_PRESETS.map((p) => (
          <option key={p.value} value={`preset:${p.value}`}>
            {p.label}
          </option>
        ))}
        {[...DAY_PRESETS, ...days].map((d) => (
          <option key={d.value} value={`days:${d.value}`}>
            {d.label}
          </option>
        ))}
        <option value="range">Custom range</option>
        <option value="from">From a date</option>
        <option value="until">Until a date</option>
      </select>
      {mode === "range" && <DateRangeField start={range.from ?? ""} end={range.to ?? ""} allDay maxDays={36_500} onChange={(r) => onChange({ from: r.start, to: r.end })} />}
      {mode === "from" && <DateField label="First day" value={range.from ?? ""} onChange={(from) => onChange({ from })} />}
      {mode === "until" && <DateField label="Last day" value={range.to ?? ""} onChange={(to) => onChange({ to })} />}
    </>
  );
}

function WhereItApplies({ draft, target, details, widgets, onChange }: { draft: SharedFilter; target?: string; details: DatabaseDetail[]; widgets: Widget[]; onChange: (next: SharedFilter) => void }) {
  const skipped = coverage(draft, widgets, details).skipped;
  const usable = (props: Property[]) => compatibleProperties(draft, props).filter((p) => draft.type !== "relation" || !target || p.config.targetDatabaseId === target);
  const chosen = (d: DatabaseDetail): string => {
    const b = draft.bindings?.[d.database.id];
    if (b?.off) return "off";
    const list = usable(d.properties);
    return (list.find((p) => p.id === b?.propertyId) ?? list.find((p) => p.name.trim().toLowerCase() === draft.propertyName.trim().toLowerCase()))?.id ?? "";
  };
  const map = (db: string, v: string) => onChange({ ...draft, bindings: { ...draft.bindings, [db]: v === "off" ? { off: true } : { propertyId: v } } });
  const nameOf = (w: Widget) => {
    const d = details.find((x) => x.database.id === w.databaseId);
    return titleOf(w, d, d && ({ title: d.page.title } as DatabaseRef)) || "Widget";
  };
  return (
    <fieldset className="dash-where">
      <legend>Where it applies</legend>
      {details.map((d) => (
        <label key={d.database.id} className="dash-map">
          <span>{d.page.title || "Untitled"}</span>
          <select value={chosen(d)} onChange={(e) => map(d.database.id, e.target.value)}>
            {chosen(d) === "" && (
              <option value="" disabled>
                No matching property
              </option>
            )}
            {usable(d.properties).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="off">Don't filter</option>
          </select>
        </label>
      ))}
      {skipped.length > 0 && (
        <>
          <p className="picker-muted">Not filtered:</p>
          <ul className="dash-skipped">
            {skipped.map((s) => (
              <li key={s.widget.id}>
                <b>{nameOf(s.widget)}</b> <span>{s.why}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </fieldset>
  );
}

export function FilterEditor({
  choice,
  filter,
  isNew,
  details,
  widgets,
  anchor,
  onSave,
  onRemove,
  onKeep,
  onClose,
}: {
  choice: FilterChoice;
  filter: SharedFilter;
  isNew?: boolean;
  details: DatabaseDetail[];
  widgets: Widget[];
  anchor: Anchor;
  onSave: (f: SharedFilter) => void;
  onRemove?: () => void;
  onKeep?: (f: SharedFilter) => void;
  onClose: () => void;
}) {
  // An old filter is read by name once, here, and saved by id from then on.
  const [draft, setDraft] = useState<SharedFilter>(() => (isNew ? filter : bind(filter, details)));
  const set = (value: unknown) => setDraft((d) => withValue(d, value, details));
  const name = currentName(draft, details);
  const bound = details.flatMap((d) => d.properties.filter((p) => p.id === draft.bindings?.[d.database.id]?.propertyId || p.name.trim().toLowerCase() === draft.propertyName.trim().toLowerCase()));
  const target = draft.type === "relation" ? (recordsOf(draft)[0]?.databaseId ?? choice.target ?? bound.find((p) => p.config.targetDatabaseId)?.config.targetDatabaseId) : undefined;
  const options = [...new Set([...namesOf(draft), ...bound.flatMap((p) => optionsOf(p).map((o) => o.name)), ...(bound.length ? [] : choice.options)])];
  const known = draft.type !== "unsupported";
  const ready = known && hasValue(draft);

  return (
    <Popover anchor={anchor} onClose={onClose} label={`Filter by ${name}`} className="picker dash-filter-editor">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onSave(bind(draft, details));
        }}
        onKeyDown={(e) => {
          if (!(e.target instanceof HTMLElement)) return;
          // Escape in a date picker closes the picker, not the whole editor; Enter in it must not save.
          if (e.key === "Escape" && e.target.closest("[popover]")) e.stopPropagation();
          if (e.key === "Enter" && e.target.closest("[popover]") && e.target.tagName === "INPUT") e.preventDefault();
        }}
      >
        <div className="picker-group">{name}</div>
        {!known && <p className="picker-muted">This version of Suivelle cannot read this filter. It is kept as it is.</p>}
        {draft.type === "option" && <OptionValues names={namesOf(draft)} options={options} onChange={set} />}
        {draft.type === "relation" && target && <RecordValues filter={draft} target={target} onChange={set} />}
        {draft.type === "checkbox" && (
          <select aria-label="Checkbox value" value={draft.value === true ? "yes" : "no"} onChange={(e) => set(e.target.value === "yes")}>
            <option value="yes">Checked</option>
            <option value="no">Unchecked</option>
          </select>
        )}
        {draft.type === "text" && <input aria-label="Text to match" value={String(draft.value ?? "")} maxLength={200} placeholder="Contains…" onChange={(e) => set(e.target.value)} />}
        {draft.type === "date_days" && <DateValues value={draft.value as DateValue} onChange={set} />}
        {known && <WhereItApplies draft={draft} target={target} details={details} widgets={widgets} onChange={setDraft} />}
        <div className="picker-actions">
          {onRemove && (
            <button type="button" className="btn danger" onClick={onRemove}>
              Remove
            </button>
          )}
          {onKeep && (
            <button type="button" className="btn" disabled={!ready} onClick={() => onKeep(bind(draft, details))}>
              Save filter
            </button>
          )}
          {known && (
            <button type="submit" className="btn primary" disabled={!ready}>
              {isNew ? "Add filter" : "Update"}
            </button>
          )}
        </div>
      </form>
    </Popover>
  );
}
