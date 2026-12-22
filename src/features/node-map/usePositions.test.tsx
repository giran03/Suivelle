// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { coordinates, tether, workspaceNode, type Layout, type MapData, type MapNode, type Position } from "./model";
import { clearPositionsCache, usePositions } from "./usePositions";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function renderPositionsHook<P>(
  useValue: (props: P) => ReturnType<typeof usePositions>,
  initialProps: P,
) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const result: { current: ReturnType<typeof usePositions> } = {
    current: { positions: {}, ready: false, working: false, failed: false },
  };
  function Harness({ props }: { props: P }) {
    result.current = useValue(props);
    return null;
  }
  act(() => {
    root.render(<Harness props={initialProps} />);
  });
  return {
    result,
    rerender: (nextProps: P) => {
      act(() => {
        root.render(<Harness props={nextProps} />);
      });
    },
    unmount: () => {
      act(() => {
        root.unmount();
      });
      host.remove();
    },
  };
}

const makeNode = (id: string, workspaceId = "w1", kind: MapNode["kind"] = "page", parentId: string | null = null): MapNode => ({
  id,
  workspaceId,
  parentId,
  title: id,
  kind,
  icon: null,
  favorite: false,
  archived: false,
  createdAt: "2026-01-01",
  updatedAt: "2026-01-01",
  count: 0,
  recordId: null,
  databaseId: null,
  tags: [],
  values: {},
});

const makeData = (nodes: MapNode[], edges: MapData["edges"] = []): MapData => ({
  nodes,
  edges,
  properties: [],
  totalNodes: nodes.length,
  truncated: false,
});

class MockWorker {
  static instances: MockWorker[] = [];
  onmessage: ((e: MessageEvent<Record<string, Position>>) => void) | null = null;
  onerror: (() => void) | null = null;
  posted: Array<{ data: MapData; positions: Record<string, Position>; pins: Record<string, Position>; flat: boolean }> = [];
  terminated = false;

  constructor(_url: unknown, _opts?: unknown) {
    MockWorker.instances.push(this);
  }

  postMessage(msg: { data: MapData; positions: Record<string, Position>; pins: Record<string, Position>; flat: boolean }) {
    this.posted.push(msg);
  }

  terminate() {
    this.terminated = true;
  }

  emit(positions: Record<string, Position>) {
    this.onmessage?.({ data: positions } as MessageEvent<Record<string, Position>>);
  }

  emitError() {
    this.onerror?.();
  }
}

describe("usePositions", () => {
  const originalWorker = globalThis.Worker;

  beforeEach(() => {
    clearPositionsCache();
    MockWorker.instances = [];
    vi.stubGlobal("Worker", MockWorker);
  });

  afterEach(() => {
    vi.stubGlobal("Worker", originalWorker);
  });

  it("waits for initial organic settle instead of flashing clusters", () => {
    const data = makeData([
      makeNode(workspaceNode("w1"), "w1", "workspace"),
      makeNode("p1", "w1"),
      makeNode("p2", "w1"),
    ]);
    const clusters = coordinates(data, "clusters", false);

    const { result, unmount } = renderPositionsHook(
      (p: { data: MapData }) => usePositions(p.data, "organic", false, "", {}),
      { data },
    );

    try {
      expect(result.current.ready).toBe(false);
      expect(result.current.working).toBe(true);
      expect(result.current.positions).toEqual({});
      expect(result.current.positions).not.toEqual(clusters);
      expect(MockWorker.instances).toHaveLength(1);

      const organicPos: Record<string, Position> = {
        [workspaceNode("w1")]: { x: 0, y: 0, z: 0 },
        p1: { x: 42, y: 15, z: -8 },
        p2: { x: -30, y: 60, z: 12 },
      };

      act(() => {
        MockWorker.instances[0].emit(organicPos);
      });

      expect(result.current.ready).toBe(true);
      expect(result.current.working).toBe(false);
      expect(result.current.positions).toEqual(organicPos);
    } finally {
      unmount();
    }
  });

  it("preserves positions reference and spawns zero workers across workspace focus re-renders", () => {
    const data = makeData([
      makeNode(workspaceNode("w1"), "w1", "workspace"),
      makeNode("p1", "w1"),
      makeNode(workspaceNode("w2"), "w2", "workspace"),
      makeNode("p2", "w2"),
    ]);
    const emptyPins: Record<string, Position> = {};

    const { result, rerender, unmount } = renderPositionsHook(
      (p: { d: MapData; layout: Layout; flat: boolean }) => usePositions(p.d, p.layout, p.flat, "", emptyPins),
      { d: data, layout: "organic", flat: false },
    );

    try {
      const settled: Record<string, Position> = {
        [workspaceNode("w1")]: { x: -200, y: 0, z: 0 },
        p1: { x: -180, y: 20, z: 10 },
        [workspaceNode("w2")]: { x: 200, y: 0, z: 0 },
        p2: { x: 220, y: -20, z: -10 },
      };

      act(() => {
        MockWorker.instances[0].emit(settled);
      });

      const firstPositions = result.current.positions;
      expect(result.current.ready).toBe(true);

      // Re-rendering with the same data (as happens on workspace focus/scope change) keeps the exact same object.
      rerender({ d: data, layout: "organic", flat: false });

      expect(MockWorker.instances).toHaveLength(1);
      expect(result.current.ready).toBe(true);
      expect(result.current.positions).toBe(firstPositions);
    } finally {
      unmount();
    }
  });

  it("settles only dirty workspaces incrementally while keeping existing nodes at previous organic positions", () => {
    const initial = makeData([
      makeNode(workspaceNode("w1"), "w1", "workspace"),
      makeNode("p1", "w1"),
      makeNode(workspaceNode("w2"), "w2", "workspace"),
      makeNode("p2", "w2"),
    ]);

    const { result, rerender, unmount } = renderPositionsHook(
      (p: { d: MapData; sep?: boolean }) => usePositions(p.d, "organic", false, "", {}, p.sep ?? false),
      { d: initial, sep: false },
    );

    try {
      const initialSettled: Record<string, Position> = {
        [workspaceNode("w1")]: { x: -200, y: 0, z: 0 },
        p1: { x: -150, y: 40, z: 15 },
        [workspaceNode("w2")]: { x: 200, y: 0, z: 0 },
        p2: { x: 240, y: -30, z: -12 },
      };

      act(() => {
        MockWorker.instances[0].emit(initialSettled);
      });

      // Add a node only to w2; w1 remains untouched.
      const updated = makeData([
        ...initial.nodes,
        makeNode("p3", "w2"),
      ]);

      rerender({ d: updated, sep: false });

      expect(MockWorker.instances).toHaveLength(2);
      const secondWorker = MockWorker.instances[1];
      expect(secondWorker.posted[0].data.nodes.map(n => n.id).sort()).toEqual(["p2", "p3", workspaceNode("w2")]);

      // While settling, existing nodes stay at their previous organic positions (never {} or clusters fallback).
      expect(result.current.ready).toBe(true);
      expect(result.current.working).toBe(true);
      expect(result.current.positions[workspaceNode("w1")]).toEqual(initialSettled[workspaceNode("w1")]);
      expect(result.current.positions.p1).toEqual(initialSettled.p1);
      expect(result.current.positions.p2).toEqual(initialSettled.p2);

      const w2Settled: Record<string, Position> = {
        [workspaceNode("w2")]: { x: 200, y: 0, z: 0 },
        p2: { x: 250, y: -25, z: -5 },
        p3: { x: 180, y: 50, z: 20 },
      };

      act(() => {
        secondWorker.emit(w2Settled);
      });

      expect(result.current.working).toBe(false);
      expect(result.current.positions.p1).toEqual(initialSettled.p1);
      expect(result.current.positions.p2).toEqual(w2Settled.p2);
      expect(result.current.positions.p3).toEqual(w2Settled.p3);

      // Toggling overlap avoidance separates the cached workspaces instantly with no new worker.
      rerender({ d: updated, sep: true });
      expect(MockWorker.instances).toHaveLength(2);
      const sepDist = Math.hypot(
        result.current.positions[workspaceNode("w2")].x - result.current.positions[workspaceNode("w1")].x,
        result.current.positions[workspaceNode("w2")].y - result.current.positions[workspaceNode("w1")].y,
        result.current.positions[workspaceNode("w2")].z - result.current.positions[workspaceNode("w1")].z,
      );
      expect(sepDist).toBeGreaterThanOrEqual(540 - 1e-4);
    } finally {
      unmount();
    }
  });

  it("keeps hierarchy positions while settling organic and hits cache synchronously on return", () => {
    const data = makeData([
      makeNode(workspaceNode("w1"), "w1", "workspace"),
      makeNode("p1", "w1"),
      makeNode("p2", "w1", "page", "p1"),
    ]);
    const hierarchy = coordinates(data, "hierarchy", false);

    const { result, rerender, unmount } = renderPositionsHook(
      (p: { layout: Layout }) => usePositions(data, p.layout, false, "", {}),
      { layout: "hierarchy" as Layout },
    );

    try {
      expect(result.current.ready).toBe(true);
      expect(result.current.positions).toEqual(hierarchy);
      expect(MockWorker.instances).toHaveLength(0);

      // Switch to organic: keeps hierarchy positions while worker settles instead of flashing clusters or {}.
      rerender({ layout: "organic" });
      expect(MockWorker.instances).toHaveLength(1);
      expect(result.current.ready).toBe(true);
      expect(result.current.working).toBe(true);
      expect(result.current.positions).toEqual(hierarchy);

      const organic: Record<string, Position> = {
        [workspaceNode("w1")]: { x: 0, y: 0, z: 0 },
        p1: { x: 35, y: 20, z: 10 },
        p2: { x: 70, y: 40, z: 20 },
      };

      act(() => {
        MockWorker.instances[0].emit(organic);
      });
      expect(result.current.positions).toEqual(organic);

      // Switch to hierarchy and back to organic: cache hit with 0 new workers.
      rerender({ layout: "hierarchy" });
      expect(result.current.positions).toEqual(hierarchy);
      rerender({ layout: "organic" });
      expect(MockWorker.instances).toHaveLength(1);
      expect(result.current.working).toBe(false);
      expect(result.current.positions).toEqual(organic);
    } finally {
      unmount();
    }
  });

  it("falls back to tethered coordinates when the worker fails", () => {
    const data = makeData([
      makeNode(workspaceNode("w1"), "w1", "workspace"),
      makeNode("p1", "w1"),
    ]);
    const expectedFallback = tether(data, coordinates(data, "organic", false));

    const { result, unmount } = renderPositionsHook(
      (p: { data: MapData }) => usePositions(p.data, "organic", false, "", {}),
      { data },
    );

    try {
      expect(result.current.ready).toBe(false);

      act(() => {
        MockWorker.instances[0].emitError();
      });

      expect(result.current.failed).toBe(true);
      expect(result.current.ready).toBe(true);
      expect(result.current.working).toBe(false);
      expect(result.current.positions).toEqual(expectedFallback);
    } finally {
      unmount();
    }
  });
});
