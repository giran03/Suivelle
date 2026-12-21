-- Merge standalone canvas boards into first-class pages (kind = 'canvas').

INSERT OR IGNORE INTO page (
    id, workspace_id, parent_page_id, title, icon, cover,
    position, favorite, archived, deleted_at, revision, created_at, updated_at, kind, canvas_settings_json
)
SELECT
    b.id,
    b.workspace_id,
    NULL,
    b.name,
    NULL,
    NULL,
    COALESCE((SELECT MAX(p.position) FROM page p WHERE p.workspace_id = b.workspace_id AND p.parent_page_id IS NULL), 0) + b.rowid,
    0,
    0,
    NULL,
    1,
    b.created_at,
    b.updated_at,
    'canvas',
    COALESCE(b.settings_json, '{}')
FROM canvas_board b;

CREATE TABLE canvas_board_item_new (
    id              TEXT PRIMARY KEY NOT NULL,
    board_id        TEXT NOT NULL REFERENCES page(id) ON DELETE CASCADE,
    kind            TEXT NOT NULL CHECK (kind IN ('page', 'note', 'question', 'image', 'asset', 'sketch', 'paper', 'frame', 'link', 'ink')),
    page_id         TEXT REFERENCES page(id) ON DELETE CASCADE,
    text            TEXT NOT NULL DEFAULT '',
    attachment_hash TEXT,
    x               REAL NOT NULL,
    y               REAL NOT NULL,
    w               REAL NOT NULL,
    h               REAL NOT NULL,
    z               INTEGER NOT NULL DEFAULT 0,
    color           TEXT,
    meta_json       TEXT NOT NULL DEFAULT '{}',
    parent_id       TEXT,
    locked          INTEGER NOT NULL DEFAULT 0,
    archived_at     TEXT,
    author_kind     TEXT NOT NULL DEFAULT 'user',
    author_id       TEXT,
    author_name     TEXT NOT NULL DEFAULT '',
    created_at      TEXT,
    updated_at      TEXT
);

INSERT INTO canvas_board_item_new (
    id, board_id, kind, page_id, text, attachment_hash, x, y, w, h, z, color,
    meta_json, parent_id, locked, archived_at, author_kind, author_id, author_name, created_at, updated_at
)
SELECT
    id, board_id, kind, page_id, text, attachment_hash, x, y, w, h, z, color,
    meta_json, parent_id, locked, archived_at, author_kind, author_id, author_name, created_at, updated_at
FROM canvas_board_item;

DROP TABLE canvas_board_item;
ALTER TABLE canvas_board_item_new RENAME TO canvas_board_item;

CREATE INDEX IF NOT EXISTS idx_canvas_board_item_board ON canvas_board_item(board_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_canvas_board_item_page
    ON canvas_board_item(board_id, page_id) WHERE page_id IS NOT NULL;

CREATE TABLE canvas_board_edge_new (
    id         TEXT PRIMARY KEY NOT NULL,
    board_id   TEXT NOT NULL REFERENCES page(id) ON DELETE CASCADE,
    from_item  TEXT NOT NULL REFERENCES canvas_board_item(id) ON DELETE CASCADE,
    to_item    TEXT NOT NULL REFERENCES canvas_board_item(id) ON DELETE CASCADE,
    label      TEXT NOT NULL DEFAULT '',
    style_json TEXT NOT NULL DEFAULT '{}'
);

INSERT INTO canvas_board_edge_new (id, board_id, from_item, to_item, label, style_json)
SELECT id, board_id, from_item, to_item, label, style_json FROM canvas_board_edge;

DROP TABLE canvas_board_edge;
ALTER TABLE canvas_board_edge_new RENAME TO canvas_board_edge;
CREATE INDEX IF NOT EXISTS idx_canvas_board_edge_board ON canvas_board_edge(board_id);

DROP TABLE IF EXISTS canvas_board;

CREATE INDEX IF NOT EXISTS idx_canvas_board_item_board_updated
    ON canvas_board_item(board_id, updated_at) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_card_thread_page_updated
    ON card_thread_item(page_id, updated_at);
