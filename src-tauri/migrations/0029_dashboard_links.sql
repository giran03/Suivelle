-- What dashboards point at, read from their saved layouts, so nothing can fall out of step with them.
-- Columns added in database::migrate only when missing:
--   dashboard.in_sidebar INTEGER NOT NULL DEFAULT 1: 0 when the dashboard was made inside a page.
--
-- One row per widget and target page. Callers drop trashed sources, as they do for page_reference.
-- json_extract fails on text that is not JSON, so array members are only opened when they are objects.
CREATE VIEW IF NOT EXISTS dashboard_link (source_page_id, widget_id, target_page_id) AS
WITH widget(source_page_id, data) AS (
    SELECT d.page_id, e.value
    FROM dashboard d,
         json_each(CASE WHEN json_valid(d.layout_json) THEN d.layout_json ELSE '{}' END, '$.widgets') e
    WHERE e.type = 'object'
),
link(source_page_id, widget_id, target_page_id) AS (
    SELECT w.source_page_id, json_extract(w.data, '$.id'), db.page_id
    FROM widget w JOIN db_database db ON db.id = json_extract(w.data, '$.databaseId')
    UNION
    SELECT w.source_page_id, json_extract(w.data, '$.id'), db.page_id
    FROM widget w, json_each(w.data, '$.sources') s
    JOIN db_database db ON db.id = CASE WHEN s.type = 'object' THEN json_extract(s.value, '$.databaseId') END
    UNION
    SELECT source_page_id, json_extract(data, '$.id'), json_extract(data, '$.calendarId') FROM widget
    UNION
    SELECT source_page_id, json_extract(data, '$.id'), json_extract(data, '$.pageId') FROM widget
    UNION
    SELECT w.source_page_id, json_extract(w.data, '$.id'), s.value
    FROM widget w, json_each(w.data, '$.pageIds') s
)
SELECT source_page_id, widget_id, target_page_id FROM link
WHERE typeof(target_page_id) = 'text' AND length(target_page_id) = 36 AND target_page_id <> source_page_id;

-- Every link between two pages, whether a block or a dashboard widget makes it.
CREATE VIEW IF NOT EXISTS page_link (source_page_id, target_page_id) AS
SELECT source_page_id, target_page_id FROM page_reference
UNION ALL
SELECT source_page_id, target_page_id FROM dashboard_link;
