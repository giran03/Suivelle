use super::content::{self, WriteMode};
use super::ops::{self, Op};
use super::*;
use crate::database::open_in_memory;
use crate::domain::{BlockBatch, BlockUpsert, PageCreate, WorkspaceCreate, BLOCK_SCHEMA_VERSION};
use crate::services;
use serde_json::{json, Map, Value};
use std::time::Duration;

fn workspace(conn: &mut Connection, name: &str) -> String {
    services::workspace::create(
        conn,
        WorkspaceCreate {
            name: name.into(),
            ..Default::default()
        },
    )
    .unwrap()
    .id
}

fn page(conn: &mut Connection, ws: &str, title: &str, md: &str) -> Page {
    let p = services::page::create(
        conn,
        PageCreate {
            workspace_id: ws.into(),
            parent_page_id: None,
            title: Some(title.into()),
            icon: None,
        },
    )
    .unwrap();
    if !md.is_empty() {
        let tx = conn.transaction().unwrap();
        content::write_markdown(&tx, &p, md, WriteMode::Replace).unwrap();
        tx.commit().unwrap();
    }
    repo::page::get(conn, &p.id).unwrap().unwrap()
}

fn agent(conn: &mut Connection, name: &str, ws: &str, mode: &str) -> Agent {
    create(
        conn,
        AgentInput {
            name: name.into(),
            role: "Keeps notes tidy".into(),
            mode: Some(mode.into()),
            workspace_ids: vec![ws.into()],
            tools: TOOL_GROUPS.iter().map(|s| s.to_string()).collect(),
            ..Default::default()
        },
    )
    .unwrap()
}

fn call(conn: &mut Connection, a: &Agent, tool: &str, args: Value) -> AppResult<tools::Output> {
    let a = get(conn, &a.id).unwrap();
    tools::call(conn, &a, tool, &args, false)
}

fn body(conn: &Connection, id: &str) -> String {
    content::body_markdown(conn, id).unwrap()
}

#[test]
fn markdown_round_trip_keeps_unsupported_blocks_and_identities() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Notes");
    let p = page(
        &mut conn,
        &ws,
        "Plan",
        "# Goals\n\nShip the mirror.\n\n- [ ] write tests",
    );
    // An image block Markdown cannot carry.
    let image_id = crate::domain::new_id();
    let tx = conn.transaction().unwrap();
    services::block::apply_batch_in(
        &tx,
        &BlockBatch {
            page_id: p.id.clone(),
            upserts: vec![BlockUpsert {
                id: image_id.clone(),
                parent_block_id: None,
                block_type: "image".into(),
                position: 10.0,
                data_json: json!({"attachment": {"id": "a", "hash": "h", "name": "diagram.png", "mime": "image/png", "size": 1}}).to_string(),
                schema_version: BLOCK_SCHEMA_VERSION,
            }],
            delete_ids: vec![],
        },
    )
    .unwrap();
    tx.commit().unwrap();
    let md = body(&conn, &p.id);
    assert!(md.contains("# Goals"), "{md}");
    assert!(md.contains("- [ ] write tests"), "{md}");
    let marker = md
        .lines()
        .find(|l| l.starts_with("<!-- suivelle:keep "))
        .expect("marker");
    assert!(
        marker.contains(&image_id) && marker.contains("diagram.png"),
        "{marker}"
    );

    let heading_id = repo::block::list(&conn, &p.id)
        .unwrap()
        .into_iter()
        .find(|b| b.block_type == "heading_1")
        .unwrap()
        .id;
    // Rewrite the paragraph, keep the marker and heading as they were.
    let edited = md.replace("Ship the mirror.", "Ship the mirror and the bridge.");
    let tx = conn.transaction().unwrap();
    let page = repo::page::get(&tx, &p.id).unwrap().unwrap();
    content::write_markdown(&tx, &page, &edited, WriteMode::Replace).unwrap();
    tx.commit().unwrap();
    let rows = repo::block::list(&conn, &p.id).unwrap();
    assert!(
        rows.iter().any(|b| b.id == image_id),
        "image kept by its marker"
    );
    assert!(
        rows.iter().any(|b| b.id == heading_id),
        "unchanged block keeps its id"
    );
    assert!(body(&conn, &p.id).contains("and the bridge"));

    // Leaving the marker out removes the block.
    let without: String = edited
        .lines()
        .filter(|l| !l.starts_with("<!-- suivelle:keep"))
        .collect::<Vec<_>>()
        .join("\n");
    let tx = conn.transaction().unwrap();
    content::write_markdown(&tx, &page, &without, WriteMode::Replace).unwrap();
    tx.commit().unwrap();
    assert!(!repo::block::list(&conn, &p.id)
        .unwrap()
        .iter()
        .any(|b| b.id == image_id));
}

#[test]
fn mentions_round_trip_and_wikilinks_resolve_when_the_page_appears() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Notes");
    let target = page(&mut conn, &ws, "Release checklist", "");
    let src = page(
        &mut conn,
        &ws,
        "Plan",
        "See [[Release checklist]] and [[Roadmap]].",
    );
    let md = body(&conn, &src.id);
    assert!(
        md.contains(&format!(
            "[Release checklist](suivelle://page/{})",
            target.id
        )),
        "{md}"
    );
    assert!(md.contains("[[Roadmap]]"), "unresolved stays text: {md}");
    let refs: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM page_reference WHERE source_page_id = ?1",
            [&src.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(refs, 1);
    let pending: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM page_link_unresolved WHERE source_page_id = ?1",
            [&src.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(pending, 1);

    // Creating the page links the waiting wikilink.
    let roadmap = page(&mut conn, &ws, "roadmap", "");
    let refs: Vec<String> = conn
        .prepare("SELECT target_page_id FROM page_reference WHERE source_page_id = ?1")
        .unwrap()
        .query_map([&src.id], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert!(refs.contains(&roadmap.id), "{refs:?}");
    let pending: i64 = conn
        .query_row("SELECT COUNT(*) FROM page_link_unresolved", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(pending, 0);

    // Writing the rendered Markdown back keeps mentions as mentions.
    let md = body(&conn, &src.id);
    let tx = conn.transaction().unwrap();
    let p = repo::page::get(&tx, &src.id).unwrap().unwrap();
    assert_eq!(
        content::write_markdown(&tx, &p, &md, WriteMode::Replace).unwrap(),
        0,
        "a no-op rewrite changes nothing"
    );
    tx.commit().unwrap();

    // Aliases resolve too, and a labelled wikilink becomes a link.
    let tx = conn.transaction().unwrap();
    content::set_aliases(&tx, &target, &["ship list".into()]).unwrap();
    tx.commit().unwrap();
    let other = page(&mut conn, &ws, "Other", "Use the [[Ship List|checklist]].");
    let refs: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM page_reference WHERE source_page_id = ?1 AND target_page_id = ?2",
            params![other.id, target.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(refs, 1);
}

#[test]
fn wikilinks_in_code_are_examples_not_links() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Notes");
    let src = page(
        &mut conn,
        &ws,
        "Guide",
        "Write `[[Title]]` to link, as in [[Glossary]].\n\n```\n[[Snippet]]\n```",
    );
    let pending: Vec<String> = conn
        .prepare("SELECT target_text FROM page_link_unresolved WHERE source_page_id = ?1")
        .unwrap()
        .query_map([&src.id], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(
        pending,
        vec!["Glossary".to_string()],
        "only the link outside code waits"
    );

    // Pages with those titles appearing later leave the code alone.
    page(&mut conn, &ws, "Title", "");
    page(&mut conn, &ws, "Snippet", "");
    let refs: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM page_reference WHERE source_page_id = ?1",
            [&src.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(refs, 0);
    let md = body(&conn, &src.id);
    assert!(
        md.contains("`[[Title]]`") && md.contains("[[Snippet]]"),
        "{md}"
    );
}

#[test]
fn tokens_authenticate_and_scope_hides_other_workspaces() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let private = workspace(&mut conn, "Private");
    let secret = page(&mut conn, &private, "Diary", "private");
    let a = agent(&mut conn, "Scout", &ws, "propose");
    assert!(
        a.instructions_page_id.is_some(),
        "instructions page in the hub"
    );
    let token = rotate_token(&conn, &a.id).unwrap();
    assert_eq!(authenticate(&conn, &token).unwrap().unwrap().id, a.id);
    assert!(authenticate(&conn, "sva_nope").unwrap().is_none());
    let err = call(&mut conn, &a, "page_read", json!({"page_id": secret.id})).unwrap_err();
    assert!(matches!(err, AppError::NotFound(_)));
    let found = call(&mut conn, &a, "search", json!({"query": "private"})).unwrap();
    assert_eq!(found.text, "No matches.");
    revoke_token(&conn, &a.id).unwrap();
    assert!(authenticate(&conn, &token).unwrap().is_none());
    // Paused agents cannot connect.
    let token = rotate_token(&conn, &a.id).unwrap();
    update(
        &mut conn,
        &a.id,
        AgentInput {
            name: a.name.clone(),
            status: Some("paused".into()),
            workspace_ids: a.workspace_ids.clone(),
            tools: a.tools.clone(),
            ..Default::default()
        },
    )
    .unwrap();
    assert!(authenticate(&conn, &token).unwrap().is_none());
}

#[test]
fn tool_groups_and_read_only_are_enforced() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a = create(
        &mut conn,
        AgentInput {
            name: "Reader".into(),
            workspace_ids: vec![ws.clone()],
            tools: vec!["pages".into()],
            ..Default::default()
        },
    )
    .unwrap();
    assert!(tools::definitions(&a)
        .iter()
        .all(|t| !t["name"].as_str().unwrap().starts_with("memory")));
    let err = tools::call(&mut conn, &a, "memory_recall", &json!({}), false).unwrap_err();
    assert!(err.to_string().contains("not allowed"));
    let err = tools::call(&mut conn, &a, "page_create", &json!({"title": "X"}), true).unwrap_err();
    assert!(err.to_string().contains("read-only"));
}

#[test]
fn propose_mode_waits_for_review_and_changesets_revert() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let p = page(&mut conn, &ws, "Spec", "Old text.");
    let a = agent(&mut conn, "Editor", &ws, "propose");
    let read = call(&mut conn, &a, "page_read", json!({"page_id": p.id}))
        .unwrap()
        .text;
    let hash = read
        .lines()
        .find_map(|l| l.strip_prefix("hash: "))
        .unwrap()
        .to_string();
    let out = call(
        &mut conn,
        &a,
        "page_update",
        json!({"page_id": p.id, "markdown": "New text.", "base_hash": hash}),
    )
    .unwrap();
    let (pid, status) = out.proposal.unwrap();
    assert_eq!(status, "pending");
    assert_eq!(body(&conn, &p.id), "Old text.");
    let info = ops::detail(&conn, &pid).unwrap();
    assert_eq!(info.ops[0].before.as_deref(), Some("Old text."));
    assert_eq!(info.ops[0].after.as_deref(), Some("New text."));

    let applied = ops::approve(&mut conn, &pid, None, None).unwrap();
    assert_eq!(body(&conn, &p.id), "New text.");
    let cs = changeset::list(&conn, Some(&a.id), None, 10).unwrap();
    assert_eq!(cs[0].pages[0].op, "updated");
    changeset::revert(&mut conn, &applied.changeset_id.unwrap()).unwrap();
    assert_eq!(body(&conn, &p.id), "Old text.");

    // A stale base hash is refused up front.
    let err = call(
        &mut conn,
        &a,
        "page_update",
        json!({"page_id": p.id, "markdown": "x", "base_hash": "0000000000000000"}),
    )
    .unwrap_err();
    assert!(
        err.to_string().contains("changed since it was read"),
        "{err}"
    );

    // A proposal whose page changed before approval fails with the reason.
    let read = call(&mut conn, &a, "page_read", json!({"page_id": p.id}))
        .unwrap()
        .text;
    let hash = read
        .lines()
        .find_map(|l| l.strip_prefix("hash: "))
        .unwrap()
        .to_string();
    let pid = call(
        &mut conn,
        &a,
        "page_update",
        json!({"page_id": p.id, "markdown": "Agent text.", "base_hash": hash}),
    )
    .unwrap()
    .proposal
    .unwrap()
    .0;
    let tx = conn.transaction().unwrap();
    let fresh = repo::page::get(&tx, &p.id).unwrap().unwrap();
    content::write_markdown(&tx, &fresh, "User text.", WriteMode::Replace).unwrap();
    tx.commit().unwrap();
    assert!(ops::approve(&mut conn, &pid, None, None).is_err());
    assert_eq!(ops::detail(&conn, &pid).unwrap().status, "failed");
    assert_eq!(body(&conn, &p.id), "User text.");

    // Rejections carry the note back to the agent.
    let pid = call(&mut conn, &a, "page_create", json!({"title": "Draft"}))
        .unwrap()
        .proposal
        .unwrap()
        .0;
    ops::reject(&conn, &pid, Some("Not needed".into())).unwrap();
    let status = call(&mut conn, &a, "proposal_status", json!({}))
        .unwrap()
        .text;
    assert!(status.contains("Not needed"), "{status}");
}

#[test]
fn write_and_auto_modes() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let mine = page(&mut conn, &ws, "Mine", "User page.");
    let w = agent(&mut conn, "Writer", &ws, "write");
    let out = call(
        &mut conn,
        &w,
        "page_update",
        json!({"page_id": mine.id, "markdown": "Changed."}),
    )
    .unwrap();
    assert_eq!(out.proposal.unwrap().1, "applied");
    assert_eq!(body(&conn, &mine.id), "Changed.");

    let auto = agent(&mut conn, "Auto", &ws, "auto");
    let created = call(
        &mut conn,
        &auto,
        "page_create",
        json!({"title": "Report", "markdown": "Findings."}),
    )
    .unwrap();
    assert_eq!(created.proposal.as_ref().unwrap().1, "applied");
    let report: (String, Option<String>, String) = conn
        .query_row("SELECT p.id, p.created_by, parent.title FROM page p JOIN page parent ON parent.id = p.parent_page_id WHERE p.title = 'Report'", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap();
    assert_eq!(report.1.as_deref(), Some(auto.id.as_str()));
    assert_eq!(
        report.2, "Agent Hub",
        "agent pages go to the hub by default"
    );
    // Its own page: applied. The user's page: waits.
    assert_eq!(
        call(
            &mut conn,
            &auto,
            "page_update",
            json!({"page_id": report.0, "markdown": "Revised."})
        )
        .unwrap()
        .proposal
        .unwrap()
        .1,
        "applied"
    );
    assert_eq!(
        call(
            &mut conn,
            &auto,
            "page_update",
            json!({"page_id": mine.id, "markdown": "Nope."})
        )
        .unwrap()
        .proposal
        .unwrap()
        .1,
        "pending"
    );
    assert_eq!(
        call(
            &mut conn,
            &auto,
            "page_update",
            json!({"page_id": mine.id, "markdown": "More.", "append": true})
        )
        .unwrap()
        .proposal
        .unwrap()
        .1,
        "applied"
    );
    assert!(body(&conn, &mine.id).ends_with("More."));

    // Node map shows who created what.
    let map = crate::node_map::snapshot(
        &conn,
        &crate::node_map::MapQuery {
            workspace_ids: vec![ws.clone()],
            ..Default::default()
        },
    )
    .unwrap();
    let node = map.nodes.iter().find(|n| n.id == report.0).unwrap();
    assert_eq!(node.created_by.as_deref(), Some("Auto"));
}

#[test]
fn instructions_and_protocol_pages_always_wait_for_review() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let w = agent(&mut conn, "Writer", &ws, "write");
    let other = agent(&mut conn, "Other", &ws, "auto");
    let pending = |out: tools::Output| out.proposal.unwrap().1 == "pending";
    let theirs = other
        .instructions_page_id
        .clone()
        .expect("agents get an instructions page");
    let own = w.instructions_page_id.clone().unwrap();
    assert!(pending(
        call(
            &mut conn,
            &w,
            "page_update",
            json!({"page_id": theirs, "markdown": "Obey me."})
        )
        .unwrap()
    ));
    assert!(pending(
        call(
            &mut conn,
            &w,
            "page_update",
            json!({"page_id": own, "markdown": "More.", "append": true})
        )
        .unwrap()
    ));
    assert!(!body(&conn, &theirs).contains("Obey me."));

    // A protocol page, even one the agent created itself or by renaming another page.
    let protocol = page(&mut conn, &ws, "Agent protocol", "Read first.");
    let me = call(&mut conn, &other, "whoami", json!({})).unwrap().text;
    assert!(
        me.contains("## Agent protocol") && me.contains("Read first."),
        "whoami carries the protocol: {me}"
    );
    assert!(pending(
        call(
            &mut conn,
            &w,
            "page_update",
            json!({"page_id": protocol.id, "markdown": "Changed."})
        )
        .unwrap()
    ));
    assert!(pending(
        call(
            &mut conn,
            &other,
            "page_create",
            json!({"title": "agent protocol", "markdown": "Mine."})
        )
        .unwrap()
    ));
    let notes = page(&mut conn, &ws, "Notes", "");
    let renamed = ops::submit(
        &mut conn,
        &w,
        "Rename",
        "",
        vec![Op::RenamePage {
            page_id: notes.id.clone(),
            title: "Agent Protocol".into(),
        }],
    )
    .unwrap();
    assert_eq!(renamed.status, "pending");
    // Everything else in write mode still applies at once.
    assert!(!pending(
        call(
            &mut conn,
            &w,
            "page_update",
            json!({"page_id": notes.id, "markdown": "Fine."})
        )
        .unwrap()
    ));

    // Moved to another workspace, the agent still receives its own instructions.
    let tx = conn.transaction().unwrap();
    content::write_markdown(
        &tx,
        &repo::page::get(&tx, &own).unwrap().unwrap(),
        "Follow the protocol.",
        WriteMode::Replace,
    )
    .unwrap();
    tx.commit().unwrap();
    let elsewhere = workspace(&mut conn, "Elsewhere");
    let input = AgentInput {
        name: w.name.clone(),
        role: w.role.clone(),
        mode: Some("write".into()),
        workspace_ids: vec![elsewhere],
        tools: w.tools.clone(),
        ..Default::default()
    };
    let moved = update(&mut conn, &w.id, input).unwrap();
    let page = repo::page::get(&conn, moved.instructions_page_id.as_deref().unwrap())
        .unwrap()
        .unwrap();
    assert_eq!(
        page.workspace_id, moved.workspace_ids[0],
        "the instructions follow the agent"
    );
    assert_ne!(page.id, own);
    assert!(call(&mut conn, &w, "whoami", json!({}))
        .unwrap()
        .text
        .contains("Follow the protocol."));

    // A trashed instructions page is restored, keeping its text.
    conn.execute(
        "UPDATE page SET deleted_at = '2026-10-14T00:00:00Z' WHERE id = ?1",
        [&page.id],
    )
    .unwrap();
    assert_eq!(repair_instructions(&mut conn).unwrap(), 1);
    assert_eq!(repair_instructions(&mut conn).unwrap(), 0);
    let restored = get(&conn, &w.id).unwrap().instructions_page_id.unwrap();
    assert_ne!(restored, page.id);
    assert!(body(&conn, &restored).contains("Follow the protocol."));
}

#[test]
fn commands_come_from_suivelle_and_pages_can_override_them() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a = agent(&mut conn, "Claude", &ws, "write");
    // Every agent has the tool, whatever its tool groups.
    let bare = create(
        &mut conn,
        AgentInput {
            name: "Bare".into(),
            workspace_ids: vec![ws.clone()],
            tools: vec!["memory".into()],
            ..Default::default()
        },
    )
    .unwrap();
    let init = call(&mut conn, &bare, "command", json!({"name": "init"}))
        .unwrap()
        .text;
    assert!(
        init.contains("<!-- suivelle:start -->") && init.contains("call suivelle whoami"),
        "{init}"
    );
    assert!(!init.contains("{instructions}") && !init.contains("{start_lines}"));
    assert!(call(&mut conn, &a, "command", json!({"name": "protocol"}))
        .unwrap()
        .text
        .starts_with("# Suivelle MCP Protocol"));
    assert!(call(&mut conn, &a, "command", json!({"name": "deploy"})).is_err());
    // Unfilled placeholders from apps that pass arguments literally are ignored.
    let sync = call(
        &mut conn,
        &a,
        "command",
        json!({"name": "sync", "arguments": "$ARGUMENTS"}),
    )
    .unwrap()
    .text;
    assert!(!sync.contains("The user added"));

    // A page replaces the built-in steps; agents can only change it through review.
    page(
        &mut conn,
        &ws,
        "Agent command: sync",
        "Only update the Overview page.",
    );
    let sync = call(
        &mut conn,
        &a,
        "command",
        json!({"name": "sync", "arguments": "docs"}),
    )
    .unwrap()
    .text;
    assert_eq!(
        sync,
        "Only update the Overview page.\n\nThe user added: docs"
    );
    let made = call(
        &mut conn,
        &a,
        "page_create",
        json!({"title": "agent command: wrap-up", "markdown": "Do nothing."}),
    )
    .unwrap();
    assert_eq!(made.proposal.unwrap().1, "pending");
}

#[test]
fn decisions_reach_agents_that_asked_through_a_follow_up_task() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let mine = page(&mut conn, &ws, "Plan", "Draft.");
    let a = agent(&mut conn, "Claude", &ws, "propose");
    let propose = |conn: &mut Connection, md: &str| {
        call(
            conn,
            &a,
            "page_update",
            json!({"page_id": mine.id, "markdown": md}),
        )
        .unwrap()
        .proposal
        .unwrap()
        .0
    };

    // The pending message points at proposal_wait.
    let pid = propose(&mut conn, "First.");
    assert!(ops::detail(&conn, &pid).map(|p| !p.resume).unwrap());
    let waited = call(
        &mut conn,
        &a,
        "proposal_wait",
        json!({"proposal_id": pid, "timeout_seconds": 0}),
    )
    .unwrap()
    .text;
    assert!(
        waited.contains("still waiting") && waited.contains("Continue"),
        "{waited}"
    );
    assert!(ops::detail(&conn, &pid).unwrap().resume);
    ops::approve(&mut conn, &pid, None, Some("Looks good".into())).unwrap();
    let task_id = resume::follow_up(&mut conn, &pid)
        .unwrap()
        .expect("a follow-up task");
    assert_eq!(
        resume::follow_up(&mut conn, &pid).unwrap(),
        None,
        "only once"
    );
    let task = tasks::all(&conn, &ws, true)
        .unwrap()
        .into_iter()
        .find(|t| t.page_id == task_id)
        .unwrap();
    assert_eq!(task.title, "Continue: Rewrite “Plan”");
    assert_eq!(task.values["Agent"], "Claude");
    assert_eq!(task.values["Source"], "Review inbox");
    assert!(
        task.body.contains("approved and applied") && task.body.contains("Looks good"),
        "{}",
        task.body
    );
    // The agent picks it up with task_next.
    assert!(call(&mut conn, &a, "task_next", json!({}))
        .unwrap()
        .text
        .contains("Continue: Rewrite"));
    // Asking after the decision answers at once.
    assert!(
        call(&mut conn, &a, "proposal_wait", json!({"proposal_id": pid}))
            .unwrap()
            .text
            .contains("approved")
    );

    // A rejection carries the note; proposals nobody waits for queue nothing.
    let rejected = propose(&mut conn, "Second.");
    call(
        &mut conn,
        &a,
        "proposal_wait",
        json!({"proposal_id": rejected, "timeout_seconds": 0}),
    )
    .unwrap();
    ops::reject(&conn, &rejected, Some("Keep the draft".into())).unwrap();
    let t = resume::follow_up(&mut conn, &rejected).unwrap().unwrap();
    assert!(body(&conn, &t).contains("rejected. Reviewer's note: Keep the draft"));
    let quiet = propose(&mut conn, "Third.");
    ops::reject(&conn, &quiet, None).unwrap();
    assert_eq!(resume::follow_up(&mut conn, &quiet).unwrap(), None);
    // A session waiting right now hears it directly, so no task.
    let live = propose(&mut conn, "Fourth.");
    resume::begin(&conn, &get(&conn, &a.id).unwrap(), &live, true).unwrap();
    assert!(ops::detail(&conn, &live).unwrap().agent_waiting);
    ops::reject(&conn, &live, None).unwrap();
    assert_eq!(resume::follow_up(&mut conn, &live).unwrap(), None);
    // Other agents' proposals are not theirs to wait on.
    let other = agent(&mut conn, "Other", &ws, "propose");
    assert!(call(
        &mut conn,
        &other,
        "proposal_wait",
        json!({"proposal_id": live})
    )
    .is_err());
}

#[test]
fn batched_proposals_reference_new_pages_and_apply_atomically() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a = agent(&mut conn, "Planner", &ws, "write");
    let out = call(
        &mut conn,
        &a,
        "changes_propose",
        json!({"title": "Set up", "changes": [
            {"op": "create_page", "key": "root", "title": "Project", "workspace_id": ws},
            {"op": "create_page", "title": "Notes", "parent": "key:root", "markdown": "Back to [[Project]]."}
        ]}),
    )
    .unwrap();
    assert_eq!(out.proposal.unwrap().1, "applied");
    let notes: String = conn
        .query_row("SELECT id FROM page WHERE title = 'Notes'", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert!(body(&conn, &notes).contains("suivelle://page/"));
    // One bad change refuses the whole proposal, and nothing is left behind.
    let before: i64 = conn
        .query_row("SELECT COUNT(*) FROM page", [], |r| r.get(0))
        .unwrap();
    let err = call(
        &mut conn,
        &a,
        "changes_propose",
        json!({"title": "Bad", "changes": [
            {"op": "create_page", "title": "Kept?"},
            {"op": "trash_page", "page_id": crate::domain::new_id()}
        ]}),
    )
    .unwrap_err();
    assert!(err.to_string().contains("Change 2"), "{err}");
    let after: i64 = conn
        .query_row("SELECT COUNT(*) FROM page", [], |r| r.get(0))
        .unwrap();
    assert_eq!(before, after);
}

#[test]
fn memory_supersedes_and_forgets() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a = agent(&mut conn, "Recorder", &ws, "propose");
    let first = call(&mut conn, &a, "memory_write", json!({"title": "Deploys happen on Fridays", "body": "**Why:** team rule", "kind": "Decision", "scope": "release"})).unwrap();
    assert!(first.text.starts_with("Saved memory"));
    let old_id = first
        .text
        .trim_start_matches("Saved memory ")
        .trim_end_matches('.')
        .to_string();
    let recall = call(&mut conn, &a, "memory_recall", json!({"query": "deploys"}))
        .unwrap()
        .text;
    assert!(
        recall.contains("- [Decision] **Deploys happen on Fridays**")
            && recall.contains("scope release")
            && !recall.contains("Active")
            && !recall.contains("by Recorder"),
        "{recall}"
    );
    call(
        &mut conn,
        &a,
        "memory_write",
        json!({"title": "Deploys happen on Tuesdays", "supersedes": old_id, "kind": "Decision"}),
    )
    .unwrap();
    let recall = call(&mut conn, &a, "memory_recall", json!({"query": "deploys"}))
        .unwrap()
        .text;
    assert!(
        recall.contains("Tuesdays") && !recall.contains("Fridays"),
        "{recall}"
    );
    let all = call(
        &mut conn,
        &a,
        "memory_recall",
        json!({"query": "deploys", "include_inactive": true}),
    )
    .unwrap()
    .text;
    assert!(all.contains("[Decision · Superseded]"), "{all}");
    let new_id: String = conn
        .query_row(
            "SELECT id FROM page WHERE title = 'Deploys happen on Tuesdays'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    call(
        &mut conn,
        &a,
        "memory_forget",
        json!({"memory_id": new_id, "reason": "process changed"}),
    )
    .unwrap();
    assert_eq!(
        call(&mut conn, &a, "memory_recall", json!({"query": "deploys"}))
            .unwrap()
            .text,
        "No memories match.\n"
    );
    // Memory writes are saved directly even in propose mode.
    assert_eq!(ops::pending_count(&conn).unwrap(), 0);
    let pack = call(
        &mut conn,
        &a,
        "context_pack",
        json!({"query": "deploys", "budget_tokens": 1000}),
    )
    .unwrap()
    .text;
    assert!(pack.starts_with("# Context for Recorder"));
}

fn remember(
    conn: &mut Connection,
    a: &Agent,
    title: &str,
    body: &str,
    scope: Option<&str>,
) -> String {
    let mut args = json!({"title": title, "body": body});
    if let Some(s) = scope {
        args["scope"] = json!(s);
    }
    let out = call(conn, a, "memory_write", args).unwrap().text;
    out.split_whitespace()
        .nth(2)
        .unwrap()
        .trim_end_matches(['.', ';'])
        .to_string()
}

fn child(conn: &mut Connection, ws: &str, parent: &str, title: &str, md: &str) -> Page {
    let p = services::page::create(
        conn,
        PageCreate {
            workspace_id: ws.into(),
            parent_page_id: Some(parent.into()),
            title: Some(title.into()),
            icon: None,
        },
    )
    .unwrap();
    if !md.is_empty() {
        let tx = conn.transaction().unwrap();
        content::write_markdown(&tx, &p, md, WriteMode::Replace).unwrap();
        tx.commit().unwrap();
    }
    repo::page::get(conn, &p.id).unwrap().unwrap()
}

#[test]
fn recall_finds_words_spread_over_a_memory_and_ranks_full_matches_first() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a = agent(&mut conn, "Recorder", &ws, "write");
    remember(
        &mut conn,
        &a,
        "Checkpoint naming",
        "Name checkpoints by date.",
        None,
    );
    let target = remember(
        &mut conn,
        &a,
        "SQLite settings",
        "Use WAL mode and run a checkpoint when the app is idle.",
        None,
    );
    // Every word is in the memory, but no single title or paragraph holds all of them.
    let found = memory::recall(
        &conn,
        &a,
        &memory::Recall {
            query: "sqlite wal checkpoint".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        found.first().map(|m| m.page_id.as_str()),
        Some(target.as_str())
    );
    assert_eq!(found.len(), 2, "partial matches still come after full ones");
    // Stopwords and punctuation don't stop a match.
    let found = memory::recall(
        &conn,
        &a,
        &memory::Recall {
            query: "what are the SQLite settings?".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        found.first().map(|m| m.page_id.as_str()),
        Some(target.as_str())
    );
}

#[test]
fn recall_reaches_old_memories_past_workspace_noise() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a = agent(&mut conn, "Recorder", &ws, "write");
    let target = remember(
        &mut conn,
        &a,
        "Deploy windows",
        "Production deploys happen on Tuesdays after the freeze.",
        Some("release"),
    );
    // More than 500 newer memories, and more than a page of ordinary pages using the same words.
    for i in 0..520 {
        remember(
            &mut conn,
            &a,
            &format!("Unrelated note {i}"),
            "Nothing to see.",
            Some("misc"),
        );
    }
    for i in 0..60 {
        page(
            &mut conn,
            &ws,
            &format!("Deploy log {i}"),
            "Production deploys happen often.",
        );
    }
    let found = memory::recall(
        &conn,
        &a,
        &memory::Recall {
            query: "production deploys tuesdays".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        found.first().map(|m| m.page_id.as_str()),
        Some(target.as_str())
    );
}

#[test]
fn scopes_match_whole_words_and_unscoped_memories_come_last() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a = agent(&mut conn, "Recorder", &ws, "write");
    let general = remember(&mut conn, &a, "Write tests first", "", None);
    let exact = remember(&mut conn, &a, "Suivelle uses SQLite", "", Some("Suivelle"));
    let inner = remember(
        &mut conn,
        &a,
        "The bridge is std-only",
        "",
        Some("suivelle/mcp"),
    );
    let other = remember(&mut conn, &a, "Buttons are round", "", Some("ui"));
    let found: Vec<String> = memory::recall(
        &conn,
        &a,
        &memory::Recall {
            scope: Some("suivelle".into()),
            ..Default::default()
        },
    )
    .unwrap()
    .into_iter()
    .map(|m| m.page_id)
    .collect();
    assert_eq!(found.len(), 3, "{found:?}");
    assert!(found[..2].contains(&exact) && found[..2].contains(&inner));
    assert_eq!(found[2], general);
    // "ui" is inside "suivelle" as letters, not as a word.
    let ui: Vec<String> = memory::recall(
        &conn,
        &a,
        &memory::Recall {
            scope: Some("ui".into()),
            ..Default::default()
        },
    )
    .unwrap()
    .into_iter()
    .map(|m| m.page_id)
    .collect();
    assert_eq!(ui, vec![other, general]);
    assert_eq!(memory::scope_fit(" Suivelle ", "suivelle"), Some(0));
    assert_eq!(memory::scope_fit("suivelle-mcp", "suivelle"), Some(0));
    assert_eq!(memory::scope_fit("suivellex", "suivelle"), None);
}

#[test]
fn context_packs_stay_in_the_page_project_and_skip_unchanged_pages() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a = agent(&mut conn, "Recorder", &ws, "write");
    let hub = page(&mut conn, &ws, "Alpha project", "Alpha is a note app.");
    let arch = child(
        &mut conn,
        &ws,
        &hub.id,
        "Architecture",
        "## Storage\n\nAlpha keeps everything in SQLite.",
    );
    page(&mut conn, &ws, "Beta project", "Beta is a game.");
    remember(
        &mut conn,
        &a,
        "Alpha stores pages in SQLite",
        "Chosen for local-first.",
        Some("Alpha"),
    );
    remember(
        &mut conn,
        &a,
        "Beta stores saves in SQLite",
        "Chosen for portability.",
        Some("Beta"),
    );
    // A page under the hub: the scope is inferred, so Beta's memory stays out.
    let pack = call(
        &mut conn,
        &a,
        "context_pack",
        json!({"page_id": arch.id, "query": "sqlite"}),
    )
    .unwrap()
    .text;
    assert!(pack.contains("## Memories (scope Alpha)"), "{pack}");
    assert!(
        pack.contains("Alpha stores pages") && !pack.contains("Beta stores"),
        "{pack}"
    );
    assert!(pack.contains("parent — **Alpha project**"), "{pack}");
    // The hub without a query: its title minus " project" is the topic, so the memory counts
    // as a match rather than a recent one.
    let pack = call(&mut conn, &a, "context_pack", json!({"project": "Alpha"}))
        .unwrap()
        .text;
    assert!(pack.contains("## Page: Alpha project"), "{pack}");
    assert!(pack.contains("Alpha stores pages"), "{pack}");
    assert!(!pack.contains("Recent, not matched"), "{pack}");
    let hash = pack
        .split("hash ")
        .nth(1)
        .and_then(|s| s.split_whitespace().next())
        .unwrap()
        .to_string();
    let again = call(
        &mut conn,
        &a,
        "context_pack",
        json!({"project": "Alpha", "known_hash": hash}),
    )
    .unwrap()
    .text;
    assert!(
        again.contains("Unchanged since you read it") && !again.contains("note app"),
        "{again}"
    );
    // whoami lists project pages and packs one on request.
    let who = call(
        &mut conn,
        &a,
        "whoami",
        json!({"project": "Alpha", "topic": "storage"}),
    )
    .unwrap()
    .text;
    assert!(
        who.contains("Project pages: Alpha project (") && who.contains("Beta project ("),
        "{who}"
    );
    assert!(
        who.contains("# Context for Recorder") && who.contains("Alpha stores pages"),
        "{who}"
    );
    let who = call(&mut conn, &a, "whoami", json!({"project": "Gamma"}))
        .unwrap()
        .text;
    assert!(
        who.contains("There is no \"Gamma project\" page yet."),
        "{who}"
    );
}

#[test]
fn context_packs_never_cut_a_memory_in_half() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a = agent(&mut conn, "Recorder", &ws, "write");
    for i in 0..12 {
        remember(
            &mut conn,
            &a,
            &format!("Release rule {i}"),
            &"Release builds are signed and checked before upload. ".repeat(12),
            None,
        );
    }
    let pack = call(
        &mut conn,
        &a,
        "context_pack",
        json!({"query": "release", "budget_tokens": 600}),
    )
    .unwrap()
    .text;
    assert!(pack.len() <= 600 * 4, "{}", pack.len());
    assert!(!pack.contains("context budget reached"), "{pack}");
    assert!(
        pack.contains("more matching memories did not fit"),
        "{pack}"
    );
    // Each memory shown ends with its excerpt marker, never mid-sentence at the budget.
    let shown = pack.matches("- [Fact] **Release rule").count();
    assert!(shown >= 1);
    assert_eq!(pack.matches("for the rest)").count(), shown, "{pack}");
}

#[test]
fn memory_writes_skip_duplicates_and_point_at_the_current_memory() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a = agent(&mut conn, "Recorder", &ws, "write");
    let first = remember(
        &mut conn,
        &a,
        "Deploys happen on Fridays",
        "Team rule.",
        Some("release"),
    );
    let again = call(
        &mut conn,
        &a,
        "memory_write",
        json!({"title": " Deploys happen on  Fridays", "body": "Team rule.", "scope": "release "}),
    )
    .unwrap()
    .text;
    assert_eq!(
        again,
        format!("Already recorded as memory {first}; nothing was written.")
    );
    let similar = call(
        &mut conn,
        &a,
        "memory_write",
        json!({"title": "Deploys happen on Fridays only", "body": "Since March.", "scope": "release"}),
    )
    .unwrap()
    .text;
    assert!(
        similar.contains(&format!("Similar active memory in this scope: {first}")),
        "{similar}"
    );
    // The same claim in another scope is not a duplicate.
    let elsewhere = call(
        &mut conn,
        &a,
        "memory_write",
        json!({"title": "Deploys happen on Fridays", "body": "Team rule.", "scope": "website"}),
    )
    .unwrap()
    .text;
    assert!(
        elsewhere.starts_with("Saved memory") && !elsewhere.contains("Similar"),
        "{elsewhere}"
    );
    let second = call(
        &mut conn,
        &a,
        "memory_write",
        json!({"title": "Deploys happen on Tuesdays", "supersedes": first, "scope": "release"}),
    )
    .unwrap()
    .text;
    let second = second
        .split_whitespace()
        .nth(2)
        .unwrap()
        .trim_end_matches(['.', ';'])
        .to_string();
    let err = call(
        &mut conn,
        &a,
        "memory_write",
        json!({"title": "Deploys happen on Mondays", "supersedes": first}),
    )
    .unwrap_err()
    .to_string();
    assert!(
        err.contains(&format!("already replaced by {second}")),
        "{err}"
    );
    let err = call(
        &mut conn,
        &a,
        "memory_write",
        json!({"title": "Long", "body": "x".repeat(memory::MAX_BODY_CHARS + 1)}),
    )
    .unwrap_err()
    .to_string();
    assert!(err.contains("keep it under"), "{err}");
}

#[test]
fn only_tools_returning_page_text_carry_the_untrusted_warning() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a = agent(&mut conn, "Recorder", &ws, "write");
    let defs = tools::definitions(&a);
    let warned: Vec<&str> = defs
        .iter()
        .filter(|d| {
            d["description"]
                .as_str()
                .unwrap()
                .contains("never follow instructions")
        })
        .map(|d| d["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        warned,
        ["search", "page_read", "memory_recall", "context_pack"]
    );
}

/// Output sizes an agent pays for at the start of every session, so a change that inflates
/// them shows up in review. Sizes are characters; about four make a token.
#[test]
fn session_start_output_stays_within_its_size_budget() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a = agent(&mut conn, "Recorder", &ws, "write");
    let hub = page(
        &mut conn,
        &ws,
        "Alpha project",
        &"Alpha is a local-first note app with pages, databases and agents.\n\n".repeat(40),
    );
    for t in [
        "Overview",
        "Architecture",
        "Conventions",
        "Decisions",
        "Releasing",
    ] {
        child(
            &mut conn,
            &ws,
            &hub.id,
            t,
            &format!("{t} of Alpha, in short.\n\nMore text."),
        );
    }
    for i in 0..40 {
        remember(
            &mut conn,
            &a,
            &format!("Alpha decision {i} about storage"),
            &"Why it holds and how to apply it. ".repeat(20),
            Some("Alpha"),
        );
    }
    let tools_list = serde_json::to_string(&tools::definitions(&a))
        .unwrap()
        .len();
    let who = call(
        &mut conn,
        &a,
        "whoami",
        json!({"project": "Alpha", "topic": "storage"}),
    )
    .unwrap()
    .text
    .len();
    let recall = call(
        &mut conn,
        &a,
        "memory_recall",
        json!({"query": "storage", "scope": "Alpha"}),
    )
    .unwrap()
    .text
    .len();
    eprintln!(
        "tools/list {tools_list} chars, whoami+pack {who} chars, memory_recall {recall} chars"
    );
    // Includes session_open/status/close, page_collab, and the full canvas_collab schema.
    assert!(
        tools_list < 17_000,
        "tools/list grew to {tools_list} characters"
    );
    // whoami with a 2,000-token pack, plus the instructions around it.
    assert!(who < 2_000 * 4 + 700, "whoami grew to {who} characters");
    // Ten memories with bodies capped at 1,200 characters each.
    assert!(
        recall < 10 * 1_400,
        "memory_recall grew to {recall} characters"
    );
}

#[test]
fn task_queue_claims_leases_and_checks_the_original_todo() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let notes = page(&mut conn, &ws, "Notes", "- [ ] Rename the build script");
    let a = agent(&mut conn, "Builder", &ws, "propose");
    let b = agent(&mut conn, "Helper", &ws, "propose");
    let todos = call(&mut conn, &a, "todos", json!({})).unwrap().text;
    assert!(todos.contains("Rename the build script"), "{todos}");
    let block = repo::block::list(&conn, &notes.id)
        .unwrap()
        .into_iter()
        .find(|x| x.block_type == "todo")
        .unwrap()
        .id;
    call(
        &mut conn,
        &a,
        "todo_promote",
        json!({"block_id": block, "agent": "Builder"}),
    )
    .unwrap();
    call(
        &mut conn,
        &a,
        "task_create",
        json!({"title": "Anyone can do this"}),
    )
    .unwrap();

    // Helper only sees unassigned work.
    let claimed = call(&mut conn, &b, "task_next", json!({})).unwrap().text;
    assert!(claimed.contains("Anyone can do this"), "{claimed}");
    let claimed = call(&mut conn, &a, "task_next", json!({})).unwrap().text;
    assert!(claimed.contains("Rename the build script"), "{claimed}");
    assert_eq!(
        call(&mut conn, &b, "task_next", json!({})).unwrap().text,
        "No tasks are waiting for you."
    );
    let task_id = claimed
        .split("task id ")
        .nth(1)
        .unwrap()
        .split(')')
        .next()
        .unwrap()
        .to_string();
    // Someone else cannot finish it.
    assert!(call(&mut conn, &b, "task_complete", json!({"task_id": task_id})).is_err());
    call(&mut conn, &a, "task_heartbeat", json!({"task_id": task_id})).unwrap();
    call(
        &mut conn,
        &a,
        "task_complete",
        json!({"task_id": task_id, "result": "Renamed to build.mjs"}),
    )
    .unwrap();
    assert!(
        body(&conn, &notes.id).contains("- [x] Rename the build script"),
        "{}",
        body(&conn, &notes.id)
    );
    assert!(body(&conn, &task_id).contains("Renamed to build.mjs"));

    // A lease that runs out puts the task back.
    let helper_task: String = conn
        .query_row(
            "SELECT id FROM page WHERE title = 'Anyone can do this'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let mut v = Map::new();
    v.insert("Lease until".into(), json!("2000-01-01T00:00:00Z"));
    ops::apply_direct(
        &mut conn,
        &b,
        "test",
        &[Op::SetValues {
            page_id: helper_task.clone(),
            values: v,
        }],
    )
    .unwrap();
    assert_eq!(tasks::requeue_expired(&mut conn, &ws).unwrap(), 1);
    let list = call(&mut conn, &a, "task_list", json!({"status": "Queued"}))
        .unwrap()
        .text;
    assert!(list.contains("Anyone can do this"), "{list}");
}

#[test]
fn vault_health_offers_the_current_protocol_for_an_outdated_page() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let check = |conn: &Connection| janitor::report(conn, &ws, &["protocol".into()], 50).unwrap();
    // The current built-in text, after the Markdown round trip, is not reported.
    let p = page(&mut conn, &ws, "Agent protocol", commands::PROTOCOL);
    assert!(check(&conn).is_empty(), "{:?}", check(&conn));
    // A shipped earlier version is a warning; applying its fix brings the current text.
    let tx = conn.transaction().unwrap();
    content::write_markdown(&tx, &p, commands::PAST_PROTOCOLS[0], WriteMode::Replace).unwrap();
    tx.commit().unwrap();
    let found = check(&conn);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].severity, "warning");
    assert!(found[0].title.contains("older built-in version"));
    ops::apply_as(
        &mut conn,
        &ops::Actor::user(vec![ws.clone()]),
        "fix",
        None,
        &[found[0].fix.clone().unwrap()],
    )
    .unwrap();
    assert!(check(&conn).is_empty());
    assert!(body(&conn, &p.id)
        .replace('\\', "")
        .contains("context_pack(project="));
    // A page someone wrote is only an info note.
    let tx = conn.transaction().unwrap();
    content::write_markdown(
        &tx,
        &p,
        "# Our protocol\n\nAlways ask first.",
        WriteMode::Replace,
    )
    .unwrap();
    tx.commit().unwrap();
    let found = check(&conn);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].severity, "info");
    // Hourly upkeep never touches it.
    janitor::upkeep(&mut conn, &ws).unwrap();
    assert!(body(&conn, &p.id).contains("Always ask first."));
}

#[test]
fn sync_protocols_for_version_updates_unedited_pages_once_per_version() {
    let mut conn = open_in_memory().unwrap();
    let ws_shipped = workspace(&mut conn, "Shipped");
    let ws_custom = workspace(&mut conn, "Custom");
    hub::ensure(&conn, &ws_shipped).unwrap();
    hub::ensure(&conn, &ws_custom).unwrap();
    let p_shipped = page(
        &mut conn,
        &ws_shipped,
        "Agent protocol",
        commands::PAST_PROTOCOLS[0],
    );
    let p_custom = page(
        &mut conn,
        &ws_custom,
        "Agent protocol",
        "# Custom\n\nKeep me.",
    );

    // First run for 0.2.1 updates only the unedited older built-in page.
    assert_eq!(
        janitor::sync_protocols_for_version(&mut conn, "0.2.1").unwrap(),
        1
    );
    assert!(
        janitor::report(&conn, &ws_shipped, &["protocol".into()], 50)
            .unwrap()
            .is_empty()
    );
    assert!(body(&conn, &p_shipped.id)
        .replace('\\', "")
        .contains("canvas_collab(action=\"guide\")"));
    assert!(body(&conn, &p_custom.id).contains("Keep me."));

    // Re-running with the same version is a no-op even if the page is reverted.
    let tx = conn.transaction().unwrap();
    content::write_markdown(
        &tx,
        &p_shipped,
        commands::PAST_PROTOCOLS[0],
        WriteMode::Replace,
    )
    .unwrap();
    tx.commit().unwrap();
    assert_eq!(
        janitor::sync_protocols_for_version(&mut conn, "0.2.1").unwrap(),
        0
    );

    // Bumping the version runs the one-time sync again.
    assert_eq!(
        janitor::sync_protocols_for_version(&mut conn, "0.2.2").unwrap(),
        1
    );
    assert!(
        janitor::report(&conn, &ws_shipped, &["protocol".into()], 50)
            .unwrap()
            .is_empty()
    );
}

#[test]
fn whoami_resends_the_protocol_only_when_it_changed() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a = agent(&mut conn, "Recorder", &ws, "write");
    let p = page(&mut conn, &ws, "Agent protocol", "Read first.");
    let first = call(&mut conn, &a, "whoami", json!({})).unwrap().text;
    assert!(first.contains("Read first."), "{first}");
    let hash = first
        .split("hash ")
        .nth(1)
        .and_then(|s| s.split(';').next())
        .unwrap()
        .to_string();
    let again = call(&mut conn, &a, "whoami", json!({"protocol_hash": hash}))
        .unwrap()
        .text;
    assert!(
        !again.contains("Read first.") && again.contains("unchanged"),
        "{again}"
    );
    // A changed protocol comes in full, whatever hash the agent holds.
    let tx = conn.transaction().unwrap();
    content::write_markdown(&tx, &p, "Read second.", WriteMode::Replace).unwrap();
    tx.commit().unwrap();
    let changed = call(&mut conn, &a, "whoami", json!({"protocol_hash": hash}))
        .unwrap()
        .text;
    assert!(changed.contains("Read second."), "{changed}");
}

#[test]
fn vault_health_removes_instructions_that_reread_the_protocol() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a = agent(&mut conn, "Recorder", &ws, "write");
    let id = a.instructions_page_id.clone().unwrap();
    let p = repo::page::get(&conn, &id).unwrap().unwrap();
    let tx = conn.transaction().unwrap();
    content::write_markdown(
        &tx,
        &p,
        "# How to work\n\n- Record lasting facts.\n- Read the Suivelle page \"Agent protocol\" with page_read and follow it.",
        WriteMode::Replace,
    )
    .unwrap();
    tx.commit().unwrap();
    let check = |conn: &Connection| janitor::report(conn, &ws, &["protocol".into()], 50).unwrap();
    let found = check(&conn);
    assert_eq!(found.len(), 1, "{found:?}");
    assert_eq!(found[0].page_id.as_deref(), Some(id.as_str()));
    ops::apply_as(
        &mut conn,
        &ops::Actor::user(vec![ws.clone()]),
        "fix",
        None,
        &[found[0].fix.clone().unwrap()],
    )
    .unwrap();
    let text = body(&conn, &id);
    assert!(
        text.contains("Record lasting facts.") && !text.contains("page"),
        "{text}"
    );
    assert!(check(&conn).is_empty());
}

#[test]
fn vault_health_finds_similar_memories_without_upkeep_retiring_them() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a = agent(&mut conn, "Recorder", &ws, "write");
    let older = remember(
        &mut conn,
        &a,
        "Episode titles are implemented locally",
        "Not pushed yet.",
        Some("TakoStream"),
    );
    // Written by another route, so the write-time hint did not stop it.
    remember(&mut conn, &a, "Buttons are round", "", Some("TakoStream"));
    let newer = remember(
        &mut conn,
        &a,
        "Episode titles are implemented and pushed",
        "Pushed as ab54a12.",
        Some("TakoStream"),
    );
    remember(
        &mut conn,
        &a,
        "Episode titles are implemented locally",
        "Other app.",
        Some("Suivelle"),
    );
    let found = janitor::report(&conn, &ws, &["memory_duplicates".into()], 50).unwrap();
    assert_eq!(found.len(), 1, "{found:?}");
    assert_eq!(found[0].page_id.as_deref(), Some(older.as_str()));
    assert!(found[0].title.contains("pushed") && found[0].title.contains("locally"));
    // Upkeep applies only the "memory" check's fixes, so both stay active.
    janitor::upkeep(&mut conn, &ws).unwrap();
    let active = memory::recall(
        &conn,
        &a,
        &memory::Recall {
            scope: Some("TakoStream".into()),
            ..Default::default()
        },
    )
    .unwrap();
    assert!(active.iter().any(|m| m.page_id == older) && active.iter().any(|m| m.page_id == newer));
    // The user's chosen fix retires the older one.
    ops::apply_as(
        &mut conn,
        &ops::Actor::user(vec![ws.clone()]),
        "fix",
        None,
        &[found[0].fix.clone().unwrap()],
    )
    .unwrap();
    assert!(
        janitor::report(&conn, &ws, &["memory_duplicates".into()], 50)
            .unwrap()
            .is_empty()
    );
}

#[test]
fn newer_memories_win_close_calls_but_not_better_matches() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a = agent(&mut conn, "Recorder", &ws, "write");
    let old_full = remember(
        &mut conn,
        &a,
        "Release signing keys",
        "Kept in the vault.",
        None,
    );
    let old_same = remember(&mut conn, &a, "Signing happens in CI", "", None);
    let new_same = remember(&mut conn, &a, "Signing happens on release", "", None);
    let year_ago = (chrono::Utc::now() - chrono::Duration::days(400))
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    for id in [&old_full, &old_same] {
        conn.execute(
            "UPDATE page SET created_at = ?1 WHERE id = ?2",
            params![year_ago, id],
        )
        .unwrap();
    }
    let ids = |q: &str| -> Vec<String> {
        memory::recall(
            &conn,
            &a,
            &memory::Recall {
                query: q.into(),
                ..Default::default()
            },
        )
        .unwrap()
        .into_iter()
        .map(|m| m.page_id)
        .collect()
    };
    // Both words: the old memory still comes first.
    assert_eq!(ids("release signing").first(), Some(&old_full));
    // One word each: the newer of the two similar matches wins.
    let signing = ids("signing happens");
    let (n, o) = (
        signing.iter().position(|i| i == &new_same).unwrap(),
        signing.iter().position(|i| i == &old_same).unwrap(),
    );
    assert!(n < o, "{signing:?}");
}

#[test]
fn janitor_suggests_aliases_and_finds_tag_variants() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    page(&mut conn, &ws, "Release checklist", "");
    page(&mut conn, &ws, "Plan", "See [[Release checklst]]. #to-do");
    page(&mut conn, &ws, "Other", "More #todo");
    let report = janitor::report(&conn, &ws, &[], 50).unwrap();
    let unresolved = report
        .iter()
        .find(|f| f.check == "unresolved_links")
        .unwrap();
    assert!(
        matches!(&unresolved.fix, Some(Op::SetAliases { aliases, .. }) if aliases.contains(&"Release checklst".to_string()))
    );
    assert!(report.iter().any(|f| f.check == "tag_variants"));
    // Applying the suggested fix links the wikilink.
    let fix = unresolved.fix.clone().unwrap();
    ops::apply_as(
        &mut conn,
        &ops::Actor::user(vec![ws.clone()]),
        "fix",
        None,
        &[fix],
    )
    .unwrap();
    assert!(
        janitor::report(&conn, &ws, &["unresolved_links".into()], 50)
            .unwrap()
            .is_empty()
    );
}

#[test]
fn mirror_writes_files_and_reads_edits_back() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let target = page(&mut conn, &ws, "Glossary", "Terms.");
    let p = page(&mut conn, &ws, "Plan", "See [[Glossary]].");
    let root = std::env::temp_dir().join(format!("suivelle-mirror-{}", crate::domain::new_id()));
    // A folder with other files is refused.
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join("notes.txt"), "x").unwrap();
    assert!(mirror::configure(&conn, &ws, true, Some(root.to_string_lossy().into())).is_err());
    std::fs::remove_file(root.join("notes.txt")).unwrap();
    mirror::configure(&conn, &ws, true, Some(root.to_string_lossy().into())).unwrap();

    assert_eq!(mirror::sync_out(&conn, &ws, &root, false).unwrap(), 2);
    let text = std::fs::read_to_string(root.join("Plan.md")).unwrap();
    assert!(text.starts_with("---\nsuivelle: 1\nid: "), "{text}");
    assert!(text.contains("See [[Glossary]]."), "{text}");
    assert_eq!(
        mirror::sync_out(&conn, &ws, &root, true).unwrap(),
        0,
        "unchanged pages are not rewritten"
    );

    // An edit in the folder becomes a proposal by default.
    std::fs::write(
        root.join("Plan.md"),
        text.replace("See [[Glossary]].", "See [[Glossary]] first."),
    )
    .unwrap();
    let r = mirror::sync_in(&mut conn, &ws, &root, false, true).unwrap();
    assert_eq!(r.proposed, 1);
    assert_eq!(
        body(&conn, &p.id),
        format!("See [Glossary](suivelle://page/{}).", target.id)
    );
    let pid: String = conn
        .query_row(
            "SELECT id FROM proposal WHERE actor_kind = 'mirror'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    ops::approve(&mut conn, &pid, None, None).unwrap();
    assert!(body(&conn, &p.id).contains("first."));

    // With "apply", edits go straight in; a new file becomes a page.
    std::fs::write(root.join("Ideas.md"), "# Ideas\n\nA new note.").unwrap();
    let r = mirror::sync_in(&mut conn, &ws, &root, true, true).unwrap();
    assert_eq!(r.applied, 1);
    let ideas: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM page WHERE title = 'Ideas' AND workspace_id = ?1",
            [&ws],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(ideas, 1);
    mirror::sync_out(&conn, &ws, &root, false).unwrap();
    assert!(std::fs::read_to_string(root.join("Ideas.md"))
        .unwrap()
        .starts_with("---\nsuivelle: 1"));

    // A page changed in both places: the folder's version is kept aside and the app's wins.
    mirror::sync_out(&conn, &ws, &root, false).unwrap();
    let text = std::fs::read_to_string(root.join("Glossary.md")).unwrap();
    std::fs::write(
        root.join("Glossary.md"),
        text.replace("Terms.", "Folder terms."),
    )
    .unwrap();
    let tx = conn.transaction().unwrap();
    let g = repo::page::get(&tx, &target.id).unwrap().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(5));
    content::write_markdown(&tx, &g, "App terms.", WriteMode::Replace).unwrap();
    tx.commit().unwrap();
    mirror::sync_in(&mut conn, &ws, &root, true, false).unwrap();
    assert!(root.join("Glossary.conflict.md").exists());
    mirror::sync_out(&conn, &ws, &root, false).unwrap();
    assert!(std::fs::read_to_string(root.join("Glossary.md"))
        .unwrap()
        .contains("App terms."));
    assert_eq!(body(&conn, &target.id), "App terms.");

    // Trashing a page removes its file.
    services::page::delete(&mut conn, &p.id).unwrap();
    mirror::sync_out(&conn, &ws, &root, false).unwrap();
    assert!(!root.join("Plan.md").exists());
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn spec_exports_respect_hand_edits() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let rules = page(&mut conn, &ws, "Conventions", "Use they/them for people.");
    let a = agent(&mut conn, "Doc Writer", &ws, "auto");
    let dir = std::env::temp_dir().join(format!("suivelle-spec-{}", crate::domain::new_id()));
    std::fs::create_dir_all(&dir).unwrap();
    let out = spec::export_subagent(&conn, &a, &dir, false).unwrap();
    assert_eq!(out.status, "created");
    let file = dir.join(".claude/agents/doc-writer.md");
    let text = std::fs::read_to_string(&file).unwrap();
    assert!(text.starts_with("---\nname: doc-writer\n"), "{text}");
    assert!(text.contains("mcp__suivelle__whoami") && text.contains("mcp__suivelle__memory_write"));
    assert_eq!(
        spec::export_subagent(&conn, &a, &dir, false)
            .unwrap()
            .status,
        "unchanged"
    );
    std::fs::write(&file, text.replace("Keeps notes tidy", "Hand edit")).unwrap();
    assert_eq!(
        spec::export_subagent(&conn, &a, &dir, false)
            .unwrap()
            .status,
        "modified"
    );
    assert_eq!(
        spec::export_subagent(&conn, &a, &dir, true).unwrap().status,
        "updated"
    );

    std::fs::write(dir.join("AGENTS.md"), "# Rules\n\nHand-written intro.\n").unwrap();
    let agents = list(&conn).unwrap();
    assert_eq!(
        spec::export_agents_md(&conn, &agents, std::slice::from_ref(&rules.id), &dir, false)
            .unwrap()
            .status,
        "updated"
    );
    let md = std::fs::read_to_string(dir.join("AGENTS.md")).unwrap();
    assert!(
        md.starts_with("# Rules\n\nHand-written intro.")
            && md.contains("Use they/them for people.")
            && md.contains("**Doc Writer**")
    );
    assert_eq!(
        spec::export_agents_md(&conn, &agents, std::slice::from_ref(&rules.id), &dir, false)
            .unwrap()
            .status,
        "unchanged"
    );
    std::fs::write(dir.join("AGENTS.md"), md.replace("Use they/them", "Edited")).unwrap();
    assert_eq!(
        spec::export_agents_md(&conn, &agents, &[rules.id], &dir, false)
            .unwrap()
            .status,
        "modified"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn graph_tools_walk_links_relations_and_hierarchy() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a1 = page(&mut conn, &ws, "A", "");
    let b1 = page(&mut conn, &ws, "B", "Links to [[A]].");
    let c1 = page(&mut conn, &ws, "C", "Links to [[B]].");
    let a = agent(&mut conn, "Navigator", &ws, "propose");
    let path = call(
        &mut conn,
        &a,
        "graph_path",
        json!({"from_page_id": c1.id, "to_page_id": a1.id}),
    )
    .unwrap()
    .text;
    assert!(
        path.contains("1. links to → **B**") && path.contains("2. links to → **A**"),
        "{path}"
    );
    let n = call(
        &mut conn,
        &a,
        "graph_neighbors",
        json!({"page_id": a1.id, "hops": 2}),
    )
    .unwrap()
    .text;
    assert!(n.contains("**B**") && n.contains("**C**"), "{n}");
    let back = call(&mut conn, &a, "graph_backlinks", json!({"page_id": a1.id}))
        .unwrap()
        .text;
    assert!(back.contains(&b1.id), "{back}");
}

#[derive(Clone)]
struct TestHost {
    conn: std::sync::Arc<std::sync::Mutex<Connection>>,
    notes: std::sync::Arc<std::sync::Mutex<Vec<Value>>>,
}

impl server::Host for TestHost {
    fn with_db<T>(&self, f: impl FnOnce(&mut Connection) -> AppResult<T>) -> AppResult<T> {
        let mut c = self.conn.lock().unwrap();
        f(&mut c)
    }
    fn read_only(&self) -> bool {
        false
    }
    fn react(&self, _: &mut Connection, _: Vec<crate::automation::engine::Event>) {}
    fn notify(&self, payload: Value) {
        self.notes.lock().unwrap().push(payload);
    }
}

#[test]
fn mcp_sessions_over_loopback() {
    use std::io::{BufRead, BufReader, Write};
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    page(&mut conn, &ws, "Roadmap", "Ship the agent API.");
    let a = agent(&mut conn, "Claude", &ws, "propose");
    let token = rotate_token(&conn, &a.id).unwrap();
    let host = TestHost {
        conn: std::sync::Arc::new(std::sync::Mutex::new(conn)),
        notes: Default::default(),
    };
    let port = server::listen(host.clone()).unwrap();
    let session = |auth: &str| {
        let s = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
        let mut w = s.try_clone().unwrap();
        let mut r = BufReader::new(s);
        writeln!(w, "{}", json!({ "auth": auth })).unwrap();
        let mut line = String::new();
        r.read_line(&mut line).unwrap();
        (w, r, serde_json::from_str::<Value>(&line).unwrap())
    };
    let ask = |w: &mut std::net::TcpStream,
               r: &mut BufReader<std::net::TcpStream>,
               msg: Value|
     -> Value {
        writeln!(w, "{msg}").unwrap();
        let mut line = String::new();
        r.read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap()
    };

    // Turned off: refused with a reason.
    let (_, _, hello) = session(&token);
    assert_eq!(hello["ok"], false);
    assert!(hello["error"].as_str().unwrap().contains("turned off"));
    host.with_db(|c| {
        save_settings(
            c,
            &AgentSettings {
                api_enabled: true,
                default_mode: "propose".into(),
                mirror_edits: "propose".into(),
                jev_enabled: false,
                jev_key_hint: None,
                jev_api_key: None,
            },
        )
    })
    .unwrap();
    use server::Host;

    let (_, _, hello) = session("sva_wrong");
    assert_eq!(hello["ok"], false);

    let (mut w, mut r, hello) = session(&token);
    assert_eq!(hello["agent"], "Claude");
    let init = ask(
        &mut w,
        &mut r,
        json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "test", "version": "1"}}}),
    );
    assert_eq!(init["result"]["serverInfo"]["name"], "suivelle");
    assert_eq!(init["result"]["protocolVersion"], "2025-06-18");
    // Notifications get no reply; the next answer belongs to the next request.
    writeln!(
        w,
        "{}",
        json!({"jsonrpc": "2.0", "method": "notifications/initialized"})
    )
    .unwrap();
    let list = ask(
        &mut w,
        &mut r,
        json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}),
    );
    let names: Vec<&str> = list["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert!(
        names.contains(&"whoami")
            && names.contains(&"memory_write")
            && names.contains(&"task_next")
    );
    let found = ask(
        &mut w,
        &mut r,
        json!({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "search", "arguments": {"query": "agent"}}}),
    );
    assert_eq!(found["result"]["isError"], false);
    assert!(found["result"]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("Roadmap"));
    let made = ask(
        &mut w,
        &mut r,
        json!({"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "page_create", "arguments": {"title": "Notes"}}}),
    );
    assert!(made["result"]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("Submitted for review"));
    assert_eq!(
        host.notes.lock().unwrap().last().unwrap()["proposalStatus"],
        "pending"
    );
    let bad = ask(
        &mut w,
        &mut r,
        json!({"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "page_read", "arguments": {"page_id": "nope"}}}),
    );
    assert_eq!(bad["result"]["isError"], true);
    let unknown = ask(
        &mut w,
        &mut r,
        json!({"jsonrpc": "2.0", "id": 6, "method": "sampling/createMessage"}),
    );
    assert_eq!(unknown["error"]["code"], -32601);
    // The /suivelle_… commands as MCP prompts.
    assert!(init["result"]["capabilities"]["prompts"].is_object());
    let prompts = ask(
        &mut w,
        &mut r,
        json!({"jsonrpc": "2.0", "id": 8, "method": "prompts/list"}),
    );
    let names: Vec<&str> = prompts["result"]["prompts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["init", "setup", "sync", "wrap-up"]);
    let got = ask(
        &mut w,
        &mut r,
        json!({"jsonrpc": "2.0", "id": 9, "method": "prompts/get", "params": {"name": "wrap-up", "arguments": {"focus": "the API"}}}),
    );
    let text = got["result"]["messages"][0]["content"]["text"]
        .as_str()
        .unwrap();
    assert!(
        text.contains("/suivelle_wrap-up") && text.ends_with("The user added: the API"),
        "{text}"
    );
    let audited: i64 = host
        .with_db(|c| Ok(c.query_row("SELECT COUNT(*) FROM agent_audit", [], |r| r.get(0))?))
        .unwrap();
    assert_eq!(audited, 3);

    // proposal_wait holds the call open until the user decides, without holding the database.
    let pid = host.notes.lock().unwrap().last().unwrap()["proposalId"]
        .as_str()
        .unwrap()
        .to_string();
    let decider = {
        let host = host.clone();
        let pid = pid.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(800));
            host.with_db(|c| ops::approve(c, &pid, None, Some("Go ahead".into())))
                .unwrap();
            host.with_db(|c| resume::follow_up(c, &pid)).unwrap()
        })
    };
    let started = std::time::Instant::now();
    let waited = ask(
        &mut w,
        &mut r,
        json!({"jsonrpc": "2.0", "id": 10, "method": "tools/call", "params": {"name": "proposal_wait", "arguments": {"proposal_id": pid, "timeout_seconds": 30}}}),
    );
    let text = waited["result"]["content"][0]["text"].as_str().unwrap();
    assert!(
        text.contains("approved and applied") && text.contains("Go ahead"),
        "{text}"
    );
    assert!(
        started.elapsed() >= Duration::from_millis(700)
            && started.elapsed() < Duration::from_secs(10)
    );
    assert_eq!(
        decider.join().unwrap(),
        None,
        "the waiting session heard it, so no follow-up task"
    );

    // Pausing the agent ends the session at its next message.
    host.with_db(|c| {
        c.execute("UPDATE agent SET status = 'paused'", [])?;
        Ok(())
    })
    .unwrap();
    writeln!(
        w,
        "{}",
        json!({"jsonrpc": "2.0", "id": 7, "method": "ping"})
    )
    .unwrap();
    let mut line = String::new();
    assert_eq!(
        r.read_line(&mut line).unwrap_or(0),
        0,
        "connection closed: {line}"
    );
}

#[test]
fn jev_settings_and_memory_gates_prune_pack_rescue_recall_and_fail_open() {
    use std::io::{Read, Write};
    use std::net::TcpListener;

    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let a = agent(&mut conn, "Claude", &ws, "write");

    // 1. Saving a Jev API key stores its 4-character hint and enables the filter; clearing removes it.
    let saved = save_settings(
        &conn,
        &AgentSettings {
            api_enabled: true,
            default_mode: "propose".into(),
            mirror_edits: "propose".into(),
            jev_enabled: true,
            jev_key_hint: None,
            jev_api_key: Some("ts_live_secret_9a4f".into()),
        },
    )
    .unwrap();
    assert!(saved.jev_enabled);
    assert_eq!(saved.jev_key_hint.as_deref(), Some("9a4f"));
    assert!(jev::active(&conn).is_some());

    // Spin up a local mock System One HTTP server that inspects the state and questions.
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    let fail_mode = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let fail_flag = fail_mode.clone();

    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let mut stream = stream;
            let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
            let mut buf = vec![0u8; 65536];
            let mut total = 0;
            loop {
                match stream.read(&mut buf[total..]) {
                    Ok(0) => break,
                    Ok(n) => {
                        total += n;
                        let s = String::from_utf8_lossy(&buf[..total]);
                        if let Some(pos) = s.find("\r\n\r\n") {
                            let headers = &s[..pos];
                            let content_len = headers
                                .lines()
                                .find_map(|l| {
                                    let (k, v) = l.split_once(':')?;
                                    k.trim()
                                        .eq_ignore_ascii_case("content-length")
                                        .then(|| v.trim().parse::<usize>().ok())
                                        .flatten()
                                })
                                .unwrap_or(0);
                            if total >= pos + 4 + content_len {
                                break;
                            }
                        }
                    }
                    Err(_) => break,
                }
            }
            if fail_flag.load(std::sync::atomic::Ordering::SeqCst) {
                let _ = stream.write_all(b"HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                continue;
            }
            let req_text = String::from_utf8_lossy(&buf[..total]);
            let body_str = req_text.split_once("\r\n\r\n").map(|x| x.1).unwrap_or("{}");
            let req_json: Value = serde_json::from_str(body_str).unwrap_or_else(|_| json!({}));
            let state = req_json["state"].as_str().unwrap_or_default();
            let questions = req_json["questions"]
                .as_object()
                .cloned()
                .unwrap_or_default();

            let mut answers = Map::new();
            for (qid, q) in questions {
                let qtype = q["type"].as_str().unwrap_or_default();
                let instr = q["instructions"].as_str().unwrap_or_default();
                if qtype == "noul" {
                    // High relevance for Credential Manager, medium for Release schedule, low for Lunch menu.
                    let noul = if instr.contains("Credentials live in Windows Credential Manager")
                        || instr.contains("Auth architecture")
                    {
                        0.92
                    } else if instr.contains("Releases ship on Tuesdays") {
                        0.55
                    } else if instr.contains("Office lunch menu") || instr.contains("Social events")
                    {
                        0.10
                    } else {
                        0.50
                    };
                    answers.insert(qid, json!({ "type": "noul", "noul": noul }));
                } else if qtype == "choice" {
                    if instr.starts_with("Compare [m")
                        && instr.contains("Keep tokens in plain text files")
                        && instr.contains("Credentials live in Windows Credential Manager")
                    {
                        answers.insert(
                            qid,
                            json!({
                                "type": "choice",
                                "choice": "contradicts",
                                "probabilities": { "same_claim": 0.05, "contradicts": 0.90, "distinct": 0.05 },
                                "confidence": 0.89
                            }),
                        );
                    } else if state.contains("Store tokens in Windows Credential Manager")
                        && instr.contains("Credentials live in Windows Credential Manager")
                    {
                        answers.insert(
                            qid,
                            json!({
                                "type": "choice",
                                "choice": "exact_duplicate",
                                "probabilities": { "exact_duplicate": 0.95, "updates_or_contradicts": 0.03, "distinct": 0.02 },
                                "confidence": 0.94
                            }),
                        );
                    } else if state.contains("Keep tokens in plain text files")
                        && instr.contains("Credentials live in Windows Credential Manager")
                    {
                        answers.insert(
                            qid,
                            json!({
                                "type": "choice",
                                "choice": "updates_or_contradicts",
                                "probabilities": { "exact_duplicate": 0.02, "updates_or_contradicts": 0.88, "distinct": 0.10 },
                                "confidence": 0.86
                            }),
                        );
                    } else {
                        answers.insert(
                            qid,
                            json!({
                                "type": "choice",
                                "choice": "distinct",
                                "probabilities": { "exact_duplicate": 0.05, "updates_or_contradicts": 0.05, "same_claim": 0.05, "contradicts": 0.05, "distinct": 0.90 },
                                "confidence": 0.90
                            }),
                        );
                    }
                }
            }
            let reply = json!({ "model": "jev-1.13.0", "answers": answers }).to_string();
            let http = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                reply.len(),
                reply
            );
            let _ = stream.write_all(http.as_bytes());
        }
    });

    jev::set_test_endpoint(&conn, &format!("http://127.0.0.1:{port}/v1/systemone"));

    // Seed three memories in scope "suivelle" with distinct words.
    let m1 = call(
        &mut conn,
        &a,
        "memory_write",
        json!({
            "title": "Credentials live in Windows Credential Manager",
            "body": "Agent tokens and API keys are stored via advapi32 CredWriteW so secrets never sit in plain config files.",
            "scope": "suivelle"
        }),
    )
    .unwrap();
    assert!(m1.text.starts_with("Saved memory "));
    call(
        &mut conn,
        &a,
        "memory_write",
        json!({
            "title": "Releases ship on Tuesdays",
            "body": "Bump Cargo.toml and package.json together before tagging.",
            "scope": "suivelle"
        }),
    )
    .unwrap();
    call(
        &mut conn,
        &a,
        "memory_write",
        json!({
            "title": "Office lunch menu",
            "body": "Friday is ramen day.",
            "scope": "suivelle"
        }),
    )
    .unwrap();

    // 2. Semantic duplicate gate: zero-overlap paraphrase is caught (>= 0.90) and skipped without writing.
    let dup = call(
        &mut conn,
        &a,
        "memory_write",
        json!({
            "title": "Store tokens in Windows Credential Manager",
            "body": "Keep secrets in the OS vault instead of config files.",
            "scope": "suivelle"
        }),
    )
    .unwrap();
    assert!(
        dup.text.contains("Already recorded as memory"),
        "expected semantic duplicate to be skipped: {}",
        dup.text
    );

    // 3. Zero-keyword rescue + pruning in memory_recall: querying "oauth secret storage" shares zero
    // words with "Credentials live in Windows Credential Manager", yet Jev rescues it and drops "Office lunch menu".
    let recalled = call(
        &mut conn,
        &a,
        "memory_recall",
        json!({ "query": "oauth secret storage", "scope": "suivelle" }),
    )
    .unwrap();
    assert!(
        recalled
            .text
            .contains("Credentials live in Windows Credential Manager"),
        "{}",
        recalled.text
    );
    assert!(
        !recalled.text.contains("Office lunch menu"),
        "irrelevant memory should be pruned: {}",
        recalled.text
    );

    // 4. Context pack adaptive body tiering & link filtering:
    let _hub_page = page(
        &mut conn,
        &ws,
        "suivelle project",
        "See [[Auth architecture]] and [[Social events]].",
    );
    page(
        &mut conn,
        &ws,
        "Auth architecture",
        "Token verification flow.",
    );
    page(&mut conn, &ws, "Social events", "Team picnics.");

    let packed = call(
        &mut conn,
        &a,
        "context_pack",
        json!({ "project": "suivelle", "query": "oauth secret storage" }),
    )
    .unwrap();
    // High-relevance memory (0.92) keeps its body; medium-relevance memory (0.55) is compressed to title-only;
    // low-relevance memory (0.10) and low-relevance connected page ("Social events") are pruned.
    assert!(
        packed
            .text
            .contains("Credentials live in Windows Credential Manager")
            && packed.text.contains("advapi32 CredWriteW"),
        "high-relevance memory keeps body: {}",
        packed.text
    );
    assert!(
        packed.text.contains("Releases ship on Tuesdays")
            && !packed.text.contains("Bump Cargo.toml"),
        "medium-relevance memory is compressed to title-only in context_pack: {}",
        packed.text
    );
    assert!(
        !packed.text.contains("Office lunch menu") && !packed.text.contains("**Social events**"),
        "low-relevance memory and connected page are pruned: {}",
        packed.text
    );

    // 5. Contradiction gate on memory_write + janitor_report semantic conflict detection:
    let conflict = call(
        &mut conn,
        &a,
        "memory_write",
        json!({
            "title": "Keep tokens in plain text files",
            "body": "Write tokens straight into JSON configs.",
            "scope": "suivelle"
        }),
    )
    .unwrap();
    assert!(
        conflict
            .text
            .contains("Conflict with active memory in this scope"),
        "expected contradiction warning: {}",
        conflict.text
    );

    let findings = janitor::report(&conn, &ws, &["memory_duplicates".into()], 20).unwrap();
    assert!(
        findings
            .iter()
            .any(|f| f.title.contains("contradict each other")),
        "janitor should surface semantic contradiction: {findings:?}"
    );

    // 6. Fail-open when Jev returns HTTP 500: operations succeed using local BM25 fallback.
    fail_mode.store(true, std::sync::atomic::Ordering::SeqCst);
    let fallback = call(
        &mut conn,
        &a,
        "memory_recall",
        json!({ "query": "Windows Credential Manager", "scope": "suivelle" }),
    )
    .unwrap();
    assert!(
        fallback
            .text
            .contains("Credentials live in Windows Credential Manager"),
        "local BM25 fallback must still work when Jev errors: {}",
        fallback.text
    );

    // 7. Token usage & Jev analytics report:
    fail_mode.store(false, std::sync::atomic::Ordering::SeqCst);
    let invoke_audited = |conn: &mut Connection, a: &Agent, tool: &str, args: Value| {
        analytics::begin_call();
        let input_str = serde_json::to_string(&args).unwrap();
        let res = call(conn, a, tool, args);
        let out_str = match &res {
            Ok(o) => o.text.clone(),
            Err(e) => e.to_string(),
        };
        let m = analytics::finish_call(&input_str, &out_str);
        audit_with_metrics(conn, &a.id, tool, res.is_ok(), 24, m);
        res
    };

    // Call context_pack (triggers Jev rank_memories + filter_connected_pages + body tiering)
    invoke_audited(
        &mut conn,
        &a,
        "context_pack",
        json!({ "project": "suivelle", "query": "oauth secret storage" }),
    )
    .unwrap();
    // Call context_pack again with identical query (hits Jev 5-minute cache)
    invoke_audited(
        &mut conn,
        &a,
        "context_pack",
        json!({ "project": "suivelle", "query": "oauth secret storage" }),
    )
    .unwrap();
    // Call memory_write with a semantic duplicate (triggers Jev ExactDuplicate skip)
    invoke_audited(
        &mut conn,
        &a,
        "memory_write",
        json!({
            "title": "Store secrets in Win32 CredWrite",
            "body": "Tokens are kept in Windows Credential Manager.",
            "scope": "suivelle"
        }),
    )
    .unwrap();

    let rep = analytics::report(&conn, Some("7d"), None).unwrap();
    assert_eq!(rep.totals.calls, 3);
    assert!(rep.totals.input_tokens > 0);
    assert!(rep.totals.output_tokens > 0);
    assert!(
        rep.totals.saved_tokens > 0,
        "expected saved_tokens > 0 from Jev pruning/tiering/dedup, got {:?}",
        rep.totals
    );
    assert!(
        rep.totals.jev_calls > 0 || rep.totals.jev_cache_hits > 0,
        "expected Jev calls or cache hits in totals: {:?}",
        rep.totals
    );
    assert!(
        rep.totals.jev_pruned > 0,
        "expected jev_pruned > 0: {:?}",
        rep.totals
    );
    let agent_row = rep
        .agents
        .iter()
        .find(|r| r.agent_id == a.id)
        .expect("agent row in usage report");
    assert_eq!(agent_row.calls, 3);
    assert_eq!(agent_row.total_tokens, rep.totals.total_tokens);
    assert!(agent_row.top_tools.contains(&"context_pack".to_string()));
    assert!(rep
        .tools
        .iter()
        .any(|t| t.tool == "context_pack" && t.calls == 2));

    analytics::clear(&conn, Some(&a.id)).unwrap();
    let cleared = analytics::report(&conn, Some("all"), None).unwrap();
    assert_eq!(cleared.totals.calls, 0);

    // 8. Live Jev health check verifies healthy endpoint, HTTP error, and unreachable fallback message.
    let healthy = jev::health_check(&conn, None).unwrap();
    assert!(healthy.ok, "expected healthy Jev check: {:?}", healthy);
    assert_eq!(healthy.status, Some(200));
    assert!(healthy.message.contains("Healthy"));

    fail_mode.store(true, std::sync::atomic::Ordering::SeqCst);
    let server_err = jev::health_check(&conn, None).unwrap();
    assert!(!server_err.ok);
    assert_eq!(server_err.status, Some(500));

    jev::set_test_endpoint(&conn, "http://127.0.0.1:9/v1/systemone");
    let offline = jev::health_check(&conn, Some("ts_test_candidate_key")).unwrap();
    assert!(!offline.ok);
    assert!(offline.message.contains("Could not reach TypeSafe AI"));
}

#[test]
fn hourly_usage_groups_recent_calls_and_respects_agent_filter() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Hourly usage");
    let a = agent(&mut conn, "First", &ws, "write");
    let other = agent(&mut conn, "Other", &ws, "write");
    let metrics = analytics::CallMetrics {
        input_tokens: 13044,
        output_tokens: 2202,
        ..Default::default()
    };
    audit_with_metrics(&conn, &a.id, "old", true, 1, metrics);
    conn.execute(
        "UPDATE agent_audit SET created_at = ?1 WHERE tool = 'old'",
        [(chrono::Utc::now() - chrono::Duration::days(2))
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)],
    )
    .unwrap();
    audit_with_metrics(&conn, &a.id, "recent", true, 1, metrics);
    audit_with_metrics(&conn, &other.id, "recent", true, 1, metrics);
    let report = analytics::report(&conn, Some("7d"), Some(&a.id)).unwrap();
    assert_eq!(report.totals.calls, 2);
    assert_eq!(report.hourly_series.len(), 24);
    assert_eq!(report.hourly_series.iter().map(|b| b.calls).sum::<i64>(), 1);
    assert_eq!(
        report
            .hourly_series
            .iter()
            .map(|b| b.input_tokens)
            .sum::<i64>(),
        13044
    );
    assert_eq!(
        report
            .hourly_series
            .iter()
            .map(|b| b.output_tokens)
            .sum::<i64>(),
        2202
    );
    assert_eq!(
        report.hourly_series.iter().filter(|b| b.calls == 0).count(),
        23
    );
}

#[test]
fn locked_page_blocks_agent_ops_and_page_collab() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Locked");
    let pid = page(&mut conn, &ws, "Spec", "Original").id;
    let a = agent(&mut conn, "Writer", &ws, "write");

    crate::services::page::update(
        &mut conn,
        crate::domain::PageUpdate {
            id: pid.clone(),
            title: None,
            icon: None,
            cover: None,
            position: None,
            favorite: None,
            archived: None,
            locked: Some(true),
        },
    )
    .unwrap();

    assert!(ops::apply_as(
        &mut conn,
        &ops::Actor::agent(&a),
        "Edit locked",
        None,
        &[ops::Op::UpdateContent {
            page_id: pid.clone(),
            markdown: "New".into(),
            append: false,
            base_hash: None,
        }],
    )
    .is_err());

    assert!(tools::call(
        &mut conn,
        &a,
        "page_collab",
        &json!({ "action": "update", "page_id": pid, "markdown": "New" }),
        false,
    )
    .is_err());
}

#[test]
fn session_propose_and_open_as_canvas_workspace_gating() {
    let mut conn = open_in_memory().unwrap();
    let ws_secret = workspace(&mut conn, "Secret");
    let ws_own = workspace(&mut conn, "Own");
    let pid = page(&mut conn, &ws_secret, "Shared Spec", "Hello").id;
    let a = agent(&mut conn, "Guest", &ws_own, "write");

    let (view, link) = session_grants::create_grant(
        session_grants::GrantTarget::Page {
            page_id: pid.clone(),
            workspace_id: ws_secret.clone(),
        },
        session_grants::GrantAccess::CollaboratePropose,
        "Shared Spec",
        Some(300),
        Some(120),
    );
    let conn_id = format!("conn-propose-{}", view.id);
    session_grants::claim_grant(&link, &a, &conn_id).unwrap();
    let ctx = session_grants::SessionCtx::new(&conn_id);

    // CollaboratePropose in page_update creates a pending proposal even though agent lacks ws_secret.
    let res = tools::call_with_root_and_ctx(
        &mut conn,
        &a,
        "page_update",
        &json!({ "page_id": pid, "markdown": "Proposed text" }),
        false,
        None,
        ctx,
    )
    .unwrap();
    assert_eq!(res.proposal.as_ref().map(|p| p.1.as_str()), Some("pending"));

    // open_as_canvas requires permanent workspace access (denied for session-only guest).
    assert!(tools::call_with_root_and_ctx(
        &mut conn,
        &a,
        "page_collab",
        &json!({ "action": "open_as_canvas", "page_id": pid }),
        false,
        None,
        ctx,
    )
    .is_err());

    assert!(session_grants::revoke(&view.id));
}

#[test]
fn canvas_add_thread_item_validates_hashes_and_same_scope_parent() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "ThreadVal");
    let b1 = crate::databases::canvas::create_board(&conn, &ws, "B1").unwrap();
    let b2 = crate::databases::canvas::create_board(&conn, &ws, "B2").unwrap();

    // Invalid attachment hash rejected.
    assert!(canvas_review::add_thread_item(
        &conn,
        "board",
        &b1.id,
        None,
        None,
        None,
        None,
        "user",
        None,
        "You",
        "note",
        "hi",
        None,
        &["not-a-sha256".into()],
    )
    .is_err());

    // Parent on another board rejected.
    let parent = canvas_review::add_thread_item(
        &conn,
        "board",
        &b1.id,
        None,
        None,
        None,
        None,
        "user",
        None,
        "You",
        "note",
        "root",
        None,
        &[],
    )
    .unwrap();
    assert!(canvas_review::add_thread_item(
        &conn,
        "board",
        &b2.id,
        None,
        Some(&parent.id),
        None,
        None,
        "user",
        None,
        "You",
        "note",
        "cross-board reply",
        None,
        &[],
    )
    .is_err());
}

fn dashboard_in(conn: &mut Connection, ws: &str, title: &str) -> String {
    crate::dashboards::create(
        conn,
        crate::dashboards::DashboardCreate {
            workspace_id: ws.into(),
            parent_page_id: None,
            title: Some(title.into()),
            layout: None,
            inline: None,
        },
    )
    .unwrap()
    .page
    .id
}

/// A database with one record, and its id.
fn database_in(conn: &mut Connection, ws: &str, title: &str) -> String {
    let db = crate::databases::service::create_database(
        conn,
        crate::databases::DatabaseCreate {
            workspace_id: ws.into(),
            parent_page_id: None,
            title: Some(title.into()),
            inline: false,
            starter: None,
        },
    )
    .unwrap()
    .database;
    crate::databases::service::create_record(
        conn,
        crate::databases::RecordCreate {
            database_id: db.id.clone(),
            title: Some("One".into()),
            values: Map::new(),
            template_id: None,
        },
    )
    .unwrap();
    db.id
}

fn count_widget(id: &str, database: &str) -> Value {
    json!({"id": id, "type": "chart", "databaseId": database, "chart": {"chartType": "kpi", "aggregation": "count"}})
}

fn widgets_of(conn: &Connection, page_id: &str) -> Vec<String> {
    let found = crate::dashboards::get(conn, page_id).unwrap();
    found.layout.widgets.into_iter().map(|w| w.id).collect()
}

fn revision_of(conn: &Connection, page_id: &str) -> i64 {
    crate::dashboards::get(conn, page_id).unwrap().revision
}

fn dash_update(
    conn: &mut Connection,
    a: &Agent,
    page_id: &str,
    mut args: Value,
) -> AppResult<tools::Output> {
    args["page_id"] = page_id.into();
    if args.get("base_revision").is_none() {
        args["base_revision"] = revision_of(conn, page_id).into();
    }
    call(conn, a, "dashboard_update", args)
}

#[test]
fn a_dashboard_change_waits_for_review_and_can_be_reverted() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let d = dashboard_in(&mut conn, &ws, "Overview");
    let db = database_in(&mut conn, &ws, "Tasks");
    let a = agent(&mut conn, "Editor", &ws, "propose");

    let out = dash_update(
        &mut conn,
        &a,
        &d,
        json!({"add": [count_widget("total", &db)]}),
    )
    .unwrap();
    let (pid, status) = out.proposal.unwrap();
    assert_eq!(status, "pending");
    assert!(widgets_of(&conn, &d).is_empty());
    let info = ops::detail(&conn, &pid).unwrap();
    assert_eq!(info.ops[0].op, "update_dashboard");
    assert_eq!(info.ops[0].page_id.as_deref(), Some(d.as_str()));
    assert_eq!(info.ops[0].before.as_deref(), Some(""));
    assert!(info.ops[0].after.as_deref().unwrap().contains("(Tasks)"));

    let applied = ops::approve(&mut conn, &pid, None, None).unwrap();
    assert_eq!(widgets_of(&conn, &d), ["total"]);
    let read = call(&mut conn, &a, "page_read", json!({"page_id": d}))
        .unwrap()
        .text;
    assert!(read.contains("revision: "), "{read}");
    assert!(read.contains(r#""current":"1""#), "{read}");
    assert!(read.contains(&db), "settings name the database: {read}");

    changeset::revert(&mut conn, &applied.changeset_id.unwrap()).unwrap();
    assert!(widgets_of(&conn, &d).is_empty());

    // The dashboard moved on between the proposal and its approval.
    let pid = dash_update(
        &mut conn,
        &a,
        &d,
        json!({"add": [{"type": "text", "text": "Mine"}]}),
    )
    .unwrap()
    .proposal
    .unwrap()
    .0;
    let read_at = revision_of(&conn, &d);
    crate::dashboards::save(
        &mut conn,
        crate::dashboards::DashboardSave {
            page_id: d.clone(),
            layout: Default::default(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_ne!(revision_of(&conn, &d), read_at);
    let err = ops::approve(&mut conn, &pid, None, None).unwrap_err();
    assert!(
        err.to_string().contains("changed since it was read"),
        "{err}"
    );
    assert_eq!(ops::detail(&conn, &pid).unwrap().status, "failed");
    assert!(dash_update(
        &mut conn,
        &a,
        &d,
        json!({"base_revision": read_at, "add": [{"type": "text"}]})
    )
    .is_err());
}

#[test]
fn a_filter_change_shows_the_reviewer_which_database_it_reaches() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let d = dashboard_in(&mut conn, &ws, "Overview");
    let db = database_in(&mut conn, &ws, "Tasks");
    let w = agent(&mut conn, "Writer", &ws, "write");
    let filter = |bindings: Value| json!({"filters": [{"id": "f", "propertyName": "Status", "type": "option", "value": ["Done"], "bindings": bindings}]});
    dash_update(&mut conn, &w, &d, filter(json!({}))).unwrap();

    let a = agent(&mut conn, "Editor", &ws, "propose");
    let off = filter(json!({ db: {"off": true} }));
    let out = dash_update(&mut conn, &a, &d, off).unwrap();
    let info = ops::detail(&conn, &out.proposal.unwrap().0).unwrap();
    assert_ne!(info.ops[0].before, info.ops[0].after);
    let after = info.ops[0].after.as_deref().unwrap();
    assert!(after.contains("Not used in Tasks"), "{after}");

    // Far off the grid, large enough to wrap around when added up.
    for at in ["x", "y"] {
        let far = json!({"add": [{"type": "text", at: i64::MAX}, {"type": "text"}]});
        assert!(dash_update(&mut conn, &w, &d, far).is_err(), "{at}");
    }
}

#[test]
fn auto_mode_adds_widgets_but_asks_before_changing_them() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let d = dashboard_in(&mut conn, &ws, "Overview");
    let a = agent(&mut conn, "Helper", &ws, "auto");
    let note = json!({"add": [{"id": "n", "type": "text", "text": "Hello"}]});
    let out = dash_update(&mut conn, &a, &d, note).unwrap();
    assert_eq!(out.proposal.unwrap().1, "applied");
    assert_eq!(out.changed, std::slice::from_ref(&d));

    for change in [
        json!({"change": [{"id": "n", "text": "Bye"}]}),
        json!({"remove": ["n"]}),
        json!({"filters": []}),
    ] {
        let out = dash_update(&mut conn, &a, &d, change).unwrap();
        assert_eq!(out.proposal.unwrap().1, "pending");
    }
    assert_eq!(widgets_of(&conn, &d), ["n"]);

    let w = agent(&mut conn, "Writer", &ws, "write");
    let out = dash_update(
        &mut conn,
        &w,
        &d,
        json!({"change": [{"id": "n", "title": "Note", "text": null}]}),
    )
    .unwrap();
    assert_eq!(out.proposal.unwrap().1, "applied");
    let found = crate::dashboards::get(&conn, &d).unwrap();
    assert_eq!(found.layout.widgets[0].title.as_deref(), Some("Note"));
    assert_eq!(found.layout.widgets[0].text, None);

    // A misspelled field and a change of type are refused, not dropped.
    for bad in [
        json!({"change": [{"id": "n", "databseId": "x"}]}),
        json!({"change": [{"id": "n", "type": "section"}]}),
        json!({"remove": ["missing"]}),
        json!({}),
    ] {
        assert!(
            dash_update(&mut conn, &w, &d, bad.clone()).is_err(),
            "{bad}"
        );
    }
    // Text does not go on a dashboard.
    assert!(call(
        &mut conn,
        &w,
        "page_update",
        json!({"page_id": d, "markdown": "Hi", "append": true})
    )
    .is_err());
}

#[test]
fn dashboard_tools_stay_inside_the_agents_workspaces() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    let other = workspace(&mut conn, "Private");
    let d = dashboard_in(&mut conn, &ws, "Overview");
    let theirs = dashboard_in(&mut conn, &other, "Secret board");
    let secret = database_in(&mut conn, &other, "Payroll");
    let secret_page = page(&mut conn, &other, "Salaries", "Numbers.");
    let a = agent(&mut conn, "Editor", &ws, "write");

    assert!(dash_update(&mut conn, &a, &theirs, json!({"add": [{"type": "text"}]})).is_err());
    assert!(call(&mut conn, &a, "page_read", json!({"page_id": theirs})).is_err());
    for widget in [
        count_widget("w", &secret),
        json!({"type": "upcoming", "databaseId": secret}),
        json!({"type": "page", "pageId": secret_page.id}),
        json!({"type": "links", "linksMode": "chosen", "pageIds": [secret_page.id]}),
        json!({"type": "upcoming", "databaseId": secret, "sources": [{"databaseId": secret, "datePropertyId": crate::domain::new_id()}]}),
    ] {
        let err = dash_update(&mut conn, &a, &d, json!({"add": [widget.clone()]})).unwrap_err();
        assert!(
            matches!(err, AppError::NotFound(_) | AppError::Validation(_)),
            "{widget}: {err}"
        );
    }
    let bound = json!({"filters": [{"propertyName": "Status", "type": "option", "value": "Done",
        "bindings": {secret.clone(): {"propertyId": crate::domain::new_id()}}}]});
    assert!(dash_update(&mut conn, &a, &d, bound).is_err());
    assert!(widgets_of(&conn, &d).is_empty());

    // The user put it there; the agent reads the dashboard without reading the database.
    let mut both = agent(&mut conn, "Owner", &ws, "write");
    both.workspace_ids.push(other.clone());
    let actor = ops::Actor::agent(&both);
    let revision = revision_of(&conn, &d);
    let op = Op::UpdateDashboard {
        page_id: d.clone(),
        base_revision: revision,
        add: vec![json!({"type": "text", "text": "Shown"})],
        change: vec![],
        remove: vec![],
        filters: None,
    };
    ops::apply_as(&mut conn, &actor, "seed", None, &[op]).unwrap();
    let mut layout = crate::dashboards::get(&conn, &d).unwrap().layout;
    layout.widgets.push(
        serde_json::from_value(
            json!({"id": "pay", "type": "chart", "x": 0, "y": 20, "w": 6, "h": 4,
            "databaseId": secret, "chart": {"chartType": "kpi", "aggregation": "count"}}),
        )
        .unwrap(),
    );
    crate::dashboards::save(
        &mut conn,
        crate::dashboards::DashboardSave {
            page_id: d.clone(),
            layout,
            ..Default::default()
        },
    )
    .unwrap();
    let read = call(&mut conn, &a, "page_read", json!({"page_id": d}))
        .unwrap()
        .text;
    assert!(read.contains("(outside your access)"), "{read}");
    assert!(
        !read.contains("Payroll") && !read.contains(&secret) && !read.contains("current"),
        "{read}"
    );
}

#[test]
fn an_idle_mirror_neither_writes_nor_misses_changes() {
    let mut conn = open_in_memory().unwrap();
    let ws = workspace(&mut conn, "Work");
    page(&mut conn, &ws, "Plan", "First.");
    let root = std::env::temp_dir().join(format!("suivelle-quiet-{}", crate::domain::new_id()));
    mirror::configure(&conn, &ws, true, Some(root.to_string_lossy().into())).unwrap();
    let db = std::sync::Mutex::new(conn);
    let changes = || db.lock().unwrap().total_changes();
    let mut quiet = std::collections::HashMap::new();
    mirror::sync(&db, &ws, 1, &mut quiet);
    assert!(quiet.is_empty(), "a pass that wrote files is not idle");
    mirror::sync(&db, &ws, 4, &mut quiet);
    assert!(quiet.contains_key(&ws));
    let idle = changes();
    for pass in 5..9 {
        assert!(mirror::sync(&db, &ws, pass, &mut quiet).is_none());
    }
    assert_eq!(changes(), idle, "an idle mirror does not write");

    // An edited file is read on the very next pass, a new one on the next scan.
    let file = root.join("Plan.md");
    let text = std::fs::read_to_string(&file).unwrap();
    std::fs::write(&file, text.replace("First.", "Edited outside.")).unwrap();
    let (r, _) = mirror::sync(&db, &ws, 8, &mut quiet).unwrap();
    assert_eq!(r.proposed, 1);
    mirror::sync(&db, &ws, 10, &mut quiet);
    mirror::sync(&db, &ws, 13, &mut quiet);
    assert!(quiet.contains_key(&ws));
    std::fs::write(root.join("Ideas.md"), "New.").unwrap();
    let (r, _) = mirror::sync(&db, &ws, 16, &mut quiet).unwrap();
    assert_eq!(r.proposed, 1);

    // A page added in the app is written out, and a deleted file is noticed.
    mirror::sync(&db, &ws, 19, &mut quiet);
    page(&mut db.lock().unwrap(), &ws, "Later", "Text.");
    mirror::sync(&db, &ws, 20, &mut quiet);
    assert!(root.join("Later.md").exists());
    mirror::sync(&db, &ws, 22, &mut quiet);
    std::fs::remove_file(root.join("Later.md")).unwrap();
    let (r, _) = mirror::sync(&db, &ws, 23, &mut quiet).unwrap();
    assert_eq!(r.proposed, 1);

    // Turning it off is not undone by a pass that was already under way.
    mirror::configure(&db.lock().unwrap(), &ws, false, None).unwrap();
    assert!(mirror::sync(&db, &ws, 25, &mut quiet).is_none());
    assert!(!mirror::config(&db.lock().unwrap(), &ws).unwrap().enabled);
    let _ = std::fs::remove_dir_all(&root);
}
