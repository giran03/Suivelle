import { create } from "zustand";
import { useWorkspace } from "../../stores/workspace";
import type { CameraState, EdgeKind, Layout, MapStyle, Position, MapEdit } from "./model";
export interface Scope { workspaceIds: string[]; pageId?: string; hops?: number }
export interface SavedView { name: string; scope: Scope; layout: Layout; flat: boolean; records: boolean; propertyId: string; camera?: CameraState; search?: string; showAll?: boolean }
interface Preferences {
  layout: Layout; style: MapStyle; flat: boolean; records: boolean; follow: boolean; defaultHops: number; propertyId: string; pins: Record<string, Position>; cameras: Record<string, CameraState>; bookmarks: SavedView[]; dependencyProperties: string[];
  /** Keep everything outside the focus visible (dimmed). Off shows only the focus, or workspace hubs when nothing is focused. */
  showAll: boolean; labels: boolean; hiddenEdges: EdgeKind[]; hiddenWorkspaces: string[]; inspector: boolean; autoOrbit: boolean; avoidWorkspaceOverlap: boolean;
}
const KEY = "suivelle.node-map";
const EDGE_KINDS: EdgeKind[] = ["contains", "membership", "reference", "relation", "dependency"];
const STYLES: MapStyle[] = ["clean", "constellation", "galaxy"];
const defaults: Preferences = { layout: "organic", style: "galaxy", flat: false, records: false, follow: false, defaultHops: 1, propertyId: "", pins: {}, cameras: {}, bookmarks: [], dependencyProperties: [], showAll: true, labels: true, hiddenEdges: [], hiddenWorkspaces: [], inspector: true, autoOrbit: true, avoidWorkspaceOverlap: true };
const strings = (value: unknown, max: number) => Array.isArray(value) ? value.filter((id: unknown): id is string => typeof id === "string").slice(0, max) : [];
function read(): Preferences {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    const point = (p: unknown): p is Position => !!p && typeof p === "object" && ["x", "y", "z"].every(k => typeof (p as Record<string, unknown>)[k] === "number" && Number.isFinite((p as Record<string, number>)[k]) && Math.abs((p as Record<string, number>)[k]) < 1e6);
    return { ...defaults, layout: ["clusters", "hierarchy", "organic", "property", "timeline"].includes(v.layout) ? v.layout : defaults.layout, style: STYLES.includes(v.style) ? v.style : defaults.style, flat: v.flat === true, records: v.records === true, follow: v.follow === true, defaultHops: [1, 2, 3].includes(v.defaultHops) ? v.defaultHops : defaults.defaultHops, propertyId: typeof v.propertyId === "string" ? v.propertyId.slice(0, 200) : "",
      pins: Object.fromEntries(Object.entries(v.pins ?? {}).filter((entry): entry is [string, Position] => point(entry[1]))), cameras: {},
      bookmarks: Array.isArray(v.bookmarks) ? v.bookmarks.filter((b: SavedView) => typeof b.name === "string" && b.scope && Array.isArray(b.scope.workspaceIds)).slice(0, 30) : [],
      dependencyProperties: strings(v.dependencyProperties, 100),
      showAll: v.showAll !== false, labels: v.labels !== false, inspector: v.inspector !== false, autoOrbit: v.autoOrbit !== false, avoidWorkspaceOverlap: v.avoidWorkspaceOverlap !== false,
      hiddenEdges: strings(v.hiddenEdges, 5).filter((k): k is EdgeKind => EDGE_KINDS.includes(k as EdgeKind)), hiddenWorkspaces: strings(v.hiddenWorkspaces, 64),
    };
  } catch { return defaults; }
}
export type HistoryEntry =
  | { kind: "edit"; edit: MapEdit }
  | { kind: "pin"; id: string; before: Position | null; after: Position | null };
const samePos = (a: Position | null, b: Position | null) => a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.z === b.z);
interface MapState extends Preferences {
  scope: Scope; previous: Scope[]; selected: string[]; refresh: number;
  undo: HistoryEntry[]; redo: HistoryEntry[]; editBusy: boolean; editError: string;
  scopeTo: (scope: Scope) => void; back: () => void; show: () => void; select: (ids: string[]) => void;
  configure: (patch: Partial<Preferences>) => void;
  pin: (id: string, position: Position | null, record?: boolean) => void; camera: (key: string, state: CameraState) => void;
  save: (name: string, key: string, search?:string) => void; restore: (name: string) => void; remove: (name: string) => void;
}
export const scopeKey = (scope: Scope, flat: boolean) => `${scope.workspaceIds.slice().sort().join(",")}:${scope.pageId ?? ""}:${scope.hops ?? ""}:${flat ? "2d" : "3d"}`;
export const sameScope = (a: Scope, b: Scope) => scopeKey(a, false) === scopeKey(b, false);
export const useNodeMap = create<MapState>((set, get) => {
  const persist = () => { try { const { layout, style, flat, records, follow, defaultHops, propertyId, pins, bookmarks, dependencyProperties, showAll, labels, hiddenEdges, hiddenWorkspaces, inspector, autoOrbit, avoidWorkspaceOverlap } = get(); localStorage.setItem(KEY, JSON.stringify({ layout, style, flat, records, follow, defaultHops, propertyId, pins, bookmarks, dependencyProperties, showAll, labels, hiddenEdges, hiddenWorkspaces, inspector, autoOrbit, avoidWorkspaceOverlap })); } catch { /* Preferences remain usable for this session. */ } };
  return { ...read(), scope: { workspaceIds: [] }, previous: [], selected: [], refresh: 0, undo: [], redo: [], editBusy: false, editError: "",
    scopeTo: scope => { if (sameScope(scope, get().scope)) { if (scope.pageId) set({ selected: [scope.pageId] }); return; } set(s => ({ scope, selected: scope.pageId ? [scope.pageId] : [], previous: [...s.previous.slice(-29), s.scope] })); },
    back: () => { const prev = get().previous; if (prev.length) set({ scope: prev[prev.length - 1], previous: prev.slice(0, -1), selected: [] }); },
    show: () => useWorkspace.setState({ view: "node-map" }), select: selected => set({ selected }),
    configure: patch => { set(s => ({ ...patch, ...(patch.defaultHops !== undefined && s.scope.pageId ? { scope: { ...s.scope, hops: patch.defaultHops } } : {}) })); persist(); },
    pin: (id, position, record = true) => {
      const before = get().pins[id] ?? null;
      const pins = { ...get().pins };
      if (position) pins[id] = position; else delete pins[id];
      const pushHistory = record && !samePos(before, position);
      set(s => ({
        pins,
        ...(pushHistory ? { undo: [...s.undo.slice(-29), { kind: "pin" as const, id, before, after: position }], redo: [] } : {}),
      }));
      persist();
    },
    camera: (key, state) => set(s => ({ cameras: { ...s.cameras, [key]: state } })),
    save: (name, key, search="") => { const s = get(); const bookmark: SavedView = { name: name.trim().slice(0, 80), scope: s.scope, layout: s.layout, flat: s.flat, records: s.records, propertyId: s.propertyId, camera: s.cameras[key], search, showAll: s.showAll }; if (!bookmark.name) return; set({ bookmarks: [...s.bookmarks.filter(b => b.name !== bookmark.name), bookmark].slice(-30) }); persist(); },
    restore: name => { const b = get().bookmarks.find(b => b.name === name); if (!b) return; get().scopeTo(b.scope); get().configure({ layout: b.layout, flat: b.flat, records: b.records, propertyId: b.propertyId, showAll: b.showAll ?? true }); if (b.camera) get().camera(scopeKey(b.scope, b.flat), b.camera); set(s => ({ refresh: s.refresh + 1 })); },
    remove: name => { set(s => ({ bookmarks: s.bookmarks.filter(b => b.name !== name) })); persist(); },
  };
});
