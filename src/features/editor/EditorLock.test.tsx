// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ipc } from "../../lib/ipc";
import { useActiveEditor } from "../../stores/activeEditor";
import { useWorkspace } from "../../stores/workspace";
import type { Page, Workspace } from "../../types";
import { Editor } from "./Editor";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
const original = useWorkspace.getInitialState();
const ws = { id: "ws-1", name: "Main" } as Workspace;

const makePage = (locked: boolean): Page => ({
  id: "p1",
  workspaceId: ws.id,
  parentPageId: null,
  title: "Notes",
  icon: null,
  cover: null,
  position: 0,
  favorite: false,
  locked,
  archived: false,
  deletedAt: null,
  revision: 1,
  createdAt: "",
  updatedAt: "",
  childCount: 0,
  kind: "page",
});

let root: Root | undefined;

beforeEach(() => {
  useActiveEditor.getState().set(null);
  useWorkspace.setState({
    ...original,
    workspace: ws,
    view: "page",
    selectedPageId: "p1",
    selectedPage: makePage(false),
  }, true);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  useActiveEditor.getState().set(null);
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it("enforces read-only on the TipTap editor when page.locked is true and restores editability when unlocked", async () => {
  vi.spyOn(ipc, "blockList").mockResolvedValue([]);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);

  await act(async () => {
    root!.render(<Editor pageId="p1" />);
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  const editor = useActiveEditor.getState().editor;
  expect(editor).not.toBeNull();
  expect(editor!.isEditable).toBe(true);

  await act(async () => {
    useWorkspace.setState({ selectedPage: makePage(true) });
  });
  expect(editor!.isEditable).toBe(false);

  await act(async () => {
    useWorkspace.setState({ selectedPage: makePage(false) });
  });
  expect(editor!.isEditable).toBe(true);
});
