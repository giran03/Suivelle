// One copy of each open dashboard, shared by every place that shows it (the page, split panes, page blocks,
// canvas cards), so an edit in one is an edit in all of them. It saves shortly after edits stop.

import { READ_ONLY } from "../../lib/access";
import { ipc, toAppError } from "../../lib/ipc";
import { useSaveStatus } from "../../stores/saveStatus";
import { useWorkspace } from "../../stores/workspace";
import type { DashboardLayout, SharedFilter, Widget } from "../../types";
import { registerFlusher } from "../editor/flushRegistry";
import { settle } from "./layout";
import { MAX_FILTERS, MAX_WIDGETS, TOO_MANY_FILTERS, TOO_MANY_WIDGETS } from "./limits";
import { mergeLayouts } from "./merge";

const SAVE_DELAY = 400;
const UNDO_LIMIT = 50;
/** Edits of the same thing (typing in one field) this close together undo as one. */
const BURST = 1500;

export interface DashboardState {
  layout: DashboardLayout | null;
  /** The page is locked, or the app is read-only: the layout cannot change. */
  locked: boolean;
  error: string | null;
  unreadable: boolean;
  /** Why the last save failed. The edits are still here. */
  saveError: string | null;
  canUndo: boolean;
  canRedo: boolean;
  /** Filters used in place of the saved ones until the dashboard closes. Null when there are none. */
  temporary: SharedFilter[] | null;
}

export interface UpdateOptions {
  /** Save now instead of after a pause. */
  immediate?: boolean;
  /** Names what is being typed into, so a burst of typing is one undo step. */
  burst?: string;
}

const EMPTY: DashboardState = { layout: null, locked: true, error: null, unreadable: false, saveError: null, canUndo: false, canRedo: false, temporary: null };

export class DashboardStore {
  state = EMPTY;
  private listeners = new Set<() => void>();
  /** What the backend holds, and the revision it holds it under. */
  private saved: DashboardLayout | null = null;
  private revision = 0;
  private undoStack: DashboardLayout[] = [];
  private redoStack: DashboardLayout[] = [];
  private burst: { key: string; at: number } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private chain: Promise<boolean> = Promise.resolve(true);
  private loading: Promise<void> | null = null;
  private again = false;

  constructor(
    readonly pageId: string,
    temporary: SharedFilter[] | null = null,
  ) {
    this.state = { ...EMPTY, temporary };
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  snapshot = () => this.state;

  private set(patch: Partial<DashboardState>) {
    this.state = { ...this.state, ...patch, canUndo: this.undoStack.length > 0, canRedo: this.redoStack.length > 0 };
    for (const l of this.listeners) l();
  }

  get dirty() {
    return !!this.state.layout && this.state.layout !== this.saved;
  }

  /** Reads the dashboard again, keeping unsaved edits on top of whatever changed elsewhere. */
  load(): Promise<void> {
    if (this.loading) this.again = true;
    this.loading ??= (async () => {
      try {
        await this.chain;
        const d = await ipc.dashboardGet(this.pageId);
        const { layout } = this.state;
        const known = !!layout && this.revision === d.revision && this.state.unreadable === d.unreadable;
        const locked = READ_ONLY || d.page.locked;
        if (known) return this.set({ locked, error: null });
        const next = this.dirty && this.saved && layout ? mergeLayouts(this.saved, layout, d.layout) : d.layout;
        const kept = this.dirty ? { ...next, widgets: settle(next.widgets) } : next;
        // Undoing past someone else's change would take theirs back too.
        if (layout) this.undoStack = this.redoStack = [];
        this.saved = d.layout;
        this.revision = d.revision;
        this.set({ layout: kept, locked, error: null, unreadable: d.unreadable });
      } catch (e) {
        if (!this.state.layout) this.set({ error: toAppError(e).message });
      } finally {
        this.loading = null;
        // Something changed while this was reading; what it read may already be old.
        if (this.again) {
          this.again = false;
          void this.load();
        }
      }
    })();
    return this.loading;
  }

  /** Says whether the change was made. */
  update(next: DashboardLayout, { immediate = false, burst }: UpdateOptions = {}): boolean {
    const { layout, locked, unreadable } = this.state;
    if (!layout || locked || unreadable || next === layout) return false;
    const crowded = next.widgets.length > MAX_WIDGETS && next.widgets.length > layout.widgets.length;
    if (crowded || (next.filters.length > MAX_FILTERS && next.filters.length > layout.filters.length)) {
      useWorkspace.getState().setError(crowded ? TOO_MANY_WIDGETS : TOO_MANY_FILTERS);
      return false;
    }
    const now = Date.now();
    const joined = !!burst && this.burst?.key === burst && now - this.burst.at < BURST;
    this.burst = burst ? { key: burst, at: now } : null;
    if (!joined) this.undoStack = [...this.undoStack, layout].slice(-UNDO_LIMIT);
    this.redoStack = [];
    this.set({ layout: next });
    this.schedule(immediate);
    return true;
  }

  undo = () => this.step("undo");
  redo = () => this.step("redo");

  private step(way: "undo" | "redo") {
    const { layout, locked } = this.state;
    const from = way === "undo" ? this.undoStack : this.redoStack;
    const target = from[from.length - 1];
    if (!layout || !target || locked) return;
    this.burst = null;
    if (way === "undo") {
      this.undoStack = from.slice(0, -1);
      this.redoStack = [...this.redoStack, layout];
    } else {
      this.redoStack = from.slice(0, -1);
      this.undoStack = [...this.undoStack, layout];
    }
    this.set({ layout: target });
    this.schedule(true);
  }

  /** Puts a removed widget back, whatever has changed since. */
  restore(widget: Widget) {
    const { layout } = this.state;
    if (!layout || layout.widgets.some((w) => w.id === widget.id)) return;
    this.update({ ...layout, widgets: settle([...layout.widgets, widget], widget.id) }, { immediate: true });
  }

  /** Changes the filters in use. A locked dashboard keeps its saved ones and uses these until it closes. */
  setFilters(filters: SharedFilter[]) {
    if (this.state.locked || this.state.temporary) this.set({ temporary: filters });
    else if (this.state.layout) this.update({ ...this.state.layout, filters }, { immediate: true });
  }

  setTemporary(filters: SharedFilter[] | null) {
    if (filters && filters.length > MAX_FILTERS && filters.length > (this.state.temporary ?? this.state.layout?.filters ?? []).length) {
      useWorkspace.getState().setError(TOO_MANY_FILTERS);
      return;
    }
    this.set({ temporary: filters });
  }

  /** Makes these the saved filters, in place of temporary ones. */
  keepFilters(filters: SharedFilter[]) {
    const { layout, locked } = this.state;
    if (!layout || locked) return;
    this.set({ temporary: null });
    this.update({ ...layout, filters }, { immediate: true });
  }

  /** Saves one temporary filter and leaves the others temporary. */
  keepFilter(filter: SharedFilter) {
    const { layout, locked, temporary } = this.state;
    if (!layout || locked) return;
    const known = layout.filters.some((x) => x.id === filter.id);
    this.update({ ...layout, filters: known ? layout.filters.map((x) => (x.id === filter.id ? filter : x)) : [...layout.filters, filter] }, { immediate: true });
    // What is on screen is the temporary list, so the saved filter has to show there too.
    if (temporary) this.set({ temporary: temporary.map((x) => (x.id === filter.id ? filter : x)) });
  }

  private schedule(immediate: boolean) {
    clearTimeout(this.timer);
    if (READ_ONLY) return;
    this.report("saving");
    if (immediate) void this.flush();
    else this.timer = setTimeout(() => void this.flush(), SAVE_DELAY);
  }

  /** The title's status dot belongs to the page in the main view. */
  private report(state: "idle" | "saving" | "error", detail: string | null = null) {
    if (useWorkspace.getState().selectedPageId !== this.pageId) return;
    useSaveStatus.getState().report(state, detail, state === "error" ? () => void this.flush() : null);
  }

  /** Saves what is unsaved. Resolves to whether everything is saved. */
  flush = (): Promise<boolean> => {
    clearTimeout(this.timer);
    this.chain = this.chain.then(async () => {
      for (let tries = 0; this.dirty && !READ_ONLY; tries++) {
        const next = this.state.layout!;
        try {
          const done = await ipc.dashboardSave(this.pageId, next, this.revision);
          this.saved = next;
          this.revision = done.revision;
          if (this.state.saveError) this.set({ saveError: null });
        } catch (e) {
          const err = toAppError(e);
          if (err.code === "conflict" && tries < 3) {
            try {
              const theirs = await ipc.dashboardGet(this.pageId);
              const merged = mergeLayouts(this.saved!, this.state.layout!, theirs.layout);
              this.saved = theirs.layout;
              this.revision = theirs.revision;
              this.undoStack = this.redoStack = [];
              this.set({ layout: { ...merged, widgets: settle(merged.widgets) } });
              continue;
            } catch {
              // Report the conflict below; the edits stay here for the next try.
            }
          }
          this.set({ saveError: err.message });
          this.report("error", err.message);
          return false;
        }
      }
      this.report("idle");
      return true;
    });
    return this.chain;
  };

  /** Replaces a layout that could not be read with an empty one. The damaged one goes to version history. */
  async startOver() {
    const empty: DashboardLayout = { widgets: [], filters: [] };
    const done = await ipc.dashboardSave(this.pageId, empty, this.revision, true);
    this.saved = empty;
    this.revision = done.revision;
    this.set({ layout: empty, unreadable: false });
  }
}

/** Temporary filters of dashboards that were left, for coming back to them while the app is open. */
const left = new Map<string, SharedFilter[]>();

const open = new Map<string, { store: DashboardStore; users: number }>();

/** The shared copy of a dashboard. Call `release` when done; the last one out saves and lets go of it. */
export function acquire(pageId: string): { store: DashboardStore; release: () => void } {
  const entry = open.get(pageId) ?? { store: new DashboardStore(pageId, left.get(pageId)), users: 0 };
  open.set(pageId, entry);
  entry.users++;
  let released = false;
  return {
    store: entry.store,
    release: () => {
      if (released) return;
      released = true;
      entry.users--;
      void entry.store.flush().then((ok) => {
        // Unsaved edits are never dropped: the copy waits for the page to be opened again.
        if (!ok || entry.users > 0 || open.get(pageId) !== entry) return;
        const { temporary } = entry.store.state;
        if (temporary) left.set(pageId, temporary);
        else left.delete(pageId);
        open.delete(pageId);
      });
    },
  };
}

/** The open copy, for code outside the dashboard (adding a widget from a database, for one). */
export const openDashboard = (pageId: string): DashboardStore | undefined => open.get(pageId)?.store;

/** Reads every open dashboard again, after something outside may have changed them. */
export function reloadDashboards() {
  for (const { store } of open.values()) void store.load();
}

/** Saves every open dashboard, or throws so that whatever is waiting for it stops. */
export async function flushDashboards() {
  const ok = await Promise.all([...open.values()].map((e) => e.store.flush()));
  if (ok.includes(false)) throw new Error("Save the dashboard before switching workspaces. Try again to retry the save.");
}

registerFlusher(flushDashboards);
