-- Canvas v2: rich item kinds (question, asset, sketch, paper, frame, link, ink),
-- metadata/containment/locking/soft-archive/authorship, edge styling, board settings,
-- and interactive canvas review threads + review state.
-- Written idempotently so migration-replay tests (which clear schema_migrations >= N) succeed cleanly.

PRAGMA foreign_keys = OFF;

-- 1. Rebuild db_canvas_item with expanded kind CHECK and v2 columns.
CREATE TABLE db_canvas_item_new (
    id              TEXT PRIMARY KEY NOT NULL,
    view_id         TEXT NOT NULL REFERENCES db_view(id) ON DELETE CASCADE,
    kind            TEXT NOT NULL CHECK (kind IN ('record', 'note', 'question', 'image', 'asset', 'sketch', 'paper', 'frame', 'link', 'ink')),
    record_id       TEXT REFERENCES db_record(id) ON DELETE CASCADE,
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

INSERT INTO db_canvas_item_new (id, view_id, kind, record_id, text, attachment_hash, x, y, w, h, z, color)
SELECT id, view_id, kind, record_id, text, attachment_hash, x, y, w, h, z, color
FROM db_canvas_item;

DROP TABLE db_canvas_item;
ALTER TABLE db_canvas_item_new RENAME TO db_canvas_item;

CREATE INDEX IF NOT EXISTS idx_db_canvas_item_view ON db_canvas_item(view_id);
CREATE INDEX IF NOT EXISTS idx_db_canvas_item_view_updated
    ON db_canvas_item(view_id, updated_at) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_db_canvas_item_record
    ON db_canvas_item(view_id, record_id) WHERE record_id IS NOT NULL;

-- 2. Rebuild canvas_board_item with expanded kind CHECK and v2 columns.
CREATE TABLE canvas_board_item_new (
    id              TEXT PRIMARY KEY NOT NULL,
    board_id        TEXT NOT NULL REFERENCES canvas_board(id) ON DELETE CASCADE,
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

INSERT INTO canvas_board_item_new (id, board_id, kind, page_id, text, attachment_hash, x, y, w, h, z, color)
SELECT id, board_id, kind, page_id, text, attachment_hash, x, y, w, h, z, color
FROM canvas_board_item;

DROP TABLE canvas_board_item;
ALTER TABLE canvas_board_item_new RENAME TO canvas_board_item;

CREATE INDEX IF NOT EXISTS idx_canvas_board_item_board ON canvas_board_item(board_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_canvas_board_item_page
    ON canvas_board_item(board_id, page_id) WHERE page_id IS NOT NULL;

-- 3. Rebuild db_canvas_edge, canvas_board_edge, and canvas_board idempotently with style_json / settings_json.
CREATE TABLE db_canvas_edge_new (
    id         TEXT PRIMARY KEY NOT NULL,
    view_id    TEXT NOT NULL REFERENCES db_view(id) ON DELETE CASCADE,
    from_item  TEXT NOT NULL REFERENCES db_canvas_item(id) ON DELETE CASCADE,
    to_item    TEXT NOT NULL REFERENCES db_canvas_item(id) ON DELETE CASCADE,
    label      TEXT NOT NULL DEFAULT '',
    style_json TEXT NOT NULL DEFAULT '{}'
);

INSERT INTO db_canvas_edge_new (id, view_id, from_item, to_item, label)
SELECT id, view_id, from_item, to_item, label FROM db_canvas_edge;

DROP TABLE db_canvas_edge;
ALTER TABLE db_canvas_edge_new RENAME TO db_canvas_edge;
CREATE INDEX IF NOT EXISTS idx_db_canvas_edge_view ON db_canvas_edge(view_id);

CREATE TABLE canvas_board_edge_new (
    id         TEXT PRIMARY KEY NOT NULL,
    board_id   TEXT NOT NULL REFERENCES canvas_board(id) ON DELETE CASCADE,
    from_item  TEXT NOT NULL REFERENCES canvas_board_item(id) ON DELETE CASCADE,
    to_item    TEXT NOT NULL REFERENCES canvas_board_item(id) ON DELETE CASCADE,
    label      TEXT NOT NULL DEFAULT '',
    style_json TEXT NOT NULL DEFAULT '{}'
);

INSERT INTO canvas_board_edge_new (id, board_id, from_item, to_item, label)
SELECT id, board_id, from_item, to_item, label FROM canvas_board_edge;

DROP TABLE canvas_board_edge;
ALTER TABLE canvas_board_edge_new RENAME TO canvas_board_edge;
CREATE INDEX IF NOT EXISTS idx_canvas_board_edge_board ON canvas_board_edge(board_id);

CREATE TABLE canvas_board_new (
    id            TEXT PRIMARY KEY NOT NULL,
    workspace_id  TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    settings_json TEXT NOT NULL DEFAULT '{}',
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);

INSERT INTO canvas_board_new (id, workspace_id, name, created_at, updated_at)
SELECT id, workspace_id, name, created_at, updated_at FROM canvas_board;

DROP TABLE canvas_board;
ALTER TABLE canvas_board_new RENAME TO canvas_board;
CREATE INDEX IF NOT EXISTS idx_canvas_board_workspace ON canvas_board(workspace_id);

PRAGMA foreign_keys = ON;

-- 4. Canvas review threads (board-level, item-level, and spatial pin comments).
CREATE TABLE IF NOT EXISTS canvas_thread_item (
    id                     TEXT PRIMARY KEY NOT NULL,
    scope_kind             TEXT NOT NULL CHECK (scope_kind IN ('board', 'view')),
    scope_id               TEXT NOT NULL,
    item_id                TEXT,
    parent_id              TEXT REFERENCES canvas_thread_item(id) ON DELETE CASCADE,
    anchor_x               REAL,
    anchor_y               REAL,
    kind                   TEXT NOT NULL,
    author_kind            TEXT NOT NULL,
    author_id              TEXT,
    author_name            TEXT NOT NULL DEFAULT '',
    body                   TEXT NOT NULL DEFAULT '',
    options_json           TEXT,
    answer                 TEXT,
    attachment_hashes_json TEXT NOT NULL DEFAULT '[]',
    status                 TEXT NOT NULL DEFAULT 'open',
    changeset_id           TEXT,
    created_at             TEXT NOT NULL,
    updated_at             TEXT NOT NULL,
    resolved_at            TEXT
);

CREATE INDEX IF NOT EXISTS idx_canvas_thread_scope ON canvas_thread_item(scope_kind, scope_id, created_at);
CREATE INDEX IF NOT EXISTS idx_canvas_thread_scope_updated ON canvas_thread_item(scope_kind, scope_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_canvas_thread_item ON canvas_thread_item(scope_kind, scope_id, item_id, status);

-- 5. Canvas review state (board-level uses item_id = '').
CREATE TABLE IF NOT EXISTS canvas_review_state (
    scope_kind            TEXT NOT NULL CHECK (scope_kind IN ('board', 'view')),
    scope_id              TEXT NOT NULL,
    item_id               TEXT NOT NULL DEFAULT '',
    status                TEXT NOT NULL DEFAULT 'none',
    summary               TEXT NOT NULL DEFAULT '',
    decision_note         TEXT,
    requested_by_agent_id TEXT,
    decided_at            TEXT,
    updated_at            TEXT NOT NULL,
    resume                INTEGER NOT NULL DEFAULT 0,
    waiting_until         TEXT,
    PRIMARY KEY (scope_kind, scope_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_canvas_review_waiting
    ON canvas_review_state(waiting_until) WHERE waiting_until IS NOT NULL;
