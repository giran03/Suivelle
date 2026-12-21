// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ipc } from "../../lib/ipc";
import { useLayout } from "../../stores/layout";
import { useAgents } from "../agents/store";
import type { AgentsOverview } from "../agents/types";
import { Sidebar } from "./Sidebar";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  useAgents.setState(useAgents.getInitialState(), true);
  useLayout.setState({ compact: false, compactOpen: false, collapsed: false, hidden: false, focus: false, width: null });
  vi.restoreAllMocks();
});

it("keeps an empty inbox enabled for active agents and updates after disconnection", async () => {
  const overview = vi.spyOn(ipc, "agentsOverview");
  const refresh = async (statuses: string[], pending = 0) => {
    overview.mockResolvedValue({ pending, agents: statuses.map((status) => ({ status })) } as AgentsOverview);
    await act(async () => useAgents.getState().refresh());
  };
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Sidebar />));
  const inbox = () => host.querySelector<HTMLButtonElement>(".agents-launch");
  expect(inbox()).toBeNull();

  await refresh(["active"]);
  expect(inbox()?.disabled).toBe(false);
  expect(inbox()?.previousElementSibling?.getAttribute("aria-label")).toBe("Node Map");
  expect(inbox()?.getAttribute("aria-label")).toBe("Agents inbox");
  expect(inbox()?.querySelector(".agx-badge")).toBeNull();
  await act(async () => inbox()!.click());
  expect(useAgents.getState()).toMatchObject({ open: true, tab: "review" });

  await refresh(["active", "active"], 2);
  expect(inbox()?.querySelector(".agx-badge")?.textContent).toBe("2");
  await refresh(["paused"]);
  expect(inbox()).toBeNull();
  await refresh([], 1);
  expect(inbox()).not.toBeNull();
  await refresh([]);
  expect(inbox()).toBeNull();
});

it("merges non-settings footer buttons into the hamburger menu at <= 140px while keeping all tools in the rail menu", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Sidebar />));

  const footerButtons = () => [...host.querySelectorAll<HTMLButtonElement>("footer button")];
  const labels = () => footerButtons().map((b) => b.getAttribute("aria-label"));
  const openToolsMenu = async () => {
    const burger = host.querySelector<HTMLButtonElement>(".rail-tools-btn");
    expect(burger).not.toBeNull();
    await act(async () => burger!.click());
    return [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')].map((m) => m.textContent);
  };

  // At 141px, all tool buttons stay inline.
  await act(async () => useLayout.getState().setWidth(141));
  expect(labels()).toEqual(["Node Map", "Trash", "Backups", "Import and export", "Settings"]);

  // At 140px, tools except Settings merge into the hamburger menu.
  await act(async () => useLayout.getState().setWidth(140));
  expect(labels()).toEqual(["Workspace tools", "Settings"]);
  const narrowItems = await openToolsMenu();
  expect(narrowItems.some((t) => t?.includes("Node Map"))).toBe(true);
  expect(narrowItems.some((t) => t?.includes("Trash"))).toBe(true);
  expect(narrowItems.some((t) => t?.includes("Backups"))).toBe(true);
  expect(narrowItems.some((t) => t?.includes("Import and export"))).toBe(true);
  expect(narrowItems.some((t) => t?.includes("Settings"))).toBe(false);

  // Close menu before switching to rail.
  await act(async () => host.querySelector<HTMLButtonElement>(".rail-tools-btn")!.click());

  // In icon-only rail mode, all buttons including Settings merge into the hamburger menu.
  await act(async () => useLayout.getState().setCollapsed(true));
  expect(labels()).toEqual(["Workspace tools"]);
  const railItems = await openToolsMenu();
  expect(railItems.some((t) => t?.includes("Settings"))).toBe(true);
});
