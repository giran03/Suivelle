import { useEffect, useState } from "react";
import { Icon, type IconName } from "../../components/Icon";
import { ipc, toAppError } from "../../lib/ipc";
import type { DbView, Property, RecordRow, TemplateInfo, TemplatePreview as Preview, Widget } from "../../types";
import { Chart } from "../charts/Chart";
import { fullNumber } from "../charts/chartModel";
import { CellContent } from "../database/cells";
import { VIEW_META } from "../database/ViewTabs";
import { byDate, databaseOf, dayLabel, daysFrom, eventsWithin, groupsOf, pagesOf, readBlocks, shownProps, splitViews, upcomingRows, writtenRecord, type Database, type PreviewBlock } from "./previewModel";
import "../database/database.css";
import "./preview.css";

/** Previews built this session. Dates are counted from today, so a new day asks again. */
const cache = new Map<string, Preview>();
const cacheKey = (id: string) => `${new Date().toDateString()} ${id}`;

function Lines({ blocks }: { blocks: PreviewBlock[] }) {
  return (
    <div className="tpv-lines">
      {blocks.map((b) => {
        switch (b.type) {
          case "heading_1":
          case "heading_2":
          case "heading_3":
            return <p key={b.id} className={`tpv-heading${b.type === "heading_3" ? " small" : ""}`} role="heading" aria-level={b.type === "heading_3" ? 5 : 4}>{b.text}</p>;
          case "todo":
            return (
              <p key={b.id} className={`tpv-line${b.checked ? " done" : ""}`}>
                <span className={`check${b.checked ? " on" : ""}`} role="img" aria-label={b.checked ? "Done" : "To do"}>{b.checked && <Icon name="check" size={12} />}</span>
                <span>{b.text}</span>
              </p>
            );
          case "bullet_list":
          case "numbered_list":
          case "toggle":
            return (
              <p key={b.id} className="tpv-line">
                <span className="tpv-mark" aria-hidden={b.type !== "numbered_list"}>{b.type === "numbered_list" ? `${b.number}.` : b.type === "toggle" ? <Icon name="chevron" size={14} /> : "•"}</span>
                <span>{b.text}</span>
              </p>
            );
          case "callout":
            return <p key={b.id} className="tpv-callout" data-tone={b.tone}>{b.text}</p>;
          case "quote":
            return <p key={b.id} className="tpv-quote">{b.text}</p>;
          case "divider":
            return <hr key={b.id} />;
          default:
            return b.text ? <p key={b.id}>{b.text}</p> : <p key={b.id} className="tpv-blank">Write here</p>;
        }
      })}
    </div>
  );
}

function Cells({ row, props }: { row: RecordRow; props: Property[] }) {
  return props.map((p) => {
    const v = row.values[p.id];
    if (v === undefined || v === null || v === false) return null;
    return <span key={p.id} className="tpv-card-value" title={p.name}><CellContent prop={p} row={row} /></span>;
  });
}

function TableView({ db, view }: { db: Database; view: DbView }) {
  const props = shownProps(db, view);
  const rows = groupsOf(db, view).flatMap((g) => g.rows);
  return (
    <div className="tpv-scroll">
      <table className="tpv-table">
        <thead>
          <tr>
            <th scope="col">Name</th>
            {props.map((p) => <th key={p.id} scope="col" className={p.type === "number" ? "num" : undefined}>{p.name}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <th scope="row">{r.title}</th>
              {props.map((p) => <td key={p.id} className={p.type === "number" ? "num" : undefined}><CellContent prop={p} row={r} /></td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BoardView({ db, view }: { db: Database; view: DbView }) {
  const props = shownProps(db, view);
  return (
    <div className="tpv-scroll">
      <div className="tpv-board">
        {groupsOf(db, view).filter((g) => g.key !== "__empty" || g.rows.length).map((g) => (
          <section key={g.key} className="tpv-column" aria-label={g.name}>
            <p className="tpv-column-name"><span className="tag" data-tone={g.tone ?? "gray"}>{g.name}</span> <span className="tpv-count">{g.rows.length}</span></p>
            {g.rows.map((r) => (
              <div key={r.id} className="tpv-card">
                <b>{r.title}</b>
                <Cells row={r} props={props} />
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

function CardsView({ db, view }: { db: Database; view: DbView }) {
  const props = shownProps(db, view);
  return (
    <div className="tpv-cards">
      {groupsOf(db, view).flatMap((g) => g.rows).map((r) => (
        <div key={r.id} className="tpv-card">
          <b>{r.title}</b>
          <Cells row={r} props={props} />
        </div>
      ))}
    </div>
  );
}

interface AgendaItem { id: string; date: string; title: string; note?: React.ReactNode; late?: boolean }

/** Dated things under the day they fall on. */
function Agenda({ today, items, empty }: { today: string; items: AgendaItem[]; empty: string }) {
  if (!items.length) return <p className="tpv-empty">{empty}</p>;
  return (
    <ul className="tpv-agenda">
      {items.map((it, i) => {
        const day = it.date.slice(0, 10);
        const same = i > 0 && items[i - 1].date.slice(0, 10) === day;
        return (
          <li key={it.id}>
            <span className={`tpv-day${it.late ? " late" : ""}`}>{same ? <span className="sr-only">{dayLabel(today, day)}</span> : dayLabel(today, day)}</span>
            <span className="tpv-agenda-title">{it.title}</span>
            {it.note && <span className="tpv-agenda-note">{it.note}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function DrawnView({ p, db, view }: { p: Preview; db: Database; view: DbView }) {
  const dateId = view.config.datePropertyId;
  if (view.type === "board") return <BoardView db={db} view={view} />;
  if ((view.type === "calendar" || view.type === "timeline") && dateId) {
    const props = shownProps(db, view);
    return <Agenda today={p.today} empty="Nothing has a date." items={byDate(db.rows, dateId).map(({ row, date }) => ({ id: row.id, date, title: row.title, note: <Cells row={row} props={props} /> }))} />;
  }
  if (view.type === "gallery" || view.type === "feed") return <CardsView db={db} view={view} />;
  return <TableView db={db} view={view} />;
}

function WidgetPreview({ p, w }: { p: Preview; w: Widget }) {
  const db = databaseOf(p, w.databaseId);
  const data = p.dashboard?.charts[w.id];
  switch (w.type) {
    case "chart":
      if (!db || !data || !w.chart) return null;
      if (w.chart.chartType !== "kpi") return <Chart spec={w.chart} props={db.detail.properties} data={data} compact />;
      return (
        <p className="tpv-number">
          {fullNumber((w.chart.aggregation === "count" ? data.points[0]?.count : data.points[0]?.value) ?? 0)}
          {w.target ? <span className="tpv-note"> of {fullNumber(w.target)}</span> : null}
        </p>
      );
    case "progress": {
      const met = data?.met ?? 0;
      const all = data?.records ?? 0;
      return (
        <div className="tpv-progress">
          <p className="tpv-number">{all ? Math.floor((met / all) * 100) : 0}% <span className="tpv-note">{met} of {all} done</span></p>
          <progress value={met} max={all || 1} aria-label={w.title ?? "Progress"} />
        </div>
      );
    }
    case "upcoming": {
      const props = db?.detail.properties.filter((x) => w.propertyIds?.includes(x.id)) ?? [];
      return <Agenda today={p.today} empty="Nothing is due." items={upcomingRows(p, w).map(({ row, date }) => ({ id: row.id, date, title: row.title, late: daysFrom(p.today, date) < 0, note: <Cells row={row} props={props} /> }))} />;
    }
    case "calendar":
      return <Agenda today={p.today} empty="No events in the next days." items={eventsWithin(p, w.days ?? 7).map((e) => ({ ...e, note: e.time }))} />;
    case "quick_add":
      return (
        <div className="tpv-quick" aria-hidden="true">
          <span>New record…</span>
          {db?.detail.properties.filter((x) => w.propertyIds?.includes(x.id)).map((x) => <span key={x.id}>{x.name}</span>)}
        </div>
      );
    case "linked_view": {
      const view = db?.detail.views.find((v) => v.id === w.viewId);
      return db && view ? <DrawnView p={p} db={db} view={view} /> : null;
    }
    default:
      return null;
  }
}

function DashboardPane({ p }: { p: Preview }) {
  return (
    <div className="tpv-grid">
      {p.dashboard?.layout.widgets.map((w) => (
        <section key={w.id} className="tpv-widget" data-kind={w.type} aria-label={w.title ?? undefined} style={{ "--w": w.w, "--h": w.h } as React.CSSProperties}>
          <h4>{w.title}</h4>
          <div className="tpv-widget-body"><WidgetPreview p={p} w={w} /></div>
        </section>
      ))}
    </div>
  );
}

function DatabasePane({ p, db }: { p: Preview; db: Database }) {
  const { drawn, rest } = splitViews(db);
  const [viewId, setViewId] = useState(drawn[0]?.id);
  const view = drawn.find((v) => v.id === viewId) ?? drawn[0];
  const written = writtenRecord(p, db);
  return (
    <>
      <div className="tpv-views" role="group" aria-label="Views">
        {drawn.map((v) => (
          <button key={v.id} type="button" className="tpv-view" aria-pressed={v.id === view?.id} onClick={() => setViewId(v.id)}>
            <Icon name={VIEW_META[v.type].icon} size={14} />
            {v.name}
          </button>
        ))}
      </div>
      {view && <DrawnView p={p} db={db} view={view} />}
      {rest.length > 0 && <p className="tpv-note">Also comes with {listOf(rest.map((v) => `${v.name} (${VIEW_META[v.type].label.toLowerCase()})`))}.</p>}
      {written && (
        <section className="tpv-record" aria-label={`Inside ${written.row.title}`}>
          <h4>Every record is a page. Inside “{written.row.title}”:</h4>
          <Lines blocks={written.blocks} />
        </section>
      )}
    </>
  );
}

const listOf = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

interface Tab { id: string; label: string; icon: IconName; body: () => React.ReactNode }

function tabsOf(p: Preview): Tab[] {
  const how: Tab = { id: "how", label: "How to use it", icon: "page", body: () => <Lines blocks={readBlocks(p.blocks, pagesOf(p))} /> };
  if (!p.databases.length) return [{ ...how, label: "The page" }];
  return [
    ...(p.dashboard ? [{ id: "dashboard", label: "Dashboard", icon: "dashboard", body: () => <DashboardPane p={p} /> } as Tab] : []),
    ...p.databases.map((db): Tab => ({ id: db.detail.database.id, label: db.detail.page.title, icon: "table", body: () => <DatabasePane key={db.detail.database.id} p={p} db={db} /> })),
    ...(p.calendar
      ? [{ id: "calendar", label: p.calendar.page.title, icon: "calendar", body: () => <Agenda today={p.today} empty="No events in the next two weeks." items={eventsWithin(p, 13).map((e) => ({ ...e, note: e.time }))} /> } as Tab]
      : []),
    how,
  ];
}

/** A starter as it will look, filled with its example records. Nothing is created by looking. */
export function TemplatePreviewBody({ info }: { info: TemplateInfo }) {
  const [preview, setPreview] = useState<Preview | null>(() => cache.get(cacheKey(info.id)) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [active, setActive] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` asks again
  useEffect(() => {
    const key = cacheKey(info.id);
    if (cache.has(key)) return;
    let cancelled = false;
    ipc
      .templatePreview(info.id)
      .then((p) => {
        cache.set(key, p);
        if (!cancelled) setPreview(p);
      })
      .catch((e) => !cancelled && setError(toAppError(e).message));
    return () => {
      cancelled = true;
    };
  }, [info.id, attempt]);

  if (error)
    return (
      <div className="tpl-no-results" role="alert">
        <p>The preview could not be made. {error}</p>
        <button type="button" className="btn" onClick={() => { setError(null); setAttempt((n) => n + 1); }}>Try again</button>
      </div>
    );
  if (!preview)
    return (
      <div className="tpv-loading" role="status">
        <span className="sr-only">Making the preview…</span>
        <i className="tpl-skeleton" aria-hidden="true" />
      </div>
    );

  const tabs = tabsOf(preview);
  const tab = tabs.find((t) => t.id === active) ?? tabs[0];
  const move = (e: React.KeyboardEvent) => {
    const at = tabs.indexOf(tab);
    const next = { ArrowRight: (at + 1) % tabs.length, ArrowLeft: (at + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setActive(tabs[next].id);
    document.getElementById(`tpv-tab-${tabs[next].id}`)?.focus();
  };
  return (
    <>
      {tabs.length > 1 && (
        <div className="tpv-tabs" role="tablist" aria-label="Parts of this template" onKeyDown={move}>
          {tabs.map((t) => (
            <button key={t.id} id={`tpv-tab-${t.id}`} type="button" role="tab" className={`tpl-tab${t === tab ? " on" : ""}`} aria-selected={t === tab} aria-controls="tpv-pane" tabIndex={t === tab ? 0 : -1} onClick={() => setActive(t.id)}>
              <Icon name={t.icon} size={14} />
              {t.label}
            </button>
          ))}
        </div>
      )}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling pane has to be reachable by keyboard */}
      <div key={tab.id} id="tpv-pane" className="tpv-pane" tabIndex={0} {...(tabs.length > 1 ? { role: "tabpanel", "aria-labelledby": `tpv-tab-${tab.id}` } : { role: "region", "aria-label": tab.label })}>
        {tab.body()}
      </div>
    </>
  );
}
