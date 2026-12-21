-- Per-page read-only lock. Column added in database::migrate only when missing:
--   locked INTEGER NOT NULL DEFAULT 0: 1 when the page is locked against editing.
SELECT 1;
