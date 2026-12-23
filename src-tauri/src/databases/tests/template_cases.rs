//! The recipe starters: every file is read, what they promise is what they make, and the preview
//! shows it without touching anything.
use super::*;
use crate::dashboards;
use templates::{preview, TemplateInfo};

fn input(ws: &Workspace, id: &str, into: Option<&str>) -> templates::TemplateCreate {
    templates::TemplateCreate {
        workspace_id: ws.id.clone(),
        parent_page_id: None,
        template: id.into(),
        sample_data: true,
        into_page_id: into.map(String::from),
        timezone: Some("Europe/Paris".into()),
    }
}

fn info(id: &str) -> TemplateInfo {
    templates::all().into_iter().find(|t| t.id == id).unwrap()
}

#[test]
fn every_recipe_file_is_listed_and_labelled() {
    let all = templates::all();
    // A file that cannot be read is skipped at run time, so the count is what catches it.
    assert_eq!(all.len(), 28, "13 in Rust, 9 setups and 6 pages");
    for t in &all {
        assert!(!t.name.is_empty() && !t.blurb.is_empty(), "{}", t.id);
        assert!(["work", "life", "pages"].contains(&t.category), "{}", t.id);
        assert_ne!(t.icon, "page", "{} has an icon", t.id);
        assert_eq!(t.page_only, t.category == "pages", "{}", t.id);
        assert_eq!(t.page_only, t.databases.is_empty(), "{}", t.id);
        assert_eq!(t.dashboard, !t.page_only, "{} has a dashboard", t.id);
    }
}

#[test]
fn dashboards_and_calendars_work_with_and_without_examples() {
    let (mut conn, ws) = setup();
    for t in templates::all().iter().filter(|t| !t.page_only) {
        for sample in [true, false] {
            let made = from_template(&mut conn, &ws, t.id, sample);
            let board = dashboards::get(&conn, made.dashboard_page_id.as_ref().unwrap()).unwrap();
            assert!(
                !board.unreadable && board.layout.widgets.len() >= 5,
                "{}",
                t.id
            );
            // Rows are filled edge to edge, and nothing overlaps or was dropped on the way in.
            let mut rows: std::collections::BTreeMap<i64, i64> = Default::default();
            for w in &board.layout.widgets {
                *rows.entry(w.y).or_default() += w.w;
                assert_ne!(w.kind, dashboards::UNSUPPORTED, "{}", t.id);
                assert_eq!(
                    w.database_id.is_none(),
                    w.kind == "calendar",
                    "{} {:?}",
                    t.id,
                    w.title
                );
            }
            assert!(rows.values().all(|w| *w == 12), "{} {rows:?}", t.id);
            assert_eq!(made.calendar_page_id.is_some(), t.calendar.is_some());
            if let Some(calendar) = &made.calendar_page_id {
                let events: i64 = conn
                    .query_row(
                        "SELECT COUNT(*) FROM block WHERE type = 'calendar_event' AND data_json LIKE ?1",
                        [format!("%{calendar}%")],
                        |r| r.get(0),
                    )
                    .unwrap();
                assert_eq!(events > 0, sample, "{}", t.id);
            }
        }
    }
}

#[test]
fn recipes_link_records_and_add_them_up() {
    let (mut conn, ws) = setup();
    let made = from_template(&mut conn, &ws, "budget_planner", true);
    let categories = detail_of(&conn, &made.database_page_ids[0]);
    let rows = all_rows(&conn, &categories, &categories.views[0]);
    let value = |row: &str, prop: &str| {
        let id = &categories
            .properties
            .iter()
            .find(|p| p.name == prop)
            .unwrap()
            .id;
        by_title(&rows, row).values[id].clone()
    };
    assert_eq!(value("Eating out", "Spent"), json!(103.5));
    assert_eq!(value("Eating out", "Left"), json!(-13.5));
    assert_eq!(value("Eating out", "Over"), json!(true));
    assert_eq!(value("Transport", "Over"), json!(false));
}

#[test]
fn a_page_starter_can_fill_an_empty_page_but_nothing_else() {
    let (mut conn, ws) = setup();
    let page = rec_page(&mut conn, &ws, "Tuesday");
    let made =
        templates::create_from_template(&mut conn, input(&ws, "page_daily", Some(&page))).unwrap();
    assert_eq!(made.page_id, page);
    let kept = repo::page::get(&conn, &page).unwrap().unwrap();
    assert_eq!(kept.title, "Tuesday", "the page keeps its own title");
    let blocks = repo::block::list(&conn, &page).unwrap();
    assert!(blocks.iter().any(|b| b.block_type == "todo"));

    // It has content now.
    assert!(
        templates::create_from_template(&mut conn, input(&ws, "page_daily", Some(&page))).is_err()
    );
    assert_eq!(repo::block::list(&conn, &page).unwrap().len(), blocks.len());
    // A setup makes pages of its own, and a locked page stays as it is.
    let empty = rec_page(&mut conn, &ws, "Empty");
    assert!(templates::create_from_template(&mut conn, input(&ws, "crm", Some(&empty))).is_err());
    conn.execute("UPDATE page SET locked = 1 WHERE id = ?1", [&empty])
        .unwrap();
    assert!(
        templates::create_from_template(&mut conn, input(&ws, "page_daily", Some(&empty))).is_err()
    );
    assert!(repo::block::list(&conn, &empty).unwrap().is_empty());
}

#[test]
fn example_events_use_the_zone_asked_for() {
    let (mut conn, ws) = setup();
    let made =
        templates::create_from_template(&mut conn, input(&ws, "student_planner", None)).unwrap();
    let calendar = made.calendar_page_id.unwrap();
    let zones: Vec<String> = conn
        .prepare("SELECT data_json FROM block WHERE type = 'calendar_event'")
        .unwrap()
        .query_map([], |r| r.get::<_, String>(0))
        .unwrap()
        .map(|d| serde_json::from_str::<Value>(&d.unwrap()).unwrap())
        .filter(|d| d["calendarId"] == json!(calendar))
        .map(|d| d["timezone"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(zones.len(), 5);
    assert!(zones.iter().all(|z| z == "Europe/Paris"));
}

#[test]
fn previews_show_what_a_starter_makes() {
    for t in templates::all() {
        let p = preview::build(t.id).unwrap();
        assert_eq!(p.databases.len(), t.databases.len(), "{}", t.id);
        assert!(p.blocks.len() >= 3, "{}", t.id);
        for d in &p.databases {
            assert!(!d.rows.is_empty(), "{}", t.id);
            let first = &d.views[&d.detail.views[0].id];
            assert!(first.iter().any(|(_, ids)| !ids.is_empty()), "{}", t.id);
        }
        let Some(board) = &p.dashboard else {
            assert!(t.page_only);
            continue;
        };
        for w in &board.layout.widgets {
            if ["chart", "progress"].contains(&w.kind.as_str()) {
                let data = &board.charts[&w.id];
                assert!(
                    data.records > 0,
                    "{} {:?} has something to show",
                    t.id,
                    w.title
                );
                assert_eq!(data.met.is_some(), w.kind == "progress");
            }
        }
        assert_eq!(p.calendar.is_some(), t.calendar.is_some());
        if let Some(c) = &p.calendar {
            assert!(
                !c.occurrences.is_empty(),
                "{} has events in the next days",
                t.id
            );
        }
    }
    assert!(preview::build("nope").is_err());
    let trip = info("trip_planner");
    assert_eq!(trip.databases, ["Plans", "Bookings", "Packing list"]);
}

/// Writes the showcase's copy of the starters, which has no backend to build them:
/// `cargo test --lib write_showcase_templates -- --ignored`.
#[test]
#[ignore]
fn write_showcase_templates() {
    let previews: std::collections::BTreeMap<_, _> = templates::all()
        .iter()
        .map(|t| (t.id, preview::build(t.id).unwrap()))
        .collect();
    let out = json!({ "list": templates::all(), "previews": previews });
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../showcase/mock/templates.json"
    );
    std::fs::write(path, out.to_string()).unwrap();
}
