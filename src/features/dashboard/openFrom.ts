import { usePreferences } from "../../stores/preferences";
import { useWorkspace } from "../../stores/workspace";
import { usePeek } from "../peek/store";

/** Opens a page from a widget: in place or beside, as the "open links in" setting says. Shift does the opposite. */
export function openFrom(pageId: string, e?: { shiftKey: boolean }): void {
  const beside = (usePreferences.getState().openLinksIn === "peek") !== !!e?.shiftKey;
  if (beside) usePeek.getState().show(pageId);
  else void useWorkspace.getState().openPage(pageId);
}
