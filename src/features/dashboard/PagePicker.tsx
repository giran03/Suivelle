import { useEffect, useState } from "react";
import { Loading } from "../../components/Loading";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import { useDashboardInfo } from "./context";
import "./settings.css";

interface Found {
  id: string;
  title: string;
  parent: string | null;
}

/** Finds a page by title; recent ones before anything is typed. A dashboard does not offer itself. */
export function PagePicker({ label, exclude = [], onPick }: { label: string; exclude?: string[]; onPick: (id: string) => void }) {
  const workspaceId = useWorkspace((s) => s.workspace?.id);
  const own = useDashboardInfo()?.pageId;
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt asks again
  useEffect(() => {
    if (!workspaceId) return;
    let alive = true;
    const timer = window.setTimeout(
      async () => {
        try {
          const next: Found[] = query.trim()
            ? (await ipc.searchWorkspace({ workspaceId, query, titlesOnly: true, limit: 20 })).filter((h) => h.kind === "page").map((h) => ({ id: h.pageId, title: h.pageTitle, parent: h.parentTitle }))
            : (await ipc.pageListRecent(workspaceId, 20)).map((p) => ({ id: p.id, title: p.title, parent: null }));
          if (!alive) return;
          setFound(next);
          setError(null);
        } catch (e) {
          if (alive) setError(toAppError(e).message);
        }
      },
      query ? 120 : 0,
    );
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [workspaceId, query, attempt]);

  const shown = found?.filter((p) => p.id !== own && !exclude.includes(p.id)).slice(0, 8);
  return (
    <div className="dw-pages">
      <input type="search" value={query} aria-label={label} placeholder={label} onChange={(e) => setQuery(e.target.value)} />
      {error ? (
        <p className="error-text" role="alert">
          {error}{" "}
          <button type="button" className="link" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </p>
      ) : !shown ? (
        <p className="picker-muted">
          <Loading />
        </p>
      ) : shown.length === 0 ? (
        <p className="picker-muted">No page matches.</p>
      ) : (
        <ul aria-label="Pages">
          {shown.map((p) => (
            <li key={p.id}>
              <button type="button" className="view-type" onClick={() => onPick(p.id)}>
                <span>
                  <b>{p.title || "Untitled"}</b>
                  {p.parent && <small>in {p.parent}</small>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
