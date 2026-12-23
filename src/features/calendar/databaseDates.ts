import { ipc } from "../../lib/ipc";
import type { RecordRow } from "../../types";
import { readDatabase } from "../database/databaseSync";
import type { CalendarSource } from "./model";

/**
 * The records of one database source: those dated inside `range`, or with no date when there is none.
 * Reads at most `limit` of them and says when there were more.
 */
export async function queryDateRows(
  source: CalendarSource,
  workspaceId: string,
  range: { from: string; to: string } | null,
  limit: number,
): Promise<{ rows: RecordRow[]; partial: boolean }> {
  const detail = await readDatabase(source.pageId);
  if (detail.page.workspaceId !== workspaceId) throw new Error("Source belongs to another workspace.");
  if (!detail.properties.some((p) => p.id === source.propertyId && p.type === "date"))
    throw new Error("The date property no longer exists.");
  const rows: RecordRow[] = [];
  let cursor: string | null = null;
  let partial = false;
  do {
    const page = await ipc.queryRecords({
      databaseId: detail.database.id,
      viewId: source.viewId ?? null,
      range: { propertyId: source.propertyId!, ...range },
      cursor,
      limit: 200,
      skipTotal: true,
    });
    rows.push(...page.rows);
    cursor = page.nextCursor;
    if (rows.length >= limit && cursor) {
      partial = true;
      break;
    }
  } while (cursor);
  return { rows: rows.slice(0, limit), partial };
}
