import { expect, test } from 'vitest';
import { handle } from './backend';

const call = (cmd: string, args: unknown = {}, options?: { headers?: Record<string, string> }): Promise<any> =>
  handle(cmd, args, options);

test('sample calendar events reference real pages and respect the requested range and source', async () => {
  const args = { workspaceId: 'ws_orbit', from: '2000-01-01', to: '2100-01-01', calendarIds: ['pg_calendar'] };
  const result = await call('calendar_snapshot', args);
  expect(result.collections.map((p: any) => p.id)).toContain('pg_calendar');
  expect(result.occurrences).toHaveLength(5);
  for (const event of result.events) expect((await call('page_get', { id: event.pageId })).title).toBe(event.title);
  expect((await call('calendar_snapshot', { ...args, to: '2000-01-02' })).occurrences).toHaveLength(0);
  expect((await call('calendar_snapshot', { ...args, calendarIds: ['missing'] })).events).toHaveLength(0);
});

async function snapshot() {
  const workspace = await call('workspace_get');
  const pages = await call('page_list_children', { parentPageId: null });
  const database = await call('database_get', { pageId: 'pg_sprint' });
  const records = await call('query_records', { input: { databaseId: 'db_sprint', viewId: 'v_table', limit: 100 } });
  const blocks = await call('block_list', { pageId: 'pg_home' });
  const dashboard = await call('dashboard_get', { pageId: 'pg_pulse' });
  return { workspace, pages, database, records, blocks, dashboard };
}

test('desktop-only commands and all file uploads are rejected without crashing the sandbox', async () => {
  for (const cmd of [
    'backup_create', 'backup_restore', 'backup_mirror_choose', 'backup_mirror_clear',
    'import_pick', 'export_write', 'attachment_import', 'attachment_import_bytes',
    'attachment_import_url', 'workspace_create_with_image', 'maintenance_sweep',
    'agent_create', 'client_connect', 'workspace_delete',
  ]) {
    await expect(call(cmd, { input: {} })).rejects.toMatchObject({ code: 'sandbox_unsupported' });
  }
});

test('read results are cloned so direct caller mutation cannot corrupt the store', async () => {
  const before = await snapshot();
  const copy = await snapshot();
  copy.pages[0].title = 'Mutated externally';
  copy.blocks[0].dataJson = '{}';
  copy.records.rows[0].values.p_status = 'changed';
  copy.database.properties[0].name = 'Changed';
  copy.dashboard.layout.widgets.length = 0;
  expect(await snapshot()).toEqual(before);
});

test('sandbox allows in-memory page, canvas, and record mutations and returns arrays for mentions', async () => {
  expect(await call('page_unlinked_mentions', { pageId: 'pg_calendar' })).toEqual([]);
  const created = await call('page_create', { input: { workspaceId: 'ws_orbit', title: 'Scratchpad' } });
  expect(created.title).toBe('Scratchpad');
  const updated = await call('page_update', { input: { id: created.id, title: 'Updated scratchpad', locked: true } });
  expect(updated.title).toBe('Updated scratchpad');
  expect(updated.locked).toBe(true);
  const dup = await call('page_duplicate', { input: { id: created.id } });
  expect(dup.page.title).toBe('Updated scratchpad (copy)');

  const board = await call('canvas_board_create', { workspaceId: 'ws_orbit', name: 'Test board' });
  await call('canvas_board_apply', {
    id: board.id,
    ops: [{ op: 'upsert_item', item: { id: 'note_1', kind: 'note', recordId: null, text: 'Hello sandbox', attachmentHash: null, x: 10, y: 20, w: 200, h: 100, z: 1, color: 'yellow' } }],
  });
  const loaded = await call('canvas_board_load', { id: board.id });
  expect(loaded.items).toHaveLength(1);
  expect(loaded.items[0].text).toBe('Hello sandbox');
});
