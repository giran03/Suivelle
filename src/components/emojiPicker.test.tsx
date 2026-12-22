// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import EmojiPicker from "./EmojiPicker";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("renders a bounded page, browses the full catalog, searches and selects complete emoji sequences", async () => {
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host); const selected = vi.fn();
  try {
    await act(async () => root.render(<EmojiPicker onSelect={selected} />));
    expect(host.querySelectorAll(".emoji-cell")).toHaveLength(80);
    expect(host.textContent).toContain("3,944");
    const catButtons = [...host.querySelectorAll<HTMLButtonElement>(".emoji-category-btn")];
    expect(catButtons.map(b => b.getAttribute("aria-label"))).toContain("Food & Drink");
    const foodCat = catButtons.find(b => b.getAttribute("aria-label") === "Food & Drink")!;
    const allCat = catButtons.find(b => b.getAttribute("aria-label") === "All categories")!;
    expect(foodCat.textContent).toBe("🍔");
    expect(allCat.getAttribute("aria-pressed")).toBe("true");
    await act(async () => foodCat.click());
    expect(foodCat.getAttribute("aria-pressed")).toBe("true");
    expect(allCat.getAttribute("aria-pressed")).toBe("false");
    expect(host.textContent).toContain("Food & Drink");
    expect(host.textContent).not.toContain("3,944");
    await act(async () => allCat.click());
    expect(allCat.getAttribute("aria-pressed")).toBe("true");
    expect(host.textContent).toContain("3,944");
    const first = host.querySelector(".emoji-cell")!.textContent;
    const next = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Next")!;
    await act(async () => next.click());
    expect(host.querySelector(".emoji-cell")!.textContent).not.toBe(first);
    expect(host.textContent).toContain("Page 2");
    const input = host.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Philippines");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const flag = host.querySelector<HTMLButtonElement>('[aria-label="flag: Philippines"]')!;
    expect(flag).toBeTruthy();
    expect(flag.querySelector("img.emoji-flag")?.getAttribute("src")).toBe("/flags/1f1f5-1f1ed.svg");
    await act(async () => flag.click());
    expect(selected).toHaveBeenCalledWith("🇵🇭");
    await act(async () => root.render(<EmojiPicker onSelect={selected} disabled />));
    expect(flag.disabled).toBe(true);
    expect(foodCat.disabled).toBe(true);
  } finally {
    await act(async () => root.unmount()); host.remove();
  }
});

it("renders a virtualized single scrollable view when scrollable is enabled", async () => {
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host); const selected = vi.fn();
  try {
    await act(async () => root.render(<EmojiPicker scrollable onSelect={selected} />));
    const grid = host.querySelector<HTMLDivElement>(".emoji-grid-scroll")!;
    expect(grid).toBeTruthy();
    expect(host.querySelector(".emoji-virtual-space")).toBeTruthy();
    const initialCount = host.querySelectorAll(".emoji-cell").length;
    expect(initialCount).toBeGreaterThan(0);
    expect(initialCount).toBeLessThan(3944);
    expect(host.querySelector(".emoji-pagination")).toBeNull();
  } finally {
    await act(async () => root.unmount()); host.remove();
  }
});
