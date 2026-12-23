//! Databases made inside a page: hidden from the page tree exactly while a live page shows them.
use super::*;

fn page(conn: &mut Connection, ws: &Workspace, parent: Option<&str>) -> Page {
    services::page::create(
        conn,
        PageCreate {
            workspace_id: ws.id.clone(),
            parent_page_id: parent.map(String::from),
            title: Some("Notes".into()),
            icon: None,
        },
    )
    .unwrap()
}

fn inline_db(conn: &mut Connection, ws: &Workspace, host: &str, starter: &str) -> DatabaseDetail {
    create_database(
        conn,
        DatabaseCreate {
            workspace_id: ws.id.clone(),
            parent_page_id: Some(host.into()),
            inline: true,
            starter: Some(starter.into()),
            ..Default::default()
        },
    )
    .unwrap()
}

/// Embeds a database in a page the way the editor saves it, and returns the block's id.
fn embed(conn: &mut Connection, host: &str, database_page: &str) -> String {
    let id = new_id();
    services::block::apply_batch(
        conn,
        BlockBatch {
            page_id: host.into(),
            upserts: vec![BlockUpsert {
                id: id.clone(),
                parent_block_id: None,
                block_type: "database_view".into(),
                position: 1.0,
                data_json: json!({ "pageId": database_page, "viewId": null }).to_string(),
                schema_version: BLOCK_SCHEMA_VERSION,
            }],
            delete_ids: vec![],
        },
    )
    .unwrap();
    id
}

fn unembed(conn: &mut Connection, host: &str, block: &str) {
    services::block::apply_batch(
        conn,
        BlockBatch {
            page_id: host.into(),
            upserts: vec![],
            delete_ids: vec![block.into()],
        },
    )
    .unwrap();
}

fn tree(conn: &Connection, ws: &Workspace, parent: Option<&str>) -> Vec<String> {
    repo::page::list_children(conn, &ws.id, parent)
        .unwrap()
        .into_iter()
        .map(|p| p.id)
        .collect()
}

#[test]
fn an_inline_database_is_hidden_only_while_a_live_page_shows_it() {
    let (mut conn, ws) = setup();
    let host = page(&mut conn, &ws, None);
    let db = inline_db(&mut conn, &ws, &host.id, "tasks");
    assert!(db.database.inline);
    let block = embed(&mut conn, &host.id, &db.page.id);

    assert!(tree(&conn, &ws, Some(&host.id)).is_empty());
    let shown = repo::page::get(&conn, &host.id).unwrap().unwrap();
    assert_eq!(shown.child_count, 0, "no expander for a hidden database");
    assert!(database_detail_by_page(&conn, &db.page.id).unwrap().hidden);

    // Removing the block must not strand the records.
    unembed(&mut conn, &host.id, &block);
    assert_eq!(
        tree(&conn, &ws, Some(&host.id)),
        std::slice::from_ref(&db.page.id)
    );
    assert!(!database_detail_by_page(&conn, &db.page.id).unwrap().hidden);

    // Undo puts the block back, and another page that shows it counts as well.
    let block = embed(&mut conn, &host.id, &db.page.id);
    assert!(tree(&conn, &ws, Some(&host.id)).is_empty());
    let other = page(&mut conn, &ws, None);
    embed(&mut conn, &other.id, &db.page.id);
    unembed(&mut conn, &host.id, &block);
    assert!(tree(&conn, &ws, Some(&host.id)).is_empty());
    services::page::delete(&mut conn, &other.id).unwrap();
    assert_eq!(tree(&conn, &ws, Some(&host.id)), [db.page.id]);
}

#[test]
fn ordinary_child_databases_stay_in_the_tree_even_when_embedded() {
    let (mut conn, ws) = setup();
    let host = page(&mut conn, &ws, None);
    let db = create_database(
        &mut conn,
        DatabaseCreate {
            workspace_id: ws.id.clone(),
            parent_page_id: Some(host.id.clone()),
            ..Default::default()
        },
    )
    .unwrap();
    embed(&mut conn, &host.id, &db.page.id);
    assert_eq!(tree(&conn, &ws, Some(&host.id)), [db.page.id]);
}

#[test]
fn a_database_moves_into_a_page_and_back_to_the_sidebar() {
    let (mut conn, ws) = setup();
    let host = page(&mut conn, &ws, None);
    let db = new_db(&mut conn, &ws);
    let set = |conn: &mut Connection, host: Option<&str>| {
        set_inline(
            conn,
            DatabaseSetInline {
                page_id: db.page.id.clone(),
                host_page_id: host.map(String::from),
            },
        )
    };
    embed(&mut conn, &host.id, &db.page.id);
    assert!(set(&mut conn, Some(&host.id)).unwrap().hidden);
    assert_eq!(tree(&conn, &ws, None), std::slice::from_ref(&host.id));
    assert!(!set(&mut conn, None).unwrap().hidden);
    assert_eq!(
        tree(&conn, &ws, Some(&host.id)),
        std::slice::from_ref(&db.page.id)
    );

    // Not into its own record, and out of another database's record it goes to the top level.
    let own = rec(&mut conn, &db, "Own", json!({}));
    assert!(set(&mut conn, Some(&own.page_id)).is_err());
    let elsewhere = new_db(&mut conn, &ws);
    let record = rec(&mut conn, &elsewhere, "Row", json!({}));
    set(&mut conn, Some(&record.page_id)).unwrap();
    let back = set(&mut conn, None).unwrap();
    assert_eq!(back.page.parent_page_id, None);

    conn.execute("UPDATE page SET locked = 1 WHERE id = ?1", [&host.id])
        .unwrap();
    assert!(set(&mut conn, Some(&host.id)).is_err());
}

#[test]
fn every_starter_opens_on_a_working_layout() {
    let (mut conn, ws) = setup();
    let host = page(&mut conn, &ws, None);
    for starter in STARTERS {
        let db = inline_db(&mut conn, &ws, &host.id, starter);
        let first = &db.views[0];
        let want = if *starter == "tasks" {
            "table"
        } else {
            starter
        };
        assert_eq!(first.view_type, want);
        assert!(db.views.iter().any(|v| v.view_type == "table"));
        assert!(db.views.iter().all(|v| v.view_type != "canvas"));
        for v in &db.views {
            match v.view_type.as_str() {
                "board" => assert!(v.config.group.is_some(), "{starter}: board has columns"),
                "calendar" | "timeline" => {
                    assert!(v.config.date_property_id.is_some(), "{starter}: has a date")
                }
                _ => {}
            }
        }
    }
    let page_db = create_database(
        &mut conn,
        DatabaseCreate {
            workspace_id: ws.id.clone(),
            starter: Some("board".into()),
            ..Default::default()
        },
    )
    .unwrap();
    let kinds: Vec<_> = page_db.views.iter().map(|v| v.view_type.as_str()).collect();
    assert_eq!(kinds, ["board", "table", "canvas"]);
    assert!(create_database(
        &mut conn,
        DatabaseCreate {
            workspace_id: ws.id,
            starter: Some("nope".into()),
            ..Default::default()
        },
    )
    .is_err());
}

#[test]
fn a_whole_database_window_ignores_the_saved_view_and_goes_by_date() {
    let (mut conn, ws) = setup();
    let db = new_db(&mut conn, &ws);
    let due = add(&mut conn, &db, "Due", "date", None);
    for (title, day) in [
        ("Later", "2026-03-09"),
        ("Late", "2026-02-01"),
        ("Far", "2027-01-01"),
    ] {
        rec(
            &mut conn,
            &db,
            title,
            json!({ due.id.clone(): { "start": day } }),
        );
    }
    let view = detail_of(&conn, &db.page.id).views[0].clone();
    let mut config = view.config.clone();
    config.filter = serde_json::from_value(
        json!({ "propertyId": db.properties[0].id, "operator": "=", "value": "Nothing" }),
    )
    .unwrap();
    update_view(
        &mut conn,
        ViewUpdate {
            view_id: view.id,
            name: None,
            config,
        },
    )
    .unwrap();
    let mut query = RecordQuery {
        database_id: db.database.id.clone(),
        view_id: None,
        group_key: None,
        subgroup_key: None,
        cursor: None,
        limit: None,
        skip_total: true,
        extra_filter: None,
        range: Some(RecordRange {
            property_id: due.id,
            from: Some("0001-01-01".into()),
            to: Some("2026-03-10".into()),
            all_records: true,
        }),
    };
    let titles: Vec<_> = query_records(&conn, &query)
        .unwrap()
        .rows
        .into_iter()
        .map(|r| r.title)
        .collect();
    assert_eq!(titles, ["Late", "Later"]);
    query.range.as_mut().unwrap().all_records = false;
    assert!(query_records(&conn, &query).unwrap().rows.is_empty());
}

#[test]
fn a_copied_page_shares_its_inline_database() {
    let (mut conn, ws) = setup();
    let host = page(&mut conn, &ws, None);
    let db = inline_db(&mut conn, &ws, &host.id, "tasks");
    embed(&mut conn, &host.id, &db.page.id);
    let copy = services::duplicate::duplicate(
        &mut conn,
        services::duplicate::PageDuplicate {
            id: host.id.clone(),
            beside: true,
            include_children: true,
            ..Default::default()
        },
    )
    .unwrap()
    .page;
    assert!(tree(&conn, &ws, Some(&copy.id)).is_empty());
    let blocks = repo::block::list(&conn, &copy.id).unwrap();
    assert!(blocks[0].data_json.contains(&db.page.id));
}
