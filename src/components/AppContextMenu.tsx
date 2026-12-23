import { key } from "../features/shortcuts/bindings";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { copyText, editingItems } from "./editingMenu";
import { pageItems } from "../features/pages/pageMenu";
import { useWorkspace } from "../stores/workspace";
import { useNewDatabase } from "../features/database/create/store";
import { useTemplateGallery } from "../features/templates/store";
import { READ_ONLY } from "../lib/access";
import { ipc } from "../lib/ipc";
import { calendarWidget, useAddToDashboard, viewWidget } from "../features/dashboard/addToDashboardStore";
import type { Page } from "../types";

const toDashboard = (make: () => ReturnType<typeof viewWidget>, label: string): MenuItem => ({ label: "Add to dashboard…", onSelect: () => useAddToDashboard.getState().open({ make, label }) });

/** What a database or a calendar page can put on a dashboard. Reading the page tells which it is. */
async function dashboardItem(page: Page): Promise<MenuItem | null> {
  if (page.kind === "database") {
    const detail = await ipc.databaseGet(page.id);
    const view = detail.views[0];
    return view ? toDashboard(() => viewWidget(view), page.title || "Untitled") : null;
  }
  if (page.kind !== "page") return null;
  const calendar = (await ipc.blockList(page.id)).some((b) => b.type === "calendar" && b.dataJson.includes('"isCollection":true'));
  return calendar ? toDashboard(() => calendarWidget(page.id), page.title || "Untitled calendar") : null;
}

/** Suppress browser menus; specialized surfaces claim their events first. */
export function AppContextMenu() {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[]; host: HTMLElement } | null>(null);
  useEffect(() => {
    const open = (e: MouseEvent, fieldsOnly = false) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      const field = target.closest<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
      if (fieldsOnly && (!field || (field instanceof HTMLInputElement && ["checkbox", "radio", "range", "color", "file", "button", "submit", "reset", "hidden"].includes(field.type)))) return;
      if (!fieldsOnly && e.defaultPrevented) return;
      if (fieldsOnly) e.stopPropagation();
      e.preventDefault();
      if (target.closest('[role="menu"]')) return;
      let items: MenuItem[] = [];
      if (field && !(field instanceof HTMLInputElement && ["checkbox", "radio", "range", "color", "file", "button", "submit", "reset", "hidden"].includes(field.type))) items = editingItems(field);
      else {
        const link = target.closest<HTMLAnchorElement>("a[href]");
        const pageId = target.closest<HTMLElement>("[data-context-page]")?.dataset.contextPage;
        const store = useWorkspace.getState();
        const page = pageId === store.selectedPage?.id ? store.selectedPage : store.ancestors.find((p) => p.id === pageId);
        if (link) items = [{ label: "Copy link address", onSelect: () => void copyText(link.href) }];
        else if (page) items = pageItems(page);
        else if (window.getSelection()?.toString()) { const text = window.getSelection()!.toString(); items = [{ label: "Copy", shortcut: [key("c", "Primary")], onSelect: () => void copyText(text) }]; }
        else if (target.closest(".sidebar")) items = [
          { label: "New page", shortcut: "new-page", onSelect: () => void store.createPage(null) },
          { label: "New canvas", shortcut: "new-canvas", onSelect: () => void store.createCanvas(null) },
          { label: "New database", shortcut: "new-database", onSelect: () => useNewDatabase.getState().show(null) },
          { label: "New dashboard", shortcut: "new-dashboard", onSelect: () => void store.createDashboard(null) },
          { label: "New from template…", shortcut: "new-from-template", separated: true, onSelect: () => useTemplateGallery.getState().show() },
        ];
      }
      // Keep modal-dialog menus within its non-inert DOM subtree.
      const shown = { x: e.clientX, y: e.clientY, items, host: target.closest<HTMLDialogElement>("dialog[open]") ?? document.body };
      if (items.length) setMenu(shown);
      else setMenu(null);
      // Only a page's own menu: the entry joins it once the page has said what it is.
      const own = target.closest<HTMLElement>("[data-context-page]")?.dataset.contextPage;
      const subject = !READ_ONLY && !field && !target.closest("a[href]") && own === useWorkspace.getState().selectedPage?.id ? useWorkspace.getState().selectedPage : null;
      if (subject && items.length) void dashboardItem(subject).then((extra) => extra && setMenu((now) => (now === shown ? { ...shown, items: [...shown.items, extra] } : now))).catch(() => {});
    };
    const capture = (e: MouseEvent) => open(e, true);
    const bubble = (e: MouseEvent) => open(e);
    const keyboard = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
      const target = document.activeElement;
      if (!(target instanceof HTMLElement)) return;
      e.preventDefault();
      const r = target.getBoundingClientRect();
      target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 8, clientY: r.bottom }));
    };
    document.addEventListener("contextmenu", capture, true);
    document.addEventListener("contextmenu", bubble);
    document.addEventListener("keydown", keyboard);
    return () => { document.removeEventListener("contextmenu", capture, true); document.removeEventListener("contextmenu", bubble); document.removeEventListener("keydown", keyboard); };
  }, []);
  return menu ? createPortal(<ContextMenu key={`${menu.x}:${menu.y}`} x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />, menu.host) : null;
}
