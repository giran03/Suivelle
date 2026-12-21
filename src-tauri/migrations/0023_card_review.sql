CREATE TABLE IF NOT EXISTS card_thread_item (
    id                     TEXT PRIMARY KEY NOT NULL,
    page_id                TEXT NOT NULL REFERENCES page(id) ON DELETE CASCADE,
    parent_id              TEXT REFERENCES card_thread_item(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_card_thread_page ON card_thread_item(page_id, created_at);
CREATE INDEX IF NOT EXISTS idx_card_thread_status ON card_thread_item(page_id, kind, status);

CREATE TABLE IF NOT EXISTS card_review_state (
    page_id                TEXT PRIMARY KEY NOT NULL REFERENCES page(id) ON DELETE CASCADE,
    status                 TEXT NOT NULL DEFAULT 'none',
    summary                TEXT NOT NULL DEFAULT '',
    decision_note          TEXT,
    requested_by_agent_id  TEXT,
    decided_at             TEXT,
    updated_at             TEXT NOT NULL,
    resume                 INTEGER NOT NULL DEFAULT 0,
    waiting_until          TEXT
);

CREATE INDEX IF NOT EXISTS idx_card_review_waiting ON card_review_state(waiting_until) WHERE waiting_until IS NOT NULL;
