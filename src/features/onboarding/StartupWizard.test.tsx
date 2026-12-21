// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("./gettingStarted", () => ({ seedGettingStarted: vi.fn() }));
vi.mock("../../lib/dialog", () => ({ syncDialog: () => undefined }));

import { usePreferences } from "../../stores/preferences";
import { useWorkspace } from "../../stores/workspace";
import { StartupWizard } from "./StartupWizard";
import { ONBOARDING_KEY, hasCompletedOnboarding, useStartupWizard } from "./wizardStore";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
const originalPrefs = usePreferences.getInitialState();
const originalWs = useWorkspace.getInitialState();

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  usePreferences.setState({ ...originalPrefs, theme: "dark", textSize: "default" }, true);
  useWorkspace.setState({ ...originalWs, workspace: { id: "ws1", name: "Main" } as never }, true);
  useStartupWizard.setState({ open: true, firstRun: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  usePreferences.setState(originalPrefs, true);
  useWorkspace.setState(originalWs, true);
});

it("walks through all steps, switches theme live, and persists completion", async () => {
  expect(hasCompletedOnboarding()).toBe(false);

  await act(async () => {
    root.render(<StartupWizard />);
  });
  expect(host.textContent).toContain("Welcome to Suivelle");

  const clickButton = (label: string) =>
    [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label)!;

  await act(async () => clickButton("Next").click());
  expect(host.textContent).toContain("Make it comfortable");

  await act(async () => clickButton("Light").click());
  expect(usePreferences.getState().theme).toBe("light");

  await act(async () => clickButton("Next").click());
  expect(host.textContent).toContain("Five shortcuts to know");

  await act(async () => clickButton("Next").click());
  expect(host.textContent).toContain("You’re ready to go");

  await act(async () => clickButton("Start using Suivelle").click());
  expect(useStartupWizard.getState().open).toBe(false);
  expect(localStorage.getItem(ONBOARDING_KEY)).toBe("1");
  expect(hasCompletedOnboarding()).toBe(true);
});
