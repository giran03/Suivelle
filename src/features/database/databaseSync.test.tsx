// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ipc } from "../../lib/ipc";
import type { DatabaseDetail, RecordRow } from "../../types";
import { mergeDetail, readDatabase } from "./databaseSync";
import { usePagedRecords } from "./usePagedRecords";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const detail = (name: string): DatabaseDetail =>
  ({ database: { id: "db" }, page: { id: "pg", title: "T" }, hidden: true, properties: [{ id: "p" }], views: [{ id: "v1", name }, { id: "v2", name: "Board" }] }) as unknown as DatabaseDetail;

afterEach(() => void vi.restoreAllMocks());

describe("schema sync", () => {
  it("keeps the same objects when nothing changed", () => {
    const current = detail("Table");
    expect(mergeDetail(current, detail("Table"))).toBe(current);
  });

  it("replaces only the view that changed", () => {
    const current = detail("Table");
    const merged = mergeDetail(current, detail("Everything"));
    expect(merged.views[0].name).toBe("Everything");
    expect(merged.views[1]).toBe(current.views[1]);
    expect(merged.properties).toBe(current.properties);
  });

  it("asks once for a database that several blocks show", async () => {
    const get = vi.spyOn(ipc, "databaseGet").mockImplementation(async () => detail("Table"));
    await Promise.all([readDatabase("pg"), readDatabase("pg"), readDatabase("pg")]);
    expect(get).toHaveBeenCalledTimes(1);
    await readDatabase("pg");
    expect(get).toHaveBeenCalledTimes(2);
  });
});

it("keeps the records on screen while newer ones load", async () => {
  const answers: ((title: string) => void)[] = [];
  vi.spyOn(ipc, "queryRecords").mockImplementation(() => new Promise((done) => answers.push((title) => done({ rows: [{ id: "r", title } as RecordRow], total: null, nextCursor: null }))));
  const seen: string[] = [];
  function List({ version }: { version: number }) {
    const data = usePagedRecords({ databaseId: "db", viewId: "v", queryVersion: version, pageSize: 10 });
    seen.push(data.rows[0]?.title ?? "blank");
    return null;
  }
  const root: Root = createRoot(document.createElement("div"));
  await act(async () => root.render(<List version={0} />));
  await act(async () => answers[0]("old"));
  seen.length = 0;
  await act(async () => root.render(<List version={1} />));
  await act(async () => answers[1]("new"));
  expect(seen).not.toContain("blank");
  expect(seen[seen.length - 1]).toBe("new");
  await act(async () => root.unmount());
});
