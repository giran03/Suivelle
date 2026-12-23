import { mergeAttributes, Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";
import { ContextMenu, type MenuItem } from "../../../components/ContextMenu";
import { Icon } from "../../../components/Icon";
import { PromptDialog } from "../../../components/PromptDialog";
import { SearchField } from "../../../components/SearchField";
import { READ_ONLY } from "../../../lib/access";
import { ipc, toAppError } from "../../../lib/ipc";
import { useLiveData } from "../../../lib/liveData";
import { useWorkspace } from "../../../stores/workspace";
import type { DatabaseDetail, DatabaseStarter } from "../../../types";
import { blockAttrs, createInlineDatabase, hostPageOf, settleSidebar } from "../../database/create/inline";
import { StarterList } from "../../database/create/StarterList";
import { DatabaseView } from "../../database/DatabaseView";
import { mergeDetail, readDatabase } from "../../database/databaseSync";
import { PageGlyph } from "../../pages/PageGlyph";
import "../embeds.css";
import { docHas, useSidebarCare } from "../useSidebarCare";
import { useLoaded } from "./pickers";

const DEFAULT_HEIGHT = 360;
const MIN_HEIGHT = 180;
const MAX_HEIGHT = 900;
const STEP = 40;
/** With fewer databases than this the list is short enough to read without searching. */
const SEARCH_FROM = 6;

const clampHeight = (h: number) => Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(h)));

/** Makes a database in this page, or chooses one that already exists. */
function Picker({ editor, existing, onPick, onCancel }: { editor: NodeViewProps["editor"]; /** Start at the list of existing ones. */ existing: boolean; onPick: (attrs: { pageId: string; viewId: null; height?: number | null }) => void; onCancel?: () => void }) {
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState<DatabaseStarter | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const workspaceId = useWorkspace((s) => s.workspace?.id);
  const { data: list, error, setError } = useLoaded(workspaceId, (id) => ipc.databaseList(id));
  const q = query.trim().toLowerCase();
  const shown = (list ?? []).filter((d) => `${d.title || "Untitled"} ${d.parentTitle ?? ""}`.toLowerCase().includes(q));

  const create = async (starter: DatabaseStarter) => {
    if (busy) return;
    setBusy(starter);
    setError(null);
    try {
      const made = await createInlineDatabase(editor, starter, title);
      if (alive.current) onPick(blockAttrs(made.page.id, starter));
      // The block went away while the database was being made: show it in the sidebar instead of losing it.
      else await useWorkspace.getState().reloadTree();
    } catch (e) {
      if (!alive.current) return;
      setError(toAppError(e).message);
      setBusy(null);
    }
  };
  const keys = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") onCancel?.();
  };

  const fresh = (
    <section className="dbv-make" aria-label="New database">
      <form
        className="dbv-picker-head"
        onSubmit={(e) => {
          e.preventDefault();
          void create("table");
        }}
      >
        <input autoFocus={!existing} value={title} maxLength={200} placeholder="Name the new database" aria-label="Name of the new database" onChange={(e) => setTitle(e.target.value)} />
        {onCancel && (
          <button type="button" className="btn ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </form>
      <StarterList busy={busy} onPick={(s) => void create(s)} />
    </section>
  );
  const linked = list && list.length > 0 && (
    <section className="dbv-link" aria-label="Existing databases">
      <h4>{existing ? "Show a database you have" : "Or show one you have"}</h4>
      {(existing || list.length >= SEARCH_FROM) && (
        <SearchField autoFocus={existing} value={query} placeholder="Search databases…" aria-label="Search databases" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => {
          if (e.key === "Enter" && shown[0]) {
            e.preventDefault();
            onPick({ pageId: shown[0].pageId, viewId: null });
          }
        }} />
      )}
      <ul className="dbv-picker-list">
        {shown.map((d) => (
          <li key={d.id}>
            <button type="button" className="dbv-pick" onClick={() => onPick({ pageId: d.pageId, viewId: null })}>
              <PageGlyph page={{ kind: "database", icon: d.icon ?? null }} />
              <span>{d.title || "Untitled"}</span>
              {d.parentTitle && <small>in {d.parentTitle}</small>}
            </button>
          </li>
        ))}
        {shown.length === 0 && <li className="dbv-none">No database matches “{query.trim()}”.</li>}
      </ul>
    </section>
  );

  return (
    <div className="dbv-picker" onKeyDown={keys}>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {existing ? linked : fresh}
      {existing ? fresh : linked}
    </div>
  );
}

const showsDatabase = (doc: Parameters<typeof docHas>[0], pageId: string) =>
  docHas(doc, (n) => n.type.name === "databaseView" && n.attrs.pageId === pageId);
const readPlacement = (pageId: string) => ipc.databaseGet(pageId);

function DatabaseViewNode({ node, updateAttributes, editor, selected }: NodeViewProps) {
  const pageId = (node.attrs.pageId as string | null) ?? null;
  const viewId = (node.attrs.viewId as string | null) ?? null;
  const savedHeight = typeof node.attrs.height === "number" ? (node.attrs.height as number) : DEFAULT_HEIGHT;
  const editable = editor.isEditable;
  const [changing, setChanging] = useState(false);
  const [detail, setDetail] = useState<DatabaseDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [height, setHeight] = useState(savedHeight);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const dragging = useRef(false);
  const live = useLiveData();
  const { openPage, setError } = useWorkspace.getState();

  useEffect(() => {
    if (!dragging.current) setHeight(savedHeight);
  }, [savedHeight]);

  useEffect(() => {
    if (!pageId) return;
    let alive = true;
    readDatabase(pageId)
      .then((d) => {
        if (!alive) return;
        setDetail((cur) => (cur && cur.page.id === d.page.id ? mergeDetail(cur, d) : d));
        setMissing(!!d.page.deletedAt);
      })
      .catch(() => {
        if (!alive) return;
        setDetail(null);
        setMissing(true);
      });
    return () => {
      alive = false;
    };
  }, [pageId, live]);
  const shown = detail?.page.id === pageId ? detail : null;
  useSidebarCare({ editor, pageId, state: shown && { inline: shown.database.inline, hidden: shown.hidden }, shows: showsDatabase, read: readPlacement });

  if (!pageId || changing) {
    return (
      <NodeViewWrapper className={`dbv${selected ? " is-selected" : ""}`} contentEditable={false}>
        {editable ? (
          <Picker
            editor={editor}
            existing={changing || node.attrs.pick === "existing"}
            onPick={(attrs) => {
              updateAttributes({ ...attrs, pick: null });
              setChanging(false);
            }}
            onCancel={pageId ? () => setChanging(false) : undefined}
          />
        ) : (
          <p className="dbv-none">No database chosen.</p>
        )}
      </NodeViewWrapper>
    );
  }

  if (missing) {
    return (
      <NodeViewWrapper className="dbv" contentEditable={false}>
        <div className="dbv-missing" role="alert">
          <Icon name="warning" />
          <span>This database can't be shown. It may have been deleted or moved to the trash.</span>
          {editable && (
            <button type="button" className="btn" onClick={() => setChanging(true)}>
              Choose another
            </button>
          )}
        </div>
      </NodeViewWrapper>
    );
  }

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    dragging.current = true;
    const startY = e.clientY;
    const startH = height;
    let latest = startH;
    const move = (ev: PointerEvent) => {
      latest = clampHeight(startH + ev.clientY - startY);
      setHeight(latest);
    };
    const stop = () => {
      dragging.current = false;
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", stop);
      el.removeEventListener("pointercancel", stop);
      updateAttributes({ height: latest });
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", stop);
    el.addEventListener("pointercancel", stop);
  };

  const place = async (host: string | null) => {
    try {
      // The page must be saved with this block in it before the sidebar can leave the database out.
      await settleSidebar();
      const next = await ipc.databaseSetInline(pageId, host);
      setDetail((cur) => (cur ? mergeDetail(cur, next) : next));
      await useWorkspace.getState().reloadTree();
      useWorkspace.getState().notify(host ? "Kept in this page. The sidebar no longer lists it." : "Shown in the sidebar.");
    } catch (e) {
      setError(toAppError(e).message);
    }
  };
  const title = shown?.page.title || "Untitled";
  const locked = !!shown?.page.locked;
  const items: MenuItem[] = [
    { label: "Open as a page", onSelect: () => void openPage(pageId) },
    ...(READ_ONLY ? [] : [{ label: "Rename…", disabled: locked, onSelect: () => setRenaming(true) }]),
    ...(editable && !READ_ONLY
      ? [
          { label: "Show a different database…", onSelect: () => setChanging(true) },
          shown?.database.inline
            ? { label: "Show in sidebar", separated: true, onSelect: () => void place(null) }
            : { label: "Keep inside this page", separated: true, onSelect: () => void place(hostPageOf(editor)) },
        ]
      : []),
  ];

  return (
    <NodeViewWrapper className={`dbv${selected ? " is-selected" : ""}`} contentEditable={false}>
      <div
        className="dbv-head"
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
      >
        {shown ? <PageGlyph page={shown.page} /> : <Icon name="table" />}
        <button type="button" className="dbv-title" title="Open this database" onClick={() => void openPage(pageId)}>
          {shown ? title : "Loading…"}
        </button>
        <span className="dbv-spacer" />
        <button type="button" className="icon-btn" aria-label={`Open ${title} as a page`} title="Open as a page" onClick={() => void openPage(pageId)}>
          <Icon name="open" />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-haspopup="menu"
          aria-label={`Options for ${title}`}
          title="Options"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.left, y: r.bottom + 2 });
          }}
        >
          <Icon name="more" />
        </button>
      </div>
      <div className="dbv-body" style={{ height }}>
        <DatabaseView key={pageId} pageId={pageId} embedded={{ viewId, tools: true, onView: editable ? (id) => updateAttributes({ viewId: id }) : undefined }} />
      </div>
      {editable && (
        <div
          className="dbv-resize"
          role="separator"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label="Height of the database block"
          aria-valuenow={height}
          aria-valuemin={MIN_HEIGHT}
          aria-valuemax={MAX_HEIGHT}
          title="Drag to resize"
          onPointerDown={startResize}
          onKeyDown={(e) => {
            const by = e.key === "ArrowDown" ? STEP : e.key === "ArrowUp" ? -STEP : 0;
            if (!by) return;
            e.preventDefault();
            updateAttributes({ height: clampHeight(height + by) });
          }}
        />
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} />}
      <PromptDialog
        open={renaming}
        title="Rename database"
        initialValue={shown?.page.title ?? ""}
        onCancel={() => setRenaming(false)}
        onSubmit={(value) => {
          setRenaming(false);
          void ipc
            .pageUpdate({ id: pageId, title: value })
            .then(() => useWorkspace.getState().reloadTree())
            .catch((e) => setError(toAppError(e).message));
        }}
      />
    </NodeViewWrapper>
  );
}

export const DatabaseViewBlock = Node.create({
  name: "databaseView",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    const attr = { default: null };
    // `pick` only says which half of the picker comes first; it is never saved.
    return { pageId: attr, viewId: attr, height: attr, pick: { default: null, rendered: false } };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="database-view"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "database-view" }, HTMLAttributes)];
  },

  addNodeView() {
    // The grid, filters and cells handle their own keys and pointers; the editor must not.
    return ReactNodeViewRenderer(DatabaseViewNode, { stopEvent: () => true, ignoreMutation: () => true });
  },
});
