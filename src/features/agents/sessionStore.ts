import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { ipc } from "../../lib/ipc";
import type { CreateSessionGrantInput, CreateSessionGrantResult, SessionGrantView } from "./types";

interface AgentSessionsState {
  grants: SessionGrantView[];
  loaded: boolean;
  refresh: (targetId?: string | null) => Promise<SessionGrantView[]>;
  create: (input: CreateSessionGrantInput) => Promise<CreateSessionGrantResult>;
  revoke: (grantId: string) => Promise<boolean>;
  revokeAll: () => Promise<number>;
}

/** Tracks ephemeral per-session agent share links for boards, views, and pages. */
export const useAgentSessions = create<AgentSessionsState>((set, get) => ({
  grants: [],
  loaded: false,
  refresh: async (targetId?: string | null) => {
    try {
      const grants = await ipc.agentSessionList(targetId ?? null);
      if (targetId) {
        set((s) => ({
          grants: [...s.grants.filter((g) => g.targetId !== targetId), ...grants],
          loaded: true,
        }));
      } else {
        set({ grants, loaded: true });
      }
      return grants;
    } catch {
      return get().grants;
    }
  },
  create: async (input) => {
    const result = await ipc.agentSessionCreate(input);
    set((s) => ({
      grants: [result.grant, ...s.grants.filter((g) => g.id !== result.grant.id)],
      loaded: true,
    }));
    return result;
  },
  revoke: async (grantId) => {
    const ok = await ipc.agentSessionRevoke(grantId);
    if (ok) {
      set((s) => ({ grants: s.grants.filter((g) => g.id !== grantId) }));
    } else {
      await get().refresh();
    }
    return ok;
  },
  revokeAll: async () => {
    const count = await ipc.agentSessionRevokeAll();
    set({ grants: [], loaded: true });
    return count;
  },
}));

/** Keeps the session grant store in sync with backend lifecycle events. */
export function installSessionEvents(): () => void {
  if (!("__TAURI_INTERNALS__" in window)) return () => undefined;
  let stop: (() => void) | undefined;
  let cancelled = false;
  void useAgentSessions.getState().refresh();
  void listen("agent-session-changed", () => {
    void useAgentSessions.getState().refresh();
  })
    .then((unlisten) => {
      if (cancelled) unlisten();
      else stop = unlisten;
    })
    .catch(() => undefined);
  return () => {
    cancelled = true;
    stop?.();
  };
}

/** Formats a grant's remaining lifetime concisely for pills and settings rows. */
export function formatRemaining(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  if (s < 60) return `${s}s left`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `${m}m left`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h}h ${rem}m left` : `${h}h left`;
}
