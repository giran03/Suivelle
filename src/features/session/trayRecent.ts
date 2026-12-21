import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { ipc } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import { flushAllEditors } from "../editor/flushRegistry";
import { renderTrayIcon } from "./trayIcon";

/** Keeps the tray menu's recent pages current and opens the one picked there. Desktop only. */
export function installTrayRecent(): () => void {
  if (!("__TAURI_INTERNALS__" in window)) return () => undefined;
  let timer: number | undefined;
  let last = "";
  const refresh = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(async () => {
      const ws = useWorkspace.getState().workspace;
      if (!ws) return;
      try {
        const recent = await ipc.pageListRecent(ws.id, 5);
        const key = JSON.stringify(recent.map((p) => [p.id, p.title, p.icon]));
        if (key === last) return;
        last = key;
        const pages = await Promise.all(recent.map(async (p) => ({ id: p.id, title: p.title, icon: await renderTrayIcon(p) })));
        await ipc.traySetRecent(pages);
      } catch { /* The tray is a convenience; the app works without it. */ }
    }, 1500);
  };
  const unsubscribe = useWorkspace.subscribe((s, prev) => { if (s.selectedPageId !== prev.selectedPageId || s.workspace?.id !== prev.workspace?.id || s.selectedPage?.icon !== prev.selectedPage?.icon) refresh(); });
  refresh();
  let stop: (() => void) | undefined;
  let cancelled = false;
  void listen<string>("open-page", ({ payload }) => void useWorkspace.getState().openPage(payload))
    .then((unlisten) => { if (cancelled) unlisten(); else stop = unlisten; });
  let stopFlush: (() => void) | undefined;
  void listen<number>("suivelle-flush-before-tray", async ({ payload: gen }) => {
    try {
      await flushAllEditors();
    } finally {
      await invoke("shell_tray_park_ready", { gen }).catch(() => undefined);
    }
  }).then((unlisten) => { if (cancelled) unlisten(); else stopFlush = unlisten; });
  const takePending = () =>
    void invoke<string | null>("tray_take_pending_page")
      .then((id) => { if (id) void useWorkspace.getState().openPage(id); }, () => undefined);
  const unsubReady = useWorkspace.subscribe((s, prev) => { if (s.ready && !prev.ready) takePending(); });
  if (useWorkspace.getState().ready) takePending();
  return () => {
    cancelled = true;
    stop?.();
    stopFlush?.();
    unsubReady();
    unsubscribe();
    window.clearTimeout(timer);
  };
}
