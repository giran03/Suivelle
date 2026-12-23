import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import type { DashboardLayout, Page } from "../../types";
import { templatesContainer } from "../templates/pageTemplates";

/** Dashboard templates are dashboards kept in the Templates page, beside the page templates. */
export async function listDashboardTemplates(): Promise<Page[]> {
  const ws = useWorkspace.getState().workspace;
  if (!ws) return [];
  const container = await templatesContainer(false);
  if (!container) return [];
  return (await ipc.pageListChildren(ws.id, container.id)).filter((p) => p.kind === "dashboard");
}

export async function saveDashboardTemplate(title: string, layout: DashboardLayout): Promise<void> {
  const store = useWorkspace.getState();
  try {
    const container = await templatesContainer(true);
    const ws = useWorkspace.getState().workspace;
    if (!container || !ws) return;
    await ipc.dashboardCreate(ws.id, container.id, title || "Untitled", layout);
    await store.reloadTree();
    store.notify(`Saved “${title || "Untitled"}” as a template. Use it when you make a new dashboard.`);
  } catch (e) {
    store.setError(toAppError(e).message);
  }
}
