export type NodeKind = "workspace" | "page" | "database" | "record" | "dashboard" | "canvas";
/** Semantic theme tokens shared by the renderer, list and node-type legend. */
export const NODE_COLORS: Record<Exclude<NodeKind, "workspace">, string> = { page: "--tone-blue", database: "--tone-violet", record: "--tone-green", dashboard: "--tone-orange", canvas: "--accent-ui" };
export type EdgeKind = "contains" | "membership" | "reference" | "relation" | "dependency";
export interface MapNode {
  id: string; workspaceId: string; parentId: string | null; title: string; kind: NodeKind;
  icon: string | null; favorite: boolean; archived: boolean; createdAt: string; updatedAt: string;
  count: number; recordId: string | null; databaseId: string | null; tags: string[]; values: Record<string, unknown>;
  /** The agent that created the page, when an agent did. */
  createdBy?: string | null;
}
export interface MapEdge { id: string; source: string; target: string; kind: EdgeKind; label: string; propertyId: string | null; count: number }
export interface MapProperty { id: string; databaseId: string; name: string; kind: string; config: Record<string, unknown> }
export interface MapData { nodes: MapNode[]; edges: MapEdge[]; properties: MapProperty[]; totalNodes: number; truncated: boolean }
export interface MapQuery { workspaceIds: string[]; pageId?: string; hops?: number; search?: string; includeRecords?: boolean; limit?: number }
export type Layout = "clusters" | "hierarchy" | "organic" | "property" | "timeline";
export type MapStyle = "clean" | "constellation" | "galaxy";
export interface Position { x: number; y: number; z: number }
export interface CameraState { position: [number, number, number]; target: [number, number, number]; zoom: number }
export type MapEdit =
  | { kind: "reference"; source: string; target: string }
  | { kind: "move"; source: string; target: string | null }
  | { kind: "relation"; source: string; target: string; propertyId: string; dependency: boolean }
  | { kind: "setProperty"; pageIds: string[]; propertyId: string; value: unknown }
  | { kind: "tag"; pageIds: string[]; tag: string }
  | { kind: "restoreParent"; source: string; parent: string | null; position: number; expectedParent: string | null; expectedPosition: number }
  | { kind: "blocks"; changes: { pageId: string; blockId: string; dataJson: string; position: number; expectedRevision: number | null }[] }
  | { kind: "cells"; propertyId: string; dependency: boolean; changes: { recordId: string; value: unknown; expected: unknown }[] };
export const workspaceNode = (id: string) => `workspace:${id}`;

/** Stable coordinates based on identity, not list order: renamed and newly added pages stay put. */
export function hash(id: string) { let value = 2166136261; for (const c of id) value = Math.imul(value ^ c.charCodeAt(0), 16777619); return value >>> 0; }

export function coordinates(data: MapData, layout: Layout, flat: boolean, propertyId = "", pins: Record<string, Position> = {}): Record<string, Position> {
  const at = new Map(data.nodes.map(n => [n.id, n]));
  const positions: Record<string, Position> = {};
  const prop = propertyId ? data.properties.find(p => p.id === propertyId) : undefined;
  const clusters = [...new Set(data.nodes.map(n => layout === "property" ? propertyGroup(n, prop) : n.workspaceId))].sort();
  const clusterIndex = new Map(clusters.map((c, i) => [c, i]));
  const dateOf = (node: MapNode) => { const raw = prop ? node.values[prop.id] : node.createdAt; const time = typeof raw === "object" && raw !== null ? (raw as { start?: string }).start : raw; return typeof time === "string" ? Date.parse(time) : Number.NaN; };
  const dates = layout === "timeline" ? data.nodes.filter(n => n.kind !== "workspace").map(dateOf).filter(Number.isFinite) : [];
  const minDate = Math.min(...dates), maxDate = Math.max(...dates);
  for (const node of data.nodes) {
    if (pins[node.id]) { positions[node.id] = { ...pins[node.id], z: flat ? 0 : pins[node.id].z }; continue; }
    const group = layout === "property" ? propertyGroup(node, prop) : node.workspaceId;
    const index = clusterIndex.get(group) ?? 0, angle = index * Math.PI * 2 / Math.max(1, clusters.length);
    const spread = clusters.length > 1 ? 260 + clusters.length * 50 : 0;
    // 2D (and the timeline, whose depth is time) keeps workspaces on a ring; 3D spreads them evenly
    // over a sphere (a Fibonacci lattice) so the universe has depth at every scale.
    const sphere = !flat && layout !== "timeline" && clusters.length > 1;
    const lift = sphere ? 1 - 2 * (index + .5) / clusters.length : 0, ring = Math.sqrt(1 - lift * lift), turn = sphere ? index * Math.PI * (3 - Math.sqrt(5)) : angle;
    const anchor = sphere ? { x: Math.cos(turn) * ring * spread, y: lift * spread, z: Math.sin(turn) * ring * spread } : { x: Math.cos(angle) * spread, y: Math.sin(angle) * spread, z: 0 };
    const seed = hash(node.id), theta = seed / 0xffffffff * Math.PI * 2, radius = 70 + ((seed >>> 9) % 180);
    let depth = 0, parent = node.parentId; const visited = new Set([node.id]);
    while (parent && at.has(parent) && !visited.has(parent)) { visited.add(parent); depth++; parent = at.get(parent)?.parentId ?? null; }
    let p: Position;
    if (flat) p = node.kind === "workspace" ? { x: anchor.x, y: anchor.y + 180, z: 0 } : { x: anchor.x + Math.cos(theta) * radius, y: anchor.y + Math.sin(theta) * radius, z: 0 };
    else if (node.kind === "workspace") p = { x: anchor.x, y: layout === "hierarchy" ? 210 : anchor.y, z: anchor.z };
    else {
      // In 3D, pages fill a ball around their workspace hub: an even direction on the sphere and a
      // cube-root radius, so the cluster reads as a sphere from every angle instead of a thin disc.
      const second = hash(`${node.id}#z`), cosPhi = (second % 10007) / 10006 * 2 - 1, sinPhi = Math.sqrt(1 - cosPhi * cosPhi);
      const ball = 70 + 190 * Math.cbrt(((second >>> 14) % 4001) / 4000);
      p = { x: anchor.x + ball * sinPhi * Math.cos(theta), y: anchor.y + ball * sinPhi * Math.sin(theta), z: anchor.z + ball * cosPhi };
    }
    // Hierarchy levels become rings around the vertical axis in 3D, so a tree is a solid, not a sheet.
    if (layout === "hierarchy" && node.kind !== "workspace") { p.y = 80 - depth * 130; p.x = anchor.x + Math.cos(theta) * radius; p.z = flat ? 0 : anchor.z + Math.sin(theta) * radius; }
    if (layout === "timeline" && node.kind !== "workspace") {
      const parsed = dateOf(node);
      const t = Number.isFinite(parsed) ? ((parsed - minDate) / Math.max(1, maxDate - minDate)) * 1000 - 500 : 650;
      if (flat) p.y = t; else p.z = t;
    }
    positions[node.id] = p;
  }
  return layout === "clusters" ? tether(data, positions) : positions;
}

/** Furthest a page may sit from its parent page, or from its workspace when it is top level. */
export const TETHER = { parent: 200, workspace: 300 };
/**
 * Keeps every page near what it belongs to, so a sparsely linked page never drifts off on its own.
 * Parents are placed first, so whole branches stay together. Pins are held too: a page dragged past
 * its leash rests at the edge, so nothing can end up stranded across the map.
 */
export function tether(data: MapData, positions: Record<string, Position>): Record<string, Position> {
  const at = new Map(data.nodes.map(n => [n.id, n])), depth = new Map<string, number>();
  const depthOf = (node: MapNode) => {
    let d = 0, current: MapNode | undefined = node; const seen = new Set<string>();
    while (current?.parentId && !seen.has(current.id)) { seen.add(current.id); const parent = at.get(current.parentId); if (!parent || parent.kind === "workspace") break; d++; current = parent; }
    return d;
  };
  for (const n of data.nodes) depth.set(n.id, depthOf(n));
  const result = { ...positions };
  for (const node of [...data.nodes].sort((a, b) => depth.get(a.id)! - depth.get(b.id)!)) {
    const p = result[node.id]; if (node.kind === "workspace" || !p) continue;
    const parent = node.parentId ? at.get(node.parentId) : undefined, nested = !!parent && parent.kind !== "workspace";
    const anchor = result[nested ? parent!.id : workspaceNode(node.workspaceId)]; if (!anchor) continue;
    const limit = nested ? TETHER.parent : TETHER.workspace;
    const dx = p.x - anchor.x, dy = p.y - anchor.y, dz = p.z - anchor.z, distance = Math.hypot(dx, dy, dz);
    if (distance > limit) { const k = limit / distance; result[node.id] = { x: anchor.x + dx * k, y: anchor.y + dy * k, z: anchor.z + dz * k }; }
  }
  return result;
}

/** Minimum gap between two workspace bounding spheres (or discs in 2D) so galaxies and rings do not collide. */
export const WORKSPACE_GAP = 180;

/**
 * Dynamically shifts entire workspace galaxies apart when their bounding spheres (plus halo gap)
 * overlap. Each workspace's internal node arrangement is preserved verbatim, pinned workspace hubs
 * stay fixed, and the universe re-centers around its original centroid.
 */
export function separateWorkspaces(
  data: MapData,
  positions: Record<string, Position>,
  flat: boolean,
  pins: Record<string, Position> = {},
  gap = WORKSPACE_GAP,
): Record<string, Position> {
  const byWs = new Map<string, MapNode[]>();
  const hubByWs = new Map<string, MapNode>();
  for (const node of data.nodes) {
    let list = byWs.get(node.workspaceId);
    if (!list) { list = []; byWs.set(node.workspaceId, list); }
    list.push(node);
    if (node.kind === "workspace") hubByWs.set(node.workspaceId, node);
  }
  if (byWs.size < 2) return positions;

  const galaxies: { id: string; nodes: MapNode[]; cx: number; cy: number; cz: number; origX: number; origY: number; origZ: number; radius: number; pinned: boolean }[] = [];
  for (const id of [...byWs.keys()].sort()) {
    const nodes = byWs.get(id)!;
    const hub = hubByWs.get(id);
    const hp = hub ? positions[hub.id] : undefined;
    let cx = 0, cy = 0, cz = 0;
    if (hp) {
      cx = hp.x; cy = hp.y; cz = flat ? 0 : hp.z;
    } else {
      let count = 0;
      for (const n of nodes) {
        const p = positions[n.id];
        if (!p) continue;
        cx += p.x; cy += p.y; cz += flat ? 0 : p.z;
        count++;
      }
      if (!count) continue;
      cx /= count; cy /= count; cz /= count;
    }
    let radius = 0;
    for (const n of nodes) {
      if (n.kind === "workspace") continue;
      const p = positions[n.id];
      if (!p) continue;
      const d = Math.hypot(p.x - cx, p.y - cy, (flat ? 0 : p.z) - cz);
      if (d > radius) radius = d;
    }
    // Match the minimum orbital ring/halo radius in atmosphere.ts (180).
    radius = Math.max(180, radius);
    galaxies.push({ id, nodes, cx, cy, cz, origX: cx, origY: cy, origZ: cz, radius, pinned: !!(hub && pins[hub.id]) });
  }
  if (galaxies.length < 2) return positions;

  const anyPinned = galaxies.some(g => g.pinned);
  const meanX = galaxies.reduce((s, g) => s + g.origX, 0) / galaxies.length;
  const meanY = galaxies.reduce((s, g) => s + g.origY, 0) / galaxies.length;
  const meanZ = galaxies.reduce((s, g) => s + g.origZ, 0) / galaxies.length;

  let moved = false;
  for (let iter = 0; iter < 48; iter++) {
    let iterMoved = false;
    for (let i = 0; i < galaxies.length; i++) {
      for (let j = i + 1; j < galaxies.length; j++) {
        const a = galaxies[i], b = galaxies[j];
        if (a.pinned && b.pinned) continue;
        let dx = b.cx - a.cx, dy = b.cy - a.cy, dz = flat ? 0 : b.cz - a.cz;
        let dist = Math.hypot(dx, dy, dz);
        const minDist = a.radius + b.radius + gap;
        if (dist >= minDist) continue;
        if (dist < 1e-3) {
          const seed = hash(`${a.id}:${b.id}`);
          const angle = (seed / 0xffffffff) * Math.PI * 2;
          dx = Math.cos(angle); dy = Math.sin(angle); dz = flat ? 0 : ((seed >>> 8) % 1000) / 1000 - 0.5;
          dist = Math.hypot(dx, dy, dz) || 1;
        }
        const push = minDist - dist;
        const nx = dx / dist, ny = dy / dist, nz = dz / dist;
        const wa = a.pinned ? 0 : b.pinned ? 1 : 0.5;
        const wb = b.pinned ? 0 : a.pinned ? 1 : 0.5;
        a.cx -= nx * push * wa; a.cy -= ny * push * wa; a.cz -= nz * push * wa;
        b.cx += nx * push * wb; b.cy += ny * push * wb; b.cz += nz * push * wb;
        iterMoved = true; moved = true;
      }
    }
    if (!iterMoved) break;
  }
  if (!moved) return positions;

  const shiftX = anyPinned ? 0 : meanX - galaxies.reduce((s, g) => s + g.cx, 0) / galaxies.length;
  const shiftY = anyPinned ? 0 : meanY - galaxies.reduce((s, g) => s + g.cy, 0) / galaxies.length;
  const shiftZ = anyPinned || flat ? 0 : meanZ - galaxies.reduce((s, g) => s + g.cz, 0) / galaxies.length;

  const next: Record<string, Position> = { ...positions };
  for (const g of galaxies) {
    const ox = g.cx + shiftX - g.origX, oy = g.cy + shiftY - g.origY, oz = flat ? 0 : g.cz + shiftZ - g.origZ;
    if (Math.abs(ox) < 1e-6 && Math.abs(oy) < 1e-6 && Math.abs(oz) < 1e-6) continue;
    for (const n of g.nodes) {
      const p = positions[n.id];
      if (!p || (pins[n.id] && n.kind !== "workspace")) continue;
      next[n.id] = { x: p.x + ox, y: p.y + oy, z: flat ? 0 : p.z + oz };
    }
  }
  return next;
}

export function propertyGroup(node: MapNode, property?: MapProperty): string {
  if (!property || !node.databaseId) return node.kind === "workspace" ? node.title : "No value";
  const value = node.values[property.id];
  const options = property.config.options as { id: string; name: string }[] | undefined;
  if (value === null || value === undefined || value === "") return "No value";
  if (Array.isArray(value)) return value.map(v => options?.find(o => o.id === v)?.name ?? String(v)).join(", ") || "No value";
  return options?.find(o => o.id === value)?.name ?? String(value);
}

export function neighborhood(data: MapData, id: string, hops: number): Set<string> {
  const adjacency = new Map<string, Set<string>>();
  for (const edge of data.edges) {
    if (edge.source.startsWith("workspace:") || edge.target.startsWith("workspace:")) continue;
    if (!adjacency.has(edge.source)) adjacency.set(edge.source, new Set());
    if (!adjacency.has(edge.target)) adjacency.set(edge.target, new Set());
    adjacency.get(edge.source)?.add(edge.target); adjacency.get(edge.target)?.add(edge.source);
  }
  const seen = new Set([id]); let frontier = [id];
  for (let depth = 0; depth < hops; depth++) { const next: string[] = []; for (const node of frontier) for (const other of adjacency.get(node) ?? []) if (!seen.has(other)) { seen.add(other); next.push(other); } frontier = next; }
  return seen;
}
