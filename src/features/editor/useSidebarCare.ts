import type { Editor } from "@tiptap/core";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { useEffect, useRef } from "react";
import { READ_ONLY } from "../../lib/access";
import { ipc } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import type { Page } from "../../types";
import { usedIn } from "../dashboard/usedIn";
import { settleSidebar } from "../database/create/inline";

export interface Placement {
  page: Page;
  /** Belongs to its parent page's content, so the sidebar leaves it out while a block shows it. */
  inline: boolean;
  hidden: boolean;
}

/** The notice offering to trash something whose last block was just removed. */
let offer: { pageId: string; toastId: number | undefined } | null = null;

/** Whether some block of the document still passes `test`. */
export function docHas(doc: ProseNode, test: (node: ProseNode) => boolean): boolean {
  let found = false;
  doc.descendants((n) => {
    if (test(n)) found = true;
    return !found;
  });
  return found;
}

/**
 * A database or calendar made in a page is left out of the sidebar while the page shows it. When its last block
 * goes, it comes back there; this saves the page, refreshes the sidebar and says where its contents went.
 */
export function useSidebarCare({
  editor,
  pageId,
  state,
  shows,
  read,
}: {
  editor: Editor;
  pageId: string | null;
  /** Null until known. */
  state: { inline?: boolean; hidden?: boolean } | null;
  /** Whether the document still has a block showing this page. */
  shows: (doc: ProseNode, pageId: string) => boolean;
  read: (pageId: string) => Promise<{ page: Page; hidden?: boolean }>;
}) {
  const settled = useRef<string | null>(null);
  const latest = useRef({ shows, read });
  latest.current = { shows, read };
  // Undo brought the block back: the offer to trash what it shows is out of date.
  useEffect(() => {
    if (!pageId || offer?.pageId !== pageId) return;
    if (useWorkspace.getState().toast?.id === offer.toastId) useWorkspace.getState().dismissToast();
    offer = null;
  }, [pageId]);
  const inline = !!state?.inline;
  const hidden = !!state?.hidden;
  // A new block (made, pasted, or brought back by undo): hide the page once this one is saved.
  useEffect(() => {
    if (!pageId || READ_ONLY || !inline || hidden || settled.current === pageId) return;
    settled.current = pageId;
    void settleSidebar();
  }, [pageId, inline, hidden]);
  useEffect(() => {
    if (!pageId || !inline || READ_ONLY) return;
    return () => {
      // Dragging a block or redrawing the page also takes the block away for a moment.
      window.setTimeout(() => {
        if (editor.isDestroyed || latest.current.shows(editor.state.doc, pageId)) return;
        void (async () => {
          await settleSidebar();
          const now = await latest.current.read(pageId);
          if (now.hidden || now.page.deletedAt || latest.current.shows(editor.state.doc, pageId)) return;
          // Said before the offer to trash it, which is the moment it matters. Widgets name a database by its own id.
          const databaseId = (now as { database?: { id: string } }).database?.id;
          const used = await usedIn(databaseId ? [pageId, databaseId] : [pageId]);
          useWorkspace.getState().notify(`“${now.page.title || "Untitled"}” is in the sidebar now.${used ? ` ${used}` : ""}`, async () => {
            await ipc.pageDelete(pageId);
            await useWorkspace.getState().reloadTree();
          }, "Move to trash");
          offer = { pageId, toastId: useWorkspace.getState().toast?.id };
        })().catch(() => {
          // It is gone already; there is nothing to say about it.
        });
      }, 300);
    };
  }, [editor, pageId, inline]);
}
