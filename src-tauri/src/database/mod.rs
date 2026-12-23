use crate::errors::{AppError, AppResult};
use rusqlite::Connection;
use std::{
    path::Path,
    sync::{Mutex, MutexGuard},
    time::Duration,
};

/// Shared connection handle managed by Tauri.
pub struct Db(pub Mutex<Connection>);

/// Takes the shared connection. If an earlier holder panicked, its unfinished transaction is
/// rolled back and the connection is used again, so one failure does not disable the app until it
/// is restarted.
pub fn lock(db: &Mutex<Connection>) -> MutexGuard<'_, Connection> {
    db.lock().unwrap_or_else(|poisoned| {
        let conn = poisoned.into_inner();
        tracing::error!("a database operation stopped unexpectedly; recovering the connection");
        if !conn.is_autocommit() {
            if let Err(error) = conn.execute_batch("ROLLBACK") {
                tracing::error!(%error, "could not roll back the unfinished transaction");
            }
        }
        db.clear_poison();
        conn
    })
}

/// Prepared statements kept for reuse. The save and search paths alone use a few dozen.
const STATEMENT_CACHE: usize = 128;

/// (version, name, sql). Every schema change needs a new entry here.
const MIGRATIONS: &[(i64, &str, &str)] = &[
    (1, "init", include_str!("../../migrations/0001_init.sql")),
    (
        2,
        "attachments",
        include_str!("../../migrations/0002_attachments.sql"),
    ),
    (
        3,
        "search",
        include_str!("../../migrations/0003_search.sql"),
    ),
    (
        4,
        "databases",
        include_str!("../../migrations/0004_databases.sql"),
    ),
    (
        5,
        "relations",
        include_str!("../../migrations/0005_relations.sql"),
    ),
    (
        6,
        "history",
        include_str!("../../migrations/0006_history.sql"),
    ),
    (
        7,
        "advanced_views",
        include_str!("../../migrations/0007_advanced_views.sql"),
    ),
    (
        8,
        "automation",
        include_str!("../../migrations/0008_automation.sql"),
    ),
    (
        9,
        "performance",
        include_str!("../../migrations/0009_performance.sql"),
    ),
    (
        10,
        "value_lookup",
        include_str!("../../migrations/0010_value_lookup.sql"),
    ),
    (
        11,
        "reminders_tags",
        include_str!("../../migrations/0011_reminders_tags.sql"),
    ),
    (
        12,
        "calendar",
        include_str!("../../migrations/0012_calendar.sql"),
    ),
    (
        13,
        "calendar_collections",
        include_str!("../../migrations/0013_calendar_collections.sql"),
    ),
    (
        14,
        "canvas",
        include_str!("../../migrations/0014_canvas.sql"),
    ),
    (
        15,
        "canvas_boards",
        include_str!("../../migrations/0015_canvas_boards.sql"),
    ),
    (
        16,
        "canvas_boards_repair",
        include_str!("../../migrations/0016_canvas_boards_repair.sql"),
    ),
    (
        17,
        "agents",
        include_str!("../../migrations/0017_agents.sql"),
    ),
    (
        18,
        "agent_clients",
        include_str!("../../migrations/0018_agent_clients.sql"),
    ),
    (
        19,
        "agent_client_extras",
        include_str!("../../migrations/0019_agent_client_extras.sql"),
    ),
    (
        20,
        "proposal_resume",
        include_str!("../../migrations/0020_proposal_resume.sql"),
    ),
    (
        21,
        "agent_token_analytics",
        include_str!("../../migrations/0021_agent_token_analytics.sql"),
    ),
    (
        22,
        "board_order",
        include_str!("../../migrations/0022_board_order.sql"),
    ),
    (
        23,
        "card_review",
        include_str!("../../migrations/0023_card_review.sql"),
    ),
    (
        24,
        "page_lock",
        include_str!("../../migrations/0024_page_lock.sql"),
    ),
    (
        25,
        "canvas_v2",
        include_str!("../../migrations/0025_canvas_v2.sql"),
    ),
    (
        26,
        "canvas_pages",
        include_str!("../../migrations/0026_canvas_pages.sql"),
    ),
    (
        27,
        "inline_databases",
        include_str!("../../migrations/0027_inline_databases.sql"),
    ),
    (
        28,
        "calendar_placement",
        include_str!("../../migrations/0028_calendar_placement.sql"),
    ),
    (
        29,
        "dashboard_links",
        include_str!("../../migrations/0029_dashboard_links.sql"),
    ),
];

/// The schema version a fully migrated database has.
pub fn latest_version() -> i64 {
    MIGRATIONS.last().map_or(0, |m| m.0)
}

pub fn open(path: &Path) -> AppResult<Connection> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let mut conn = Connection::open(path)?;
    configure(&conn)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    quick_check(&conn)?;
    migrate(&mut conn)?;
    Ok(conn)
}

/// Opens the workspace database at start-up. The integrity check, whose cost grows with the
/// database, runs only when the previous session did not close cleanly or a migration is about
/// to run. Restores and backup verification keep using `open`, which always checks.
pub fn open_at_startup(path: &Path, unclean_exit: bool) -> AppResult<Connection> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let mut conn = Connection::open(path)?;
    configure(&conn)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    let current = schema_version(&conn)?;
    let pending = current != latest_version();
    if unclean_exit || pending {
        quick_check(&conn)?;
    }
    if pending && current > 0 {
        snapshot_before_migration(&conn, path, current)?;
    }
    migrate(&mut conn)?;
    // Lets SQLite refresh planner statistics cheaply for this long-lived connection.
    conn.execute_batch("PRAGMA optimize = 0x10002")?;
    Ok(conn)
}

/// Opens the workspace without the ability to change it, for safe mode: when the integrity check
/// or a migration fails, the app still opens so the user can back up, export or restore.
pub fn open_read_only(path: &Path) -> AppResult<Connection> {
    let conn = Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    configure(&conn)?;
    conn.query_row("SELECT COUNT(*) FROM sqlite_master", [], |r| {
        r.get::<_, i64>(0)
    })?;
    Ok(conn)
}

/// The newest migration applied, or 0 for a database that has none yet.
fn schema_version(conn: &Connection) -> AppResult<i64> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations')",
        [],
        |r| r.get(0),
    )?;
    if !exists {
        return Ok(0);
    }
    Ok(conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |r| r.get(0),
    )?)
}

#[cfg(test)]
fn migration_pending(conn: &Connection) -> AppResult<bool> {
    Ok(schema_version(conn)? != latest_version())
}

/// How many pre-migration snapshots are kept beside the automatic backups.
const MIGRATION_SNAPSHOTS: usize = 3;

/// Copies the database before an upgrade changes its schema. If the copy cannot be made, the
/// upgrade does not run and the app opens read-only instead.
fn snapshot_before_migration(conn: &Connection, path: &Path, version: i64) -> AppResult<()> {
    let dir = path
        .parent()
        .unwrap_or(Path::new("."))
        .join("backups")
        .join("pre-migration");
    std::fs::create_dir_all(&dir)?;
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S%3f");
    let file = dir.join(format!("workspace-v{version}-{stamp}.db"));
    conn.execute("VACUUM INTO ?1", [file.to_string_lossy()])?;
    tracing::info!(version, file = %file.display(), "saved a copy before upgrading the database");
    let mut kept: Vec<_> = std::fs::read_dir(&dir)?
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|e| e == "db"))
        .collect();
    kept.sort_by_key(|p| std::fs::metadata(p).and_then(|m| m.modified()).ok());
    let excess = kept.len().saturating_sub(MIGRATION_SNAPSHOTS);
    for old in kept.into_iter().take(excess) {
        let _ = std::fs::remove_file(old);
    }
    Ok(())
}

/// Clean-exit housekeeping: refresh planner statistics and fold the WAL back into the database
/// so the next start has nothing to replay and the -wal file does not linger at its peak size.
pub fn close_cleanly(conn: &Connection) {
    if let Err(error) = conn.execute_batch("PRAGMA optimize; PRAGMA wal_checkpoint(TRUNCATE);") {
        tracing::warn!(%error, "database shutdown maintenance failed");
    }
}

pub fn open_in_memory() -> AppResult<Connection> {
    let mut conn = Connection::open_in_memory()?;
    configure(&conn)?;
    migrate(&mut conn)?;
    Ok(conn)
}

fn configure(conn: &Connection) -> AppResult<()> {
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.busy_timeout(Duration::from_millis(5000))?;
    conn.set_prepared_statement_cache_capacity(STATEMENT_CACHE);
    // Sorted database views build temporary candidate tables; keep them off the disk.
    conn.pragma_update(None, "temp_store", "MEMORY")?;
    Ok(())
}

/// SQLite's quick integrity check: "ok", or a description of what is wrong.
pub fn integrity(conn: &Connection) -> AppResult<String> {
    Ok(conn.query_row("PRAGMA quick_check", [], |r| r.get(0))?)
}

fn quick_check(conn: &Connection) -> AppResult<()> {
    let result: String = conn.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
    if result != "ok" {
        return Err(AppError::Internal(format!(
            "integrity check failed: {result}"
        )));
    }
    Ok(())
}

struct ForeignKeysOff<'a>(&'a Connection);

impl<'a> ForeignKeysOff<'a> {
    fn new(conn: &'a Connection) -> AppResult<Self> {
        conn.pragma_update(None, "foreign_keys", "OFF")?;
        Ok(Self(conn))
    }
}

impl Drop for ForeignKeysOff<'_> {
    fn drop(&mut self) {
        let _ = self.0.pragma_update(None, "foreign_keys", "ON");
    }
}

pub fn migrate(conn: &mut Connection) -> AppResult<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY NOT NULL,
            name TEXT NOT NULL,
            applied_at TEXT NOT NULL
        )",
    )?;
    let current: i64 = conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |r| r.get(0),
    )?;
    if current > latest_version() {
        return Err(AppError::Validation("This database was opened by a newer version of Suivelle. Install that version or restore a compatible backup before opening it.".into()));
    }
    for (version, name, sql) in MIGRATIONS.iter().filter(|m| m.0 > current) {
        let needs_fk_off = matches!(*version, 25 | 26);
        let _fk_guard = if needs_fk_off {
            Some(ForeignKeysOff::new(conn)?)
        } else {
            None
        };
        let tx = conn.unchecked_transaction()?;
        if *version == 25 {
            let has_meta: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_table_info('db_canvas_item') WHERE name = 'meta_json')",
                [],
                |r| r.get(0),
            )?;
            let has_canvas_board: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'canvas_board')",
                [],
                |r| r.get(0),
            )?;
            if !has_meta && has_canvas_board {
                tx.execute_batch(sql)?;
            }
        } else if *version == 26 {
            let has_col: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_table_info('page') WHERE name = 'canvas_settings_json')",
                [],
                |r| r.get(0),
            )?;
            if !has_col {
                tx.execute_batch(
                    "ALTER TABLE page ADD COLUMN canvas_settings_json TEXT NOT NULL DEFAULT '{}';",
                )?;
            }
            let has_canvas_board: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'canvas_board')",
                [],
                |r| r.get(0),
            )?;
            if has_canvas_board {
                let has_settings_json: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM pragma_table_info('canvas_board') WHERE name = 'settings_json')",
                    [],
                    |r| r.get(0),
                )?;
                if has_settings_json {
                    tx.execute_batch(sql)?;
                } else {
                    // A replay from <= v15 on an already-v26 DB recreates an empty pre-v25 canvas_board.
                    tx.execute_batch("DROP TABLE IF EXISTS canvas_board;")?;
                }
            }
        } else {
            tx.execute_batch(sql)?;
        }
        // Data a migration cannot derive in SQL alone.
        if *version == 11 {
            crate::search::index::backfill_tags(&tx)?;
        }
        if *version == 29 {
            crate::search::index::backfill_dashboards(&tx)?;
        }
        if *version == 17 {
            let has: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_table_info('page') WHERE name = 'created_by')",
                [],
                |r| r.get(0),
            )?;
            if !has {
                tx.execute_batch("ALTER TABLE page ADD COLUMN created_by TEXT;")?;
            }
            tx.execute_batch("CREATE INDEX IF NOT EXISTS idx_page_created_by ON page(created_by) WHERE created_by IS NOT NULL;")?;
        }
        let columns: &[(&str, &str, &str)] = match *version {
            27 => &[("db_database", "inline", "INTEGER NOT NULL DEFAULT 0")],
            28 => &[(
                "calendar_collection",
                "in_sidebar",
                "INTEGER NOT NULL DEFAULT 0",
            )],
            29 => &[("dashboard", "in_sidebar", "INTEGER NOT NULL DEFAULT 1")],
            19 => &[
                ("agent_client", "want_instructions", "INTEGER"),
                ("agent_client", "want_commands", "INTEGER"),
                ("agent_client", "instructions_path", "TEXT"),
                (
                    "agent_client",
                    "commands_json",
                    "TEXT NOT NULL DEFAULT '[]'",
                ),
            ],
            20 => &[
                ("proposal", "resume", "INTEGER NOT NULL DEFAULT 0"),
                ("proposal", "waiting_until", "TEXT"),
            ],
            21 => &[
                ("agent_audit", "input_tokens", "INTEGER NOT NULL DEFAULT 0"),
                ("agent_audit", "output_tokens", "INTEGER NOT NULL DEFAULT 0"),
                ("agent_audit", "saved_tokens", "INTEGER NOT NULL DEFAULT 0"),
                ("agent_audit", "jev_calls", "INTEGER NOT NULL DEFAULT 0"),
                (
                    "agent_audit",
                    "jev_cache_hits",
                    "INTEGER NOT NULL DEFAULT 0",
                ),
                ("agent_audit", "jev_errors", "INTEGER NOT NULL DEFAULT 0"),
                ("agent_audit", "jev_tokens", "INTEGER NOT NULL DEFAULT 0"),
                ("agent_audit", "jev_questions", "INTEGER NOT NULL DEFAULT 0"),
                ("agent_audit", "jev_ms", "INTEGER NOT NULL DEFAULT 0"),
                ("agent_audit", "jev_pruned", "INTEGER NOT NULL DEFAULT 0"),
            ],
            24 => &[("page", "locked", "INTEGER NOT NULL DEFAULT 0")],
            _ => &[],
        };
        for (table, column, kind) in columns {
            let has: bool = tx.query_row(
                &format!(
                    "SELECT EXISTS(SELECT 1 FROM pragma_table_info('{table}') WHERE name = ?1)"
                ),
                [column],
                |r| r.get(0),
            )?;
            if !has {
                tx.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {column} {kind};"))?;
            }
        }
        tx.execute(
            "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?1, ?2, ?3)",
            rusqlite::params![version, name, crate::domain::now()],
        )?;
        if needs_fk_off {
            let mut stmt = tx.prepare("PRAGMA foreign_key_check")?;
            let mut rows = stmt.query([])?;
            if let Some(row) = rows.next()? {
                let table: String = row.get(0)?;
                let rowid: i64 = row.get(1)?;
                let parent: String = row.get(2)?;
                return Err(AppError::Internal(format!(
                    "migration {version} failed foreign_key_check: {table} (rowid {rowid}) -> {parent}"
                )));
            }
        }
        tx.commit()?;
        drop(_fk_guard);
        tracing::info!(version, name, "applied migration");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_panic_while_holding_the_database_does_not_disable_it() {
        let db = Mutex::new(open_in_memory().unwrap());
        let failed = std::thread::scope(|s| {
            s.spawn(|| {
                let conn = lock(&db);
                conn.execute_batch("CREATE TABLE t (x); BEGIN; INSERT INTO t VALUES (1);")
                    .unwrap();
                panic!("expected by this test");
            })
            .join()
        });
        assert!(failed.is_err() && db.is_poisoned());
        let left: i64 = lock(&db)
            .query_row("SELECT COUNT(*) FROM t", [], |r| r.get(0))
            .unwrap();
        assert_eq!(left, 0, "the unfinished transaction is rolled back");
        assert!(!db.is_poisoned());
        lock(&db)
            .execute_batch("BEGIN; INSERT INTO t VALUES (2); COMMIT;")
            .unwrap();
    }

    #[test]
    fn refuses_a_newer_schema_without_changing_it() {
        let mut conn = open_in_memory().unwrap();
        conn.execute(
            "INSERT INTO schema_migrations VALUES (?1, 'future', 't')",
            [latest_version() + 1],
        )
        .unwrap();
        assert!(migrate(&mut conn)
            .unwrap_err()
            .to_string()
            .contains("newer version"));
        let current: i64 = conn
            .query_row("SELECT MAX(version) FROM schema_migrations", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(current, latest_version() + 1);
    }

    #[test]
    fn migrations_are_idempotent() {
        let mut conn = open_in_memory().unwrap();
        migrate(&mut conn).unwrap();
        let n: i64 = conn
            .query_row("SELECT COUNT(*) FROM schema_migrations", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, MIGRATIONS.len() as i64);
    }

    #[test]
    fn performance_migration_upgrades_existing_pages_and_indexes_live_queries() {
        let mut conn = open_in_memory().unwrap();
        conn.execute_batch("DROP INDEX idx_page_live_position; DROP INDEX idx_page_live_children;
            DROP INDEX idx_db_value_cover;
            DELETE FROM schema_migrations WHERE version >= 9;
            INSERT INTO workspace (id,name,created_at,updated_at) VALUES ('w','Existing','t','t');
            INSERT INTO page (id,workspace_id,title,position,created_at,updated_at) VALUES ('p','w','Existing page',12,'t','t');").unwrap();
        migrate(&mut conn).unwrap();
        assert_eq!(
            crate::repositories::page::next_position(&conn, "w", None).unwrap(),
            13.0
        );
        let title: String = conn
            .query_row("SELECT title FROM page WHERE id = 'p'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(title, "Existing page");
        for (query, index) in [
            ("EXPLAIN QUERY PLAN SELECT MAX(position) FROM page WHERE workspace_id = 'w' AND parent_page_id IS NULL AND deleted_at IS NULL", "idx_page_live_position"),
            ("EXPLAIN QUERY PLAN SELECT COUNT(*) FROM page WHERE parent_page_id = 'p' AND deleted_at IS NULL AND kind <> 'record'", "idx_page_live_children"),
        ] {
            let plan: String = conn.query_row(query, [], |r| r.get(3)).unwrap();
            assert!(plan.contains(index), "{plan}");
        }
        let plan: String = conn.query_row("EXPLAIN QUERY PLAN SELECT value_json FROM db_value INDEXED BY idx_db_value_cover WHERE record_id = 'r' AND property_id = 'p'", [], |r| r.get(3)).unwrap();
        assert!(plan.contains("COVERING INDEX idx_db_value_cover"), "{plan}");
    }

    #[test]
    fn file_database_persists_and_uses_wal() {
        let dir = std::env::temp_dir().join(format!("tako-test-{}", uuid::Uuid::now_v7()));
        let path = dir.join("workspace.db");
        {
            let conn = open(&path).unwrap();
            let mode: String = conn
                .query_row("PRAGMA journal_mode", [], |r| r.get(0))
                .unwrap();
            assert_eq!(mode, "wal");
            conn.execute(
                "INSERT INTO workspace (id, name, created_at, updated_at) VALUES ('w','n','t','t')",
                [],
            )
            .unwrap();
        }
        let conn = open(&path).unwrap();
        let name: String = conn
            .query_row("SELECT name FROM workspace WHERE id='w'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(name, "n");
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn startup_open_migrates_new_files_and_folds_the_wal_on_clean_close() {
        let dir = std::env::temp_dir().join(format!("tako-test-{}", uuid::Uuid::now_v7()));
        let path = dir.join("workspace.db");
        let conn = open_at_startup(&path, false).unwrap();
        assert!(!migration_pending(&conn).unwrap());
        let temp: i64 = conn
            .query_row("PRAGMA temp_store", [], |r| r.get(0))
            .unwrap();
        assert_eq!(temp, 2, "temporary tables stay in memory");
        conn.execute(
            "INSERT INTO workspace (id, name, created_at, updated_at) VALUES ('w','n','t','t')",
            [],
        )
        .unwrap();
        close_cleanly(&conn);
        let wal = std::fs::metadata(dir.join("workspace.db-wal")).map_or(0, |m| m.len());
        assert_eq!(wal, 0, "a clean close truncates the write-ahead log");
        drop(conn);
        // After an unclean exit the check runs and the data is still there.
        let conn = open_at_startup(&path, true).unwrap();
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM workspace", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn read_only_open_reads_but_refuses_writes() {
        let dir = std::env::temp_dir().join(format!("tako-test-{}", uuid::Uuid::now_v7()));
        let path = dir.join("workspace.db");
        let conn = open(&path).unwrap();
        conn.execute(
            "INSERT INTO workspace (id, name, created_at, updated_at) VALUES ('w','n','t','t')",
            [],
        )
        .unwrap();
        drop(conn);
        let ro = open_read_only(&path).unwrap();
        let name: String = ro
            .query_row("SELECT name FROM workspace", [], |r| r.get(0))
            .unwrap();
        assert_eq!(name, "n");
        assert!(ro.execute("DELETE FROM workspace", []).is_err());
        drop(ro);
        assert!(open_read_only(&dir.join("missing.db")).is_err());
        let _ = std::fs::remove_dir_all(dir);
    }
    #[test]
    fn upgrades_snapshot_the_database_first_and_keep_the_latest_three() {
        let dir = std::env::temp_dir().join(format!("tako-test-{}", uuid::Uuid::now_v7()));
        let path = dir.join("workspace.db");
        let conn = open(&path).unwrap();
        conn.execute(
            "INSERT INTO workspace (id, name, created_at, updated_at) VALUES ('w','kept','t','t')",
            [],
        )
        .unwrap();
        for _ in 0..5 {
            snapshot_before_migration(&conn, &path, 9).unwrap();
            std::thread::sleep(Duration::from_millis(5));
        }
        let snapshots: Vec<_> = std::fs::read_dir(dir.join("backups/pre-migration"))
            .unwrap()
            .map(|e| e.unwrap().path())
            .collect();
        assert_eq!(snapshots.len(), MIGRATION_SNAPSHOTS);
        let copy = Connection::open(&snapshots[0]).unwrap();
        let name: String = copy
            .query_row("SELECT name FROM workspace", [], |r| r.get(0))
            .unwrap();
        assert_eq!(name, "kept");
        drop((conn, copy));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn page_lock_migration_defaults_existing_rows_to_false() {
        let mut conn = open_in_memory().unwrap();
        conn.execute_batch(
            "INSERT INTO workspace (id, name, created_at, updated_at) VALUES ('w', 'W', 't', 't');
             INSERT INTO page (id, workspace_id, title, position, created_at, updated_at) VALUES ('p', 'w', 'Old', 0, 't', 't');
             ALTER TABLE page DROP COLUMN locked;
             DELETE FROM schema_migrations WHERE version >= 24;",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let page = crate::repositories::page::get(&conn, "p").unwrap().unwrap();
        assert!(!page.locked);
    }

    #[test]
    fn canvas_v2_and_pages_migration_preserves_seeded_v24_data_and_checks_fks() {
        let mut conn = Connection::open_in_memory().unwrap();
        configure(&conn).unwrap();
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY NOT NULL,
                name TEXT NOT NULL,
                applied_at TEXT NOT NULL
            )",
        )
        .unwrap();
        for (version, name, sql) in MIGRATIONS.iter().filter(|m| m.0 <= 24) {
            let tx = conn.transaction().unwrap();
            tx.execute_batch(sql).unwrap();
            if *version == 17 {
                let has: bool = tx
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('page') WHERE name = 'created_by')",
                        [],
                        |r| r.get(0),
                    )
                    .unwrap();
                if !has {
                    tx.execute_batch("ALTER TABLE page ADD COLUMN created_by TEXT;")
                        .unwrap();
                }
            } else if *version == 24 {
                let has: bool = tx
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('page') WHERE name = 'locked')",
                        [],
                        |r| r.get(0),
                    )
                    .unwrap();
                if !has {
                    tx.execute_batch(
                        "ALTER TABLE page ADD COLUMN locked INTEGER NOT NULL DEFAULT 0;",
                    )
                    .unwrap();
                }
            }
            tx.execute(
                "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?1, ?2, 't')",
                rusqlite::params![version, name],
            )
            .unwrap();
            tx.commit().unwrap();
        }
        assert_eq!(schema_version(&conn).unwrap(), 24);

        conn.execute_batch(
            "INSERT INTO workspace (id, name, created_at, updated_at) VALUES ('w1', 'Work', 't', 't');
             INSERT INTO page (id, workspace_id, title, position, created_at, updated_at, kind)
                 VALUES ('p1', 'w1', 'Note', 0, 't', 't', 'page');
             INSERT INTO page (id, workspace_id, title, position, created_at, updated_at, kind)
                 VALUES ('dbp1', 'w1', 'DB', 1, 't', 't', 'database');
             INSERT INTO page (id, workspace_id, parent_page_id, title, position, created_at, updated_at, kind)
                 VALUES ('recp1', 'w1', 'dbp1', 'Rec', 0, 't', 't', 'record');
             INSERT INTO db_database (id, workspace_id, page_id, created_at, updated_at) VALUES ('db1', 'w1', 'dbp1', 't', 't');
             INSERT INTO db_view (id, database_id, name, type, position, created_at, updated_at)
                 VALUES ('v1', 'db1', 'Canvas', 'canvas', 0, 't', 't');
             INSERT INTO db_record (id, database_id, page_id, unique_id, created_at)
                 VALUES ('r1', 'db1', 'recp1', 1, 't');
             INSERT INTO canvas_board (id, workspace_id, name, created_at, updated_at)
                 VALUES ('b1', 'w1', 'Board One', 't', 't');
             INSERT INTO canvas_board_item (id, board_id, kind, page_id, text, x, y, w, h, z)
                 VALUES ('bi1', 'b1', 'page', 'p1', '', 10, 20, 200, 100, 1),
                        ('bi2', 'b1', 'note', NULL, 'hello', 300, 20, 200, 100, 2);
             INSERT INTO canvas_board_edge (id, board_id, from_item, to_item, label)
                 VALUES ('be1', 'b1', 'bi1', 'bi2', 'rel');
             INSERT INTO db_canvas_item (id, view_id, kind, record_id, text, x, y, w, h, z)
                 VALUES ('di1', 'v1', 'record', 'r1', '', 10, 20, 200, 100, 1),
                        ('di2', 'v1', 'note', NULL, 'db note', 300, 20, 200, 100, 2);
             INSERT INTO db_canvas_edge (id, view_id, from_item, to_item, label)
                 VALUES ('de1', 'v1', 'di1', 'di2', 'link');",
        )
        .unwrap();

        migrate(&mut conn).unwrap();
        assert_eq!(schema_version(&conn).unwrap(), latest_version());

        let fk_on: i64 = conn
            .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
            .unwrap();
        assert_eq!(fk_on, 1);

        let mut fk_stmt = conn.prepare("PRAGMA foreign_key_check").unwrap();
        let fk_rows = fk_stmt.query_map([], |_| Ok(())).unwrap().count();
        assert_eq!(fk_rows, 0);

        let board_table_exists: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'canvas_board')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(!board_table_exists);

        let (kind, title): (String, String) = conn
            .query_row("SELECT kind, title FROM page WHERE id = 'b1'", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(kind, "canvas");
        assert_eq!(title, "Board One");

        let bi_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM canvas_board_item WHERE board_id = 'b1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let be_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM canvas_board_edge WHERE board_id = 'b1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let di_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM db_canvas_item WHERE view_id = 'v1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let de_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM db_canvas_edge WHERE view_id = 'v1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!((bi_count, be_count, di_count, de_count), (2, 1, 2, 1));
    }
}
