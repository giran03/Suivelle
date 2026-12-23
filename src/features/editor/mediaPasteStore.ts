import type { Editor } from "@tiptap/core";
import { create } from "zustand";

// Apart from mediaPaste.ts, so opening the app does not load what only a pasted link needs.
export type MediaPasteKind = "image" | "audio" | "video" | "pdf" | "embed";
export interface MediaPasteRequest {
  id: string; editor: Editor; workspaceId: string; url: string; kind: MediaPasteKind;
  range: { from: number; to: number }; cleanup: () => void;
}
export const useMediaPaste = create<{ requests: MediaPasteRequest[]; dismiss: (id: string) => void }>((set, get) => ({
  requests: [],
  dismiss: (id) => {
    get().requests.find((r) => r.id === id)?.cleanup();
    set((s) => ({ requests: s.requests.filter((r) => r.id !== id) }));
  },
}));
