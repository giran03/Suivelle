import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import { LiveHold } from "../../lib/liveData";
import type { DatabaseDetail, DatabaseRef, FilterNode, Widget } from "../../types";
import { PageGlyph } from "../pages/PageGlyph";
import type { SourceState } from "./useDashboard";
import type { DragMode, useGridEditing } from "./useGridEditing";
import { WidgetBody } from "./WidgetBody";
import { titleOf } from "./widgetTitle";

/** What a widget asks of its dashboard. One object for the life of the dashboard, so bodies are not redrawn for it. */
export interface FrameActions {
  menu: (id: string, at: { x: number; y: number }, from?: HTMLElement) => void;
  settings: (id: string) => void;
  remove: (id: string) => void;
  retry: () => void;
  startRenaming: (id: string) => void;
  rename: (id: string, title: string) => void;
  doneRenaming: () => void;
  toggle: (id: string) => void;
}

interface Props {
  widget: Widget;
  style: React.CSSProperties;
  dbRef: DatabaseRef | undefined;
  detail: DatabaseDetail | undefined;
  source: SourceState;
  shared: FilterNode | null;
  /** Widgets can be moved and resized now. */
  arranging: boolean;
  /** The layout can change at all (not locked). */
  editable: boolean;
  /** Its settings are open. */
  selected: boolean;
  /** Just added: scrolled to and pointed out once. */
  fresh: boolean;
  renaming: boolean;
  /** For a section: whether its widgets are hidden, and how many it has. */
  collapsed?: boolean;
  count?: number;
  grid: ReturnType<typeof useGridEditing>;
  actions: FrameActions;
}

const Body = memo(WidgetBody);

/** Whether an element is on screen or about to be. Without support for asking, it is. */
function useNear(el: HTMLElement | null): boolean {
  const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => setNear(entries[entries.length - 1].isIntersecting), { rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  }, [el]);
  return near;
}

function TitleField({ value, label, onDone }: { value: string; label: string; onDone: (title: string | null) => void }) {
  const done = useRef(false);
  const finish = (title: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(title);
  };
  return (
    <input
      className="dw-title-field"
      defaultValue={value}
      aria-label={label}
      maxLength={80}
      ref={(el) => {
        if (el && document.activeElement !== el && !done.current) {
          el.focus();
          el.select();
        }
      }}
      onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(e.currentTarget.value);
        else if (e.key === "Escape") finish(null);
      }}
    />
  );
}

/** One widget on the grid: its card, header and handles around whatever it shows. */
export function WidgetFrame({ widget: w, style, dbRef, detail, source, shared, arranging, editable, selected, fresh, renaming, collapsed, count, grid, actions }: Props) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const near = useNear(el);
  const [loaded, setLoaded] = useState(false);
  if (near && !loaded) setLoaded(true);
  const title = titleOf(w, detail, dbRef);
  const named = title || "text widget";
  const section = w.type === "section";
  const lifted = grid.dragging === w.id;
  const { id } = w;
  const bodyActions = useMemo(() => ({ editable, settings: () => actions.settings(id), remove: () => actions.remove(id), retry: actions.retry }), [editable, id, actions]);

  useEffect(() => {
    if (fresh && el) el.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [fresh, el]);

  const shownTitle = !w.hideTitle || arranging ? title : "";
  const head = section || !!shownTitle || arranging || renaming;
  const handle = (mode: DragMode) => <span key={mode} className={`dw-edge dw-edge-${mode}`} aria-hidden="true" onPointerDown={(e) => grid.begin(e, id, mode)} />;
  const text = renaming ? (
    <TitleField
      value={w.title ?? ""}
      label={`Name of ${named}`}
      onDone={(t) => {
        if (t !== null) actions.rename(id, t.trim());
        actions.doneRenaming();
        requestAnimationFrame(() => el?.querySelector<HTMLElement>(".dw-more")?.focus());
      }}
    />
  ) : (
    shownTitle && (
      <h3 title={title} onDoubleClick={editable && w.type !== "unsupported" ? () => actions.startRenaming(id) : undefined}>
        {shownTitle}
        {section && collapsed && <span className="dw-section-count">{count === 1 ? "1 widget" : `${count} widgets`}</span>}
      </h3>
    )
  );

  return (
    <section
      ref={setEl}
      data-widget={id}
      className={["dw", `dw-t-${w.type}`, lifted && "lifted", selected && "selected", fresh && "fresh", w.plain && "plain", w.tone && "toned", !head && "bare", arranging && "arranging"].filter(Boolean).join(" ")}
      style={w.tone ? ({ ...style, "--dw-tone": `var(--tone-${w.tone})` } as React.CSSProperties) : style}
      aria-label={title || "Text"}
      onContextMenu={(e) => {
        if (e.defaultPrevented) return;
        e.preventDefault();
        actions.menu(id, { x: e.clientX, y: e.clientY });
      }}
    >
      {head && (
        // biome-ignore lint/a11y/noStaticElementInteractions: dragging has a keyboard way in the grip
        <header className="dw-head" onPointerDown={arranging ? (e) => grid.begin(e, id, "move") : undefined}>
          {arranging && (
            <button type="button" className="dw-grip" aria-label={section ? `Move the section ${named} with the up and down arrow keys.` : `Move ${named} with the arrow keys. Hold Alt to resize it.`} onKeyDown={(e) => grid.nudge(e, id)}>
              <Icon name="grip" size={14} />
            </button>
          )}
          {section && (
            <button type="button" className="icon-btn dw-fold" aria-expanded={!collapsed} aria-label={`${collapsed ? "Show" : "Hide"} the widgets in ${named}`} disabled={arranging} onClick={() => actions.toggle(id)}>
              <Icon name={collapsed ? "chevron" : "chevronDown"} size={14} />
            </button>
          )}
          {w.icon && (
            <span className="dw-icon" aria-hidden="true">
              <PageGlyph page={{ kind: "page", icon: w.icon }} size={14} />
            </span>
          )}
          {text}
        </header>
      )}
      <button
        type="button"
        className="icon-btn dw-more"
        aria-label={`Actions for ${named}`}
        aria-haspopup="menu"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          actions.menu(id, { x: r.left, y: r.bottom + 4 }, e.currentTarget);
        }}
      >
        <Icon name="more" />
      </button>
      {!section && (
        // While arranging, a press anywhere is for the layout, not for what is inside.
        <div className="dw-body" inert={arranging}>
          <LiveHold.Provider value={!near}>{loaded && <Body widget={w} dbRef={dbRef} detail={detail} source={source} shared={shared} actions={bodyActions} />}</LiveHold.Provider>
        </div>
      )}
      {arranging && !section && (["e", "s", "se"] as const).map(handle)}
    </section>
  );
}
