import type { Editor } from "@tiptap/core";
import { ipc, toAppError } from "../../../lib/ipc";
import { useWorkspace } from "../../../stores/workspace";
import type { DatabaseDetail, DatabaseStarter } from "../../../types";
import { replaceBlock } from "../../editor/commands";
import { flushAllEditors } from "../../editor/flushRegistry";
import { starterOf } from "./starters";

/** The page an editor is showing. A side pane or a record says so on its element; the main editor is the open page. */
export const hostPageOf = (editor: Editor): string | null => editor.view.dom.dataset.contextPage ?? useWorkspace.getState().selectedPageId;

/** Makes a database that belongs to the page the editor shows, so it stays out of the sidebar. */
export async function createInlineDatabase(editor: Editor, starter: DatabaseStarter, title?: string): Promise<DatabaseDetail> {
  const { workspace } = useWorkspace.getState();
  const host = hostPageOf(editor);
  if (!workspace || !host) throw new Error("Open a page first, then add the database.");
  return ipc.databaseCreate(workspace.id, host, title?.trim() || undefined, { inline: true, starter });
}

export const blockAttrs = (pageId: string, starter: DatabaseStarter) => ({ pageId, viewId: null, height: starterOf(starter).height });

/** Saves the page first: the sidebar leaves a database out only once a saved page shows it. */
export async function settleSidebar(): Promise<void> {
  await flushAllEditors();
  await useWorkspace.getState().reloadTree();
}

/** The one-step slash commands (Board, Task list…): makes the database, then puts its block at the caret. */
export async function insertInlineDatabase(editor: Editor, starter: DatabaseStarter): Promise<void> {
  try {
    const made = await createInlineDatabase(editor, starter);
    if (editor.isDestroyed || !editor.isEditable) {
      // The page was left meanwhile. The database is real, and the sidebar shows it because no block does.
      await useWorkspace.getState().reloadTree();
      return;
    }
    replaceBlock(editor, { type: "databaseView", attrs: blockAttrs(made.page.id, starter) });
  } catch (e) {
    useWorkspace.getState().setError(toAppError(e).message);
  }
}
