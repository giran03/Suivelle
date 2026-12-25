import type { Editor } from "@tiptap/core";
import { READ_ONLY } from "../../lib/access";
import { useCallback, useEffect, useRef, useState } from "react";
import { ipc, toAppError } from "../../lib/ipc";
import { blocksToDoc, diffBlocks, docToBlocks, positionsOf, rowFromBlock, type BlockChanges, type BlockRow } from "./convert";
import { registerFlusher } from "./flushRegistry";
import { useWorkspace } from "../../stores/workspace";

const DEBOUNCE_MS = 500;
const RETRY_MS = 3000;
/** A save that fails after its editor has closed is sent this many times before it is reported. */
const CLOSED_ATTEMPTS = 3;

export type SaveState = "idle" | "saving" | "error";

function applyChanges(rows: Map<string, BlockRow>, { upserts, deleteIds }: BlockChanges) {
  for (const row of upserts) rows.set(row.id, row);
  for (const id of deleteIds) rows.delete(id);
}

/** One save queue per page, shared by all its editors, so an older save never lands after a newer one. */
const queues = new Map<string, Promise<void>>();
const queued = (pageId: string) => queues.get(pageId) ?? Promise.resolve();
function enqueue(pageId: string, save: () => Promise<void>): Promise<void> {
  const result = queued(pageId).then(save);
  const tail = result.catch(() => {}).then(() => { if (queues.get(pageId) === tail) queues.delete(pageId); });
  queues.set(pageId, tail);
  return result;
}

/**
 * Loads a page's blocks into the editor and autosaves edits.
 *
 * Edits are buffered; after a short pause the document is converted to rows, diffed against what
 * is stored, and only the changes are sent in one transaction. A failed save keeps the changes
 * pending and retries, so text is never dropped. Pending edits are flushed on blur, page change,
 * window hide and unmount.
 *
 * A save may still be on its way when the next one is prepared, so changes are compared with the
 * stored rows as they will be once every save already sent has landed.
 */
export function useBlockSync(editor: Editor | null, pageId: string) {
  const saved = useRef(new Map<string, BlockRow>());
  const inFlight = useRef<BlockChanges[]>([]);
  /** The save function of the open page; anything else belongs to an editor that has closed. */
  const owner = useRef<unknown>(null);
  const dirty = useRef(false);
  const failure = useRef<string | null>(null);
  const loaded = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const [state, setState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [reload, setReload] = useState(0);
  const focusAfterReload = useRef(false);
  const pendingPeer = useRef(false), peerRead = useRef(0), editGeneration = useRef(0);
  // Canvas pages and side panes may show the same page. Refresh clean peers without autosaving stale text.
  const refreshPeer = useCallback(async () => {
    if (!editor || editor.isDestroyed || !loaded.current || dirty.current || inFlight.current.length) return;
    const read = ++peerRead.current, generation = editGeneration.current;
    try {
      const blocks = await ipc.blockList(pageId);
      if (editor.isDestroyed || !loaded.current || dirty.current || inFlight.current.length || read !== peerRead.current || generation !== editGeneration.current) return;
      const rows = blocks.map(rowFromBlock), selection = editor.state.selection;
      saved.current = new Map(rows.map(row => [row.id, row])); pendingPeer.current = false;
      editor.chain().setContent(blocksToDoc(rows), { emitUpdate: false }).setMeta("addToHistory", false).run();
      const size = editor.state.doc.content.size;
      editor.commands.setTextSelection({ from: Math.min(selection.from, size), to: Math.min(selection.to, size) });
    } catch { /* Keep the visible document; ordinary saving and reload still report errors. */ }
  }, [editor, pageId]);
  useEffect(() => {
    if (!editor) return;
    let alive = true;
    const peerSaved = (event: Event) => {
      const detail = (event as CustomEvent<{ pageId: string; source: Editor }>).detail;
      if (detail.pageId !== pageId || detail.source === editor) return;
      pendingPeer.current = true;
      void queued(pageId).then(() => { if (alive) return refreshPeer(); });
    };
    window.addEventListener("suivelle:page-blocks-saved", peerSaved);
    return () => { alive = false; window.removeEventListener("suivelle:page-blocks-saved", peerSaved); };
  }, [editor, pageId, refreshPeer]);
  useEffect(() => {
    const refresh = (event: Event) => {
      const detail = (event as CustomEvent<{ pageId: string; focusEditor: Editor | null }>).detail;
      if (detail.pageId === pageId) { focusAfterReload.current = detail.focusEditor === editor; setReload(n => n + 1); }
    };
    window.addEventListener("page-template-applied", refresh);
    return () => window.removeEventListener("page-template-applied", refresh);
  }, [pageId, editor]);

  const flush = useCallback((): Promise<void> => {
    window.clearTimeout(timer.current);
    if (READ_ONLY || !editor || editor.isDestroyed || !loaded.current || !dirty.current) return queued(pageId);
    // Convert now, while the editor is certainly alive; send in order behind any save in flight.
    let stored: Map<string, BlockRow> = saved.current;
    if (inFlight.current.length) {
      stored = new Map(stored);
      for (const batch of inFlight.current) applyChanges(stored, batch);
    }
    const next = docToBlocks(editor.getJSON(), positionsOf(stored.values()));
    const batch = diffBlocks(stored, next);
    dirty.current = false;
    if (!batch.upserts.length && !batch.deleteIds.length) {
      if (!inFlight.current.length) {
        // Nothing left to save, for example because an edit that failed to save was undone.
        setState("idle");
        failure.current = null;
        setSaveError(null);
        if (pendingPeer.current) void refreshPeer();
      }
      return queued(pageId);
    }
    inFlight.current.push(batch);
    const settle = () => { inFlight.current = inFlight.current.filter((b) => b !== batch); };
    return enqueue(pageId, async () => {
      setState("saving");
      for (let attempt = 1; ; attempt++) {
        try {
          await ipc.blockApplyBatch({ pageId, ...batch });
          break;
        } catch (e) {
          const err = toAppError(e);
          if (owner.current === flush) {
            settle();
            dirty.current = true; // keep the changes; they are re-diffed on the next attempt
            setState("error");
            failure.current = err.message;
            setSaveError(err.message);
            // A page that no longer exists will never accept edits; do not retry forever.
            if (err.code !== "not_found") timer.current = window.setTimeout(() => void flush(), RETRY_MS);
            return;
          }
          // The editor has closed, so this batch is the only copy of the edit.
          if (err.code === "not_found" || attempt >= CLOSED_ATTEMPTS) {
            settle();
            if (err.code !== "not_found") useWorkspace.getState().setError(`The last edits to a page you closed could not be saved: ${err.message}`);
            return;
          }
          await new Promise((resolve) => window.setTimeout(resolve, RETRY_MS));
        }
      }
      settle();
      applyChanges(saved.current, batch);
      setState(dirty.current ? "saving" : "idle");
      failure.current = null;
      setSaveError(null);
      window.dispatchEvent(new CustomEvent("suivelle:page-blocks-saved", { detail: { pageId, source: editor } }));
      if (pendingPeer.current) await refreshPeer();
    });
  }, [editor, pageId, refreshPeer]);

  // Schedule edits write through a backend transaction. Reload their page after flushing,
  // so a later note edit cannot overwrite the saved schedule with stale node attributes.
  useEffect(() => {
    if(!editor)return;
    let alive=true;
    const onSaved=(event:Event)=>{
      if((event as CustomEvent<string>).detail!==pageId)return;
      void ipc.blockList(pageId).then(blocks=>{
        if(!alive||editor.isDestroyed)return;
        const rows=blocks.map(rowFromBlock);
        const schedules=new Map(rows.filter(row=>row.type==="calendar_event").map(row=>[row.id,row]));
        const tr=editor.state.tr;
        editor.state.doc.descendants((node,pos)=>{
          const row=schedules.get(node.attrs.blockId);
          if(node.type.name==="calendarEvent"&&row){saved.current.set(row.id,row);tr.setNodeMarkup(pos,undefined,{...node.attrs,schedule:JSON.parse(row.dataJson)});}
        });
        if(tr.docChanged)editor.view.dispatch(tr);
      }).catch(e=>setLoadError(toAppError(e).message));
    };
    window.addEventListener("calendar-event-saved",onSaved);
    return()=>{alive=false;window.removeEventListener("calendar-event-saved",onSaved);};
  },[editor,pageId]);

  // Load the page's blocks.
  useEffect(() => {
    if (!editor) return;
    let cancelled = false;
    loaded.current = false;
    dirty.current = false;
    setReady(false);
    setLoadError(null);
    editor.setEditable(false);
    (async () => {
      try {
        // A closed editor may still be retrying its last edit; reading before it lands would miss it.
        await queued(pageId);
        const blocks = await ipc.blockList(pageId);
        if (cancelled || editor.isDestroyed) return;
        const rows = blocks.map(rowFromBlock);
        saved.current = new Map(rows.map((r) => [r.id, r]));
        editor.chain().setContent(blocksToDoc(rows), { emitUpdate: false }).setMeta("addToHistory", false).run();
        loaded.current = true;
          editor.setEditable(!READ_ONLY);
        setReady(true);
        if (focusAfterReload.current) { focusAfterReload.current = false; editor.commands.focus("end"); }
      } catch (e) {
        // Never autosave over content we could not read: stay read-only and say why.
        if (!cancelled) setLoadError(toAppError(e).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [editor, pageId, reload]);

  // Buffer edits, and flush on the events that could lose them.
  useEffect(() => {
    if (!editor) return;
    owner.current = flush;
    const onUpdate = () => {
      if (READ_ONLY || !loaded.current) return;
      dirty.current = true; editGeneration.current++;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), DEBOUNCE_MS);
    };
    const onHide = () => void flush();
    editor.on("update", onUpdate);
    editor.on("blur", onHide);
    window.addEventListener("blur", onHide);
    window.addEventListener("beforeunload", onHide);
    document.addEventListener("visibilitychange", onHide);
    const unregister = registerFlusher(async () => { await flush(); if (dirty.current || failure.current) throw new Error(failure.current ?? "Page changes are not saved yet. Retry saving before switching workspaces."); });
    return () => {
      editor.off("update", onUpdate);
      editor.off("blur", onHide);
      window.removeEventListener("blur", onHide);
      window.removeEventListener("beforeunload", onHide);
      document.removeEventListener("visibilitychange", onHide);
      unregister();
      owner.current = null;
      const rest = flush();
      // Whoever needs everything saved (a backup, an update) still waits for what is on its way.
      if (inFlight.current.length) void rest.finally(registerFlusher(() => rest));
    };
  }, [editor, flush]);

  return { state, saveError, loadError, ready, retry: flush };
}
