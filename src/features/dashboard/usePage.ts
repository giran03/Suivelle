import { useEffect, useState } from "react";
import { ipc, toAppError } from "../../lib/ipc";
import { useLiveData } from "../../lib/liveData";
import { useWorkspace } from "../../stores/workspace";
import type { Page } from "../../types";

/** A page a widget points at, kept current. `page` is null once it is known to be gone for good. */
export function usePage(pageId: string | null | undefined) {
  const workspaceId = useWorkspace((s) => s.workspace?.id);
  const epoch = useWorkspace((s) => s.dataEpoch);
  const live = useLiveData();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ id?: string; page?: Page | null; error: string | null }>({ error: null });

  // biome-ignore lint/correctness/useExhaustiveDependencies: epoch, live and attempt ask for a fresh read
  useEffect(() => {
    if (!pageId) return;
    let alive = true;
    ipc.pageGet(pageId).then(
      (p) => alive && setState({ id: pageId, page: p && p.workspaceId === workspaceId ? p : null, error: null }),
      (e) => {
        if (!alive) return;
        const error = toAppError(e);
        // A failed re-read keeps the page on screen.
        setState((s) => (error.code === "not_found" ? { id: pageId, page: null, error: null } : { id: pageId, page: s.id === pageId ? s.page : undefined, error: error.message }));
      },
    );
    return () => {
      alive = false;
    };
  }, [pageId, workspaceId, epoch, live, attempt]);

  const mine = state.id === pageId;
  return { page: mine ? state.page : undefined, error: mine ? state.error : null, reload: () => setAttempt((n) => n + 1) };
}
