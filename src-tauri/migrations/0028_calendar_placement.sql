-- A calendar made inside a page stays out of the sidebar only while a live page's calendar block shows it.
-- Column added in database::migrate only when missing:
--   calendar_collection.in_sidebar INTEGER NOT NULL DEFAULT 0: 1 when the user asked to keep it listed.
--
-- Calendar blocks now count as page references, so record the ones that already exist.
INSERT OR IGNORE INTO page_reference (source_page_id, source_block_id, target_page_id)
SELECT b.page_id, b.id, lower(json_extract(s.value, '$.pageId'))
FROM block b, json_each(CASE WHEN json_valid(b.data_json) THEN b.data_json ELSE '{}' END, '$.sources') s
WHERE b.type = 'calendar'
  AND length(json_extract(s.value, '$.pageId')) = 36
  AND lower(json_extract(s.value, '$.pageId')) <> b.page_id;

-- Calendars left inside a record, database or dashboard that no block shows cannot be reached from the
-- sidebar. Move them to the top level.
UPDATE page SET parent_page_id = NULL
WHERE id IN (SELECT page_id FROM calendar_collection)
  AND parent_page_id IN (SELECT id FROM page WHERE kind NOT IN ('page', 'canvas'))
  AND id NOT IN (SELECT target_page_id FROM page_reference WHERE source_page_id <> target_page_id);
