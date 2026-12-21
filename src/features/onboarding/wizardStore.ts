import { create } from "zustand";

export const ONBOARDING_KEY = "suivelle.onboarding.completed";

export function hasCompletedOnboarding(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_KEY) === "1";
  } catch {
    return true;
  }
}

export function markOnboardingCompleted(): void {
  try {
    localStorage.setItem(ONBOARDING_KEY, "1");
  } catch {
    /* localStorage may be unavailable in restricted contexts */
  }
}

interface WizardState {
  open: boolean;
  /** True when launched automatically for a brand-new user; false when re-run from Settings. */
  firstRun: boolean;
  show: (opts?: { firstRun?: boolean }) => void;
  hide: () => void;
  complete: () => void;
}

export const useStartupWizard = create<WizardState>((set) => ({
  open: false,
  firstRun: false,
  show: (opts) => set({ open: true, firstRun: !!opts?.firstRun }),
  hide: () => set({ open: false }),
  complete: () => {
    markOnboardingCompleted();
    set({ open: false, firstRun: false });
  },
}));
