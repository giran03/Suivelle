import { describe, expect, it } from "vitest";
import { filterKinds } from "./blockKinds";

describe("database blocks in the slash menu", () => {
  it.each([["database", "database_view"], ["board", "database_board"], ["linked", "database_linked"], ["task database", "database_tasks"], ["calendar", "calendar"]])("puts the right block first for /%s", (query, id) => {
    expect(filterKinds(query)[0]?.id).toBe(id);
  });
  it("offers a task database next to the to-do list", () => expect(filterKinds("task").map((k) => k.id)).toEqual(expect.arrayContaining(["todo", "database_tasks"])));
});
