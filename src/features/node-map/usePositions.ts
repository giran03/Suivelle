import { useEffect, useMemo, useRef, useState } from "react";
import { coordinates, separateWorkspaces, tether, workspaceNode, type Layout, type MapData, type MapEdge, type MapNode, type Position } from "./model";

interface CachedWorkspace {
  sig: string;
  positions: Record<string, Position>;
}

const MAX_CACHE_ENTRIES = 128;
const wsCache = new Map<string, CachedWorkspace>();

export function clearPositionsCache() {
  wsCache.clear();
}

function cacheKeyOf(flat: boolean, workspaceId: string): string {
  return `${flat ? "2d" : "3d"}:${workspaceId}`;
}

function touchCache(key: string, entry: CachedWorkspace) {
  wsCache.delete(key);
  wsCache.set(key, entry);
  if (wsCache.size > MAX_CACHE_ENTRIES) {
    const oldest = wsCache.keys().next().value;
    if (oldest !== undefined) wsCache.delete(oldest);
  }
}

interface WorkspacePlan {
  ws: string;
  cacheKey: string;
  sig: string;
  nodes: MapNode[];
  edges: MapEdge[];
  hit: CachedWorkspace | null;
}

function workspaceSignature(
  ws: string,
  nodes: MapNode[],
  edges: MapEdge[],
  fallback: Record<string, Position>,
  pins: Record<string, Position>,
  flat: boolean,
): string {
  const anchor = fallback[workspaceNode(ws)] ?? (nodes.length ? fallback[nodes[0].id] : undefined);
  const anchorSig = anchor ? `${anchor.x.toFixed(2)},${anchor.y.toFixed(2)},${flat ? "0.00" : anchor.z.toFixed(2)}` : "none";
  const nodeSig = nodes.map(n => `${n.id}:${n.parentId ?? ""}`).sort().join(",");
  const edgeSig = edges.map(e => `${e.source}>${e.target}`).sort().join(",");
  const pinSig = nodes
    .filter(n => pins[n.id])
    .map(n => {
      const p = pins[n.id];
      return `${n.id}=${p.x.toFixed(1)},${p.y.toFixed(1)},${(flat ? 0 : p.z).toFixed(1)}`;
    })
    .sort()
    .join(",");
  return `${flat ? "2d" : "3d"}|${anchorSig}|${nodeSig}|${edgeSig}|${pinSig}`;
}

export function usePositions(
  data: MapData | null,
  layout: Layout,
  flat: boolean,
  propertyId: string,
  pins: Record<string, Position>,
  avoidWorkspaceOverlap = true,
): { positions: Record<string, Position>; ready: boolean; working: boolean; failed: boolean } {
  const effectivePropertyId = layout === "property" || layout === "timeline" ? propertyId : "";
  const fallback = useMemo(
    () => (data ? coordinates(data, layout, flat, effectivePropertyId, pins) : {}),
    [data, layout, flat, effectivePropertyId, pins],
  );

  const [revision, setRevision] = useState(0);
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const lastStable = useRef<Record<string, Position> | null>(null);

  const plan = useMemo(() => {
    if (!data || layout !== "organic") return null;
    const byWs = new Map<string, MapNode[]>();
    const wsById = new Map<string, string>();
    for (const n of data.nodes) {
      wsById.set(n.id, n.workspaceId);
      let list = byWs.get(n.workspaceId);
      if (!list) {
        list = [];
        byWs.set(n.workspaceId, list);
      }
      list.push(n);
    }
    const edgesByWs = new Map<string, MapEdge[]>();
    for (const e of data.edges) {
      const ws = wsById.get(e.source);
      if (ws && ws === wsById.get(e.target)) {
        let list = edgesByWs.get(ws);
        if (!list) {
          list = [];
          edgesByWs.set(ws, list);
        }
        list.push(e);
      }
    }

    const workspaces: WorkspacePlan[] = [];
    const dirtyWorkspaces: WorkspacePlan[] = [];
    for (const [ws, nodes] of byWs) {
      const edges = edgesByWs.get(ws) ?? [];
      const cacheKey = cacheKeyOf(flat, ws);
      const sig = workspaceSignature(ws, nodes, edges, fallback, pins, flat);
      const cached = wsCache.get(cacheKey);
      const hit = cached && cached.sig === sig ? cached : null;
      const item: WorkspacePlan = { ws, cacheKey, sig, nodes, edges, hit };
      workspaces.push(item);
      if (!hit) dirtyWorkspaces.push(item);
    }
    return { workspaces, dirtyWorkspaces };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, layout, flat, pins, fallback, revision]);

  const dirtyKey = useMemo(
    () => (plan ? plan.dirtyWorkspaces.map(w => `${w.ws}:${w.sig}`).join("|") : ""),
    [plan],
  );

  const latest = useRef({ data, fallback, pins, dirtyWorkspaces: plan?.dirtyWorkspaces ?? [] });
  latest.current = { data, fallback, pins, dirtyWorkspaces: plan?.dirtyWorkspaces ?? [] };

  useEffect(() => {
    const { data: currentData, fallback: currentFallback, pins: currentPins, dirtyWorkspaces } = latest.current;
    setFailed(false);
    if (!currentData || layout !== "organic" || dirtyWorkspaces.length === 0) {
      setWorking(false);
      return;
    }

    setWorking(true);
    let worker: Worker;
    try {
      worker = new Worker(new URL("./layout.worker.ts", import.meta.url), { type: "module" });
    } catch {
      setWorking(false);
      setFailed(true);
      return;
    }

    const dirtyNodes: MapNode[] = [];
    const dirtyEdges: MapEdge[] = [];
    const seedPositions: Record<string, Position> = {};
    const dirtyPins: Record<string, Position> = {};

    for (const item of dirtyWorkspaces) {
      const previous = wsCache.get(item.cacheKey)?.positions;
      for (const n of item.nodes) {
        dirtyNodes.push(n);
        if (currentPins[n.id]) {
          const p = currentPins[n.id];
          const clamped = { x: p.x, y: p.y, z: flat ? 0 : p.z };
          dirtyPins[n.id] = clamped;
          seedPositions[n.id] = clamped;
        } else {
          seedPositions[n.id] = previous?.[n.id] ?? currentFallback[n.id];
        }
      }
      for (const e of item.edges) dirtyEdges.push(e);
    }

    const dirtyData: MapData = {
      nodes: dirtyNodes,
      edges: dirtyEdges,
      properties: currentData.properties,
      totalNodes: dirtyNodes.length,
      truncated: false,
    };

    worker.onmessage = (e: MessageEvent<Record<string, Position>>) => {
      const settled = e.data;
      for (const item of dirtyWorkspaces) {
        const wsPositions: Record<string, Position> = {};
        for (const n of item.nodes) {
          if (settled[n.id]) wsPositions[n.id] = settled[n.id];
        }
        touchCache(item.cacheKey, { sig: item.sig, positions: wsPositions });
      }
      setRevision(r => r + 1);
      setWorking(false);
      worker.terminate();
    };
    worker.onerror = () => {
      setWorking(false);
      setFailed(true);
      worker.terminate();
    };

    worker.postMessage({ data: dirtyData, positions: seedPositions, pins: dirtyPins, flat });
    return () => worker.terminate();
  }, [layout, flat, dirtyKey]);

  const result = useMemo<{ positions: Record<string, Position>; ready: boolean }>(() => {
    if (!data) return { positions: {}, ready: false };

    if (layout !== "organic") {
      const positioned = avoidWorkspaceOverlap && layout === "clusters"
        ? separateWorkspaces(data, fallback, flat, pins)
        : fallback;
      lastStable.current = positioned;
      return { positions: positioned, ready: true };
    }

    if (plan && plan.dirtyWorkspaces.length === 0) {
      const merged: Record<string, Position> = {};
      for (const item of plan.workspaces) {
        const hit = item.hit!;
        touchCache(item.cacheKey, hit);
        Object.assign(merged, hit.positions);
      }
      const positioned = avoidWorkspaceOverlap ? separateWorkspaces(data, merged, flat, pins) : merged;
      lastStable.current = positioned;
      return { positions: positioned, ready: true };
    }

    if (failed) {
      const fb = tether(data, fallback);
      const positioned = avoidWorkspaceOverlap ? separateWorkspaces(data, fb, flat, pins) : fb;
      lastStable.current = positioned;
      return { positions: positioned, ready: true };
    }

    const prev = lastStable.current;
    if (prev && Object.keys(prev).length > 0) {
      const transitional: Record<string, Position> = {};
      const cleanById = new Map<string, Position>();
      if (plan) {
        for (const item of plan.workspaces) {
          if (item.hit) {
            for (const n of item.nodes) {
              const p = item.hit.positions[n.id];
              if (p) cleanById.set(n.id, p);
            }
          }
        }
      }
      for (const n of data.nodes) {
        if (pins[n.id]) {
          transitional[n.id] = { x: pins[n.id].x, y: pins[n.id].y, z: flat ? 0 : pins[n.id].z };
        } else {
          const pos = prev[n.id] ?? cleanById.get(n.id);
          if (pos) transitional[n.id] = pos;
        }
      }
      return { positions: transitional, ready: true };
    }

    return { positions: {}, ready: false };
  }, [data, layout, flat, pins, fallback, plan, failed, avoidWorkspaceOverlap]);

  return { positions: result.positions, ready: result.ready, working, failed };
}
