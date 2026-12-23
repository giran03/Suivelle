// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TemplateInfo, TemplatePreview, Workspace } from "../../types";
import { ipc } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
// What the backend really builds for each starter; see docs/templates.md.
import fixture from "../../../showcase/mock/templates.json";
import { TemplateGallery } from "./TemplateGallery";
import { useTemplateGallery } from "./store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// jsdom has no modal dialogs.
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

const list = fixture.list as unknown as TemplateInfo[];
const previews = fixture.previews as unknown as Record<string, TemplatePreview>;
let root: Root;

const wait = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!;
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => (el as HTMLElement).click());
  await wait();
};
const pane = () => document.getElementById("tpv-pane")!;

async function open(target?: { pageId: string }) {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => {
    root.render(<TemplateGallery />);
    useTemplateGallery.setState({ open: true, targetPageId: target?.pageId ?? null, workspaceId: target ? "w1" : null, targetEditor: null });
  });
  await wait();
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  vi.spyOn(ipc, "templateList").mockResolvedValue(list);
  vi.spyOn(ipc, "templatePreview").mockImplementation(async (id) => previews[id]);
  useWorkspace.setState({ workspace: { id: "w1", name: "W", settingsJson: "{}" } as Workspace });
});
afterEach(async () => {
  await act(async () => root.unmount());
  useTemplateGallery.setState({ open: false });
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("the template gallery", () => {
  it("puts every starter on a shelf and finds one by what it makes", async () => {
    await open();
    expect(document.querySelectorAll("[id^=tpl-card-]")).toHaveLength(list.length);
    await click([...document.querySelectorAll(".tpl-tab")].find((t) => t.textContent?.startsWith("Pages")));
    expect(document.querySelectorAll("[id^=tpl-card-]")).toHaveLength(list.filter((t) => t.category === "pages").length);
  });

  it("asks again when a preview fails", async () => {
    vi.mocked(ipc.templatePreview).mockRejectedValueOnce({ code: "internal", message: "No luck." });
    await open();
    await click(document.getElementById("tpl-card-hiring"));
    expect(document.querySelector("[role=alert]")!.textContent).toContain("No luck.");
    await click(button("Try again"));
    expect(pane()).toBeTruthy();
  });

  it.each(list.map((t) => t.id))("shows every part of %s", async (id) => {
    const t = list.find((x) => x.id === id)!;
    await open();
    await click(document.getElementById(`tpl-card-${id}`));
    const tabs = [...document.querySelectorAll<HTMLElement>(".tpv-tabs [role=tab]")];
    expect(tabs).toHaveLength(t.pageOnly ? 0 : t.databases.length + (t.dashboard ? 1 : 0) + (t.calendar ? 1 : 0) + 1);
    for (const tab of tabs) {
      await click(tab);
      expect(pane().textContent!.length, tab.textContent!).toBeGreaterThan(20);
      // Every widget draws something, and every view of a database can be opened.
      for (const w of pane().querySelectorAll(".tpv-widget-body")) expect(w.childElementCount, w.parentElement!.textContent!).toBeGreaterThan(0);
      for (const v of pane().querySelectorAll(".tpv-view")) {
        await click(v);
        expect(pane().querySelector(".tpv-table, .tpv-board, .tpv-cards, .tpv-agenda"), v.textContent!).toBeTruthy();
      }
    }
    if (t.pageOnly) expect(pane().querySelector(".tpv-heading")).toBeTruthy();
  });

  it("creates only when asked to, with the examples or without", async () => {
    const create = vi.fn(async () => null);
    useWorkspace.setState({ createFromTemplate: create });
    await open();
    await click(document.getElementById("tpl-card-hiring"));
    expect(create).not.toHaveBeenCalled();
    await click(document.querySelector("input[type=checkbox]"));
    await click(button("Use template"));
    expect(create).toHaveBeenCalledWith("hiring", false);
  });

  it("fills the empty page it was opened for with a page starter", async () => {
    const create = vi.spyOn(ipc, "templateCreate").mockResolvedValue({ pageId: "p9", databasePageIds: [], calendarPageId: null, dashboardPageId: null });
    await open({ pageId: "p9" });
    await click(document.getElementById("tpl-card-page_meeting"));
    await click(button("Use on this page"));
    expect(create).toHaveBeenCalledWith("w1", "page_meeting", true, "p9");
  });

  it("goes back to the list it came from", async () => {
    await open();
    await click(document.getElementById("tpl-card-hiring"));
    await click(document.querySelector("[aria-label='Back to all templates']"));
    expect(document.getElementById("tpl-card-hiring")).toBeTruthy();
  });
});
