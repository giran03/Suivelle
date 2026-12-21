// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentsOverview } from "./types";

const ipc = vi.hoisted(() => ({
  agentsSaveSettings: vi.fn().mockResolvedValue({}),
}));

vi.mock("../../lib/ipc", () => ({ ipc, toAppError: (e: unknown) => ({ code: "x", message: String(e) }) }));
vi.mock("../../lib/dialog", () => ({ syncDialog: () => undefined }));

import { AgentsStartupWizard } from "./AgentsStartupWizard";
import { AGENTS_ONBOARDING_KEY, hasCompletedAgentsOnboarding, useAgentsWizard } from "./agentsWizardStore";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

const OVERVIEW: AgentsOverview = {
  settings: { apiEnabled: false, defaultMode: "propose", mirrorEdits: "propose", jevEnabled: false, jevKeyHint: null },
  agents: [],
  port: null,
  bridgePath: null,
  pending: 0,
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useAgentsWizard.setState({ open: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("walks through agent setup steps, toggles API access, and persists completion", async () => {
  const onChanged = vi.fn();
  const onOpenAgentsTab = vi.fn();
  expect(hasCompletedAgentsOnboarding()).toBe(false);

  await act(async () => {
    root.render(<AgentsStartupWizard overview={OVERVIEW} onChanged={onChanged} onOpenAgentsTab={onOpenAgentsTab} />);
  });
  expect(host.textContent).toContain("Set up local AI agents");

  const btn = (label: string) =>
    [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label)!;

  await act(async () => btn("Next").click());
  const toggle = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  await act(async () => toggle.click());
  expect(ipc.agentsSaveSettings).toHaveBeenCalledWith({ ...OVERVIEW.settings, apiEnabled: true });
  expect(onChanged).toHaveBeenCalledOnce();

  await act(async () => btn("Next").click());
  expect(host.textContent).toContain("Share per session & collaborate");

  await act(async () => btn("Connect apps").click());
  expect(useAgentsWizard.getState().open).toBe(false);
  expect(localStorage.getItem(AGENTS_ONBOARDING_KEY)).toBe("1");
  expect(onOpenAgentsTab).toHaveBeenCalledOnce();
});
