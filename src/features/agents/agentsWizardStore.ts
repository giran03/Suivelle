import { create } from "zustand";

export const AGENTS_ONBOARDING_KEY = "suivelle.agents.onboarding.completed";

export function hasCompletedAgentsOnboarding(): boolean {
  try {
    return localStorage.getItem(AGENTS_ONBOARDING_KEY) === "1";
  } catch {
    return true;
  }
}

export function markAgentsOnboardingCompleted(): void {
  try {
    localStorage.setItem(AGENTS_ONBOARDING_KEY, "1");
  } catch {
    /* localStorage may be unavailable in restricted contexts */
  }
}

interface AgentsWizardState {
  open: boolean;
  show: () => void;
  hide: () => void;
  complete: () => void;
}

export const useAgentsWizard = create<AgentsWizardState>((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
  complete: () => {
    markAgentsOnboardingCompleted();
    set({ open: false });
  },
}));
