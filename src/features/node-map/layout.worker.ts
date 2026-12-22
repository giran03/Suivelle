import { forceSimulation, forceManyBody, forceLink, forceX, forceY, forceZ } from "d3-force-3d";
import { tether, type MapData, type Position } from "./model";
self.onmessage = (event: MessageEvent<{ data: MapData; positions: Record<string, Position>; pins: Record<string, Position>; flat: boolean }>) => {
  const { data, positions, pins, flat } = event.data;
  const result: Record<string, Position> = { ...positions };
  const byWorkspace = new Map<string, typeof data.nodes>();
  const wsById = new Map<string, string>();
  for (const n of data.nodes) {
    wsById.set(n.id, n.workspaceId);
    const list = byWorkspace.get(n.workspaceId) ?? [];
    list.push(n);
    byWorkspace.set(n.workspaceId, list);
  }
  const linksByWs = new Map<string, { source: string; target: string }[]>();
  for (const e of data.edges) {
    const ws = wsById.get(e.source);
    if (ws && ws === wsById.get(e.target)) {
      const list = linksByWs.get(ws) ?? [];
      list.push({ source: e.source, target: e.target });
      linksByWs.set(ws, list);
    }
  }
  // Settle each workspace galaxy independently so a dense neighbouring workspace cannot
  // blast a smaller workspace's orbiting nodes off-axis.
  for (const [ws, wsNodes] of byWorkspace) {
    const nodes = wsNodes.map(n => {
      const p = positions[n.id];
      const fixed = pins[n.id] ?? (n.kind === "workspace" ? p : null);
      return { id: n.id, ...p, ...(fixed ? { fx: fixed.x, fy: fixed.y, fz: flat ? 0 : fixed.z } : {}) };
    });
    const links = linksByWs.get(ws) ?? [];
    const size = nodes.length, ticks = size <= 500 ? 150 : size <= 2000 ? 100 : 70;
    const simulation = forceSimulation(nodes, flat ? 2 : 3).stop().alphaDecay(1 - (.02 / .6) ** (1 / ticks))
      .force("charge", forceManyBody().strength(-180).distanceMax(420).theta(size > 1000 ? 1.2 : .9))
      .force("links", forceLink(links).id(n => n.id).distance(100).strength(.08))
      .force("x", forceX(n => positions[n.id].x).strength(.04))
      .force("y", forceY(n => positions[n.id].y).strength(.04))
      .force("z", forceZ(n => flat ? 0 : positions[n.id].z).strength(.04));
    simulation.alpha(.6).tick(ticks); simulation.stop();
    for (const n of nodes) result[n.id] = { x: n.x, y: n.y, z: flat ? 0 : n.z };
  }
  // Repulsion pushes sparsely linked pages outward; the tether brings them back beside their parent or workspace.
  self.postMessage(tether(data, result));
};
