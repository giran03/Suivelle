import { useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import { anchorOf, type Anchor } from "../../components/Popover";
import { READ_ONLY } from "../../lib/access";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import type { DatabaseDetail, Property, RecordRow, Widget } from "../../types";
import { CellContent } from "../database/cells";
import { DateEditor, OptionPicker, parseEntry, RelationPicker } from "../database/editors";
import { isOptionType, isTextEntry, linksOf, TYPE_META } from "../database/model";
import "../database/database.css";
import { useDashboardInfo } from "./context";
import { openFrom } from "./openFrom";
import { prefill } from "./sharedFilters";

/** Widgets whose filter values were switched off, until the app is closed. */
const switchedOff = new Set<string>();

function Field({ prop, value, onChange }: { prop: Property; value: unknown; onChange: (v: unknown) => void }) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  /** Options made here, until the database is read again. */
  const [made, setMade] = useState<NonNullable<Property["config"]["options"]>>([]);
  const setError = useWorkspace((s) => s.setError);
  const close = () => setAnchor(null);
  if (prop.type === "checkbox")
    return (
      <label className="dw-field check-field">
        <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked || undefined)} />
        <span>{prop.name}</span>
      </label>
    );
  if (isTextEntry(prop.type))
    return (
      <label className="dw-field">
        <span>{prop.name}</span>
        <input value={typeof value === "string" ? value : ""} inputMode={prop.type === "number" ? "decimal" : undefined} onChange={(e) => onChange(e.target.value || undefined)} />
      </label>
    );
  const known = prop.config.options ?? [];
  const current = { ...prop, config: { ...prop.config, options: [...known, ...made.filter((o) => !known.some((k) => k.id === o.id))] } };
  const links = prop.type === "relation" ? linksOf(Array.isArray(value) ? value.map((id) => ({ id, title: "" })) : []) : [];
  const empty = value === undefined || value === null || (Array.isArray(value) && !value.length);
  return (
    <div className="dw-field">
      <span aria-hidden="true">{prop.name}</span>
      <button type="button" className="dw-field-value" aria-haspopup="dialog" aria-label={`Set ${prop.name}`} onClick={(e) => setAnchor(anchorOf(e.currentTarget))}>
        {empty ? (
          <span className="picker-muted">Empty</span>
        ) : prop.type === "relation" ? (
          `${links.length} linked`
        ) : (
          <CellContent prop={current} row={{ id: "", values: { [prop.id]: value }, title: "" } as unknown as RecordRow} />
        )}
      </button>
      {anchor && isOptionType(prop.type) && (
        <OptionPicker
          prop={current}
          current={value}
          multi={prop.type === "multi_select"}
          anchor={anchor}
          onChange={(v) => onChange(v ?? undefined)}
          onCreate={async (name) => {
            try {
              const updated = await ipc.propertyUpdate({ id: prop.id, config: { options: [...(current.config.options ?? []), { name, color: "gray", group: "todo" }] } });
              const option = updated.config.options?.find((o) => o.name === name) ?? null;
              if (option) setMade((all) => [...all, option]);
              return option;
            } catch (e) {
              setError(toAppError(e).message);
              return null;
            }
          }}
          onClose={close}
        />
      )}
      {anchor && prop.type === "date" && <DateEditor current={value ?? null} anchor={anchor} onChange={(v) => onChange(v ?? undefined)} onClose={close} />}
      {anchor && prop.type === "relation" && <RelationPicker prop={prop} current={links} anchor={anchor} excludeId="" onChange={(ids) => onChange(ids)} onClose={close} />}
    </div>
  );
}

/** A field that adds a record to a database without leaving the dashboard. */
export function QuickAddBody({ widget, detail }: { widget: Widget; detail: DatabaseDetail }) {
  const info = useDashboardInfo();
  const [title, setTitle] = useState("");
  const [extra, setExtra] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [off, setOff] = useState(() => switchedOff.has(widget.id));
  const [added, setAdded] = useState<{ title: string; pageId: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const name = detail.page.title || "Untitled";
  const fields = (widget.propertyIds ?? []).flatMap((id) => detail.properties.find((p) => p.id === id && p.type !== "title" && TYPE_META[p.type].editable && p.type !== "button") ?? []);
  // What the reader typed or chose wins over the filters.
  const filled = widget.ignoreFilters || !info ? [] : prefill(info.filters, detail).filter((f) => extra[f.property.id] === undefined);

  const toggle = (next: boolean) => {
    if (next) switchedOff.add(widget.id);
    else switchedOff.delete(widget.id);
    setOff(next);
  };

  const add = async () => {
    const value = title.trim();
    if (!value || busy) return;
    const values: Record<string, unknown> = off ? {} : Object.fromEntries(filled.map((f) => [f.property.id, f.value]));
    for (const p of fields) {
      const v = extra[p.id];
      if (v === undefined) continue;
      if (typeof v === "string" && isTextEntry(p.type)) {
        const parsed = parseEntry(p.type, v);
        if ("error" in parsed) return setProblem(`${p.name}: ${parsed.error}`);
        values[p.id] = parsed.value;
      } else values[p.id] = v;
    }
    setProblem("");
    setBusy(true);
    const { setError, notify } = useWorkspace.getState();
    try {
      const templates = await ipc.recordTemplateList(detail.database.id).catch(() => []);
      const template = templates.find((t) => t.isDefault);
      // Creating a record refuses links to other records, so those are written once it exists.
      const links = detail.properties.filter((p) => p.type === "relation" && values[p.id] !== undefined).map((p) => [p, values[p.id]] as const);
      for (const [p] of links) delete values[p.id];
      const row = await ipc.recordCreate({ databaseId: detail.database.id, title: value, ...(Object.keys(values).length ? { values } : {}), ...(template ? { templateId: template.id } : {}) });
      // The record is there by now: a link that fails is reported, and adding again would make a second one.
      for (const [p, v] of links) await ipc.recordSetValue(row.id, p.id, v).catch((e) => setError(`Added, but ${p.name} was not set. ${toAppError(e).message}`));
      setAdded({ title: value, pageId: row.pageId });
      setTitle("");
      setExtra({});
      input.current?.focus();
      notify(`Added “${value}” to ${name}.`, async () => {
        await ipc.pageDelete(row.pageId);
        setAdded((a) => (a?.pageId === row.pageId ? null : a));
      });
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const sets = filled.map((f) => `${f.property.name} to ${f.label.slice(f.property.name.length + " is ".length)}`).join(", ");
  return (
    <form
      className="dw-add"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <div className="dw-add-row">
        <input ref={input} value={title} maxLength={500} disabled={READ_ONLY} placeholder={`Add to ${name}…`} aria-label={`New record in ${name}`} onChange={(e) => setTitle(e.target.value)} />
        <button type="submit" className="btn primary" disabled={!title.trim() || busy}>
          Add
        </button>
      </div>
      {filled.length > 0 && !READ_ONLY && (
        <p className="dw-add-sets">
          <Icon name="filter" size={12} />
          <span>{off ? "Filter values are not set on new records." : `Also sets ${sets}.`}</span>
          <button type="button" className="link" onClick={() => toggle(!off)}>
            {off ? "Set them" : "Don't set"}
          </button>
        </p>
      )}
      {fields.length > 0 && !READ_ONLY && (
        <div className="dw-fields">
          {fields.map((p) => (
            <Field key={p.id} prop={p} value={extra[p.id]} onChange={(v) => setExtra((x) => ({ ...x, [p.id]: v }))} />
          ))}
        </div>
      )}
      {problem && (
        <p className="error-text" role="alert">
          {problem}
        </p>
      )}
      <p className="dw-add-note" role="status">
        {added && (
          <>
            Added{" "}
            <button type="button" className="link" onClick={(e) => openFrom(added.pageId, e)}>
              {added.title}
            </button>
          </>
        )}
      </p>
    </form>
  );
}
