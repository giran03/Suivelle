// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
  searchRebuild: vi.fn(),
  maintenanceCheck: vi.fn(),
  maintenanceCompact: vi.fn(),
  diagnosticsReport: vi.fn(),
  agentSessionList: vi.fn(),
  agentSessionRevokeAll: vi.fn(),
}));
const copyText = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const notify = vi.hoisted(() => vi.fn());
const refreshAgents = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.mock("../../lib/ipc", () => ({ ipc, toAppError: (e: unknown) => ({ code: "x", message: String(e) }) }));
vi.mock("../../components/editingMenu", () => ({ copyText }));
vi.mock("../../components/DiagnosticsButton", () => ({ DiagnosticsButton: () => <button type="button">Copy report</button> }));
vi.mock("../../stores/workspace", () => ({
  useWorkspace: Object.assign(
    (pick: (s: { workspace: { id: string }; selectedPageId: string; notify: typeof notify }) => unknown) =>
      pick({ workspace: { id: "ws-dev" }, selectedPageId: "pg-dev", notify }),
    { getState: () => ({ workspace: { id: "ws-dev" }, selectedPageId: "pg-dev", notify }) },
  ),
}));
vi.mock("../agents/store", () => ({
  useAgents: { getState: () => ({ refresh: refreshAgents }) },
}));

import { useAgentSessions } from "../agents/sessionStore";
import { useUpdates } from "../updates/store";
import { DevSection } from "./DevSection";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  delete document.documentElement.dataset.devOutlines;
  useAgentSessions.setState({ grants: [], loaded: true });
  useUpdates.setState({ snapshot: null, phase: "idle", error: null, notice: false, changelog: null });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete document.documentElement.dataset.devOutlines;
});

it("renders runtime info, runs maintenance check, and toggles layout outlines", async () => {
  ipc.maintenanceCheck.mockResolvedValue("ok");
  ipc.searchRebuild.mockResolvedValue(42);

  await act(async () => {
    root.render(<DevSection version="0.2.1" />);
  });

  expect(host.textContent).toContain("ws-dev");
  expect(host.textContent).toContain("pg-dev");

  const buttons = [...host.querySelectorAll("button")];
  await act(async () => {
    buttons.find((b) => b.textContent === "Run check")?.click();
  });
  expect(ipc.maintenanceCheck).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("Integrity check: ok");

  await act(async () => {
    buttons.find((b) => b.textContent === "Rebuild index")?.click();
  });
  expect(ipc.searchRebuild).toHaveBeenCalledWith("ws-dev");
  expect(host.textContent).toContain("42 items");

  const outlineToggle = host.querySelector<HTMLInputElement>('input[aria-label="Layout outlines"]')!;
  await act(async () => {
    outlineToggle.click();
  });
  expect(document.documentElement.dataset.devOutlines).toBe("true");
});

it("simulates available, downloading, ready, error, and reset update states", async () => {
  await act(async () => {
    root.render(<DevSection version="0.2.1" />);
  });
  const btn = (label: string) =>
    [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label)!;

  await act(async () => btn("Available").click());
  expect(useUpdates.getState().snapshot?.available?.version).toBe("0.2.2");
  expect(useUpdates.getState().snapshot?.ready).toBe(false);
  expect(useUpdates.getState().notice).toBe(true);

  await act(async () => btn("Downloading").click());
  expect(useUpdates.getState().phase).toBe("downloading");
  expect(useUpdates.getState().progress.downloaded).toBeGreaterThan(0);

  await act(async () => btn("Ready").click());
  expect(useUpdates.getState().phase).toBe("idle");
  expect(useUpdates.getState().snapshot?.ready).toBe(true);

  await act(async () => btn("Error").click());
  expect(useUpdates.getState().error).toContain("Simulated network error");

  await act(async () => btn("Reset").click());
  expect(useUpdates.getState().snapshot?.available).toBeNull();
  expect(useUpdates.getState().error).toBeNull();
  expect(useUpdates.getState().notice).toBe(false);
});
