// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SessionGrantView } from "./types";

const ipc = vi.hoisted(() => ({
  agentSessionCreate: vi.fn(),
  agentSessionList: vi.fn(),
  agentSessionRevoke: vi.fn(),
  agentSessionRevokeAll: vi.fn(),
}));
const copyText = vi.hoisted(() => vi.fn());
const notify = vi.hoisted(() => vi.fn());
const setError = vi.hoisted(() => vi.fn());

vi.mock("../../lib/ipc", () => ({ ipc, toAppError: (e: unknown) => ({ code: "x", message: String(e) }) }));
vi.mock("../../components/editingMenu", () => ({ copyText }));
vi.mock("../../stores/workspace", () => ({
  useWorkspace: Object.assign(
    (pick: (s: { notify: typeof notify; setError: typeof setError }) => unknown) => pick({ notify, setError }),
    { getState: () => ({ notify, setError }) },
  ),
}));

import { ActiveSessionPill, ShareWithAgentPopover } from "./ShareWithAgentPopover";
import { formatRemaining, useAgentSessions } from "./sessionStore";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

const makeGrant = (overrides: Partial<SessionGrantView> = {}): SessionGrantView => ({
  id: "g1",
  targetKind: "board",
  targetId: "b1",
  workspaceId: "ws1",
  label: "Roadmap canvas",
  includeEmbeddedPages: false,
  access: "collaborate_direct",
  claimed: false,
  agentId: null,
  agentName: null,
  createdAtMs: Date.now(),
  expiresAtMs: Date.now() + 7_200_000,
  idleTimeoutSecs: 7200,
  remainingSecs: 7200,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  useAgentSessions.setState({ grants: [], loaded: false });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("formats remaining time cleanly", () => {
  expect(formatRemaining(45)).toBe("45s left");
  expect(formatRemaining(1800)).toBe("30m left");
  expect(formatRemaining(7200)).toBe("2h left");
  expect(formatRemaining(5400)).toBe("1h 30m left");
});

it("useAgentSessions creates, refreshes, revokes, and revokes all grants", async () => {
  const g1 = makeGrant({ id: "g1" });
  const g2 = makeGrant({ id: "g2", targetId: "p1", targetKind: "page", claimed: true, agentName: "Claude" });
  ipc.agentSessionCreate.mockResolvedValue({ grant: g1, link: "suivelle://session/g1" });
  ipc.agentSessionList.mockResolvedValue([g1, g2]);
  ipc.agentSessionRevoke.mockResolvedValue(true);
  ipc.agentSessionRevokeAll.mockResolvedValue(2);

  const created = await useAgentSessions.getState().create({ targetKind: "board", targetId: "b1" });
  expect(created.link).toBe("suivelle://session/g1");
  expect(useAgentSessions.getState().grants).toEqual([g1]);

  await useAgentSessions.getState().refresh();
  expect(useAgentSessions.getState().grants).toEqual([g1, g2]);

  await useAgentSessions.getState().revoke("g1");
  expect(useAgentSessions.getState().grants).toEqual([g2]);

  const removed = await useAgentSessions.getState().revokeAll();
  expect(removed).toBe(2);
  expect(useAgentSessions.getState().grants).toEqual([]);
});

it("ShareWithAgentPopover opens with defaults, includes embedded pages option for boards, and copies session link", async () => {
  const grant = makeGrant();
  ipc.agentSessionCreate.mockResolvedValue({ grant, link: "suivelle://session/tok123" });
  copyText.mockResolvedValue(undefined);

  await act(async () => {
    root.render(<ShareWithAgentPopover targetKind="board" targetId="b1" />);
  });

  const trigger = host.querySelector<HTMLButtonElement>(".agx-share-trigger")!;
  await act(async () => { trigger.click(); });

  const dialog = host.querySelector('[role="dialog"]');
  expect(dialog).not.toBeNull();
  expect(dialog?.textContent).toContain("Direct");
  expect(dialog?.textContent).toContain("Propose");
  expect(dialog?.textContent).toContain("Read-only");
  expect(dialog?.textContent).toContain("Include embedded pages");

  const checkbox = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  await act(async () => { checkbox.click(); });

  const copyBtn = host.querySelector<HTMLButtonElement>(".agx-share-copy")!;
  await act(async () => { copyBtn.click(); });

  expect(ipc.agentSessionCreate).toHaveBeenCalledWith({
    targetKind: "board",
    targetId: "b1",
    includeEmbeddedPages: true,
    access: "collaborate_direct",
    idleSecs: 7200,
  });
  expect(copyText).toHaveBeenCalledWith("suivelle://session/tok123");
});

it("ActiveSessionPill displays unclaimed and claimed states and revokes on click", async () => {
  ipc.agentSessionRevoke.mockResolvedValue(true);
  useAgentSessions.setState({ grants: [makeGrant({ id: "g1", targetId: "b1", claimed: false })], loaded: true });

  await act(async () => {
    root.render(<ActiveSessionPill targetId="b1" />);
  });
  expect(host.textContent).toContain("Session link ready");

  await act(async () => {
    useAgentSessions.setState({
      grants: [makeGrant({ id: "g1", targetId: "b1", claimed: true, agentName: "Codex" })],
    });
  });
  expect(host.textContent).toContain("Shared with Codex (this session)");

  const revokeBtn = host.querySelector<HTMLButtonElement>(".agx-session-revoke")!;
  await act(async () => { revokeBtn.click(); });
  expect(ipc.agentSessionRevoke).toHaveBeenCalledWith("g1");
  expect(host.textContent).toBe("");
});

it("supports creating a never-expiring session link", async () => {
  ipc.agentSessionCreate.mockResolvedValue({
    grant: makeGrant({ id: "g2", targetId: "b1", neverExpires: true, remainingSecs: 0 }),
    link: "suivelle://session/tok_never",
  });
  await act(async () => {
    root.render(<ShareWithAgentPopover targetKind="board" targetId="b1" />);
  });
  await act(async () => {
    host.querySelector<HTMLButtonElement>(".agx-share-trigger")!.click();
  });
  const neverBtn = [...host.querySelectorAll<HTMLButtonElement>(".agx-share-seg-btn")].find(
    (b) => b.textContent === "Never",
  );
  expect(neverBtn).toBeDefined();
  await act(async () => {
    neverBtn!.click();
  });
  await act(async () => {
    host.querySelector<HTMLButtonElement>(".agx-share-copy")!.click();
  });
  expect(ipc.agentSessionCreate).toHaveBeenCalledWith({
    targetKind: "board",
    targetId: "b1",
    includeEmbeddedPages: false,
    access: "collaborate_direct",
    ttlSecs: 0,
    idleSecs: 0,
  });
});

it("shows live indicator on Share trigger and renders active session pill inside the popover", async () => {
  useAgentSessions.setState({
    grants: [makeGrant({ id: "g3", targetId: "b1", claimed: true, agentName: "Antigravity" })],
    loaded: true,
  });

  await act(async () => {
    root.render(<ShareWithAgentPopover targetKind="board" targetId="b1" />);
  });

  const trigger = host.querySelector<HTMLButtonElement>(".agx-share-trigger")!;
  expect(trigger.classList.contains("live")).toBe(true);
  expect(trigger.querySelector(".agx-session-dot")).not.toBeNull();
  expect(host.querySelector(".agx-session-pill")).toBeNull();

  await act(async () => {
    trigger.click();
  });

  const pill = host.querySelector(".agx-share-popover .agx-session-pill");
  expect(pill?.textContent).toContain("Shared with Antigravity (this session)");
  expect(pill?.querySelector(".agx-session-revoke")).not.toBeNull();
});

it("closes the ShareWithAgentPopover when clicking outside of it", async () => {
  await act(async () => {
    root.render(<ShareWithAgentPopover targetKind="board" targetId="b1" />);
  });
  await act(async () => {
    host.querySelector<HTMLButtonElement>(".agx-share-trigger")!.click();
  });
  expect(host.querySelector(".agx-share-popover")).not.toBeNull();

  await act(async () => {
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
  expect(host.querySelector(".agx-share-popover")).toBeNull();
});
