import { Icon } from "../../components/Icon";
import { Loading } from "../../components/Loading";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import type { SourceState } from "./useDashboard";

/** What the actions in a widget's messages do. */
export interface WidgetActions {
  editable: boolean;
  settings: () => void;
  remove: () => void;
  retry: () => void;
}

export interface NoticeAction {
  label: string;
  run: () => void;
}

/** A widget that has nothing to show says why, and offers the way out. */
export function Notice({ children, actions = [] }: { children: string; actions?: NoticeAction[] }) {
  return (
    <div className="dw-notice" role="status">
      <p>{children}</p>
      {actions.length > 0 && (
        <p className="dw-notice-actions">
          {actions.map((a) => (
            <button key={a.label} type="button" className="link" onClick={a.run}>
              {a.label}
            </button>
          ))}
        </p>
      )}
    </div>
  );
}

export const Waiting = () => (
  <p className="chart-empty" aria-busy="true">
    <Loading />
  </p>
);

/** The last numbers stay up when a refresh fails; this says they may be old. */
export function Stale({ error, reload }: { error: string; reload?: () => void }) {
  return (
    <p className="dw-stale" role="status" title={error}>
      <Icon name="clock" size={12} />
      Not updated.
      {reload && (
        <button type="button" className="link" onClick={reload}>
          Try again
        </button>
      )}
    </p>
  );
}

export function restorePage(pageId: string) {
  const { setError, reloadTree } = useWorkspace.getState();
  void ipc
    .pageRestore(pageId)
    .then(reloadTree)
    .catch((e) => setError(toAppError(e).message));
}

/** What stands in for a widget whose database is loading, unreadable, in the trash or gone. */
export function SourceNotice({ source, actions }: { source: SourceState; actions: WidgetActions }) {
  const remove = actions.editable ? [{ label: "Remove widget", run: actions.remove }] : [];
  if (source.state === "failed") return <Notice actions={[{ label: "Try again", run: actions.retry }]}>{`This database could not be read. ${source.error}`}</Notice>;
  if (source.state === "trashed") return <Notice actions={[{ label: "Restore it", run: () => restorePage(source.pageId) }, ...remove]}>{`“${source.title || "Untitled"}” is in the trash.`}</Notice>;
  if (source.state === "gone") return <Notice actions={remove}>This database was permanently deleted.</Notice>;
  return <Waiting />;
}
