// Keeps every open copy of a database's schema (panes, page blocks, dashboards) in step with the saved one.

import { ipc } from "../../lib/ipc";
import { liveVersion } from "../../lib/liveData";
import type { DatabaseDetail } from "../../types";

const inFlight = new Map<string, { version: number; request: Promise<DatabaseDetail> }>();

/**
 * Reads a database, sharing the request with everything else that asks after the same change. A page with
 * several blocks of one database would otherwise read it once per block on every edit.
 */
export function readDatabase(pageId: string): Promise<DatabaseDetail> {
  const version = liveVersion();
  const running = inFlight.get(pageId);
  if (running && running.version === version) return running.request;
  const request = ipc.databaseGet(pageId).finally(() => {
    if (inFlight.get(pageId)?.request === request) inFlight.delete(pageId);
  });
  inFlight.set(pageId, { version, request });
  return request;
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** The fresh details, keeping the current objects wherever nothing changed so views do not redraw for no reason. */
export function mergeDetail(current: DatabaseDetail, fresh: DatabaseDetail): DatabaseDetail {
  const known = new Map(current.views.map((v) => [v.id, v]));
  const merged = fresh.views.map((v) => {
    const old = known.get(v.id);
    return old && same(old, v) ? old : v;
  });
  const views = merged.length === current.views.length && merged.every((v, i) => v === current.views[i]) ? current.views : merged;
  const properties = same(current.properties, fresh.properties) ? current.properties : fresh.properties;
  const page = same(current.page, fresh.page) ? current.page : fresh.page;
  if (views === current.views && properties === current.properties && page === current.page && current.hidden === fresh.hidden) return current;
  return { ...fresh, views, properties, page };
}
