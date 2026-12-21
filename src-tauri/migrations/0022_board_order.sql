CREATE TABLE IF NOT EXISTS db_board_order (
    view_id   TEXT NOT NULL REFERENCES db_view(id) ON DELETE CASCADE,
    record_id TEXT NOT NULL REFERENCES db_record(id) ON DELETE CASCADE,
    position  REAL NOT NULL,
    PRIMARY KEY (view_id, record_id)
);

CREATE INDEX IF NOT EXISTS idx_db_board_order_view
    ON db_board_order(view_id, position, record_id);
