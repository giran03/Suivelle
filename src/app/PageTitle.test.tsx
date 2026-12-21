// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSaveStatus } from "../stores/saveStatus";
import { useWorkspace } from "../stores/workspace";
import type { Page, Workspace } from "../types";
import { PageTitle } from "./App";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const original = useWorkspace.getInitialState();
const ws = { id: "ws-1", name: "Main" } as Workspace;

const makePage = (overrides: Partial<Page> = {}): Page => ({
  id: "p1",
  workspaceId: ws.id,
  parentPageId: null,
  title: "Project Brief",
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
  await act(async () => root!.render(<PageTitle />));
  return host;
}

it("makes the title input readOnly and hides header edit affordances when page.locked is true", async () => {
  await mount();
  const input = document.querySelector<HTMLInputElement>('.page-title input[aria-label="Page title"]')!;
  expect(input.readOnly).toBe(false);
  expect(document.querySelector(".page-affordances")).not.toBeNull();

  await act(async () => {
    useWorkspace.setState({ selectedPage: makePage({ locked: true }) });
  });
  expect(input.readOnly).toBe(true);
  expect(document.querySelector(".page-affordances")).toBeNull();
});

it("renders the colored save-status dot beside the page title across idle, saving, saved, and error states", async () => {
  await mount();

  const dot = () => document.querySelector<HTMLElement>(".page-title .page-save-dot")!;
  expect(dot().className).toContain("idle");
  expect(dot().getAttribute("role")).toBeNull();

  await act(async () => {
    useSaveStatus.getState().report("saving", null, null);
  });
  expect(dot().className).toContain("saving");
  expect(dot().getAttribute("aria-label")).toBe("Saving changes");
  expect(dot().getAttribute("title")).toBe("Saving…");

  await act(async () => {
    useSaveStatus.getState().report("idle", null, null);
  });
  expect(dot().className).toContain("saved");
  expect(dot().getAttribute("aria-label")).toBe("All changes saved");
  expect(dot().getAttribute("title")).toBe("Saved");

  const retry = vi.fn();
  await act(async () => {
    useSaveStatus.getState().report("error", "Disk full", retry);
  });
  expect(dot().tagName).toBe("BUTTON");
  expect(dot().className).toContain("error");
  expect(dot().getAttribute("title")).toBe("Save failed: Disk full. Click to retry");
  await act(async () => dot().click());
  expect(retry).toHaveBeenCalledOnce();
});
