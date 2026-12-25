// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../../types";
import { BlockId } from "./extensions/blockId";
import { useBlockSync } from "./useBlockSync";
import { ipc } from "../../lib/ipc";
import { flushAllEditors } from "./flushRegistry";
import { useWorkspace } from "../../stores/workspace";
vi.mock("../../lib/access", () => ({ READ_ONLY: false }));
vi.mock("../../lib/ipc", () => ({ ipc: { blockList: vi.fn(), blockApplyBatch: vi.fn() }, toAppError: (error: Error) => ({ code: "unknown", message: error.message }) }));
let rows: Block[], root: Root, editors: Editor[];
const syncs = new Map<Editor, ReturnType<typeof useBlockSync>>();
function Sync({ editor }: { editor: Editor }) { const sync = useBlockSync(editor, "page"); syncs.set(editor, sync); return null; }
const block = (id: string, text: string, position: number): Block => ({ id, pageId: "page", parentBlockId: null, type: "paragraph", position, dataJson: JSON.stringify({ content: [{ type: "text", text }] }), schemaVersion: 2, revision: 1, createdAt: "", updatedAt: "" });
beforeEach(async () => {
  vi.useFakeTimers(); vi.clearAllMocks(); syncs.clear();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  rows = [block("a", "Alpha", 0), block("b", "Beta", 1)];
  vi.mocked(ipc.blockList).mockImplementation(async () => structuredClone(rows));
  vi.mocked(ipc.blockApplyBatch).mockImplementation(async input => {
    rows = rows.filter(row => !input.deleteIds.includes(row.id));
    for (const upsert of input.upserts) { const index = rows.findIndex(row => row.id === upsert.id); const next = { ...block(upsert.id, "", upsert.position), ...upsert }; if (index < 0) rows.push(next); else rows[index] = next; }
    return undefined;
  });
  editors = [0, 1].map(() => new Editor({ element: document.createElement("div"), extensions: [StarterKit, BlockId] }));
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => { root.render(<>{editors.map((editor, index) => <Sync key={index} editor={editor} />)}</>); });
  expect(editors.every(editor => editor.isEditable)).toBe(true);
});
afterEach(async () => { await act(async () => { root.unmount(); for (const editor of editors) editor.destroy(); }); vi.useRealTimers(); document.body.replaceChildren(); });
describe("multiple editors of one page", () => {
  it("undoes a first edit without undoing the loaded page", async () => {
    await act(async () => { editors[0].commands.setTextSelection(1); editors[0].commands.insertContent("Edited "); await vi.advanceTimersByTimeAsync(501); });
    await act(async () => { editors[0].commands.undo(); await vi.advanceTimersByTimeAsync(501); });
    expect(editors[0].getText()).toEqual("Alpha\n\nBeta");
    expect(editors[1].getText()).toEqual(editors[0].getText());
    expect(rows).toHaveLength(2);
  });
  it("autosaves to the real page rows and refreshes its clean peer without a save loop", async () => {
    await act(async () => { editors[0].commands.setTextSelection(1); editors[0].commands.insertContent("Edited "); await vi.advanceTimersByTimeAsync(501); });
    expect(editors[1].getText()).toContain("Edited Alpha");
    expect(ipc.blockApplyBatch).toHaveBeenCalledTimes(1);
    await act(async () => { editors[1].commands.setTextSelection(1); editors[1].commands.insertContent("Again "); await vi.advanceTimersByTimeAsync(501); });
    expect(editors[0].getText()).toContain("Again Edited Alpha");
    expect(ipc.blockApplyBatch).toHaveBeenCalledTimes(2);
  });
  it("does not replace unsaved peer text and merges separate block edits after saving", async () => {
    await act(async () => {
      editors[1].commands.setTextSelection(8); editors[1].commands.insertContent("LOCAL ");
      editors[0].commands.setTextSelection(1); editors[0].commands.insertContent("REMOTE ");
      await syncs.get(editors[0])!.retry();
    });
    expect(editors[1].getText()).toContain("LOCAL Beta");
    await act(async () => { await syncs.get(editors[1])!.retry(); });
    expect(editors[1].getText()).toContain("REMOTE Alpha");
    expect(editors[1].getText()).toContain("LOCAL Beta");
    expect(editors[0].getText()).toEqual(editors[1].getText());
    expect(ipc.blockApplyBatch).toHaveBeenCalledTimes(2);
  });
});

describe("saves that overlap or fail", () => {
  const type = (at: number, text: string) => { editors[0].commands.setTextSelection(at); editors[0].commands.insertContent(text); };
  /** Makes the next save wait, and returns what lets it finish. */
  const holdNextSave = () => {
    const store = vi.mocked(ipc.blockApplyBatch).getMockImplementation()!;
    let finish = (_error?: Error) => {};
    vi.mocked(ipc.blockApplyBatch).mockImplementationOnce((input) => new Promise((resolve, reject) => {
      finish = (error) => { if (error) reject(error); else resolve(store(input)); };
    }));
    return (error?: Error) => finish(error);
  };

  it("deletes a block that was added by a save still on its way", async () => {
    const finish = holdNextSave();
    await act(async () => { editors[0].commands.insertContentAt(editors[0].state.doc.content.size, { type: "paragraph", content: [{ type: "text", text: "Gone" }] }); await vi.advanceTimersByTimeAsync(501); });
    await act(async () => { const size = editors[0].state.doc.content.size; editors[0].commands.deleteRange({ from: size - 6, to: size }); await vi.advanceTimersByTimeAsync(501); });
    expect(editors[0].getText()).toEqual("Alpha\n\nBeta");
    await act(async () => { finish(); await vi.advanceTimersByTimeAsync(10); });
    expect(rows.map((row) => row.id)).toEqual(["a", "b"]);
  });

  it("keeps newer text on screen when an older save lands with a peer change waiting", async () => {
    const finish = holdNextSave();
    await act(async () => { type(1, "One "); await vi.advanceTimersByTimeAsync(501); });
    await act(async () => {
      window.dispatchEvent(new CustomEvent("suivelle:page-blocks-saved", { detail: { pageId: "page", source: editors[1] } }));
      type(1, "Two "); await vi.advanceTimersByTimeAsync(501);
    });
    const seen: string[] = [];
    editors[0].on("transaction", () => seen.push(editors[0].getText()));
    await act(async () => { finish(); await vi.advanceTimersByTimeAsync(10); });
    expect(seen.every((text) => text.includes("Two One Alpha"))).toBe(true);
    expect(rows[0].dataJson).toContain("Two One Alpha");
    expect(editors[1].getText()).toContain("Two One Alpha");
  });

  it("clears the error when the edit that failed to save is undone", async () => {
    vi.mocked(ipc.blockApplyBatch).mockRejectedValueOnce(new Error("busy"));
    await act(async () => { type(1, "X"); await vi.advanceTimersByTimeAsync(501); });
    expect(syncs.get(editors[0])!.state).toBe("error");
    await act(async () => { editors[0].commands.undo(); await vi.advanceTimersByTimeAsync(501); });
    expect(syncs.get(editors[0])!.state).toBe("idle");
    await expect(flushAllEditors(true)).resolves.toBeUndefined();
  });

  it("retries a failed save after the page closes, and a full flush waits for it", async () => {
    vi.mocked(ipc.blockApplyBatch).mockRejectedValueOnce(new Error("busy")).mockRejectedValueOnce(new Error("busy"));
    let flushed = false;
    await act(async () => { type(1, "Kept "); root.render(null); });
    void flushAllEditors(true).then(() => { flushed = true; });
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(flushed).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(rows[0].dataJson).toContain("Kept Alpha");
    expect(flushed).toBe(true);
  });

  it("keeps newer text when a closed editor's retry is still pending", async () => {
    vi.mocked(ipc.blockApplyBatch).mockRejectedValueOnce(new Error("busy"));
    await act(async () => { type(1, "Old "); root.render(<Sync key={1} editor={editors[1]} />); });
    await act(async () => { editors[1].commands.setTextSelection(1); editors[1].commands.insertContent("New "); await vi.advanceTimersByTimeAsync(501); });
    await act(async () => { await vi.advanceTimersByTimeAsync(6100); });
    expect(rows[0].dataJson).toContain("New Alpha");
    expect(editors[1].getText()).toContain("New Alpha");
  });

  it("opens a page only after a closed editor's retry has landed", async () => {
    vi.mocked(ipc.blockApplyBatch).mockRejectedValueOnce(new Error("busy"));
    await act(async () => { type(1, "Kept "); root.render(null); });
    await act(async () => { root.render(<Sync key="reopened" editor={editors[1]} />); });
    expect(syncs.get(editors[1])!.ready).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(syncs.get(editors[1])!.ready).toBe(true);
    expect(editors[1].getText()).toContain("Kept Alpha");
  });

  it("says so when the edits of a closed page cannot be saved", async () => {
    const report = vi.spyOn(useWorkspace.getState(), "setError").mockImplementation(() => {});
    vi.mocked(ipc.blockApplyBatch).mockRejectedValue(new Error("disk full"));
    await act(async () => { type(1, "Lost "); root.render(null); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(ipc.blockApplyBatch).toHaveBeenCalledTimes(3);
    expect(report).toHaveBeenCalledWith("The last edits to a page you closed could not be saved: disk full");
  });
});
