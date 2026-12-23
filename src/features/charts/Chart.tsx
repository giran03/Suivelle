import { useEffect, useMemo, useState } from "react";
import type { ChartData, ChartSpec, Property } from "../../types";
import "./charts.css";
import { pointLabel, pointTargets, useRoving, type OnPoint, type Roving, type Targets } from "./chartPoints";
import { arcPath, buildModel, clip, compactNumber, describeChart, fullNumber, niceScale, type ChartModel } from "./chartModel";
import { IconSwap } from "../../components/Swap";
import { PopNumber } from "../../components/Feedback";

const M = { top: 14, right: 14, bottom: 34, left: 46 };
const tone = (t: string) => `var(--tone-${t})`;

function useSize<T extends HTMLElement>() {
  const [el, setEl] = useState<T | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    if (!el) return;
    const read = () => setSize({ w: Math.round(el.clientWidth), h: Math.round(el.clientHeight) });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, size] as const;
}

interface Hover {
  ci: number;
  x: number;
  y: number;
}

function Tooltip({ model, hover, spec }: { model: ChartModel; hover: Hover; spec: ChartSpec }) {
  const cat = model.categories[hover.ci];
  const multi = model.series.length > 1;
  return (
    <div className="chart-tip" role="presentation" style={{ left: hover.x, top: hover.y }}>
      <b>{cat.label}</b>
      {model.series.map((s, si) => (
        <div key={s.key} className="chart-tip-row">
          <i style={{ background: tone(s.tone) }} aria-hidden="true" />
          <span>{multi ? s.label : model.valueLabel}</span>
          <span className="chart-tip-num">{fullNumber(model.values[si][hover.ci])}</span>
        </div>
      ))}
      {multi && model.stackable && (
        <div className="chart-tip-row total">
          <span>Total</span>
          <span className="chart-tip-num">{fullNumber(model.totals[hover.ci])}</span>
        </div>
      )}
      {spec.aggregation !== "count" && <div className="chart-tip-note">{model.records[hover.ci].toLocaleString()} records</div>}
    </div>
  );
}

function Cartesian({ spec, model, w, h, targets, onPoint }: { spec: ChartSpec; model: ChartModel; w: number; h: number; targets: Targets; onPoint?: OnPoint }) {
  const [hover, setHover] = useState<Hover | null>(null);
  const roving = useRoving();
  const n = model.categories.length;
  const kind = spec.chartType as "bar" | "line" | "area";
  const horizontal = kind === "bar" && n > 8;
  const longest = Math.max(...model.categories.map((c) => c.label.length), 1);
  const left = horizontal ? Math.min(170, Math.max(70, longest * 6.4 + 12)) : M.left;
  const bottom = horizontal ? 28 : M.bottom;
  const pw = Math.max(40, w - left - M.right);
  const ph = Math.max(40, h - M.top - bottom);

  const max = model.stackable ? Math.max(...model.totals, 0) : Math.max(...model.values.flat(), 0);
  const scale = niceScale(max);
  const ticks = Array.from({ length: Math.round(scale.max / scale.step) + 1 }, (_, i) => i * scale.step);
  const band = (horizontal ? ph : pw) / Math.max(n, 1);
  const val = (v: number) => (horizontal ? (v / scale.max) * pw : (v / scale.max) * ph);
  const labelStep = horizontal ? Math.max(1, Math.ceil(13 / band)) : n <= 8 ? 1 : Math.max(1, Math.ceil(46 / band));
  const maxChars = horizontal ? 24 : Math.max(3, Math.floor((band * labelStep) / 6));

  const bandStart = (ci: number) => ci * band;
  const px = (ci: number) => left + (horizontal ? 0 : bandStart(ci) + band / 2);

  const showTip = (ci: number, e: React.PointerEvent) => {
    const target = e.currentTarget as SVGElement;
    const box = (target.ownerSVGElement ?? target).getBoundingClientRect();
    setHover({ ci, x: Math.min(e.clientX - box.left + 12, w - 170), y: Math.max(0, e.clientY - box.top - 8) });
  };

  const boxes: { ci: number; si: number; x: number; y: number; width: number; height: number }[] = [];
  const bars = model.categories.flatMap((cat, ci) => {
    const inner = Math.min(band * 0.7, 56);
    const gap = (band - inner) / 2;
    const sub = model.stackable ? inner : inner / model.series.length;
    let acc = 0;
    return model.series.map((s, si) => {
      const v = model.values[si][ci];
      const from = model.stackable ? acc : 0;
      if (model.stackable) acc += v;
      const len = val(v);
      const off = model.stackable ? 0 : si * sub;
      const along = bandStart(ci) + gap + off;
      const rect = horizontal
        ? { x: left + val(from), y: M.top + along, width: len, height: sub }
        : { x: left + along, y: M.top + ph - val(from) - len, width: sub, height: len };
      boxes.push({ ci, si, ...rect });
      const fill = model.series.length === 1 && cat.tone ? tone(cat.tone) : tone(s.tone);
      return <rect key={`${ci}-${s.key}`} {...rect} width={Math.max(0, rect.width)} height={Math.max(0, rect.height)} fill={fill} stroke="var(--bg)" strokeWidth={model.stackable && model.series.length > 1 ? 1 : 0} rx={2} />;
    });
  });

  const lineY = (v: number) => M.top + ph - val(v);
  const stackedTop = (si: number, ci: number) => model.values.slice(0, si + 1).reduce((a, row) => a + row[ci], 0);
  const lines =
    kind === "bar"
      ? null
      : model.series.map((s, si) => {
          const top = (ci: number) => (kind === "area" && model.stackable ? stackedTop(si, ci) : model.values[si][ci]);
          const base = (ci: number) => (kind === "area" && model.stackable && si > 0 ? stackedTop(si - 1, ci) : 0);
          const pts = model.categories.map((_, ci) => [px(ci), lineY(top(ci))] as const);
          const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");
          const area = kind === "area" ? `${line}${[...model.categories.keys()].reverse().map((ci) => `L${px(ci).toFixed(1)} ${lineY(base(ci)).toFixed(1)}`).join("")}Z` : null;
          return (
            <g key={s.key}>
              {area && <path d={area} fill={tone(s.tone)} fillOpacity={model.stackable ? 0.78 : 0.3} />}
              <path d={line} fill="none" stroke={tone(s.tone)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              {pts.length <= 40 && pts.map(([x, y], ci) => <circle key={ci} cx={x} cy={y} r={3} fill="var(--bg)" stroke={tone(s.tone)} strokeWidth={2} />)}
            </g>
          );
        });

  // A split chart is clicked mark by mark; an unsplit one by its whole band, which is a far larger target.
  const marks = !onPoint || !targets.split
    ? []
    : model.categories.flatMap((_, ci) => model.series.flatMap((_s, si) => (targets.cell(ci, si).count > 0 ? [{ ci, si }] : [])));
  const bands = onPoint && !targets.split ? model.categories.flatMap((_, ci) => (targets.category(ci).count > 0 ? [ci] : [])) : [];

  return (
    <>
      <svg width={w} height={h} role="presentation" onPointerLeave={() => setHover(null)}>
        {ticks.map((t) => {
          const pos = horizontal ? left + val(t) : M.top + ph - val(t);
          return (
            <g key={t}>
              {horizontal ? <line x1={pos} x2={pos} y1={M.top} y2={M.top + ph} className="chart-grid" /> : <line x1={left} x2={left + pw} y1={pos} y2={pos} className="chart-grid" />}
              {horizontal ? (
                <text x={pos} y={h - 8} textAnchor="middle" className="chart-tick">
                  {compactNumber(t)}
                </text>
              ) : (
                <text x={left - 8} y={pos + 4} textAnchor="end" className="chart-tick">
                  {compactNumber(t)}
                </text>
              )}
            </g>
          );
        })}
        {kind === "bar" && bars}
        {lines}
        {model.categories.map((c, ci) =>
          ci % labelStep ? null : horizontal ? (
            <text key={c.key} x={left - 8} y={M.top + bandStart(ci) + band / 2 + 4} textAnchor="end" className="chart-label">
              {clip(c.label, maxChars)}
            </text>
          ) : (
            <text key={c.key} x={px(ci)} y={M.top + ph + 18} textAnchor="middle" className="chart-label">
              {clip(c.label, maxChars)}
            </text>
          ),
        )}
        {model.categories.map((c, ci) => (
          <rect
            key={c.key}
            x={horizontal ? left : left + bandStart(ci)}
            y={horizontal ? M.top + bandStart(ci) : M.top}
            width={horizontal ? pw : band}
            height={horizontal ? band : ph}
            fill={hover?.ci === ci ? "var(--fg)" : "transparent"}
            fillOpacity={0.06}
            onPointerMove={(e) => showTip(ci, e)}
            {...(bands.includes(ci) ? { ...roving.svg(bands.indexOf(ci), bands.length, targets.category(ci), onPoint!), className: "chart-hit" } : {})}
          />
        ))}
        {marks.map(({ ci, si }, i) => {
          const props = { ...roving.svg(i, marks.length, targets.cell(ci, si), onPoint!), className: "chart-hit", fill: "transparent", onPointerMove: (e: React.PointerEvent) => showTip(ci, e) };
          const key = `${model.categories[ci].key}-${model.series[si].key}`;
          if (kind !== "bar") return <circle key={key} cx={px(ci)} cy={lineY(kind === "area" && model.stackable ? stackedTop(si, ci) : model.values[si][ci])} r={8} {...props} />;
          const b = boxes.find((x) => x.ci === ci && x.si === si)!;
          return <rect key={key} x={b.x} y={b.y} width={Math.max(6, b.width)} height={Math.max(6, b.height)} {...props} />;
        })}
      </svg>
      {hover && <Tooltip model={model} hover={hover} spec={spec} />}
    </>
  );
}

function Radial({ spec, model, w, h, targets, onPoint }: { spec: ChartSpec; model: ChartModel; w: number; h: number; targets: Targets; onPoint?: OnPoint }) {
  const [hover, setHover] = useState<number | null>(null);
  const roving = useRoving();
  const total = model.totals.reduce((a, b) => a + b, 0);
  const r = Math.max(30, Math.min(w, h) / 2 - 10);
  const cx = w / 2;
  const cy = h / 2;
  let angle = 0;
  const slices = model.categories.map((c, i) => {
    const v = model.totals[i];
    const a0 = angle;
    angle += total > 0 ? (v / total) * Math.PI * 2 : 0;
    const fill = c.tone ? tone(c.tone) : tone(["violet", "blue", "green", "orange", "red", "gray"][i % 6]);
    return { c, v, a0, a1: angle, fill };
  });
  const shown = slices.flatMap((s, i) => (s.v > 0 && targets.category(i).count > 0 ? [i] : []));
  return (
    <svg width={w} height={h} role="presentation" onPointerLeave={() => setHover(null)}>
      {slices
        .filter((s) => s.v > 0)
        .map((s) => {
          const i = slices.indexOf(s);
          return (
            <path
              key={s.c.key}
              d={arcPath(cx, cy, hover === i ? r + 4 : r, spec.chartType === "donut" ? r * 0.62 : 0, s.a0, s.a1)}
              fill={s.fill}
              stroke="var(--bg)"
              strokeWidth={2}
              data-tooltip={`${s.c.label}: ${fullNumber(s.v)} (${Math.round((s.v / total) * 100)}%)`}
              aria-label={`${s.c.label}: ${fullNumber(s.v)} (${Math.round((s.v / total) * 100)}%)`}
              onPointerEnter={() => setHover(i)}
              {...(onPoint && shown.includes(i) ? slice(roving, shown, i, targets, onPoint, setHover) : {})}
            />
          );
        })}
      {spec.chartType === "donut" && (
        <>
          <text x={cx} y={cy + 2} textAnchor="middle" className="chart-center">
            {hover !== null ? compactNumber(slices[hover].v) : compactNumber(total)}
          </text>
          <text x={cx} y={cy + 20} textAnchor="middle" className="chart-tick">
            {hover !== null ? clip(slices[hover].c.label, 18) : model.valueLabel}
          </text>
        </>
      )}
    </svg>
  );
}

/** A slice as a control: the same number the pointer shows, and it swells when focused. */
function slice(roving: Roving, shown: number[], i: number, targets: Targets, onPoint: OnPoint, setHover: (i: number) => void) {
  const control = roving.svg(shown.indexOf(i), shown.length, targets.category(i), onPoint);
  return { ...control, className: "chart-hit", onFocus: () => { control.onFocus(); setHover(i); } };
}

function Legend({ spec, model, targets, onPoint }: { spec: ChartSpec; model: ChartModel; targets: Targets; onPoint?: OnPoint }) {
  const roving = useRoving();
  const radial = spec.chartType === "pie" || spec.chartType === "donut";
  const total = model.totals.reduce((a, b) => a + b, 0);
  const items = radial
    ? model.categories.map((c, i) => ({ key: c.key, label: c.label, color: c.tone ? tone(c.tone) : tone(["violet", "blue", "green", "orange", "red", "gray"][i % 6]), note: `${fullNumber(model.totals[i])}${total > 0 ? ` · ${Math.round((model.totals[i] / total) * 100)}%` : ""}` }))
    : model.series.length > 1
      ? model.series.map((s) => ({ key: s.key, label: s.label, color: tone(s.tone), note: "" }))
      : [];
  if (items.length === 0) return null;
  const rows = onPoint ? items.map((_, i) => (radial ? targets.category(i) : targets.series(i))) : [];
  const clickable = rows.flatMap((t, i) => (t.count > 0 ? [i] : []));
  return (
    <ul className="chart-legend" aria-label="Legend" data-points="">
      {items.map((it, i) => {
        const body = (
          <>
            <i style={{ background: it.color }} aria-hidden="true" />
            <span className="chart-legend-label">{it.label}</span>
            {it.note && <span className="chart-legend-note">{it.note}</span>}
          </>
        );
        return (
          <li key={it.key}>
            {onPoint && clickable.includes(i) ? (
              <button type="button" className="chart-legend-pick" {...roving.button(clickable.indexOf(i), clickable.length, rows[i], onPoint)}>
                {body}
              </button>
            ) : (
              body
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The same numbers as text, for reading, screen readers and copying. */
export function ChartTable({ model, xName, targets, onPoint }: { model: ChartModel; xName: string; targets?: Targets; onPoint?: OnPoint }) {
  const multi = model.series.length > 1;
  const roving = useRoving();
  const rows = onPoint && targets ? model.categories.flatMap((_, ci) => (targets.category(ci).count > 0 ? [ci] : [])) : [];
  return (
    <div className="chart-table-wrap">
      <table className="chart-table">
        <thead>
          <tr>
            <th scope="col">{xName}</th>
            {model.series.map((s) => (
              <th key={s.key} scope="col" className="num">
                {multi ? s.label : model.valueLabel}
              </th>
            ))}
            {multi && model.stackable && (
              <th scope="col" className="num">
                Total
              </th>
            )}
          </tr>
        </thead>
        <tbody data-points="">
          {model.categories.map((c, ci) => (
            <tr key={c.key}>
              <th scope="row">
                {rows.includes(ci) ? (
                  <button type="button" className="link" {...roving.button(rows.indexOf(ci), rows.length, targets!.category(ci), onPoint!)}>
                    {c.label}
                  </button>
                ) : (
                  c.label
                )}
              </th>
              {model.series.map((s, si) => {
                const cell = onPoint && targets?.split ? targets.cell(ci, si) : null;
                return (
                  <td key={s.key} className="num">
                    {cell && cell.count > 0 ? (
                      <button type="button" className="link" aria-label={pointLabel(cell.label, cell.count)} onClick={(e) => onPoint!(cell.point, cell.label, cell.count, e)}>
                        {fullNumber(model.values[si][ci])}
                      </button>
                    ) : (
                      fullNumber(model.values[si][ci])
                    )}
                  </td>
                );
              })}
              {multi && model.stackable && <td className="num">{fullNumber(model.totals[ci])}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A chart drawn as SVG from a query result. Bars, lines and areas share one set of axes; pies and
 * donuts have a legend with values; a number shows one figure. Every chart has a table twin.
 */
export function Chart({ spec, props, data, compact = false, onPoint }: { spec: ChartSpec; props: Property[]; data: ChartData; compact?: boolean; /** Makes the numbers controls that show what they count. */ onPoint?: OnPoint }) {
  const model = useMemo(() => buildModel(spec, props, data), [spec, props, data]);
  const targets = useMemo(() => pointTargets(spec, props, data, model), [spec, props, data, model]);
  const [box, size] = useSize<HTMLDivElement>();
  const [asTable, setAsTable] = useState(false);
  const name = describeChart(spec, props);
  const xName = props.find((p) => p.id === spec.xPropertyId)?.name ?? "Category";

  if (spec.chartType === "kpi") {
    const p = data.points[0];
    const value = p ? (spec.aggregation === "count" ? p.count : p.value) : 0;
    return (
      <figure className={`kpi${compact ? " compact" : ""}`} aria-label={name}>
        {onPoint && data.records > 0 ? (
          <button type="button" className="kpi-number kpi-open" aria-label={pointLabel(`${model.valueLabel}: ${value === null || value === undefined ? "–" : fullNumber(value)}`, data.records)} onClick={(e) => onPoint(null, model.valueLabel, data.records, e)}>
            <PopNumber text={value === null || value === undefined ? "–" : fullNumber(value)} />
          </button>
        ) : (
          <div className="kpi-number"><PopNumber text={value === null || value === undefined ? "–" : fullNumber(value)} /></div>
        )}
        <figcaption className="kpi-label">{model.valueLabel}</figcaption>
        {spec.aggregation !== "count" && <div className="kpi-sub">{data.records.toLocaleString()} {data.records === 1 ? "record" : "records"}</div>}
      </figure>
    );
  }
  if (model.empty) return <p className="chart-empty">No records match, so there is nothing to chart.</p>;

  const radial = spec.chartType === "pie" || spec.chartType === "donut";
  return (
    <figure className={`chart${compact ? " compact" : ""}`} aria-label={name}>
      <button type="button" className="icon-btn chart-toggle" aria-pressed={asTable} aria-label={asTable ? "Show the chart" : "Show the data as a table"} title={asTable ? "Show the chart" : "Show as a table"} onClick={() => setAsTable((v) => !v)}>
        <IconSwap name={asTable ? "columns" : "table"} size={14} />
      </button>
      {asTable ? (
        <ChartTable model={model} xName={xName} targets={targets} onPoint={onPoint} />
      ) : (
        <>
          <div className={`chart-plot${radial ? " radial" : ""}`} ref={box} role={onPoint ? "group" : "img"} data-points="" aria-label={`${name}. ${model.categories.slice(0, 6).map((c, i) => `${c.label}: ${fullNumber(model.totals[i])}`).join("; ")}${model.categories.length > 6 ? "; and more" : ""}.`}>
            {size.w > 0 && size.h > 0 && (radial ? <Radial spec={spec} model={model} w={size.w} h={size.h} targets={targets} onPoint={onPoint} /> : <Cartesian spec={spec} model={model} w={size.w} h={size.h} targets={targets} onPoint={onPoint} />)}
          </div>
          <Legend spec={spec} model={model} targets={targets} onPoint={onPoint} />
          {data.truncated && <p className="chart-note">Only the first {data.points.length.toLocaleString()} groups are shown. Narrow the chart with a filter.</p>}
        </>
      )}
    </figure>
  );
}
