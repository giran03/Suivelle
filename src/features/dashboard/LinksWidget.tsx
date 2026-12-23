import { useEffect, useState } from "react";
import { ipc, toAppError } from "../../lib/ipc";
import { useLiveData } from "../../lib/liveData";
import { useWorkspace } from "../../stores/workspace";
import type { Page, Widget } from "../../types";
import { PageGlyph } from "../pages/PageGlyph";
import { Notice, Stale, Waiting, type WidgetActions } from "./notices";
import { openFrom } from "./openFrom";

const RECENT = 8;

/** The chosen or recent pages, with how many of the chosen ones can no longer be shown. */
function useListed(widget: Widget) {
  const mode = widget.linksMode ?? "chosen";
  const workspaceId = useWorkspace((s) => s.workspace?.id);
  const favorites = useWorkspace((s) => s.favorites);
  const epoch = useWorkspace((s) => s.dataEpoch);
  const live = useLiveData();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ pages: Page[] | null; missing: number; error: string | null }>({ pages: null, missing: 0, error: null });
  const ids = (widget.pageIds ?? []).join(",");

  // biome-ignore lint/correctness/useExhaustiveDependencies: epoch, live and attempt ask for a fresh read
  useEffect(() => {
    if (mode === "favorites" || !workspaceId) return;
    let alive = true;
    const read = async () => {
      if (mode === "recent") return { pages: await ipc.pageListRecent(workspaceId, RECENT), missing: 0 };
      const wanted = ids ? ids.split(",") : [];
      let failure: unknown = null;
      const got = await Promise.all(
        wanted.map((id) =>
          ipc.pageGet(id).catch((e) => {
            if (toAppError(e).code !== "not_found") failure = e;
            return null;
          }),
        ),
      );
      // A page that could not be read is not a page that is gone.
      if (failure) throw failure;
      const pages = got.filter((p): p is Page => !!p && !p.deletedAt && p.workspaceId === workspaceId);
      return { pages, missing: wanted.length - pages.length };
    };
    read().then(
      (r) => alive && setState({ ...r, error: null }),
      (e) => alive && setState((s) => ({ ...s, error: toAppError(e).message })),
    );
    return () => {
      alive = false;
    };
  }, [mode, workspaceId, ids, epoch, live, attempt]);

  if (mode === "favorites") return { mode, pages: favorites, missing: 0, error: null, reload: () => {} };
  return { mode, ...state, reload: () => setAttempt((n) => n + 1) };
}

/** A list of pages to jump to. */
export function LinksBody({ widget, actions }: { widget: Widget; actions: WidgetActions }) {
  const { mode, pages, missing, error, reload } = useListed(widget);
  if (!pages) return error ? <Notice actions={[{ label: "Try again", run: reload }]}>{`The pages could not be read. ${error}`}</Notice> : <Waiting />;
  const skipped = missing ? `${missing} ${missing === 1 ? "page is" : "pages are"} no longer available.` : "";
  return (
    <div className="dw-links">
      {pages.length > 0 ? (
        <ul>
          {pages.map((p) => (
            <li key={p.id}>
              <button type="button" className="dw-page-link" onClick={(e) => openFrom(p.id, e)}>
                <PageGlyph page={p} />
                <span>{p.title || "Untitled"}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : mode === "favorites" ? (
        <p className="dw-missing">Favorite a page to list it here.</p>
      ) : mode === "recent" ? (
        <p className="dw-missing">No recent pages yet.</p>
      ) : (
        !missing && <Notice actions={actions.editable ? [{ label: "Choose pages", run: actions.settings }] : []}>No pages are chosen.</Notice>
      )}
      {skipped && <p className="dw-missing">{skipped}</p>}
      {error && <Stale error={error} reload={reload} />}
    </div>
  );
}
