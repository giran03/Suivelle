//! Ephemeral, in-memory per-session capability grants for sharing a single Canvas board,
//! Canvas view, or Page with a connected MCP agent — even across workspaces the agent cannot
//! permanently access.
//!
//! Security invariants:
//! - Grants live only in process memory and are never persisted to SQLite or `agent.workspace_ids`.
//! - The opaque link `suivelle://session/svs_<base64url>` contains no workspace or page IDs.
//! - Only the SHA-256 hash of the secret token is stored.
//! - Tokens are single-claim: once redeemed by a live MCP connection, no other connection or agent
//!   can claim the same link.
//! - Disconnecting the TCP session automatically revokes all grants bound to that connection.

use super::Agent;
use crate::errors::{AppError, AppResult};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const LINK_PREFIX: &str = "suivelle://session/";
pub const TOKEN_PREFIX: &str = "svs_";
pub const DEFAULT_UNCLAIMED_TTL_SECS: u64 = 10 * 60;
pub const DEFAULT_IDLE_TTL_SECS: u64 = 2 * 60 * 60;
pub const DEFAULT_HARD_TTL_SECS: u64 = 4 * 60 * 60;
const MIN_TTL_SECS: u64 = 60;
const MAX_TTL_SECS: u64 = 24 * 60 * 60;
const MAX_ACTIVE_GRANTS: usize = 256;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GrantTarget {
    CanvasBoard {
        board_id: String,
        workspace_id: String,
        include_embedded_pages: bool,
    },
    CanvasView {
        view_id: String,
        workspace_id: String,
    },
    Page {
        page_id: String,
        workspace_id: String,
    },
}

impl GrantTarget {
    pub fn kind(&self) -> &'static str {
        match self {
            GrantTarget::CanvasBoard { .. } => "board",
            GrantTarget::CanvasView { .. } => "view",
            GrantTarget::Page { .. } => "page",
        }
    }

    pub fn id(&self) -> &str {
        match self {
            GrantTarget::CanvasBoard { board_id, .. } => board_id,
            GrantTarget::CanvasView { view_id, .. } => view_id,
            GrantTarget::Page { page_id, .. } => page_id,
        }
    }

    pub fn workspace_id(&self) -> &str {
        match self {
            GrantTarget::CanvasBoard { workspace_id, .. }
            | GrantTarget::CanvasView { workspace_id, .. }
            | GrantTarget::Page { workspace_id, .. } => workspace_id,
        }
    }

    pub fn include_embedded_pages(&self) -> bool {
        match self {
            GrantTarget::CanvasBoard {
                include_embedded_pages,
                ..
            } => *include_embedded_pages,
            _ => false,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GrantAccess {
    CollaborateDirect,
    CollaboratePropose,
    ReadOnly,
}

impl GrantAccess {
    pub fn allows_write(self) -> bool {
        !matches!(self, GrantAccess::ReadOnly)
    }

    pub fn rank(self) -> u8 {
        match self {
            GrantAccess::CollaborateDirect => 3,
            GrantAccess::CollaboratePropose => 2,
            GrantAccess::ReadOnly => 1,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            GrantAccess::CollaborateDirect => "collaborate_direct",
            GrantAccess::CollaboratePropose => "collaborate_propose",
            GrantAccess::ReadOnly => "read_only",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClaimedSession {
    pub agent_id: String,
    pub agent_name: String,
    pub connection_id: String,
}

#[derive(Debug, Clone)]
pub struct SessionGrant {
    pub id: String,
    pub token_hash: [u8; 32],
    pub target: GrantTarget,
    pub access: GrantAccess,
    pub label: String,
    pub created_at: Instant,
    pub created_at_ms: i64,
    pub claimed_at: Option<Instant>,
    pub last_used_at: Option<Instant>,
    pub expires_at: Instant,
    pub expires_at_ms: i64,
    pub hard_ttl: Duration,
    pub idle_timeout: Duration,
    pub no_hard_ttl: bool,
    pub no_idle_ttl: bool,
    pub never_expires: bool,
    pub claimed_by: Option<ClaimedSession>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionGrantView {
    pub id: String,
    pub target_kind: String,
    pub target_id: String,
    pub workspace_id: String,
    pub label: String,
    pub include_embedded_pages: bool,
    pub access: GrantAccess,
    pub claimed: bool,
    pub agent_id: Option<String>,
    pub agent_name: Option<String>,
    pub created_at_ms: i64,
    pub expires_at_ms: i64,
    pub idle_timeout_secs: u64,
    pub remaining_secs: u64,
    pub never_expires: bool,
}

impl SessionGrant {
    fn is_expired(&self, now: Instant) -> bool {
        if !self.no_hard_ttl && now >= self.expires_at {
            return true;
        }
        if !self.no_idle_ttl {
            if let Some(last) = self.last_used_at {
                if now.saturating_duration_since(last) >= self.idle_timeout {
                    return true;
                }
            }
        }
        false
    }

    fn remaining_secs(&self, now: Instant) -> u64 {
        if self.no_hard_ttl && self.no_idle_ttl {
            return 0;
        }
        let hard_left = if self.no_hard_ttl {
            None
        } else {
            Some(self.expires_at.saturating_duration_since(now))
        };
        let idle_left = if self.no_idle_ttl {
            None
        } else {
            self.last_used_at.map(|l| {
                self.idle_timeout
                    .saturating_sub(now.saturating_duration_since(l))
            })
        };
        match (hard_left, idle_left) {
            (Some(h), Some(i)) => h.min(i).as_secs(),
            (Some(h), None) => h.as_secs(),
            (None, Some(i)) => i.as_secs(),
            (None, None) => 0,
        }
    }

    fn to_view(&self, now: Instant) -> SessionGrantView {
        SessionGrantView {
            id: self.id.clone(),
            target_kind: self.target.kind().to_string(),
            target_id: self.target.id().to_string(),
            workspace_id: self.target.workspace_id().to_string(),
            label: self.label.clone(),
            include_embedded_pages: self.target.include_embedded_pages(),
            access: self.access,
            claimed: self.claimed_by.is_some(),
            agent_id: self.claimed_by.as_ref().map(|c| c.agent_id.clone()),
            agent_name: self.claimed_by.as_ref().map(|c| c.agent_name.clone()),
            created_at_ms: self.created_at_ms,
            expires_at_ms: self.expires_at_ms,
            idle_timeout_secs: self.idle_timeout.as_secs(),
            remaining_secs: self.remaining_secs(now),
            never_expires: self.never_expires,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct SessionCtx<'a> {
    pub connection_id: &'a str,
}

impl<'a> SessionCtx<'a> {
    pub const fn none() -> SessionCtx<'static> {
        SessionCtx { connection_id: "" }
    }

    pub const fn new(connection_id: &'a str) -> Self {
        Self { connection_id }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AuthSource {
    Permanent,
    Session(GrantAccess),
}

impl AuthSource {
    pub fn is_session_direct(self) -> bool {
        matches!(self, AuthSource::Session(GrantAccess::CollaborateDirect))
    }
}

#[derive(Default)]
struct SessionGrantStore {
    by_id: HashMap<String, SessionGrant>,
    by_hash: HashMap<[u8; 32], String>,
}

impl SessionGrantStore {
    fn prune(&mut self, now: Instant) {
        let expired: Vec<String> = self
            .by_id
            .iter()
            .filter(|(_, g)| g.is_expired(now))
            .map(|(id, _)| id.clone())
            .collect();
        for id in expired {
            if let Some(g) = self.by_id.remove(&id) {
                self.by_hash.remove(&g.token_hash);
            }
        }
    }
}

fn store() -> &'static Mutex<SessionGrantStore> {
    static STORE: OnceLock<Mutex<SessionGrantStore>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(SessionGrantStore::default()))
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn hash_token(token: &str) -> [u8; 32] {
    let digest = Sha256::digest(token.as_bytes());
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

const B64URL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

fn base64url_encode(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = chunk.get(1).copied().unwrap_or(0) as usize;
        let b2 = chunk.get(2).copied().unwrap_or(0) as usize;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(B64URL[(n >> 18) & 63] as char);
        out.push(B64URL[(n >> 12) & 63] as char);
        if chunk.len() > 1 {
            out.push(B64URL[(n >> 6) & 63] as char);
        }
        if chunk.len() > 2 {
            out.push(B64URL[n & 63] as char);
        }
    }
    out
}

fn generate_token() -> String {
    let mut bytes = [0u8; 32];
    bytes[..16].copy_from_slice(uuid::Uuid::new_v4().as_bytes());
    bytes[16..].copy_from_slice(uuid::Uuid::new_v4().as_bytes());
    format!("{TOKEN_PREFIX}{}", base64url_encode(&bytes))
}

/// Extracts the raw `svs_...` token from a `suivelle://session/svs_...` link or bare token.
pub fn parse_session_token(input: &str) -> Option<String> {
    let trimmed = input.trim();
    let token = trimmed.strip_prefix(LINK_PREFIX).unwrap_or(trimmed);
    if !token.starts_with(TOKEN_PREFIX) {
        return None;
    }
    if token.len() < 16 || token.len() > 128 {
        return None;
    }
    if !token
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return None;
    }
    Some(token.to_string())
}

/// Creates a new in-memory single-claim session grant and returns `(view, full_link)`.
/// The raw link is never stored and cannot be recovered later from the store.
pub fn create_grant(
    target: GrantTarget,
    access: GrantAccess,
    label: impl Into<String>,
    ttl_secs: Option<u64>,
    idle_secs: Option<u64>,
) -> (SessionGrantView, String) {
    let no_hard_ttl = ttl_secs == Some(0);
    let no_idle_ttl = idle_secs == Some(0);
    let never_expires = no_hard_ttl && no_idle_ttl;
    let hard_secs = if no_hard_ttl {
        0
    } else {
        ttl_secs
            .unwrap_or(DEFAULT_HARD_TTL_SECS)
            .clamp(MIN_TTL_SECS, MAX_TTL_SECS)
    };
    let idle_secs = if no_idle_ttl {
        0
    } else {
        idle_secs
            .unwrap_or(DEFAULT_IDLE_TTL_SECS)
            .clamp(MIN_TTL_SECS, MAX_TTL_SECS)
    };
    let unclaimed_secs = if no_hard_ttl {
        0
    } else {
        DEFAULT_UNCLAIMED_TTL_SECS.min(hard_secs)
    };

    let token = generate_token();
    let token_hash = hash_token(&token);
    let link = format!("{LINK_PREFIX}{token}");

    let now = Instant::now();
    let created_ms = now_ms();
    let expires_at = now + Duration::from_secs(unclaimed_secs);
    let expires_ms = if no_hard_ttl {
        0
    } else {
        created_ms + (unclaimed_secs as i64) * 1000
    };

    let grant = SessionGrant {
        id: format!("sg_{}", uuid::Uuid::new_v4().simple()),
        token_hash,
        target,
        access,
        label: label.into(),
        created_at: now,
        created_at_ms: created_ms,
        claimed_at: None,
        last_used_at: None,
        expires_at,
        expires_at_ms: expires_ms,
        hard_ttl: Duration::from_secs(hard_secs),
        idle_timeout: Duration::from_secs(idle_secs),
        no_hard_ttl,
        no_idle_ttl,
        never_expires,
        claimed_by: None,
    };

    let view = grant.to_view(now);
    let mut guard = store().lock().unwrap_or_else(|e| e.into_inner());
    guard.prune(now);
    while guard.by_id.len() >= MAX_ACTIVE_GRANTS {
        let Some(oldest_id) = guard
            .by_id
            .iter()
            .min_by_key(|(_, g)| (g.claimed_by.is_some(), g.created_at))
            .map(|(id, _)| id.clone())
        else {
            break;
        };
        if let Some(evicted) = guard.by_id.remove(&oldest_id) {
            guard.by_hash.remove(&evicted.token_hash);
        }
    }
    guard.by_hash.insert(grant.token_hash, grant.id.clone());
    guard.by_id.insert(grant.id.clone(), grant);
    (view, link)
}

/// Claims a single-use session link for the given agent and live MCP connection ID.
pub fn claim_grant(
    token_or_link: &str,
    agent: &Agent,
    connection_id: &str,
) -> AppResult<SessionGrant> {
    if connection_id.is_empty() {
        return Err(AppError::Validation(
            "Session links require a live MCP connection.".into(),
        ));
    }
    let token = parse_session_token(token_or_link).ok_or_else(|| {
        AppError::Validation(
            "That does not look like a valid Suivelle session link (expected suivelle://session/svs_…)."
                .into(),
        )
    })?;
    let hash = hash_token(&token);
    let now = Instant::now();
    let now_epoch = now_ms();

    let mut guard = store().lock().unwrap_or_else(|e| e.into_inner());
    guard.prune(now);
    let grant_id = guard.by_hash.get(&hash).cloned().ok_or_else(|| {
        AppError::Validation(
            "This session link is expired, revoked, or invalid. Ask the user to copy a fresh session link."
                .into(),
        )
    })?;
    let grant = guard
        .by_id
        .get_mut(&grant_id)
        .ok_or_else(|| AppError::Validation("This session link is no longer available.".into()))?;
    if let Some(existing) = &grant.claimed_by {
        if existing.connection_id == connection_id && existing.agent_id == agent.id {
            grant.last_used_at = Some(now);
            return Ok(grant.clone());
        }
        return Err(AppError::Validation(
            "This session link has already been claimed by another session. Ask the user to generate a new link."
                .into(),
        ));
    }
    grant.claimed_by = Some(ClaimedSession {
        agent_id: agent.id.clone(),
        agent_name: agent.name.clone(),
        connection_id: connection_id.to_string(),
    });
    grant.claimed_at = Some(now);
    grant.last_used_at = Some(now);
    if !grant.no_hard_ttl {
        grant.expires_at = now + grant.hard_ttl;
        grant.expires_at_ms = now_epoch + (grant.hard_ttl.as_secs() as i64) * 1000;
    }
    Ok(grant.clone())
}

/// Checks whether a live MCP connection holds an active session grant covering a canvas scope.
/// Picks the highest-privilege matching grant (`CollaborateDirect > CollaboratePropose > ReadOnly`).
fn check_canvas_grant(
    connection_id: &str,
    scope_kind: &str,
    scope_id: &str,
    write: bool,
) -> Option<Result<GrantAccess, AppError>> {
    if connection_id.is_empty() {
        return None;
    }
    let now = Instant::now();
    let mut guard = store().lock().unwrap_or_else(|e| e.into_inner());
    guard.prune(now);
    let best = guard
        .by_id
        .iter()
        .filter(|(_, grant)| {
            let Some(claimed) = &grant.claimed_by else {
                return false;
            };
            if claimed.connection_id != connection_id {
                return false;
            }
            match (&grant.target, scope_kind) {
                (GrantTarget::CanvasBoard { board_id, .. }, "board") => board_id == scope_id,
                (GrantTarget::CanvasView { view_id, .. }, "view") => view_id == scope_id,
                _ => false,
            }
        })
        .max_by_key(|(_, grant)| grant.access.rank())
        .map(|(id, grant)| (id.clone(), grant.access));

    let (best_id, best_access) = best?;
    if write && !best_access.allows_write() {
        return Some(Err(AppError::Validation(
            "This session link is read-only; edits and uploads are not allowed.".into(),
        )));
    }
    if let Some(grant) = guard.by_id.get_mut(&best_id) {
        grant.last_used_at = Some(now);
    }
    Some(Ok(best_access))
}

/// Returns `Ok(Some(access))` if `connection_id` has an active grant covering `page_id`
/// (either directly or via an embedded page on a granted canvas board with
/// `include_embedded_pages: true`). Releases the store mutex before querying SQLite.
fn check_page_grant(
    conn: &Connection,
    connection_id: &str,
    page_id: &str,
    write: bool,
) -> Option<Result<GrantAccess, AppError>> {
    if connection_id.is_empty() {
        return None;
    }
    let now = Instant::now();
    let mut direct_best: Option<(String, GrantAccess)> = None;
    let mut board_candidates: Vec<(String, String, GrantAccess)> = Vec::new();
    {
        let mut guard = store().lock().unwrap_or_else(|e| e.into_inner());
        guard.prune(now);
        for (id, grant) in &guard.by_id {
            let Some(claimed) = &grant.claimed_by else {
                continue;
            };
            if claimed.connection_id != connection_id {
                continue;
            }
            match &grant.target {
                GrantTarget::Page { page_id: gid, .. } if gid == page_id => {
                    if direct_best
                        .as_ref()
                        .is_none_or(|(_, a)| grant.access.rank() > a.rank())
                    {
                        direct_best = Some((id.clone(), grant.access));
                    }
                }
                GrantTarget::CanvasBoard {
                    board_id,
                    include_embedded_pages,
                    ..
                } => {
                    if board_id == page_id {
                        if direct_best
                            .as_ref()
                            .is_none_or(|(_, a)| grant.access.rank() > a.rank())
                        {
                            direct_best = Some((id.clone(), grant.access));
                        }
                    } else if *include_embedded_pages {
                        board_candidates.push((id.clone(), board_id.clone(), grant.access));
                    }
                }
                _ => {}
            }
        }
    }

    let mut best = direct_best;
    for (id, board_id, access) in board_candidates {
        if best
            .as_ref()
            .is_some_and(|(_, a)| a.rank() >= access.rank())
        {
            continue;
        }
        let embedded = conn
            .query_row(
                "SELECT 1 FROM canvas_board_item WHERE board_id = ?1 AND page_id = ?2 AND archived_at IS NULL LIMIT 1",
                rusqlite::params![board_id, page_id],
                |_| Ok(()),
            )
            .is_ok();
        if embedded {
            best = Some((id, access));
        }
    }

    let (best_id, best_access) = best?;
    if write && !best_access.allows_write() {
        return Some(Err(AppError::Validation(
            "This session link is read-only; edits and uploads are not allowed.".into(),
        )));
    }
    let mut guard = store().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(grant) = guard.by_id.get_mut(&best_id) {
        grant.last_used_at = Some(now);
    }
    Some(Ok(best_access))
}

fn page_references_hash(conn: &Connection, page_id: &str, hash: &str) -> bool {
    let in_blocks = conn
        .query_row(
            "SELECT 1 FROM block WHERE page_id = ?1 AND data_json LIKE '%' || ?2 || '%' LIMIT 1",
            rusqlite::params![page_id, hash],
            |_| Ok(()),
        )
        .is_ok();
    if in_blocks {
        return true;
    }
    conn.query_row(
        "SELECT 1 FROM card_thread_item t, json_each(t.attachment_hashes_json) j
         WHERE t.page_id = ?1 AND j.value = ?2 LIMIT 1",
        rusqlite::params![page_id, hash],
        |_| Ok(()),
    )
    .is_ok()
}

fn target_references_hash(conn: &Connection, target: &GrantTarget, hash: &str) -> bool {
    match target {
        GrantTarget::Page { page_id, .. } => page_references_hash(conn, page_id, hash),
        GrantTarget::CanvasBoard {
            board_id,
            include_embedded_pages,
            ..
        } => {
            let in_items = conn
                .query_row(
                    "SELECT 1 FROM canvas_board_item
                     WHERE board_id = ?1 AND archived_at IS NULL AND attachment_hash = ?2 LIMIT 1",
                    rusqlite::params![board_id, hash],
                    |_| Ok(()),
                )
                .is_ok();
            if in_items {
                return true;
            }
            let in_threads = conn
                .query_row(
                    "SELECT 1 FROM canvas_thread_item t, json_each(t.attachment_hashes_json) j
                     WHERE t.scope_kind = 'board' AND t.scope_id = ?1 AND j.value = ?2 LIMIT 1",
                    rusqlite::params![board_id, hash],
                    |_| Ok(()),
                )
                .is_ok();
            if in_threads {
                return true;
            }
            if *include_embedded_pages {
                if let Ok(mut stmt) = conn.prepare(
                    "SELECT DISTINCT page_id FROM canvas_board_item
                     WHERE board_id = ?1 AND page_id IS NOT NULL AND archived_at IS NULL",
                ) {
                    if let Ok(rows) = stmt.query_map([board_id], |r| r.get::<_, String>(0)) {
                        for pid in rows.flatten() {
                            if page_references_hash(conn, &pid, hash) {
                                return true;
                            }
                        }
                    }
                }
            }
            false
        }
        GrantTarget::CanvasView { view_id, .. } => {
            let in_items = conn
                .query_row(
                    "SELECT 1 FROM db_canvas_item
                     WHERE view_id = ?1 AND archived_at IS NULL AND attachment_hash = ?2 LIMIT 1",
                    rusqlite::params![view_id, hash],
                    |_| Ok(()),
                )
                .is_ok();
            if in_items {
                return true;
            }
            conn.query_row(
                "SELECT 1 FROM canvas_thread_item t, json_each(t.attachment_hashes_json) j
                 WHERE t.scope_kind = 'view' AND t.scope_id = ?1 AND j.value = ?2 LIMIT 1",
                rusqlite::params![view_id, hash],
                |_| Ok(()),
            )
            .is_ok()
        }
    }
}

/// Authorizes reading an attachment hash via permanent workspace access or an active session
/// grant whose target (or embedded pages when enabled) actually references `hash`.
pub fn authorize_attachment(
    conn: &Connection,
    agent: &Agent,
    ctx: SessionCtx<'_>,
    hash: &str,
    workspace_id: &str,
) -> bool {
    if agent.in_workspace(workspace_id) {
        return true;
    }
    if ctx.connection_id.is_empty() {
        return false;
    }
    let now = Instant::now();
    let candidates: Vec<(String, GrantTarget)> = {
        let mut guard = store().lock().unwrap_or_else(|e| e.into_inner());
        guard.prune(now);
        guard
            .by_id
            .iter()
            .filter(|(_, g)| {
                g.claimed_by
                    .as_ref()
                    .is_some_and(|c| c.connection_id == ctx.connection_id)
                    && g.target.workspace_id() == workspace_id
            })
            .map(|(id, g)| (id.clone(), g.target.clone()))
            .collect()
    };
    for (id, target) in candidates {
        if target_references_hash(conn, &target, hash) {
            let mut guard = store().lock().unwrap_or_else(|e| e.into_inner());
            if let Some(grant) = guard.by_id.get_mut(&id) {
                grant.last_used_at = Some(now);
            }
            return true;
        }
    }
    false
}

/// Returns `true` if `ctx` currently has any active grant matching `scope_kind`/`scope_id`.
pub fn has_canvas_grant(ctx: SessionCtx<'_>, scope_kind: &str, scope_id: &str) -> bool {
    check_canvas_grant(ctx.connection_id, scope_kind, scope_id, false).is_some()
}

/// Returns `true` if `ctx` currently has any active grant covering `page_id`.
pub fn has_page_grant(conn: &Connection, ctx: SessionCtx<'_>, page_id: &str) -> bool {
    check_page_grant(conn, ctx.connection_id, page_id, false).is_some()
}

/// Authorizes access to a canvas board or view via either permanent workspace permission
/// or an active session grant on `ctx.connection_id`.
pub fn authorize_canvas(
    agent: &Agent,
    ctx: SessionCtx<'_>,
    scope_kind: &str,
    scope_id: &str,
    workspace_id: &str,
    write: bool,
) -> AppResult<AuthSource> {
    if agent.in_workspace(workspace_id) {
        if let Some(Ok(GrantAccess::CollaborateDirect)) =
            check_canvas_grant(ctx.connection_id, scope_kind, scope_id, write)
        {
            return Ok(AuthSource::Session(GrantAccess::CollaborateDirect));
        }
        return Ok(AuthSource::Permanent);
    }
    match check_canvas_grant(ctx.connection_id, scope_kind, scope_id, write) {
        Some(res) => res.map(AuthSource::Session),
        None => Err(AppError::NotFound("canvas".into())),
    }
}

/// Authorizes access to a page via either permanent workspace access or an active session grant
/// on `ctx.connection_id`. When checking session grants, this can succeed even when the agent
/// lacks the global `"pages"` or `"tasks"` tool group.
pub fn authorize_page(
    conn: &Connection,
    agent: &Agent,
    ctx: SessionCtx<'_>,
    page_id: &str,
    workspace_id: &str,
    write: bool,
) -> AppResult<AuthSource> {
    if agent.in_workspace(workspace_id) {
        if let Some(Ok(GrantAccess::CollaborateDirect)) =
            check_page_grant(conn, ctx.connection_id, page_id, write)
        {
            return Ok(AuthSource::Session(GrantAccess::CollaborateDirect));
        }
        return Ok(AuthSource::Permanent);
    }
    match check_page_grant(conn, ctx.connection_id, page_id, write) {
        Some(res) => res.map(AuthSource::Session),
        None => Err(AppError::NotFound("page".into())),
    }
}

/// Lists all live (unexpired) grants, optionally filtered by target ID.
pub fn list_active(target_id: Option<&str>) -> Vec<SessionGrantView> {
    let now = Instant::now();
    let mut guard = store().lock().unwrap_or_else(|e| e.into_inner());
    guard.prune(now);
    let mut out: Vec<SessionGrantView> = guard
        .by_id
        .values()
        .filter(|g| target_id.is_none_or(|t| g.target.id() == t))
        .map(|g| g.to_view(now))
        .collect();
    out.sort_by_key(|b| std::cmp::Reverse(b.created_at_ms));
    out
}

/// Lists all live grants currently claimed by `connection_id`.
pub fn list_for_connection(connection_id: &str) -> Vec<SessionGrantView> {
    if connection_id.is_empty() {
        return Vec::new();
    }
    let now = Instant::now();
    let mut guard = store().lock().unwrap_or_else(|e| e.into_inner());
    guard.prune(now);
    guard
        .by_id
        .values()
        .filter(|g| {
            g.claimed_by
                .as_ref()
                .is_some_and(|c| c.connection_id == connection_id)
        })
        .map(|g| g.to_view(now))
        .collect()
}

/// Revokes one grant by public ID (`sg_...`). Returns `true` if it existed.
pub fn revoke(grant_id: &str) -> bool {
    let mut guard = store().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(g) = guard.by_id.remove(grant_id) {
        guard.by_hash.remove(&g.token_hash);
        return true;
    }
    false
}

/// Revokes all active session grants. Returns how many were removed.
pub fn revoke_all() -> usize {
    let mut guard = store().lock().unwrap_or_else(|e| e.into_inner());
    let count = guard.by_id.len();
    guard.by_id.clear();
    guard.by_hash.clear();
    count
}

/// Releases every grant claimed by a disconnected MCP connection.
pub fn release_connection(connection_id: &str) -> usize {
    if connection_id.is_empty() {
        return 0;
    }
    let mut guard = store().lock().unwrap_or_else(|e| e.into_inner());
    let ids: Vec<String> = guard
        .by_id
        .iter()
        .filter(|(_, g)| {
            g.claimed_by
                .as_ref()
                .is_some_and(|c| c.connection_id == connection_id)
        })
        .map(|(id, _)| id.clone())
        .collect();
    for id in &ids {
        if let Some(g) = guard.by_id.remove(id) {
            guard.by_hash.remove(&g.token_hash);
        }
    }
    ids.len()
}

/// Releases one specific grant (if owned by `connection_id`) or all grants on `connection_id`.
pub fn release_for_connection(connection_id: &str, grant_id: Option<&str>) -> usize {
    if connection_id.is_empty() {
        return 0;
    }
    match grant_id.map(str::trim).filter(|s| !s.is_empty()) {
        None => release_connection(connection_id),
        Some(target) => {
            let mut guard = store().lock().unwrap_or_else(|e| e.into_inner());
            let owned = guard.by_id.get(target).is_some_and(|g| {
                g.claimed_by
                    .as_ref()
                    .is_some_and(|c| c.connection_id == connection_id)
            });
            if owned {
                if let Some(g) = guard.by_id.remove(target) {
                    guard.by_hash.remove(&g.token_hash);
                    return 1;
                }
            }
            0
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_agent(id: &str, ws: &[&str]) -> Agent {
        Agent {
            id: id.into(),
            name: format!("Agent {id}"),
            role: String::new(),
            status: "active".into(),
            mode: "propose".into(),
            workspace_ids: ws.iter().map(|s| s.to_string()).collect(),
            tools: vec!["pages".into()],
            model: String::new(),
            instructions_page_id: None,
            token_hint: None,
            created_at: String::new(),
            updated_at: String::new(),
            last_seen_at: None,
        }
    }

    #[test]
    fn mint_claim_single_use_and_disconnect() {
        let (view, link) = create_grant(
            GrantTarget::CanvasBoard {
                board_id: "board-x".into(),
                workspace_id: "ws-secret".into(),
                include_embedded_pages: false,
            },
            GrantAccess::CollaborateDirect,
            "Architecture Board",
            Some(300),
            Some(120),
        );
        assert!(link.starts_with("suivelle://session/svs_"));
        assert!(!link.contains("ws-secret"));
        assert!(!link.contains("board-x"));
        assert!(!view.claimed);

        let a1 = test_agent("a1", &["ws-other"]);
        let a2 = test_agent("a2", &["ws-other"]);
        let conn1 = format!("conn-1-{}", view.id);
        let conn2 = format!("conn-2-{}", view.id);

        // First claim succeeds.
        let claimed = claim_grant(&link, &a1, &conn1).expect("first claim should succeed");
        assert_eq!(claimed.id, view.id);

        // Same connection re-opening is idempotent.
        assert!(claim_grant(&link, &a1, &conn1).is_ok());

        // Different connection or agent is rejected (single-claim).
        assert!(claim_grant(&link, &a2, &conn2).is_err());

        // Target board is authorized for conn1, NOT for conn2.
        assert_eq!(
            authorize_canvas(
                &a1,
                SessionCtx::new(&conn1),
                "board",
                "board-x",
                "ws-secret",
                true
            )
            .unwrap(),
            AuthSource::Session(GrantAccess::CollaborateDirect)
        );
        assert!(authorize_canvas(
            &a2,
            SessionCtx::new(&conn2),
            "board",
            "board-x",
            "ws-secret",
            false
        )
        .is_err());

        // Other board in the same secret workspace is still denied.
        assert!(authorize_canvas(
            &a1,
            SessionCtx::new(&conn1),
            "board",
            "board-y",
            "ws-secret",
            false
        )
        .is_err());

        // Disconnecting releases the grant immediately.
        assert_eq!(release_connection(&conn1), 1);
        assert!(authorize_canvas(
            &a1,
            SessionCtx::new(&conn1),
            "board",
            "board-x",
            "ws-secret",
            false
        )
        .is_err());
    }

    #[test]
    fn readonly_grant_blocks_writes() {
        let (view, link) = create_grant(
            GrantTarget::Page {
                page_id: "page-ro".into(),
                workspace_id: "ws-secret".into(),
            },
            GrantAccess::ReadOnly,
            "Read-only Spec",
            Some(300),
            Some(120),
        );
        let a = test_agent("a-ro", &[]);
        let conn_id = format!("conn-ro-{}", view.id);
        claim_grant(&link, &a, &conn_id).unwrap();

        let db = Connection::open_in_memory().unwrap();
        assert!(authorize_page(
            &db,
            &a,
            SessionCtx::new(&conn_id),
            "page-ro",
            "ws-secret",
            false
        )
        .is_ok());
        assert!(authorize_page(
            &db,
            &a,
            SessionCtx::new(&conn_id),
            "page-ro",
            "ws-secret",
            true
        )
        .is_err());

        assert!(revoke(&view.id));
    }

    #[test]
    fn never_expiring_grant_stays_valid_until_revoked() {
        let (view, link) = create_grant(
            GrantTarget::Page {
                page_id: "page-never".into(),
                workspace_id: "ws-secret".into(),
            },
            GrantAccess::CollaborateDirect,
            "Long Session",
            Some(0),
            Some(0),
        );
        assert!(view.never_expires);
        assert_eq!(view.expires_at_ms, 0);
        let a = test_agent("a-never", &[]);
        let conn_id = format!("conn-never-{}", view.id);
        let claimed = claim_grant(&link, &a, &conn_id).unwrap();
        assert!(claimed.never_expires);
        assert!(!claimed.is_expired(Instant::now() + Duration::from_secs(365 * 24 * 60 * 60)));
        assert!(revoke(&view.id));
    }

    #[test]
    fn highest_privilege_grant_wins_and_readonly_does_not_downgrade_permanent() {
        let (ro_view, ro_link) = create_grant(
            GrantTarget::Page {
                page_id: "page-multi".into(),
                workspace_id: "ws-secret".into(),
            },
            GrantAccess::ReadOnly,
            "RO",
            Some(300),
            Some(120),
        );
        let (rw_view, rw_link) = create_grant(
            GrantTarget::Page {
                page_id: "page-multi".into(),
                workspace_id: "ws-secret".into(),
            },
            GrantAccess::CollaborateDirect,
            "RW",
            Some(300),
            Some(120),
        );
        let guest = test_agent("a-guest", &["ws-other"]);
        let conn_id = format!("conn-multi-{}", ro_view.id);
        claim_grant(&ro_link, &guest, &conn_id).unwrap();
        claim_grant(&rw_link, &guest, &conn_id).unwrap();

        let db = Connection::open_in_memory().unwrap();
        assert_eq!(
            authorize_page(
                &db,
                &guest,
                SessionCtx::new(&conn_id),
                "page-multi",
                "ws-secret",
                true
            )
            .unwrap(),
            AuthSource::Session(GrantAccess::CollaborateDirect)
        );
        assert!(revoke(&rw_view.id));

        // Permanent workspace access must not be downgraded by an active ReadOnly grant.
        let perm = test_agent("a-perm", &["ws-secret"]);
        assert_eq!(
            authorize_page(
                &db,
                &perm,
                SessionCtx::new(&conn_id),
                "page-multi",
                "ws-secret",
                true
            )
            .unwrap(),
            AuthSource::Permanent
        );
        assert!(revoke(&ro_view.id));
    }

    #[test]
    fn ttl_zero_and_idle_zero_are_independent() {
        let (v1, _) = create_grant(
            GrantTarget::Page {
                page_id: "p1".into(),
                workspace_id: "w1".into(),
            },
            GrantAccess::ReadOnly,
            "Hard TTL only",
            Some(300),
            Some(0),
        );
        assert!(!v1.never_expires);
        assert!(v1.expires_at_ms > 0);
        assert_eq!(v1.idle_timeout_secs, 0);
        assert!(revoke(&v1.id));

        let (v2, _) = create_grant(
            GrantTarget::Page {
                page_id: "p2".into(),
                workspace_id: "w1".into(),
            },
            GrantAccess::ReadOnly,
            "Idle TTL only",
            Some(0),
            Some(120),
        );
        assert!(!v2.never_expires);
        assert_eq!(v2.expires_at_ms, 0);
        assert_eq!(v2.idle_timeout_secs, 120);
        assert!(revoke(&v2.id));
    }

    #[test]
    fn active_grants_capped_at_256() {
        let mut created = Vec::new();
        for i in 0..270 {
            let (v, _) = create_grant(
                GrantTarget::Page {
                    page_id: format!("cap-page-{i}"),
                    workspace_id: "ws-cap".into(),
                },
                GrantAccess::ReadOnly,
                format!("Cap {i}"),
                Some(300),
                Some(120),
            );
            created.push(v.id);
        }
        assert!(list_active(None).len() <= MAX_ACTIVE_GRANTS);
        for id in created {
            revoke(&id);
        }
    }

    #[test]
    fn authorize_attachment_scoped_to_target_and_embedded_pages() {
        let conn = crate::database::open_in_memory().unwrap();
        let h_board = "a".repeat(64);
        let h_embed = "b".repeat(64);
        let h_other = "c".repeat(64);
        conn.execute_batch(&format!(
            "INSERT INTO workspace (id, name, created_at, updated_at) VALUES ('ws-a', 'A', 't', 't');
             INSERT INTO page (id, workspace_id, title, position, created_at, updated_at, kind)
                 VALUES ('board-1', 'ws-a', 'Board', 0, 't', 't', 'canvas'),
                        ('embed-1', 'ws-a', 'Embed', 1, 't', 't', 'page'),
                        ('other-1', 'ws-a', 'Other', 2, 't', 't', 'page');
             INSERT INTO block (id, page_id, type, schema_version, data_json, position, revision, created_at, updated_at)
                 VALUES ('blk-1', 'embed-1', 'image', 2, '{{\"attachment\":{{\"hash\":\"{h_embed}\"}}}}', 1, 1, 't', 't'),
                        ('blk-2', 'other-1', 'image', 2, '{{\"attachment\":{{\"hash\":\"{h_other}\"}}}}', 1, 1, 't', 't');
             INSERT INTO canvas_board_item (id, board_id, kind, page_id, attachment_hash, x, y, w, h, z)
                 VALUES ('ci-1', 'board-1', 'image', NULL, '{h_board}', 0, 0, 100, 100, 1),
                        ('ci-2', 'board-1', 'page', 'embed-1', NULL, 200, 0, 200, 200, 2);"
        ))
        .unwrap();

        let (view, link) = create_grant(
            GrantTarget::CanvasBoard {
                board_id: "board-1".into(),
                workspace_id: "ws-a".into(),
                include_embedded_pages: true,
            },
            GrantAccess::ReadOnly,
            "Board",
            Some(300),
            Some(120),
        );
        let guest = test_agent("a-att", &["ws-other"]);
        let conn_id = format!("conn-att-{}", view.id);
        claim_grant(&link, &guest, &conn_id).unwrap();
        let ctx = SessionCtx::new(&conn_id);

        assert!(authorize_attachment(&conn, &guest, ctx, &h_board, "ws-a"));
        assert!(authorize_attachment(&conn, &guest, ctx, &h_embed, "ws-a"));
        assert!(!authorize_attachment(&conn, &guest, ctx, &h_other, "ws-a"));

        assert!(revoke(&view.id));
    }
}
