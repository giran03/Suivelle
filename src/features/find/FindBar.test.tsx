// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildExtensions } from "../editor/extensions";
import { getFind } from "../editor/extensions/find";
import { installInputRouter, registerScope } from "../shortcuts/runtime";
import { useShortcuts } from "../shortcuts/store";
import { useActiveEditor } from "../../stores/activeEditor";
import { useWorkspace } from "../../stores/workspace";
import { FindBar } from "./FindBar";
import { useFindBar } from "./store";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let editor: Editor | null = null;
let stopRouter: (() => void) | null = null;

afterEach(async () => {
  stopRouter?.();
  stopRouter = null;
  await act(async () => root?.unmount());
  root = null;
  editor?.destroy();
  editor = null;
  useActiveEditor.getState().set(null);
  useFindBar.getState().hide();
  useShortcuts.setState({ overrides: {}, recording: false });
  document.body.replaceChildren();
});

function setupPage(title: string, html: string) {
  const host = document.createElement("div");
  const titleWrap = document.createElement("div");
  titleWrap.className = "page-title";
  const titleInput = document.createElement("input");
  titleInput.value = title;
  titleWrap.appendChild(titleInput);

  const editorHost = document.createElement("div");
  const barHost = document.createElement("div");
  host.append(titleWrap, editorHost, barHost);
  document.body.appendChild(host);

  editor = new Editor({ element: editorHost, extensions: buildExtensions(), content: html });
  useActiveEditor.getState().set(editor);
  useWorkspace.setState({
    selectedPageId: "page-1",
    selectedPage: {
      id: "page-1",
      workspaceId: "ws-1",
      parentPageId: null,
      title,
      kind: "page",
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
    },
  });

  // jsdom does not implement scrollIntoView or Range.getClientRects (used by ProseMirror coordsAtPos/scrollToSelection).
  Element.prototype.scrollIntoView = vi.fn();
  if (!Range.prototype.getClientRects) {
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  }
  if (!Range.prototype.getBoundingClientRect) {
    Range.prototype.getBoundingClientRect = () => new DOMRect();
  }

  root = createRoot(barHost);
  return { host, titleWrap, titleInput, editorHost, barHost };
}

describe("FindBar & shortcut routing", () => {
  it("routes Ctrl+F in editor to FindBar without breaking Grid Ctrl+F", async () => {
    const { editorHost } = setupPage("Notes", "<p>Alpha beta alpha</p>");
    const gridEl = document.createElement("div");
    gridEl.className = "grid-scroll";
    gridEl.tabIndex = 0;
    document.body.appendChild(gridEl);

    const onGridFind = vi.fn();
    const stopGrid = registerScope(gridEl, "grid", { "grid-find": () => onGridFind() });
    stopRouter = installInputRouter({}, () => true);

    await act(async () => {
      root!.render(<FindBar />);
    });

    // Pressing Ctrl+F inside a database grid triggers grid-find, not page find.
    await act(async () => {
      gridEl.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(onGridFind).toHaveBeenCalledTimes(1);
    expect(useFindBar.getState().open).toBe(false);

    // Pressing Ctrl+F inside the TipTap editor opens FindBar.
    const pm = editorHost.querySelector(".ProseMirror")!;
    await act(async () => {
      pm.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(useFindBar.getState().open).toBe(true);
    expect(document.querySelector(".find-bar")).not.toBeNull();

    stopGrid();
  });

  it("highlights title + editor matches, supports fuzzy toggle, F3 stepping, and clean close", async () => {
    const { titleWrap } = setupPage("Alpha Overview", "<p>First alpha and second alhpa</p>");
    await act(async () => {
      useFindBar.getState().show();
      root!.render(<FindBar />);
    });

    const input = document.querySelector<HTMLInputElement>('.find-bar input[aria-label="Find in page"]')!;
    const setQuery = async (val: string) => {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(input, val);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 110));
      });
    };

    await setQuery("alpha");
    // 1 in title ("Alpha") + 1 exact in editor ("alpha") = 2 matches.
    expect(document.querySelector(".find-count")?.textContent).toBe("1 of 2");
    expect(titleWrap.dataset.findTitle).toBe("current");

    // Step with F3 -> moves to editor match (2 of 2).
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "F3", bubbles: true, cancelable: true }));
    });
    expect(document.querySelector(".find-count")?.textContent).toBe("2 of 2");
    expect(titleWrap.dataset.findTitle).toBe("match");
    expect(getFind(editor!).index).toBe(0);

    // Enable Fuzzy mode -> also catches typo "alhpa" (3 total).
    const fuzzyBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Fuzzy search"]')!;
    await act(async () => {
      fuzzyBtn.click();
    });
    expect(fuzzyBtn.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector(".find-count")?.textContent).toBe("1 of 3");

    // No matches label.
    await setQuery("zzzznotfound");
    expect(document.querySelector(".find-count")?.textContent).toBe("No matches");

    // Escape closes and cleans up decorations and title highlight.
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(useFindBar.getState().open).toBe(false);
    expect(getFind(editor!).matches).toHaveLength(0);
    expect(titleWrap.dataset.findTitle).toBeUndefined();
  });
});
