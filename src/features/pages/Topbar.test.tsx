// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ipc } from "../../lib/ipc";
import { useSaveStatus } from "../../stores/saveStatus";
import { useWorkspace } from "../../stores/workspace";
import type { Page, Workspace } from "../../types";
import { Topbar } from "./Topbar";

// Loaded on demand, so they could still be arriving when a test ends.
vi.mock("../split/LayoutButton", () => ({ LayoutButton: () => null }));
vi.mock("../agents/ShareWithAgentPopover", () => ({ ShareWithAgentPopover: () => null }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const original = useWorkspace.getInitialState();
const ws = { id: "ws-1", name: "Main" } as Workspace;

const makePage = (overrides: Partial<Page> = {}): Page => ({
  id: "p1",
  workspaceId: ws.id,
  parentPageId: null,
  title: "Notes",
  icon: null,
  cover: null,
  position: 0,
  favorite: false,
  locked: false,
  archived: false,
  deletedAt: null,
  revision: 1,
  createdAt: "",
  updatedAt: "",
  childCount: 0,
  kind: "page",
  ...overrides,
});

let root: Root | undefined;

beforeEach(() => {
  useSaveStatus.getState().clear();
  useWorkspace.setState({
    ...original,
    workspace: ws,
    view: "page",
    selectedPageId: "p1",
    selectedPage: makePage(),
    ancestors: [],
  }, true);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  useSaveStatus.getState().clear();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

async function mount() {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Topbar />));
  return host;
}

it("keeps unlocked lock action in the page menu and shows unlock inline when locked", async () => {
  const lockedPage = makePage({ locked: true, revision: 2 });
  const unlockedPage = makePage({ locked: false, revision: 3 });
  const updateSpy = vi
    .spyOn(ipc, "pageUpdate")
    .mockResolvedValueOnce(lockedPage)
    .mockResolvedValueOnce(unlockedPage);

  await mount();

  expect(document.querySelector('.topbar-actions button[aria-label="Lock page (read-only)"]')).toBeNull();
  const moreBtn = document.querySelector<HTMLButtonElement>(".topbar-more");
  expect(moreBtn).not.toBeNull();
  await act(async () => moreBtn!.click());
  const lockMenuItem = [...document.querySelectorAll<HTMLButtonElement>('.topbar > .menu[role="menu"] button[role="menuitem"]')]
    .find((b) => b.textContent?.includes("Lock page (read-only)"));
  expect(lockMenuItem).toBeTruthy();

  await act(async () => lockMenuItem!.click());
  expect(updateSpy).toHaveBeenCalledWith({ id: "p1", locked: true });
  expect(useWorkspace.getState().selectedPage?.locked).toBe(true);

  const unlockBtn = document.querySelector<HTMLButtonElement>('.topbar-actions button[aria-label="Unlock page"]');
  expect(unlockBtn).not.toBeNull();
  expect(unlockBtn!.getAttribute("aria-pressed")).toBe("true");
  expect(unlockBtn!.getAttribute("title")).toBe("Unlock page");
  expect(unlockBtn!.classList.contains("on")).toBe(true);

  await act(async () => unlockBtn!.click());
  expect(updateSpy).toHaveBeenCalledWith({ id: "p1", locked: false });
  expect(useWorkspace.getState().selectedPage?.locked).toBe(false);
});

it("does not render Saved or Saving text labels in Topbar", async () => {
  useSaveStatus.getState().report("saving", null, null);
  useSaveStatus.getState().report("idle", null, null);
  const host = await mount();
  expect(host.textContent).not.toContain("Saved");
  expect(host.textContent).not.toContain("Saving");
});

it("opens the compact page actions menu outside topbar-actions", async () => {
  await mount();
  const moreBtn = document.querySelector<HTMLButtonElement>(".topbar-more");
  expect(moreBtn).not.toBeNull();
  await act(async () => moreBtn!.click());
  const menu = document.querySelector<HTMLElement>('.topbar > .menu[role="menu"]');
  expect(menu).not.toBeNull();
  expect(menu!.textContent).toContain("Lock page (read-only)");
  expect(menu!.textContent).toContain("Move to trash");
});
