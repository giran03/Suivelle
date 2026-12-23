import { ipc } from "../../lib/ipc";

export interface DashboardChoice {
  id: string;
  title: string;
  icon: string | null;
}

/** Every dashboard of a workspace, including ones kept inside a page, which the sidebar tree leaves out. */
export async function listDashboards(workspaceId: string): Promise<DashboardChoice[]> {
  const map = await ipc.nodeMapSnapshot({ workspaceIds: [workspaceId], includeRecords: false, limit: 5000 });
  return map.nodes
    .filter((n) => n.kind === "dashboard")
    .map((n) => ({ id: n.id, title: n.title, icon: n.icon }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

export const matching = (list: DashboardChoice[], query: string) => list.filter((d) => (d.title || "Untitled").toLowerCase().includes(query.trim().toLowerCase()));
