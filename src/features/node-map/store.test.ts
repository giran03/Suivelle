// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../stores/workspace", () => ({ useWorkspace: { setState: vi.fn() } }));

describe("node map preferences", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it("defaults to organic links and galaxy style and falls back safely on invalid storage", async () => {
    const fresh = await import("./store");
    expect(fresh.useNodeMap.getState().layout).toBe("organic");
    expect(fresh.useNodeMap.getState().style).toBe("galaxy");
    expect(fresh.useNodeMap.getState().propertyId).toBe("");
    expect(fresh.useNodeMap.getState().avoidWorkspaceOverlap).toBe(true);

    localStorage.setItem("suivelle.node-map", JSON.stringify({ layout: "invalid", style: "neon", propertyId: 42 }));
    vi.resetModules();
    const recovered = await import("./store");
    expect(recovered.useNodeMap.getState().layout).toBe("organic");
    expect(recovered.useNodeMap.getState().style).toBe("galaxy");
    expect(recovered.useNodeMap.getState().propertyId).toBe("");
  });

  it("persists stylization settings across store reloads", async () => {
    const first = await import("./store");
    first.useNodeMap.getState().configure({
      layout: "property",
      style: "constellation",
      propertyId: "prop-status",
      flat: true,
      records: true,
      labels: false,
      showAll: false,
      hiddenEdges: ["reference", "contains"],
      hiddenWorkspaces: ["ws-2"],
      autoOrbit: false,
      inspector: false,
      avoidWorkspaceOverlap: false,
    });

    vi.resetModules();
    const reloaded = (await import("./store")).useNodeMap.getState();
    expect(reloaded.layout).toBe("property");
    expect(reloaded.style).toBe("constellation");
    expect(reloaded.propertyId).toBe("prop-status");
    expect(reloaded.flat).toBe(true);
    expect(reloaded.records).toBe(true);
    expect(reloaded.labels).toBe(false);
    expect(reloaded.showAll).toBe(false);
    expect(reloaded.hiddenEdges).toEqual(["reference", "contains"]);
    expect(reloaded.hiddenWorkspaces).toEqual(["ws-2"]);
    expect(reloaded.autoOrbit).toBe(false);
    expect(reloaded.inspector).toBe(false);
    expect(reloaded.avoidWorkspaceOverlap).toBe(false);
  });
});
