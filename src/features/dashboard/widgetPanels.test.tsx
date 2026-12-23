// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Widget } from "../../types";
import { AddWidget } from "./AddWidget";
import { WidgetSettings } from "./WidgetSettings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
const mount = async (node: React.ReactNode) => {
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(node));
  return host;
};
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.innerHTML = "";
});

const text = { id: "w1", type: "text", x: 0, y: 0, w: 4, h: 2, text: "Hello" } as Widget;
const press = async (label: string) => {
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith(label));
  await act(async () => button!.click());
};

describe("widget settings panel", () => {
  it("takes focus, closes on Escape and gives focus back", async () => {
    const opener = document.body.appendChild(document.createElement("button"));
    opener.focus();
    const close = vi.fn();
    const host = await mount(<WidgetSettings widget={text} detail={undefined} refs={[]} details={{}} fetchDetail={vi.fn()} filters={[]} onChange={vi.fn()} onRemove={vi.fn()} onClose={close} />);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close widget settings");
    // A text widget keeps no source and no filter, so neither is offered.
    expect([...host.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Display", "Appearance"]);
    await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(close).toHaveBeenCalled();
    await act(async () => root!.unmount());
    root = undefined;
    expect(document.activeElement).toBe(opener);
  });
});

describe("add widget", () => {
  it("previews before adding, and leaves the position to the caller", async () => {
    const add = vi.fn();
    const close = vi.fn();
    await mount(<AddWidget anchor={{ left: 0, top: 0, right: 0, bottom: 0 }} widgets={[]} refs={[]} details={{}} fetchDetail={vi.fn()} onAdd={add} onClose={close} />);
    await press("Text");
    expect(add).not.toHaveBeenCalled();
    await press("Add widget");
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ type: "text", w: 4, h: 2 }));
    expect(add.mock.calls[0][0]).not.toHaveProperty("x");
    expect(close).toHaveBeenCalled();
  });
});
