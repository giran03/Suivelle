import { useRef, useState } from "react";
import "./filters.css";
import { MAX_FILTERS } from "./limits";
import { Icon } from "../../components/Icon";
import { Popover, anchorOf, type Anchor } from "../../components/Popover";
import type { DatabaseDetail, SharedFilter, Widget } from "../../types";
import { FilterEditor } from "./filterEditor";
import { bindAll, choicesFrom, coverage, currentName, currentOptions, defaultValue, describe, newFilterId, type FilterChoice } from "./sharedFilters";

const ICONS = { option: "tag", checkbox: "todo", text: "text", relation: "link", date_days: "calendar", unsupported: "filter" } as const;

/** The databases the widgets read; others may be loaded only because a picker looked at them. */
function readBy(widgets: Widget[], databases: DatabaseDetail[]): DatabaseDetail[] {
  const ids = new Set(widgets.flatMap((w) => [w.databaseId, ...(w.sources ?? []).map((s) => s.databaseId)]));
  return databases.filter((d) => ids.has(d.database.id));
}

/** The dashboard's shared filters: chips that narrow every widget at once. */
export function FiltersBar({
  filters,
  databases,
  widgets,
  temporary,
  editable,
  onChange,
  onSave,
  onReset,
  onKeep,
}: {
  filters: SharedFilter[];
  databases: DatabaseDetail[];
  widgets: Widget[];
  /** The filters shown are not the saved ones. */
  temporary: boolean;
  editable: boolean;
  onChange: (next: SharedFilter[]) => void;
  onSave: () => void;
  onReset: () => void;
  onKeep?: (f: SharedFilter) => void;
}) {
  const used = readBy(widgets, databases);
  const choices = choicesFrom(used.map((d) => d.properties));
  const [adding, setAdding] = useState<Anchor | null>(null);
  const [picked, setPicked] = useState<{ choice: FilterChoice; filter: SharedFilter; anchor: Anchor } | null>(null);
  const [editing, setEditing] = useState<{ id: string; anchor: Anchor } | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const edited = editing && filters.find((f) => f.id === editing.id);
  // Saving is also when an older filter gets its ids.
  const change = (next: SharedFilter[]) => onChange(bindAll(next, used));
  const choiceOf = (f: SharedFilter): FilterChoice =>
    choices.find((c) => c.type === f.type && c.name.toLowerCase() === currentName(f, used).toLowerCase()) ?? { name: f.propertyName, type: f.type, options: f.type === "option" ? currentOptions(f, used) : [] };
  /** The chip that opened the editor may be gone; do not leave a keyboard user nowhere. */
  const refocus = () => requestAnimationFrame(() => document.activeElement === document.body && addButton.current?.focus());

  return (
    <div
      className="dash-filterbar"
      role="group"
      aria-label="Dashboard filters"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !temporary || e.defaultPrevented) return;
        e.preventDefault();
        onReset();
        refocus();
      }}
    >
      {temporary && <span className="dash-temporary">Temporary</span>}
      {filters.map((f) => {
        const { applies, skipped } = coverage(f, widgets, used);
        const total = applies.length + skipped.length;
        const text = describe(f, used);
        const reach = skipped.length ? `Filters ${applies.length} of ${total} widgets.` : "";
        return (
          <button
            key={f.id}
            type="button"
            className={`chip on dash-chip${temporary ? " temporary" : ""}`}
            title={reach ? `${text}. ${reach}` : text}
            aria-label={`Filter: ${text}. ${reach} ${temporary ? "Temporary. " : ""}Change it.`.replace(/ +/g, " ")}
            aria-haspopup="dialog"
            onClick={(e) => setEditing({ id: f.id, anchor: anchorOf(e.currentTarget) })}
          >
            <Icon name="filter" size={12} />
            <span className="dash-chip-text">{text}</span>
            {reach && (
              <span className="dash-chip-reach">
                {applies.length} of {total}
              </span>
            )}
          </button>
        );
      })}
      {choices.length > 0 && filters.length < MAX_FILTERS && (
        <button ref={addButton} type="button" className="tbtn" aria-haspopup="menu" onClick={(e) => setAdding(anchorOf(e.currentTarget))}>
          <Icon name="plus" size={14} />
          Filter
        </button>
      )}
      {temporary && (
        <>
          {editable && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                onSave();
                refocus();
              }}
            >
              Save filters
            </button>
          )}
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              onReset();
              refocus();
            }}
          >
            Reset
          </button>
        </>
      )}
      {filters.length > 1 && (
        <button
          type="button"
          className="link"
          onClick={() => {
            onChange([]);
            refocus();
          }}
        >
          Clear all
        </button>
      )}
      {adding && (
        <Popover anchor={adding} onClose={() => setAdding(null)} label="Filter by" className="picker view-types">
          <div className="picker-group">Filter every widget by</div>
          {choices.map((c) => (
            <button
              key={c.name}
              type="button"
              className="view-type"
              onClick={(e) => {
                const anchor = anchorOf(e.currentTarget);
                setAdding(null);
                setPicked({ choice: c, anchor, filter: { id: newFilterId(), propertyName: c.name, type: c.type, value: defaultValue(c) } });
              }}
            >
              <Icon name={ICONS[c.type]} />
              <span>
                <b>{c.name}</b>
              </span>
            </button>
          ))}
        </Popover>
      )}
      {picked && (
        <FilterEditor
          isNew
          choice={picked.choice}
          filter={picked.filter}
          details={used}
          widgets={widgets}
          anchor={picked.anchor}
          onClose={() => setPicked(null)}
          onSave={(f) => {
            setPicked(null);
            change([...filters, f]);
          }}
        />
      )}
      {editing && edited && (
        <FilterEditor
          key={edited.id}
          choice={choiceOf(edited)}
          filter={edited}
          details={used}
          widgets={widgets}
          anchor={editing.anchor}
          onClose={() => setEditing(null)}
          onSave={(f) => {
            setEditing(null);
            change(filters.map((x) => (x.id === f.id ? f : x)));
          }}
          onRemove={() => {
            setEditing(null);
            onChange(filters.filter((x) => x.id !== edited.id));
            refocus();
          }}
          onKeep={
            temporary && editable && onKeep
              ? (f) => {
                  setEditing(null);
                  onKeep(f);
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
