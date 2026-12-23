import type { MenuItem } from "../../components/ContextMenu";
import { READ_ONLY } from "../../lib/access";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import { settleSidebar } from "../database/create/inline";
import type { CalendarSource } from "./model";
import { calendarChanged } from "./store";

type Placement = Awaited<ReturnType<typeof ipc.calendarPlacement>>;

/** The actions for managing the calendars a block shows, without leaving the page. */
export async function calendarMenu({
  calendars,
  editable,
  host,
  rename,
  drop,
  restore,
}: {
  calendars: CalendarSource[];
  editable: boolean;
  host: string | null;
  rename: (page: Placement["page"]) => void;
  drop: (source: CalendarSource) => void;
  restore: (source: CalendarSource) => void;
}): Promise<MenuItem[]> {
  const { openPage, setError, notify, reloadTree } = useWorkspace.getState();
  const run = (work: () => Promise<void>) => void work().catch((e) => setError(toAppError(e).message));
  const changed = async () => {
    await reloadTree();
    calendarChanged();
  };
  const place = (id: string, to: string | null) =>
    run(async () => {
      // The page must be saved with this block in it before the sidebar can leave the calendar out.
      await settleSidebar();
      await ipc.calendarSetPlacement(id, to);
      await changed();
      notify(to ? "Kept in this page. The sidebar no longer lists it." : "Shown in the sidebar.");
    });
  const trash = (source: CalendarSource, title: string) =>
    run(async () => {
      await ipc.pageDelete(source.pageId);
      // A locked page keeps its block as it is; the block then says the calendar is in the trash.
      const inBlock = editable && source.pageId !== host;
      if (inBlock) drop(source);
      await changed();
      notify(
        `“${title}” and its events moved to the trash.`,
        async () => {
          await ipc.pageRestore(source.pageId);
          if (inBlock) restore(source);
          await changed();
        },
        "Undo",
      );
    });
  const placed = await Promise.all(calendars.map((s) => ipc.calendarPlacement(s.pageId)));
  const actions = (source: CalendarSource, { page, hidden }: Placement): MenuItem[] => {
    const own = source.pageId === host;
    const title = page.title || "Untitled";
    return [
      ...(own ? [] : [{ label: "Open as a page", onSelect: () => void openPage(page.id) }]),
      ...(READ_ONLY ? [] : [{ label: "Rename…", disabled: page.locked, onSelect: () => rename(page) }]),
      ...(own || !editable || READ_ONLY || !host
        ? []
        : [
            hidden
              ? { label: "Show in sidebar", onSelect: () => place(page.id, null) }
              : { label: "Keep in this page", onSelect: () => place(page.id, host) },
          ]),
      ...(READ_ONLY
        ? []
        : [{ label: "Move to trash", danger: true, separated: true, disabled: page.locked, onSelect: () => trash(source, title) }]),
    ];
  };
  if (calendars.length === 1) return actions(calendars[0], placed[0]);
  return calendars.map((source, i) => {
    const title = placed[i].page.title || "Untitled";
    // The menu tells items apart by label.
    const twin = placed.findIndex((p) => (p.page.title || "Untitled") === title) !== i;
    return { label: twin ? `${title} (${i + 1})` : title, onSelect: () => {}, children: actions(source, placed[i]) };
  });
}
