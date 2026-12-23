use super::*;
use crate::database::open_in_memory;
use crate::domain::*;
use crate::services;
use serde_json::json;

fn setup() -> (Connection, Workspace) {
    let mut conn = open_in_memory().unwrap();
    let ws = services::workspace::create(
        &mut conn,
        WorkspaceCreate {
            name: "W".into(),
            icon: None,
            ..Default::default()
        },
    )
    .unwrap();
    (conn, ws)
}

fn make(conn: &mut Connection, ws: &Workspace, parent: Option<&str>) -> AppResult<DashboardDetail> {
    create(
        conn,
        DashboardCreate {
            workspace_id: ws.id.clone(),
            parent_page_id: parent.map(String::from),
            title: Some("Overview".into()),
            layout: None,
            inline: None,
        },
    )
}

fn widget(id: &str, kind: &str, x: i64, y: i64, w: i64, h: i64) -> Widget {
    Widget {
        id: id.into(),
        kind: kind.into(),
        x,
        y,
        w,
        h,
        ..Default::default()
    }
}

fn db_id() -> String {
    new_id()
}

#[test]
fn a_dashboard_is_a_page_with_a_layout_that_round_trips() {
    let (mut conn, ws) = setup();
    let d = make(&mut conn, &ws, None).unwrap();
    assert_eq!(d.page.kind, "dashboard");
    assert_eq!(d.page.title, "Overview");
    assert!(d.layout.widgets.is_empty());

    let mut text = widget("w1", "text", 0, 0, 6, 2);
    text.text = Some("Welcome".into());
    text.title = Some("  ".into());
    let mut chart = widget("w2", "chart", 6, 0, 6, 4);
    chart.database_id = Some(db_id());
    chart.chart = Some(ChartSpec {
        chart_type: "donut".into(),
        ..Default::default()
    });
    let mut linked = widget("w3", "linked_view", 0, 4, 12, 6);
    linked.database_id = Some(db_id());
    linked.view_id = Some(new_id());
    linked.chart = Some(ChartSpec::default());
    let saved = save(
        &mut conn,
        DashboardSave {
            page_id: d.page.id.clone(),
            layout: Layout {
                widgets: vec![text, chart, linked],
                filters: vec![SharedFilter {
                    id: "f1".into(),
                    property_name: " Status ".into(),
                    kind: "option".into(),
                    value: json!("Done"),
                    ..Default::default()
                }],
                ..Default::default()
            },
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        saved.layout.widgets[0].title, None,
        "blank titles are dropped"
    );
    assert!(
        saved.layout.widgets[2].chart.is_none(),
        "settings a widget type does not use are dropped"
    );
    assert_eq!(saved.layout.filters[0].property_name, "Status");

    let loaded = get(&conn, &d.page.id).unwrap();
    assert_eq!(loaded.layout.widgets.len(), 3);
    assert_eq!(
        loaded.layout.widgets[1].chart.as_ref().unwrap().chart_type,
        "donut"
    );
    assert_eq!(loaded.layout.filters.len(), 1);
}

#[test]
fn bad_layouts_are_rejected_without_changing_anything() {
    let (mut conn, ws) = setup();
    let d = make(&mut conn, &ws, None).unwrap();
    let ok = Layout {
        widgets: vec![widget("a", "text", 0, 0, 4, 2)],
        filters: vec![],
        ..Default::default()
    };
    save(
        &mut conn,
        DashboardSave {
            page_id: d.page.id.clone(),
            layout: ok,
            ..Default::default()
        },
    )
    .unwrap();

    let attempts: Vec<Layout> = vec![
        Layout {
            widgets: vec![
                widget("a", "text", 0, 0, 4, 2),
                widget("a", "text", 4, 0, 4, 2),
            ],
            filters: vec![],
            ..Default::default()
        },
        Layout {
            widgets: vec![widget("a", "carousel", 0, 0, 4, 2)],
            filters: vec![],
            ..Default::default()
        },
        Layout {
            widgets: vec![widget("a", "text", 10, 0, 4, 2)],
            filters: vec![],
            ..Default::default()
        },
        Layout {
            widgets: vec![widget("a", "text", 0, 0, 1, 2)],
            filters: vec![],
            ..Default::default()
        },
        Layout {
            widgets: vec![widget("a", "text", 0, -1, 4, 2)],
            filters: vec![],
            ..Default::default()
        },
        Layout {
            widgets: vec![widget("a", "text", 0, 0, 4, 0)],
            filters: vec![],
            ..Default::default()
        },
        Layout {
            widgets: vec![widget("bad id!", "text", 0, 0, 4, 2)],
            filters: vec![],
            ..Default::default()
        },
        Layout {
            widgets: vec![widget("a", "chart", 0, 0, 4, 2)],
            filters: vec![],
            ..Default::default()
        },
        Layout {
            widgets: vec![widget("a", "linked_view", 0, 0, 4, 2)],
            filters: vec![],
            ..Default::default()
        },
        Layout {
            widgets: (0..=MAX_WIDGETS)
                .map(|i| widget(&format!("w{i}"), "text", 0, i as i64, 4, 1))
                .collect(),
            filters: vec![],
            ..Default::default()
        },
        Layout {
            widgets: vec![],
            filters: vec![SharedFilter {
                id: "f".into(),
                property_name: "X".into(),
                kind: "regex".into(),
                value: json!("a"),
                ..Default::default()
            }],
            ..Default::default()
        },
        Layout {
            widgets: vec![],
            filters: vec![SharedFilter {
                id: "f".into(),
                property_name: "X".into(),
                kind: "checkbox".into(),
                value: json!("yes"),
                ..Default::default()
            }],
            ..Default::default()
        },
        Layout {
            widgets: vec![],
            filters: vec![SharedFilter {
                id: "f".into(),
                property_name: "  ".into(),
                kind: "text".into(),
                value: json!("a"),
                ..Default::default()
            }],
            ..Default::default()
        },
    ];
    for (i, layout) in attempts.into_iter().enumerate() {
        assert!(
            save(
                &mut conn,
                DashboardSave {
                    page_id: d.page.id.clone(),
                    layout,
                    ..Default::default()
                }
            )
            .is_err(),
            "attempt {i} should fail"
        );
    }
    let still = get(&conn, &d.page.id).unwrap();
    assert_eq!(
        still.layout.widgets.len(),
        1,
        "failed saves changed nothing"
    );
    assert_eq!(still.layout.widgets[0].id, "a");
}

#[test]
fn dashboards_live_in_pages_but_hold_none() {
    let (mut conn, ws) = setup();
    let parent = services::page::create(
        &mut conn,
        PageCreate {
            workspace_id: ws.id.clone(),
            parent_page_id: None,
            title: Some("Parent".into()),
            icon: None,
        },
    )
    .unwrap();
    let d = make(&mut conn, &ws, Some(&parent.id)).unwrap();
    assert_eq!(d.page.parent_page_id.as_deref(), Some(parent.id.as_str()));
    // A dashboard cannot be a parent, and only dashboards have layouts.
    assert!(make(&mut conn, &ws, Some(&d.page.id)).is_err());
    assert!(get(&conn, &parent.id).is_err());
    assert!(save(
        &mut conn,
        DashboardSave {
            page_id: parent.id.clone(),
            layout: Layout::default(),
            ..Default::default()
        }
    )
    .is_err());

    // Trashing hides it; the layout is kept for a restore.
    let mut layout = Layout::default();
    layout.widgets.push(widget("a", "text", 0, 0, 4, 2));
    save(
        &mut conn,
        DashboardSave {
            page_id: d.page.id.clone(),
            layout,
            ..Default::default()
        },
    )
    .unwrap();
    services::page::delete(&mut conn, &d.page.id).unwrap();
    assert!(get(&conn, &d.page.id).is_err());
    services::page::restore(&mut conn, &d.page.id).unwrap();
    assert_eq!(get(&conn, &d.page.id).unwrap().layout.widgets.len(), 1);
}

#[test]
fn record_widgets_need_a_database_and_keep_only_their_own_settings() {
    let goal: FilterNode = serde_json::from_value(serde_json::json!({
        "propertyId": new_id(), "operator": "=", "value": true
    }))
    .unwrap();
    let full = |kind: &str| {
        let mut w = widget(kind, kind, 0, 0, 4, 2);
        w.database_id = Some(db_id());
        w.goal = Some(goal.clone());
        w.filter = Some(goal.clone());
        w.date_property_id = Some(new_id());
        w.days = Some(14);
        w
    };
    let out = normalize(Layout {
        widgets: vec![full("progress"), full("upcoming"), full("quick_add")],
        filters: vec![],
        ..Default::default()
    })
    .unwrap()
    .widgets;
    assert!(out[0].goal.is_some() && out[0].filter.is_some() && out[0].days.is_none());
    assert_eq!(out[1].days, Some(14));
    assert!(out[1].date_property_id.is_some() && out[1].goal.is_none());
    assert!(out[2].goal.is_none() && out[2].filter.is_none());
    for kind in ["progress", "upcoming", "quick_add"] {
        let mut missing = full(kind);
        missing.database_id = None;
        let layout = Layout {
            widgets: vec![missing],
            filters: vec![],
            ..Default::default()
        };
        assert!(normalize(layout).is_err(), "{kind} needs a database");
    }
    let mut far = full("upcoming");
    far.days = Some(MAX_UPCOMING_DAYS + 1);
    assert!(normalize(Layout {
        widgets: vec![far],
        filters: vec![],
        ..Default::default()
    })
    .is_err());
}

#[test]
fn a_calendar_widget_needs_no_database_and_keeps_only_its_own_settings() {
    let mut agenda = widget("agenda", "calendar", 0, 0, 4, 4);
    agenda.database_id = Some(db_id());
    agenda.calendar_id = Some(new_id());
    agenda.days = Some(7);
    agenda.events = Some(true);
    let mut upcoming = widget("next", "upcoming", 4, 0, 4, 4);
    upcoming.database_id = Some(db_id());
    upcoming.events = Some(true);
    upcoming.calendar_id = Some(new_id());
    let out = normalize(Layout {
        widgets: vec![agenda, upcoming],
        filters: vec![],
        ..Default::default()
    })
    .unwrap()
    .widgets;
    assert!(out[0].database_id.is_none() && out[0].events.is_none());
    assert!(out[0].calendar_id.is_some() && out[0].days == Some(7));
    assert!(out[1].events == Some(true) && out[1].calendar_id.is_none());
}

fn save_layout(
    conn: &mut Connection,
    d: &DashboardDetail,
    w: Vec<Widget>,
) -> AppResult<DashboardSaved> {
    save(
        conn,
        DashboardSave {
            page_id: d.page.id.clone(),
            layout: Layout {
                widgets: w,
                ..Default::default()
            },
            ..Default::default()
        },
    )
}

#[test]
fn a_locked_dashboard_cannot_be_saved() {
    let (mut conn, ws) = setup();
    let d = make(&mut conn, &ws, None).unwrap();
    conn.execute("UPDATE page SET locked = 1 WHERE id = ?1", [&d.page.id])
        .unwrap();
    assert!(save_layout(&mut conn, &d, vec![widget("a", "text", 0, 0, 4, 2)]).is_err());
    assert!(get(&conn, &d.page.id).unwrap().layout.widgets.is_empty());
}

#[test]
fn a_save_based_on_an_older_layout_is_a_conflict() {
    let (mut conn, ws) = setup();
    let d = make(&mut conn, &ws, None).unwrap();
    let first = save_layout(&mut conn, &d, vec![widget("a", "text", 0, 0, 4, 2)]).unwrap();
    assert_eq!(first.revision, d.revision + 1);
    let stale = save(
        &mut conn,
        DashboardSave {
            page_id: d.page.id.clone(),
            expected_revision: Some(d.revision),
            ..Default::default()
        },
    );
    assert_eq!(stale.unwrap_err().code(), "conflict");
    assert_eq!(get(&conn, &d.page.id).unwrap().layout.widgets.len(), 1);
}

#[test]
fn what_cannot_be_read_is_kept_and_written_back() {
    let (mut conn, ws) = setup();
    let d = make(&mut conn, &ws, None).unwrap();
    let set = |conn: &Connection, json: &str| {
        conn.execute(
            "UPDATE dashboard SET layout_json = ?2 WHERE page_id = ?1",
            [&d.page.id, json],
        )
        .unwrap();
    };
    set(
        &conn,
        r#"{"widgets":[{"id":"a","type":"text","x":0,"y":0,"w":4,"h":2,"text":"hi"},
            {"id":"b","type":"hologram","x":4,"y":0,"w":4,"h":2,"beam":7},
            {"id":"c","type":"text","x":"left"}],
            "filters":[{"id":"f","type":"mood","propertyName":"Mood","value":"calm"}]}"#,
    );
    let mut got = get(&conn, &d.page.id).unwrap();
    assert!(!got.unreadable);
    let kinds: Vec<&str> = got.layout.widgets.iter().map(|w| w.kind.as_str()).collect();
    assert_eq!(kinds, ["text", UNSUPPORTED, UNSUPPORTED]);
    got.layout.widgets[1].x = 8;
    save(
        &mut conn,
        DashboardSave {
            page_id: d.page.id.clone(),
            layout: got.layout,
            ..Default::default()
        },
    )
    .unwrap();
    let (json, _) = stored_json(&conn, &d.page.id).unwrap().unwrap();
    let v: Value = serde_json::from_str(&json).unwrap();
    assert_eq!(v["widgets"][1]["type"], "hologram");
    assert_eq!(v["widgets"][1]["beam"], 7);
    assert_eq!(v["widgets"][1]["x"], 8, "it can still be moved");
    assert_eq!(v["filters"][0]["type"], "mood");

    // A damaged document is not mistaken for an empty dashboard.
    set(&conn, "{oops");
    let broken = get(&conn, &d.page.id).unwrap();
    assert!(broken.unreadable);
    assert!(save_layout(&mut conn, &d, vec![]).is_err());
    save(
        &mut conn,
        DashboardSave {
            page_id: d.page.id.clone(),
            start_over: true,
            ..Default::default()
        },
    )
    .unwrap();
    assert!(!get(&conn, &d.page.id).unwrap().unreadable);
    // The damaged document went to history before it was replaced.
    let versions = history::list(&conn, &d.page.id).unwrap();
    history::restore(&mut conn, &versions[0].id).unwrap();
    assert_eq!(stored_json(&conn, &d.page.id).unwrap().unwrap().0, "{oops");
}

#[test]
fn removing_a_widget_leaves_a_version_to_restore() {
    let (mut conn, ws) = setup();
    let d = make(&mut conn, &ws, None).unwrap();
    let mut note = widget("a", "text", 0, 0, 4, 2);
    note.title = Some("Plan".into());
    let both = vec![note, widget("b", "text", 4, 0, 4, 2)];
    save_layout(&mut conn, &d, both).unwrap();
    save_layout(&mut conn, &d, vec![]).unwrap();
    let versions = history::list(&conn, &d.page.id).unwrap();
    assert_eq!(versions[0].block_count, 2);
    let shown = history::get(&conn, &versions[0].id).unwrap();
    assert_eq!(shown.blocks[0].block_type, "text");
    assert_eq!(shown.blocks[0].text, "Plan");
    history::restore(&mut conn, &versions[0].id).unwrap();
    let back = get(&conn, &d.page.id).unwrap();
    assert_eq!(back.layout.widgets.len(), 2);
    assert_eq!(back.layout.widgets[0].title.as_deref(), Some("Plan"));
}

#[test]
fn new_widgets_and_filters_keep_only_valid_settings() {
    let ok = |w: serde_json::Value| normalize_widget(serde_json::from_value(w).unwrap());
    let base = json!({ "id": "a", "x": 0, "y": 0, "w": 4, "h": 2 });
    let with = |extra: serde_json::Value| {
        let mut v = base.clone();
        v.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        v
    };
    assert!(ok(with(json!({ "type": "page" }))).is_err());
    assert!(ok(with(json!({ "type": "page", "pageId": new_id() }))).is_ok());
    let links = ok(with(
        json!({ "type": "links", "linksMode": "recent", "pageIds": [new_id()] }),
    ))
    .unwrap();
    assert!(links.page_ids.is_empty());
    assert!(ok(with(json!({ "type": "text", "tone": "neon" }))).is_err());
    let bar = ok(with(json!({ "type": "chart", "databaseId": new_id(), "target": 5, "chart": { "chartType": "bar" } }))).unwrap();
    assert_eq!(bar.target, None);
    for (kind, value, fine) in [
        ("option", json!(["A", "B"]), true),
        ("date_days", json!({ "preset": "this_week" }), true),
        ("date_days", json!({ "preset": "someday" }), false),
        (
            "date_days",
            json!({ "from": "2026-01-01", "to": "2026-02-01" }),
            true,
        ),
        ("date_days", json!({ "from": "2026-01-01" }), true),
        ("date_days", json!({ "to": "2026-02-01" }), true),
        ("date_days", json!({}), false),
        ("date_days", json!({ "from": "soon" }), false),
        (
            "date_days",
            json!({ "from": "2026-01-01", "to": null }),
            false,
        ),
        (
            "relation",
            json!([{ "id": new_id(), "title": "Atlas", "databaseId": new_id() }]),
            true,
        ),
        ("relation", json!(["Atlas"]), false),
    ] {
        let f = SharedFilter {
            id: "f".into(),
            property_name: "P".into(),
            kind: kind.into(),
            value,
            ..Default::default()
        };
        assert_eq!(normalize_filter(f.clone()).is_ok(), fine, "{f:?}");
        if fine {
            // Kept as sent, including what only the app reads (a related record's databaseId).
            assert_eq!(normalize_filter(f.clone()).unwrap().value, f.value);
        }
    }
}

fn database(
    conn: &mut Connection,
    ws: &Workspace,
    title: &str,
) -> crate::databases::DatabaseDetail {
    crate::databases::service::create_database(
        conn,
        crate::databases::DatabaseCreate {
            workspace_id: ws.id.clone(),
            title: Some(title.into()),
            ..Default::default()
        },
    )
    .unwrap()
}

fn page(conn: &mut Connection, ws: &Workspace, parent: Option<&str>, title: &str) -> Page {
    services::page::create(
        conn,
        PageCreate {
            workspace_id: ws.id.clone(),
            parent_page_id: parent.map(String::from),
            title: Some(title.into()),
            icon: None,
        },
    )
    .unwrap()
}

fn put(conn: &mut Connection, page_id: &str, widgets: Vec<serde_json::Value>) -> Layout {
    save(
        conn,
        DashboardSave {
            page_id: page_id.into(),
            layout: Layout {
                widgets: widgets
                    .into_iter()
                    .map(|w| serde_json::from_value(w).unwrap())
                    .collect(),
                ..Default::default()
            },
            ..Default::default()
        },
    )
    .unwrap()
    .layout
}

fn chart_on(id: &str, db: &str, y: i64) -> serde_json::Value {
    json!({ "id": id, "type": "chart", "x": 0, "y": y, "w": 6, "h": 4, "title": "Open work",
            "databaseId": db, "chart": { "chartType": "kpi" } })
}

fn dashboard_block(conn: &mut Connection, page_id: &str, dashboard: &str) -> Block {
    services::block::create(
        conn,
        BlockCreate {
            page_id: page_id.into(),
            parent_block_id: None,
            block_type: "dashboard".into(),
            data_json: Some(json!({ "pageId": dashboard, "height": 400 }).to_string()),
            after_block_id: None,
        },
    )
    .unwrap()
}

#[test]
fn widgets_link_their_dashboard_to_what_they_show() {
    let (mut conn, ws) = setup();
    let tasks = database(&mut conn, &ws, "Tasks");
    let other = database(&mut conn, &ws, "Bugs");
    let notes = page(&mut conn, &ws, None, "Notes");
    let linked = page(&mut conn, &ws, None, "Linked");
    services::block::create(
        &mut conn,
        BlockCreate {
            page_id: notes.id.clone(),
            parent_block_id: None,
            block_type: "paragraph".into(),
            data_json: None,
            after_block_id: None,
        },
    )
    .unwrap();
    let d = make(&mut conn, &ws, None).unwrap();
    put(
        &mut conn,
        &d.page.id,
        vec![
            chart_on("w1", &tasks.database.id, 0),
            json!({ "id": "w2", "type": "upcoming", "x": 0, "y": 4, "w": 6, "h": 4,
                    "databaseId": tasks.database.id, "sources": [{ "databaseId": other.database.id }] }),
            json!({ "id": "w3", "type": "page", "x": 0, "y": 8, "w": 6, "h": 4, "pageId": notes.id }),
            json!({ "id": "w4", "type": "links", "x": 6, "y": 8, "w": 6, "h": 4, "pageIds": [linked.id, d.page.id] }),
        ],
    );
    let mut targets: Vec<String> = conn
        .prepare("SELECT DISTINCT target_page_id FROM dashboard_link WHERE source_page_id = ?1")
        .unwrap()
        .query_map([&d.page.id], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    targets.sort();
    let mut wanted = vec![
        tasks.page.id.clone(),
        other.page.id.clone(),
        notes.id.clone(),
        linked.id.clone(),
    ];
    wanted.sort();
    assert_eq!(targets, wanted, "itself is left out");

    let back = search::backlinks(&conn, &tasks.page.id).unwrap();
    assert_eq!(back.len(), 2);
    assert_eq!(back[0].source_page_id, d.page.id);
    assert_eq!(
        (back[0].source_block_id.as_str(), back[0].snippet.as_str()),
        ("w1", "Open work")
    );
    assert_eq!(back[1].snippet, "Shown in a dashboard widget");
    let graph = search::link_graph(&conn, &ws.id).unwrap();
    assert!(graph
        .edges
        .contains(&(d.page.id.clone(), tasks.page.id.clone())));
    // A page only a dashboard uses does not stand alone.
    let findings =
        crate::agents::janitor::report(&conn, &ws.id, &["isolated_pages".into()], 50).unwrap();
    assert!(findings
        .iter()
        .all(|f| f.page_id.as_deref() != Some(notes.id.as_str())));
    // A sidebar database is not hidden by a dashboard that shows it.
    assert!(!repo::page::is_hidden_child(&conn, &tasks.page.id).unwrap());

    // A dashboard in the trash stops counting.
    services::page::delete(&mut conn, &d.page.id).unwrap();
    assert!(search::backlinks(&conn, &tasks.page.id).unwrap().is_empty());
    assert!(usage(&conn, std::slice::from_ref(&tasks.database.id))
        .unwrap()
        .is_empty());
}

#[test]
fn odd_stored_layouts_never_break_the_links() {
    let (mut conn, ws) = setup();
    let d = make(&mut conn, &ws, None).unwrap();
    for json in [
        "not json",
        "[]",
        r#"{"widgets":"x"}"#,
        r#"{"widgets":["x",1,null]}"#,
        r#"{"widgets":{"a":"b"}}"#,
        r#"{"widgets":[{"sources":["x"],"pageIds":"y","databaseId":{},"pageId":5}]}"#,
    ] {
        conn.execute("UPDATE dashboard SET layout_json = ?1", [json])
            .unwrap();
        let n: i64 = conn
            .query_row("SELECT COUNT(*) FROM page_link", [], |r| r.get(0))
            .unwrap();
        assert!(n <= 1, "{json}");
        usage(&conn, std::slice::from_ref(&d.page.id)).unwrap();
    }
}

#[test]
fn usage_finds_databases_views_properties_options_and_pages() {
    let (mut conn, ws) = setup();
    let tasks = database(&mut conn, &ws, "Tasks");
    let d = make(&mut conn, &ws, None).unwrap();
    let (prop, option) = (new_id(), new_id());
    let mut layout = put(
        &mut conn,
        &d.page.id,
        vec![chart_on("w1", &tasks.database.id, 0)],
    );
    let bound = new_id();
    layout.filters = vec![serde_json::from_value(json!({
        "id": "f", "propertyName": "Status", "type": "option", "value": "Done",
        "bindings": { bound.clone(): { "propertyId": prop, "optionIds": [option] } }
    }))
    .unwrap()];
    save(
        &mut conn,
        DashboardSave {
            page_id: d.page.id.clone(),
            layout,
            ..Default::default()
        },
    )
    .unwrap();
    for id in [&tasks.database.id, &tasks.page.id, &prop, &option, &bound] {
        let found = usage(&conn, std::slice::from_ref(id)).unwrap();
        assert_eq!(found.len(), 1, "{id}");
        assert_eq!(found[0].page_id, d.page.id);
    }
    assert!(usage(&conn, &[new_id()]).unwrap().is_empty());
    assert!(usage(&conn, &["%".into()]).is_err());
}

#[test]
fn a_dashboard_made_in_a_page_is_listed_only_when_no_block_shows_it() {
    let (mut conn, ws) = setup();
    let host = page(&mut conn, &ws, None, "Home");
    let listed = make(&mut conn, &ws, Some(&host.id)).unwrap();
    let inline = create(
        &mut conn,
        DashboardCreate {
            workspace_id: ws.id.clone(),
            parent_page_id: Some(host.id.clone()),
            title: Some("Inline".into()),
            layout: None,
            inline: Some(true),
        },
    )
    .unwrap();
    let p = placement(&conn, &inline.page.id).unwrap();
    assert!(p.inline && !p.hidden, "no block shows it yet");
    let block = dashboard_block(&mut conn, &host.id, &inline.page.id);
    dashboard_block(&mut conn, &host.id, &listed.page.id);
    assert!(placement(&conn, &inline.page.id).unwrap().hidden);
    assert!(!placement(&conn, &listed.page.id).unwrap().hidden);
    let names = |conn: &Connection| -> Vec<String> {
        repo::page::list_children(conn, &ws.id, Some(&host.id))
            .unwrap()
            .into_iter()
            .map(|p| p.id)
            .collect()
    };
    assert_eq!(names(&conn), std::slice::from_ref(&listed.page.id));

    let p = set_placement(&mut conn, &inline.page.id, None).unwrap();
    assert!(!p.inline && !p.hidden);
    let p = set_placement(&mut conn, &inline.page.id, Some(&host.id)).unwrap();
    assert!(p.inline && p.hidden);
    services::block::delete(&mut conn, &block.id).unwrap();
    assert!(!placement(&conn, &inline.page.id).unwrap().hidden);
    assert_eq!(names(&conn).len(), 2);
}

#[test]
fn search_finds_a_dashboard_by_what_is_written_on_it() {
    let (mut conn, ws) = setup();
    let d = make(&mut conn, &ws, None).unwrap();
    put(
        &mut conn,
        &d.page.id,
        vec![
            json!({ "id": "a", "type": "text", "x": 0, "y": 0, "w": 6, "h": 2, "title": "Quarterly", "text": "Ship the zeppelin" }),
        ],
    );
    let find = |conn: &Connection, q: &str| {
        search::search(
            conn,
            &search::SearchInput {
                workspace_id: ws.id.clone(),
                query: q.into(),
                titles_only: false,
                modified_within_days: None,
                limit: None,
                offset: None,
            },
        )
        .unwrap()
    };
    for q in ["zeppelin", "quarterly"] {
        assert_eq!(find(&conn, q)[0].page_id, d.page.id, "{q}");
    }
    conn.execute("DELETE FROM search_fts", []).unwrap();
    conn.execute("DELETE FROM search_doc", []).unwrap();
    search::index::rebuild_workspace(&conn, &ws.id).unwrap();
    assert_eq!(find(&conn, "zeppelin").len(), 1);
    put(&mut conn, &d.page.id, vec![]);
    assert!(find(&conn, "zeppelin").is_empty());
}

#[test]
fn copies_share_databases_and_follow_what_was_copied_with_them() {
    use crate::services::duplicate::{apply_template, duplicate, PageDuplicate};
    let (mut conn, ws) = setup();
    let tasks = database(&mut conn, &ws, "Tasks");
    let root = page(&mut conn, &ws, None, "Project");
    let child = page(&mut conn, &ws, Some(&root.id), "Spec");
    let outside = page(&mut conn, &ws, None, "Outside");
    let d = create(
        &mut conn,
        DashboardCreate {
            workspace_id: ws.id.clone(),
            parent_page_id: Some(root.id.clone()),
            title: Some("Board".into()),
            layout: None,
            inline: Some(true),
        },
    )
    .unwrap();
    dashboard_block(&mut conn, &root.id, &d.page.id);
    put(
        &mut conn,
        &d.page.id,
        vec![
            chart_on("w1", &tasks.database.id, 0),
            json!({ "id": "w2", "type": "links", "x": 0, "y": 4, "w": 6, "h": 2, "pageIds": [child.id, outside.id] }),
        ],
    );
    let copy = duplicate(
        &mut conn,
        PageDuplicate {
            id: root.id.clone(),
            beside: true,
            include_children: true,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(copy.pages, 3);
    let block = repo::block::list(&conn, &copy.page.id).unwrap();
    let data: serde_json::Value = serde_json::from_str(&block[0].data_json).unwrap();
    let new_dashboard = data["pageId"].as_str().unwrap().to_string();
    assert_ne!(new_dashboard, d.page.id);
    let p = placement(&conn, &new_dashboard).unwrap();
    assert!(p.inline && p.hidden);
    let made = get(&conn, &new_dashboard).unwrap();
    assert_ne!(made.layout.widgets[0].id, "w1");
    assert_eq!(
        made.layout.widgets[0].database_id.as_deref(),
        Some(tasks.database.id.as_str())
    );
    let links = &made.layout.widgets[1].page_ids;
    assert_ne!(links[0], child.id, "the copied page");
    assert_eq!(links[1], outside.id, "not copied, so shared");

    // A template with a dashboard can be applied to an empty page.
    let empty = page(&mut conn, &ws, None, "New project");
    apply_template(&mut conn, &root.id, &empty.id).unwrap();
    assert!(!repo::block::list(&conn, &empty.id).unwrap()[0]
        .data_json
        .contains(&d.page.id));

    // A dashboard on its own.
    let one = duplicate(
        &mut conn,
        PageDuplicate {
            id: d.page.id.clone(),
            beside: true,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(one.page.kind, "dashboard");
    assert_eq!(get(&conn, &one.page.id).unwrap().layout.widgets.len(), 2);

    // Unreadable layouts go across as they are.
    conn.execute(
        "UPDATE dashboard SET layout_json = 'broken' WHERE page_id = ?1",
        [&d.page.id],
    )
    .unwrap();
    let raw = duplicate(
        &mut conn,
        PageDuplicate {
            id: d.page.id.clone(),
            beside: true,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        stored_json(&conn, &raw.page.id).unwrap().unwrap().0,
        "broken"
    );

    let elsewhere = services::workspace::create(
        &mut conn,
        WorkspaceCreate {
            name: "Other".into(),
            icon: None,
            ..Default::default()
        },
    )
    .unwrap();
    let mut across = |id: &str| {
        duplicate(
            &mut conn,
            PageDuplicate {
                id: id.into(),
                target_workspace_id: Some(elsewhere.id.clone()),
                include_children: true,
                ..Default::default()
            },
        )
    };
    let refused = across(&d.page.id).unwrap_err().to_string();
    assert!(refused.contains("databases are not there"), "{refused}");
    // A page goes without the dashboards in it, as it does without its databases.
    assert!(across(&root.id).unwrap().skipped > 0);
}
