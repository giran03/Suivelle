import { create } from "zustand";

export type SettingsSectionId =
  | "general"
  | "appearance"
  | "interface"
  | "editor"
  | "keyboard"
  | "data"
  | "agents"
  | "updates"
  | "dev"
  | "layout"
  | "window"
  | "about";

export type CanonicalSettingsPageId = "general" | "appearance" | "interface" | "editor" | "keyboard" | "data" | "agents" | "updates" | "dev";

export function normalizeSettingsPage(section: SettingsSectionId | string | null | undefined): CanonicalSettingsPageId {
  if (section === "window") return "general";
  if (section === "layout") return "interface";
  if (section === "about") return "updates";
  if (
    section === "general" ||
    section === "appearance" ||
    section === "interface" ||
    section === "editor" ||
    section === "keyboard" ||
    section === "data" ||
    section === "agents" ||
    section === "updates" ||
    section === "dev"
  ) {
    return section;
  }
  return "general";
}

interface SettingsState {
  open: boolean;
  section: SettingsSectionId | null;
  show: (section?: SettingsSectionId) => void;
  hide: () => void;
  closeGuard: ((after?: () => void) => void) | null;
  requestClose: (after?: () => void) => void;
  finishClose: (after?: () => void) => void;
}

export const useSettingsDialog = create<SettingsState>((set, get) => ({
  open: false,
  section: null,
  show: (section) => set({ open: true, section: section ?? null }),
  closeGuard: null,
  hide: () => get().requestClose(),
  requestClose: (after) => { if (get().open && get().closeGuard) get().closeGuard!(after); else get().finishClose(after); },
  finishClose: (after) => { set({ open: false, closeGuard: null }); after?.(); },
}));
