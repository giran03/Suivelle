// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { dropPagesOnDashboard, usePageDrop } from "./dropOnDashboard";

const under = (html: string, ...selectors: string[]) => {
  document.body.innerHTML = html;
  document.elementsFromPoint = vi.fn(() => selectors.map((s) => document.querySelector(s)!));
};
const DASH = `<div data-dashboard="d" data-editable="true"><i id="w"></i><div class="ProseMirror"><p id="t"></p></div></div><div id="o"><div class="drag-chip"><span id="c"></span></div></div>`;

afterEach(() => {
  usePageDrop.getState().clear();
  document.body.innerHTML = "";
});

it("finds the dashboard under the chip that follows the pointer", () => {
  under(DASH, "#c", ".drag-chip", "#o", "#w");
  expect(dropPagesOnDashboard(["a", "d"], 5, 6)).toBe(true);
  expect(usePageDrop.getState().drop).toEqual({ dashboardId: "d", pageIds: ["a"], x: 5, y: 6 });
});

it("leaves a drop on a page's text, or on a locked dashboard, to others", () => {
  under(DASH, "#c", "#o", "#t");
  expect(dropPagesOnDashboard(["a"], 5, 6)).toBe(false);
  under(DASH.replace('editable="true"', 'editable="false"'), "#w");
  expect(dropPagesOnDashboard(["a"], 5, 6)).toBe(false);
});
