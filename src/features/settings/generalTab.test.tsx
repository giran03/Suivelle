// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SettingsDialog } from "./SettingsDialog";
import { useSettingsDialog } from "./store";
import { usePreferences } from "../../stores/preferences";
import { formatWhen } from "../database/model";

vi.mock("./../updates/Updates", () => ({ UpdatesSection: () => null }));
vi.mock("../../lib/dialog", () => ({ syncDialog: () => undefined }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
const preferences = usePreferences.getInitialState();

beforeEach(async () => {
  localStorage.clear();
  usePreferences.setState({ ...preferences, theme: "dark" }, true);
  useSettingsDialog.setState({ open: true, section: null, closeGuard: null });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<SettingsDialog />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  usePreferences.setState(preferences, true);
  vi.restoreAllMocks();
});

it("opens on General by default and updates wired date, time, week start, and link preferences", async () => {
  expect(host.querySelector('#settings-tab-general')?.getAttribute("aria-selected")).toBe("true");
  expect(formatWhen("2026-10-07T14:05")).toBe("Oct 7, 2026 14:05");

  const sunday = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Start of week"] button')].find((b) => b.textContent === "Sunday")!;
  await act(async () => sunday.click());
  expect(usePreferences.getState().weekStart).toBe("sunday");

  const iso = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Date format"] button')].find((b) => b.textContent === "2026-10-07")!;
  await act(async () => iso.click());
  expect(usePreferences.getState().dateFormat).toBe("iso");

  const h12 = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Time format"] button')].find((b) => b.textContent === "12-hour")!;
  await act(async () => h12.click());
  expect(usePreferences.getState().timeFormat).toBe("12h");
  expect(formatWhen("2026-10-07T14:05")).toBe("2026-10-07 2:05 PM");

  const peek = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Internal page links"] button')].find((b) => b.textContent === "Peek preview")!;
  await act(async () => peek.click());
  expect(usePreferences.getState().openLinksIn).toBe("peek");
});

it("routes legacy 'window' section to General", async () => {
  await act(async () => root.unmount());
  useSettingsDialog.setState({ open: true, section: "window", closeGuard: null });
  root = createRoot(host);
  await act(async () => root.render(<SettingsDialog />));
  expect(host.querySelector('#settings-tab-general')?.getAttribute("aria-selected")).toBe("true");
});
