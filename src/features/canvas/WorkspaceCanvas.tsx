import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import type { MenuItem } from "../../components/ContextMenu";
import { READ_ONLY } from "../../lib/access";
import { newId } from "../../lib/ids";
import { ipc } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import type { CanvasItem, CanvasOp, Page } from "../../types";
import { type BoardApi, CanvasBoard as Board } from "../database/canvas/CanvasBoard";
import { Tool } from "../database/canvas/CanvasControls";
import { useCanvas } from "../database/canvas/useCanvas";
import { gridSlots } from "../database/canvas/viewport";
import { usePeek } from "../peek/store";
import { ShareWithAgentPopover } from "../agents/ShareWithAgentPopover";
import "./canvas-boards.css";
import { registerBoardDrop } from "./store";

const CARD_W = 560;
const CARD_H = 620;
const CanvasPage = lazy(() => import("./CanvasPage").then(m => ({ default: m.CanvasPage })));

/** The open canvas page, filling the main area under its floating title. */
export function WorkspaceCanvas({ page }: { page: Page }) {
  return <BoardPage key={page.id} page={page} />;
}

/** What each page card shows, read live from the page itself and refreshed when the window comes back into focus. */
function useCanvasPages(ids: string[]) {
  const [byId, setById] = useState<ReadonlyMap<string, Page | null>>(new Map());
  const [settled, setSettled] = useState(false);
  const key = ids.join(",");

  const read = useCallback(async (wanted: string[]) => {
    const got = await Promise.all(wanted.map((id) => ipc.pageGet(id).catch(() => null)));
    setById((prev) => {
      const next = new Map(prev);
      wanted.forEach((id, n) => next.set(id, got[n]));
      return next;
    });
  }, []);

  useEffect(() => {
    let alive = true;
    const wanted = key ? key.split(",") : [];
    void read(wanted).then(() => alive && setSettled(true));
    const onFocus = () => void read(wanted);
    window.addEventListener("focus", onFocus);
    return () => {
      alive = false;
      window.removeEventListener("focus", onFocus);
    };
  }, [key, read]);

  return { byId, settled };
}

function BoardPage({ page }: { page: Page }) {
  const canvas = useCanvas(page.id, "board");
  const api = useRef<BoardApi | null>(null);
  const [picker, setPicker] = useState<{ at: { x: number; y: number } | null } | null>(null);

  const pageIds = useMemo(() => (canvas.data?.items ?? []).flatMap((i) => (i.kind === "page" && i.pageId ? [i.pageId] : [])), [canvas.data]);
  const taken = useMemo(() => new Set([page.id, ...pageIds]), [page.id, pageIds]);
  const { byId, settled } = useCanvasPages(pageIds);
  const cards = useMemo(() => {
    const live = new Map<string, unknown>();
    for (const [id, p] of byId) if (p && !p.deletedAt) live.set(id, p);
    return live;
  }, [byId]);

  const addPages = useCallback(
    (ids: string[], at?: { x: number; y: number } | null) => {
      if (READ_ONLY || page.locked || !canvas.data) return;
      const have = new Set(canvas.data.items.map((i) => i.pageId));
      const fresh = [...new Set(ids)].filter((id) => !have.has(id));
      if (!fresh.length) return;
      const c = at ?? api.current?.center() ?? { x: 0, y: 0 };
      const slots = gridSlots(fresh.length, { x: Math.round(c.x - CARD_W / 2), y: Math.round(c.y - CARD_H / 2) }, { w: CARD_W, h: CARD_H });
      let z = api.current?.topZ() ?? 1;
      const ops: CanvasOp[] = fresh.map((id, n) => ({
        op: "upsert_item",
        item: { id: newId(), kind: "page", recordId: null, pageId: id, text: "", attachmentHash: null, x: Math.round(slots[n].x), y: Math.round(slots[n].y), w: CARD_W, h: CARD_H, z: z++, color: null },
      }));
      canvas.commit(ops);
      api.current?.select(ops.map((o) => (o.op === "upsert_item" ? o.item.id : "")));
    },
    [canvas, page.locked],
  );

  // Pages dragged out of the sidebar and dropped on the board land where they were released.
  useEffect(() => {
    return registerBoardDrop((ids, x, y) => {
      const at = api.current?.worldAt(x, y);
      if (!at) return false;
      addPages(ids, at);
      return true;
    });
  }, [addPages]);

  const renderCard = useCallback((card: unknown, _item: CanvasItem, open: () => void) => <Suspense fallback={<p role="status">Loading page…</p>}><CanvasPage page={card as Page} onOpen={open} /></Suspense>, []);
  const cardLabel = useCallback((card: unknown) => (card as Page).title || "Untitled", []);
  const openCard = useCallback((card: unknown) => void useWorkspace.getState().openPage((card as Page).id), []);
  const cardMenu = useCallback(
    (card: unknown): MenuItem[] => {
      const id = (card as Page).id;
      return [
        { label: "Open page", onSelect: () => void useWorkspace.getState().openPage(id) },
        { label: "Open beside", onSelect: () => usePeek.getState().show(id) },
      ];
    },
    [],
  );
  const boardMenu = useCallback((at: { x: number; y: number }): MenuItem[] => [{ label: "Add page…", onSelect: () => setPicker({ at }) }], []);

  const missing = canvas.data ? canvas.data.items.filter((i) => i.kind === "page" && i.pageId && !cards.has(i.pageId)).length : 0;

  return (
    <div className="board-page">
      <div className="board-header">
        <BoardTitle page={page} />
        <ShareWithAgentPopover targetKind="board" targetId={page.id} />
      </div>
      <Board
        scopeId={page.id}
        scopeKind="board"
        canvas={canvas}
        ready={settled}
        cards={cards}
        renderCard={renderCard}
        cardLabel={cardLabel}
        openCard={openCard}
        cardMenu={cardMenu}
        removableCards
        notice={settled && missing > 0 ? `${missing === 1 ? "A page on this canvas is" : `${missing} pages on this canvas are`} in the trash, so ${missing === 1 ? "its card is" : "their cards are"} hidden until restored.` : null}
        emptyHint="Drag pages here from the sidebar, press Add page, or use the Note tool (N)."
        boardMenu={boardMenu}
        apiRef={api}
        readOnly={READ_ONLY || page.locked}
        tools={
          !READ_ONLY && !page.locked && (
            <>
              <Tool
                icon="page"
                label="Add page"
                on={!!picker}
                drag={{
                  kind: "page",
                  icon: "page",
                  label: "Page",
                  size: { w: CARD_W, h: CARD_H },
                  onDrop: (at) => setPicker({ at }),
                }}
                onClick={() => setPicker((p) => (p ? null : { at: null }))}
              />
              {picker && (
                <PagePicker
                  taken={taken}
                  onPick={(id) => {
                    addPages([id], picker.at);
                    setPicker(null);
                  }}
                  onCreateNew={async (title) => {
                    const ws = useWorkspace.getState().workspace;
                    if (!ws) return;
                    const created = await ipc.pageCreate(ws.id, page.id, title);
                    await useWorkspace.getState().reloadTree();
                    addPages([created.id], picker.at);
                    setPicker(null);
                  }}
                  onClose={() => setPicker(null)}
                />
              )}
            </>
          )
        }
      />
    </div>
  );
}

/** The canvas page's name, saved a moment after typing stops. */
function BoardTitle({ page }: { page: Page }) {
  const [name, setName] = useState(page.title);
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef(name);
  latest.current = name;
  const commit = useCallback(
    (value: string) => {
      window.clearTimeout(timer.current);
      const next = value.trim();
      const ws = useWorkspace.getState();
      const current = ws.selectedPage?.id === page.id ? ws.selectedPage.title : page.title;
      if (next !== current) void ws.renamePage(page.id, next, { strict: true }).catch(() => undefined);
    },
    [page.id, page.title],
  );
  useEffect(() => setName(page.title), [page.title]);
  useEffect(() => () => commit(latest.current), [commit]);
  return (
    <div className="page-title board-title">
      <input
        readOnly={READ_ONLY || page.locked}
        value={name}
        placeholder="Untitled canvas"
        aria-label="Canvas name"
        maxLength={500}
        onChange={(e) => {
          setName(e.target.value);
          window.clearTimeout(timer.current);
          const v = e.target.value;
          timer.current = window.setTimeout(() => commit(v), 500);
        }}
        onBlur={() => commit(name)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit(name);
            e.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

interface Choice {
  id: string;
  title: string;
  parent: string | null;
}

/** A search box over the workspace's pages that sits above the tool pill; defaults to creating a new page on Enter or click. */
function PagePicker({ taken, onPick, onCreateNew, onClose }: { taken: ReadonlySet<string>; onPick: (id: string) => void; onCreateNew: (title: string) => Promise<void>; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [choices, setChoices] = useState<Choice[]>([]);
  const [at, setAt] = useState(0);
  const [creating, setCreating] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const total = choices.length + 1;

  const createNew = () => {
    if (creating) return;
    setCreating(true);
    void onCreateNew(query.trim()).catch(() => setCreating(false));
  };

  useEffect(() => {
    const ws = useWorkspace.getState().workspace;
    if (!ws) return;
    let alive = true;
    const id = window.setTimeout(async () => {
      try {
        const next: Choice[] = query.trim()
          ? (await ipc.searchWorkspace({ workspaceId: ws.id, query, titlesOnly: true, limit: 20 })).filter((h) => h.kind === "page").map((h) => ({ id: h.pageId, title: h.pageTitle, parent: h.parentTitle }))
          : (await ipc.pageListRecent(ws.id, 20)).map((p) => ({ id: p.id, title: p.title, parent: null }));
        if (alive) {
          setChoices(next.filter((c) => !taken.has(c.id)).slice(0, 8));
          setAt(0);
        }
      } catch {
        if (alive) setChoices([]);
      }
    }, query ? 120 : 0);
    return () => {
      alive = false;
      window.clearTimeout(id);
    };
  }, [query, taken]);

  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest?.(".cv-tools")) onClose();
    };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [onClose]);

  return (
    <div ref={root} className="cv-picker" role="dialog" aria-label="Add a page to the canvas">
      <input
        autoFocus
        type="text"
        value={query}
        placeholder="Find a page to add"
        aria-label="Find a page to add"
        role="combobox"
        aria-expanded="true"
        aria-controls="cv-picker-list"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setAt((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + total) % total);
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (at === 0) createNew();
            else if (choices[at - 1]) onPick(choices[at - 1].id);
          }
        }}
      />
      <ul id="cv-picker-list" role="listbox" aria-label="Pages">
        <li role="option" aria-selected={at === 0}>
          <button type="button" className={at === 0 ? "on" : undefined} disabled={creating} onMouseEnter={() => setAt(0)} onClick={createNew}>
            <Icon name="plus" size={14} />
            <span className="cv-pick-title">{query.trim() ? `New page “${query.trim()}”` : "New page"}</span>
          </button>
        </li>
        {choices.map((c, n) => {
          const idx = n + 1;
          return (
            <li key={c.id} role="option" aria-selected={idx === at}>
              <button type="button" className={idx === at ? "on" : undefined} onMouseEnter={() => setAt(idx)} onClick={() => onPick(c.id)}>
                <Icon name="page" size={14} />
                <span className="cv-pick-title">{c.title || "Untitled"}</span>
                {c.parent && <span className="cv-pick-parent">{c.parent}</span>}
              </button>
            </li>
          );
        })}
        {choices.length === 0 && <li className="cv-pick-empty">{query ? "No matching pages." : "No other recent pages."}</li>}
      </ul>
    </div>
  );
}
