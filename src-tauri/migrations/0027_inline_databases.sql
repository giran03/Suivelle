-- Databases made inside a page (`/database`) stay out of the sidebar while that page shows them.
-- Column added in database::migrate only when missing:
--   db_database.inline INTEGER NOT NULL DEFAULT 0: 1 when the database belongs to its page's content.
--
-- Embedded database blocks now count as page references, so record the ones that already exist.
INSERT OR IGNORE INTO page_reference (source_page_id, source_block_id, target_page_id)
SELECT b.page_id, b.id, lower(json_extract(b.data_json, '$.pageId'))
FROM block b
WHERE b.type = 'database_view' AND json_valid(b.data_json)
  AND length(json_extract(b.data_json, '$.pageId')) = 36;
