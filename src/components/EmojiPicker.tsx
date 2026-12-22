import { useEffect, useId, useMemo, useRef, useState } from "react";
import { EMOJI_CATEGORIES, EMOJI_CATEGORY_ICONS, searchEmojis } from "../lib/emojis";
import { flagSvgUrl } from "../lib/flagEmoji";
import "./emojiPicker.css";

export interface EmojiPickerProps {
  value?: string | null;
  disabled?: boolean;
  /** Show all matching emojis in one scrollable virtualized grid instead of paginated pages. */
  scrollable?: boolean;
  onSelect: (emoji: string) => void;
}
const PAGE_SIZE = 80;
const CELL_MIN_W = 36;
const CELL_H = 38;
const GRID_GAP = 4;
const ROW_H = CELL_H + GRID_GAP;
const OVERSCAN_ROWS = 3;

export default function EmojiPicker({ value, disabled, scrollable = false, onSelect }: EmojiPickerProps) {
  const id = useId();
  const gridRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef(0);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [page, setPage] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [metrics, setMetrics] = useState({ width: 320, height: 280 });

  useEffect(() => {
    if (!scrollable) return;
    const el = gridRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) setMetrics((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [scrollable]);

  const results = useMemo(() => searchEmojis(query, category), [query, category]);
  const pages = scrollable ? 1 : Math.max(1, Math.ceil(results.length / PAGE_SIZE));

  const cols = Math.max(1, Math.floor((metrics.width + GRID_GAP) / (CELL_MIN_W + GRID_GAP)));
  const totalRows = Math.ceil(results.length / cols);
  const totalHeight = Math.max(0, totalRows * ROW_H - GRID_GAP);
  const startRow = scrollable ? Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN_ROWS) : 0;
  const endRow = scrollable ? Math.min(totalRows, Math.ceil((scrollTop + metrics.height) / ROW_H) + OVERSCAN_ROWS) : 0;
  const visible = scrollable
    ? results.slice(startRow * cols, endRow * cols)
    : results.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const resetScroll = () => {
    if (gridRef.current) gridRef.current.scrollTop = 0;
    setScrollTop(0);
  };

  const renderCell = (emoji: (typeof results)[number]) => {
    const flagUrl = flagSvgUrl(emoji.value);
    return (
      <button
        type="button"
        key={emoji.value}
        className="emoji-cell"
        aria-label={emoji.name}
        aria-pressed={value === emoji.value}
        title={emoji.name}
        disabled={disabled}
        onClick={() => onSelect(emoji.value)}
      >
        {flagUrl ? (
          <img
            className="emoji-flag"
            src={flagUrl}
            alt=""
            aria-hidden="true"
            draggable={false}
            decoding="async"
            loading="lazy"
          />
        ) : (
          <span aria-hidden="true">{emoji.value}</span>
        )}
      </button>
    );
  };

  return <div className="emoji-picker">
    <div className="emoji-filters">
      <label htmlFor={`${id}-search`}>Search emoji
        <input id={`${id}-search`} type="search" placeholder="Face, heart, food, Philippines…" value={query} disabled={disabled}
          onChange={event => { setQuery(event.target.value); setPage(0); resetScroll(); }}
          onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
      </label>
      <div className="emoji-categories" role="group" aria-label="Category">
        {[{ id: "all", label: "All categories" }, ...EMOJI_CATEGORIES.map(name => ({ id: name, label: name }))].map(item => (
          <button type="button" key={item.id} className="emoji-category-btn"
            aria-label={item.label} aria-pressed={category === item.id} title={item.label} disabled={disabled}
            onClick={() => { setCategory(item.id); setPage(0); resetScroll(); }}>
            <span aria-hidden="true">{EMOJI_CATEGORY_ICONS[item.id] ?? item.label.slice(0, 1)}</span>
          </button>
        ))}
      </div>
    </div>
    <p className="emoji-count" role="status">{results.length.toLocaleString()} {results.length === 1 ? "emoji" : "emojis"}{query ? " found" : " available"}{category !== "all" ? ` · ${category}` : ""}</p>
    {scrollable ? (
      <div
        ref={gridRef}
        className="emoji-grid emoji-grid-scroll"
        role="group"
        aria-label="Choose an emoji"
        onScroll={(e) => {
          const nextTop = e.currentTarget.scrollTop;
          if (rafRef.current) return;
          rafRef.current = requestAnimationFrame(() => {
            rafRef.current = 0;
            setScrollTop(nextTop);
          });
        }}
      >
        <div className="emoji-virtual-space" style={{ height: totalHeight }}>
          <div
            className="emoji-virtual-slice"
            style={{
              transform: `translateY(${startRow * ROW_H}px)`,
              gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            }}
          >
            {visible.map(renderCell)}
          </div>
        </div>
      </div>
    ) : (
      <div ref={gridRef} className="emoji-grid" role="group" aria-label="Choose an emoji">
        {visible.map(renderCell)}
      </div>
    )}
    {!results.length && <p className="emoji-empty">No matching emoji. Try another name or category.</p>}
    {pages > 1 && <div className="emoji-pagination">
      <button type="button" className="btn ghost" disabled={disabled || page === 0} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page + 1} of {pages}</span>
      <button type="button" className="btn ghost" disabled={disabled || page + 1 === pages} onClick={() => setPage(page + 1)}>Next</button>
    </div>}
  </div>;
}
