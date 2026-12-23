import { lazy, Suspense, useContext } from "react";
import { ErrorBoundary } from "../../app/ErrorBoundary";
import type { Widget } from "../../types";
import { PageGlyph } from "../pages/PageGlyph";
import { ShownInContext, useDashboardInfo } from "./context";
import { Notice, restorePage, Stale, Waiting, type WidgetActions } from "./notices";
import { openFrom } from "./openFrom";
import { usePage } from "./usePage";

// The same editor the split pane and canvas cards use, so saving, flushing and syncing are theirs.
const Editor = lazy(() => import("../editor/Editor").then((m) => ({ default: m.Editor })));
const DatabaseView = lazy(() => import("../database/DatabaseView").then((m) => ({ default: m.DatabaseView })));
const RecordProperties = lazy(() => import("../database/RecordProperties").then((m) => ({ default: m.RecordProperties })));

/** How many pages may be around a shown page before it becomes a link. */
const MAX_AROUND = 2;

/** A live page, editable where it is. */
export function PageBody({ widget, actions }: { widget: Widget; actions: WidgetActions }) {
  const info = useDashboardInfo();
  const outer = useContext(ShownInContext);
  const pageId = widget.pageId;
  const { page, error, reload } = usePage(pageId);
  const remove = actions.editable ? [{ label: "Remove widget", run: actions.remove }] : [];
  const choose = actions.editable ? [{ label: "Choose another", run: actions.settings }] : [];
  if (!pageId) return <Notice actions={[...choose, ...remove]}>No page is chosen.</Notice>;
  if (page === undefined) return error ? <Notice actions={[{ label: "Try again", run: reload }]}>{`This page could not be read. ${error}`}</Notice> : <Waiting />;
  if (page === null) return <Notice actions={[...choose, ...remove]}>This page was permanently deleted.</Notice>;
  if (page.deletedAt) return <Notice actions={[{ label: "Restore it", run: () => restorePage(page.id) }, ...remove]}>{`“${page.title || "Untitled"}” is in the trash.`}</Notice>;

  const around = !info || outer.includes(info.pageId) ? outer : [...outer, info.pageId];
  const link = (
    <button type="button" className="dw-page-link" onClick={(e) => openFrom(page.id, e)}>
      <PageGlyph page={page} />
      <span>{page.title || "Untitled"}</span>
    </button>
  );
  const embeds = (page.kind === "page" || page.kind === "record" || page.kind === "database") && !around.includes(page.id) && around.length <= MAX_AROUND;
  if (!embeds) return link;
  return (
    <div className="dw-page">
      {link}
      {error && <Stale error={error} reload={reload} />}
      <div className="dw-page-body" data-context-page={page.id}>
        <ShownInContext.Provider value={[...around, page.id]}>
          <ErrorBoundary key={page.id} label="This page could not be shown.">
            <Suspense fallback={<Waiting />}>
              {page.kind === "database" ? (
                <DatabaseView key={page.id} pageId={page.id} />
              ) : (
                <>
                  {page.kind === "record" && <RecordProperties pageId={page.id} />}
                  <Editor key={page.id} pageId={page.id} peek locked={!!page.locked} />
                </>
              )}
            </Suspense>
          </ErrorBoundary>
        </ShownInContext.Provider>
      </div>
    </div>
  );
}
