use crate::{calendar::*, database::open_in_memory, domain::*, services};
use chrono::NaiveDate;
fn setup() -> (rusqlite::Connection, String, String) {
    let mut c = open_in_memory().unwrap();
    let w = services::workspace::create(
        &mut c,
        WorkspaceCreate {
            name: "Calendar tests".into(),
            ..Default::default()
        },
    )
    .unwrap();
    let p = create_collection(&mut c, &w.id, "Personal").unwrap();
    (c, w.id, p.id)
}
fn schedule(id: &str) -> Schedule {
    serde_json::from_value(serde_json::json!({"calendarId":id,"start":"2026-10-13","end":"2026-10-14","allDay":true,"timezone":"Asia/Manila","recurrence":null,"exceptions":[],"links":[],"reminders":[],"location":"","completed":false,"busy":true})).unwrap()
}
fn write(c: &mut rusqlite::Connection, w: &str, data: Schedule) -> Event {
    save(
        c,
        Save {
            workspace_id: w.into(),
            page_id: None,
            revision: None,
            title: "Plan".into(),
            data,
            split_date: None,
        },
    )
    .unwrap()
}
fn day(s: &str) -> NaiveDate {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
}
#[test]
fn deleting_the_calendar_view_preserves_collection_and_events() {
    let (mut c, w, id) = setup();
    write(&mut c, &w, schedule(&id));
    c.execute(
        "DELETE FROM block WHERE page_id=?1 AND type='calendar'",
        [&id],
    )
    .unwrap();
    let result = snapshot(&c, &w, "2026-10-13", "2026-10-14").unwrap();
    assert_eq!(result.collections.len(), 1);
    assert_eq!(result.events.len(), 1);
    write(&mut c, &w, schedule(&id));
}
#[test]
fn exceptions_cannot_extend_a_finished_series_and_import_keeps_notes() {
    let (mut c, w, id) = setup();
    let mut d = schedule(&id);
    d.imported_description = Some("Imported planning notes".into());
    let e = write(&mut c, &w, d.clone());
    assert!(e.notes.contains("Imported planning notes"));
    d.recurrence = Some(Repeat {
        frequency: "daily".into(),
        interval: 1,
        days: vec![],
        until: None,
        count: Some(2),
    });
    d.exceptions.push(Exception {
        date: "2026-10-15".into(),
        cancelled: false,
        start: Some("2026-10-20".into()),
        end: Some("2026-10-21".into()),
    });
    assert!(validate(&d).is_err());
}
#[test]
fn rejects_cross_workspace_calendar_writes() {
    let (mut c, w, id) = setup();
    let other = services::workspace::create(
        &mut c,
        WorkspaceCreate {
            name: "Other".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert!(save(
        &mut c,
        Save {
            workspace_id: other.id,
            page_id: None,
            revision: None,
            title: "Foreign".into(),
            data: schedule(&id),
            split_date: None
        }
    )
    .is_err());
    assert!(snapshot(&c, &w, "2026-10-13", "2026-10-13")
        .unwrap()
        .events
        .is_empty());
}
#[test]
fn reminders_fire_once_and_completed_sessions_stay_quiet() {
    let (mut c, w, id) = setup();
    let mut d = schedule(&id);
    d.all_day = false;
    d.timezone = "UTC".into();
    d.start = chrono::Utc::now().format("%Y-%m-%dT%H:%M").to_string();
    d.end = (chrono::Utc::now() + chrono::Duration::hours(1))
        .format("%Y-%m-%dT%H:%M")
        .to_string();
    d.reminders = vec![0];
    write(&mut c, &w, d.clone());
    assert_eq!(fire_due(&c).unwrap().len(), 1);
    assert!(fire_due(&c).unwrap().is_empty());
    d.completed = true;
    write(&mut c, &w, d);
    assert!(fire_due(&c).unwrap().is_empty());
}
#[test]
fn creates_real_pages_and_refuses_stale_edits() {
    let (mut c, w, id) = setup();
    let e = write(&mut c, &w, schedule(&id));
    assert!(crate::repositories::page::get(&c, &e.page_id)
        .unwrap()
        .is_some());
    let mut d = e.data.clone();
    d.location = "Studio".into();
    let saved = save(
        &mut c,
        Save {
            workspace_id: w.clone(),
            page_id: Some(e.page_id.clone()),
            revision: Some(e.revision),
            title: "Updated".into(),
            data: d.clone(),
            split_date: None,
        },
    )
    .unwrap();
    assert!(saved.revision > e.revision);
    assert!(save(
        &mut c,
        Save {
            workspace_id: w.clone(),
            page_id: Some(e.page_id),
            revision: Some(e.revision),
            title: "Stale".into(),
            data: d,
            split_date: None
        }
    )
    .is_err());
    assert_eq!(
        snapshot(&c, &w, "2026-10-13", "2026-10-13").unwrap().events[0].title,
        "Updated"
    );
}
#[test]
fn all_day_end_is_exclusive() {
    let (mut c, w, id) = setup();
    write(&mut c, &w, schedule(&id));
    assert_eq!(
        snapshot(&c, &w, "2026-10-13", "2026-10-13")
            .unwrap()
            .occurrences
            .len(),
        1
    );
    assert!(snapshot(&c, &w, "2026-10-14", "2026-10-14")
        .unwrap()
        .occurrences
        .is_empty());
}
#[test]
fn monthly_recurrence_skips_missing_dates() {
    let (mut c, w, id) = setup();
    let mut d = schedule(&id);
    d.start = "2026-01-31".into();
    d.end = "2026-02-01".into();
    d.recurrence = Some(Repeat {
        frequency: "monthly".into(),
        interval: 1,
        days: vec![],
        until: None,
        count: Some(3),
    });
    let e = write(&mut c, &w, d);
    let o = occurrences(&e, day("2026-01-01"), day("2026-05-31")).unwrap();
    assert_eq!(
        o.iter().map(|o| o.start.as_str()).collect::<Vec<_>>(),
        vec!["2026-01-31", "2026-03-31", "2026-05-31"]
    );
}
#[test]
fn moving_one_occurrence_keeps_identity_and_series() {
    let (mut c, w, id) = setup();
    let mut d = schedule(&id);
    d.recurrence = Some(Repeat {
        frequency: "daily".into(),
        interval: 1,
        days: vec![],
        until: None,
        count: Some(4),
    });
    d.exceptions.push(Exception {
        date: "2026-10-14".into(),
        cancelled: false,
        start: Some("2026-11-20".into()),
        end: Some("2026-11-21".into()),
    });
    let e = write(&mut c, &w, d);
    let o = occurrences(&e, day("2026-11-01"), day("2026-11-30")).unwrap();
    assert_eq!(o.len(), 1);
    assert_eq!(o[0].original_date, "2026-10-14");
    assert_eq!(e.data.start, "2026-10-13");
}
#[test]
fn rejects_ambiguous_or_missing_local_times() {
    let (_, _, id) = setup();
    let mut d = schedule(&id);
    d.all_day = false;
    d.timezone = "America/New_York".into();
    d.start = "2026-03-08T02:30".into();
    d.end = "2026-03-08T04:00".into();
    assert!(validate(&d).is_err());
    d.start = "2026-11-01T01:30".into();
    d.end = "2026-11-01T03:00".into();
    assert!(validate(&d).is_err());
}
#[test]
fn recurring_wall_time_survives_daylight_saving() {
    let (mut c, w, id) = setup();
    let mut d = schedule(&id);
    d.all_day = false;
    d.timezone = "America/New_York".into();
    d.start = "2026-03-07T09:00".into();
    d.end = "2026-03-07T10:00".into();
    d.recurrence = Some(Repeat {
        frequency: "daily".into(),
        interval: 1,
        days: vec![],
        until: None,
        count: Some(3),
    });
    let e = write(&mut c, &w, d);
    let o = occurrences(&e, day("2026-03-07"), day("2026-03-09")).unwrap();
    assert!(o[0].start.contains("14:00"));
    assert!(o[1].start.contains("13:00"));
}
#[test]
fn calendar_import_rolls_back_the_whole_batch() {
    let (mut c, w, id) = setup();
    let first = Save {
        workspace_id: w.clone(),
        page_id: None,
        revision: None,
        title: "One".into(),
        data: schedule(&id),
        split_date: None,
    };
    let mut bad = schedule(&id);
    bad.end = "2020-01-01".into();
    assert!(import(
        &mut c,
        &w,
        vec![
            first,
            Save {
                workspace_id: w.clone(),
                page_id: None,
                revision: None,
                title: "Bad".into(),
                data: bad,
                split_date: None
            }
        ]
    )
    .is_err());
    assert!(snapshot(&c, &w, "2026-10-13", "2026-10-13")
        .unwrap()
        .events
        .is_empty());
}
#[test]
fn trashing_a_collection_hides_its_events() {
    let (mut c, w, id) = setup();
    write(&mut c, &w, schedule(&id));
    services::page::delete(&mut c, &id).unwrap();
    assert!(snapshot(&c, &w, "2026-10-13", "2026-10-13")
        .unwrap()
        .events
        .is_empty());
}
#[test]
fn split_preserves_earlier_occurrences_and_remaining_count() {
    let (mut c, w, id) = setup();
    let mut d = schedule(&id);
    d.recurrence = Some(Repeat {
        frequency: "daily".into(),
        interval: 1,
        days: vec![],
        until: None,
        count: Some(5),
    });
    let original = write(&mut c, &w, d);
    let mut future = original.data.clone();
    future.start = "2026-10-15".into();
    future.end = "2026-10-16".into();
    save(
        &mut c,
        Save {
            workspace_id: w.clone(),
            page_id: Some(original.page_id),
            revision: Some(original.revision),
            title: "Future".into(),
            data: future,
            split_date: Some("2026-10-15".into()),
        },
    )
    .unwrap();
    let snap = snapshot(&c, &w, "2026-10-13", "2026-10-20").unwrap();
    assert_eq!(snap.events.len(), 2);
    assert_eq!(snap.occurrences.len(), 5);
    assert_eq!(
        snap.events
            .iter()
            .find(|e| e.title == "Future")
            .unwrap()
            .data
            .recurrence
            .as_ref()
            .unwrap()
            .count,
        Some(3)
    );
}

fn page(c: &mut rusqlite::Connection, w: &str) -> Page {
    services::page::create(
        c,
        PageCreate {
            workspace_id: w.into(),
            parent_page_id: None,
            title: Some("Host".into()),
            icon: None,
        },
    )
    .unwrap()
}
/// Saves a calendar block the way the editor does, and returns the block's id.
fn embed(c: &mut rusqlite::Connection, host: &str, calendar: &str) -> String {
    let id = new_id();
    services::block::apply_batch(
        c,
        BlockBatch {
            page_id: host.into(),
            upserts: vec![BlockUpsert {
                id: id.clone(),
                parent_block_id: None,
                block_type: "calendar".into(),
                position: 1.0,
                data_json: serde_json::json!({"sources":[{"kind":"calendar","pageId":calendar}]})
                    .to_string(),
                schema_version: BLOCK_SCHEMA_VERSION,
            }],
            delete_ids: vec![],
        },
    )
    .unwrap();
    id
}
fn unembed(c: &mut rusqlite::Connection, host: &str, block: &str) {
    services::block::apply_batch(
        c,
        BlockBatch {
            page_id: host.into(),
            upserts: vec![],
            delete_ids: vec![block.into()],
        },
    )
    .unwrap();
}
fn tree(c: &rusqlite::Connection, w: &str, parent: &str) -> Vec<String> {
    crate::repositories::page::list_children(c, w, Some(parent))
        .unwrap()
        .into_iter()
        .map(|p| p.id)
        .collect()
}

#[test]
fn a_calendar_in_a_page_is_hidden_only_while_a_live_page_shows_it() {
    let (mut c, w, _) = setup();
    let host = page(&mut c, &w);
    let cal = create_collection_under(&mut c, &w, "Trip", Some(&host.id)).unwrap();
    // Its own block lists it, which must not count.
    assert_eq!(tree(&c, &w, &host.id), std::slice::from_ref(&cal.id));

    let block = embed(&mut c, &host.id, &cal.id);
    assert!(tree(&c, &w, &host.id).is_empty());
    assert!(placement(&c, &cal.id).unwrap().hidden);

    unembed(&mut c, &host.id, &block);
    assert_eq!(tree(&c, &w, &host.id), std::slice::from_ref(&cal.id));

    // Undo hides it again, and a second page showing it keeps it hidden until that page is trashed.
    let block = embed(&mut c, &host.id, &cal.id);
    let other = page(&mut c, &w);
    embed(&mut c, &other.id, &cal.id);
    unembed(&mut c, &host.id, &block);
    assert!(tree(&c, &w, &host.id).is_empty());
    services::page::delete(&mut c, &other.id).unwrap();
    assert_eq!(tree(&c, &w, &host.id), [cal.id]);
}

#[test]
fn a_calendar_moves_to_the_sidebar_and_back_into_a_page() {
    let (mut c, w, id) = setup();
    let host = page(&mut c, &w);
    embed(&mut c, &host.id, &id);
    assert!(set_placement(&mut c, &id, Some(&host.id)).unwrap().hidden);
    assert!(tree(&c, &w, &host.id).is_empty());
    let shown = set_placement(&mut c, &id, None).unwrap();
    assert!(!shown.hidden && !shown.inline);
    assert_eq!(tree(&c, &w, &host.id), std::slice::from_ref(&id));
    let event = write(&mut c, &w, schedule(&id));
    assert!(set_placement(&mut c, &id, Some(&event.page_id)).is_err());
    assert!(set_placement(&mut c, &host.id, None).is_err());
}

#[test]
fn a_large_workspace_keeps_the_events_in_view() {
    let (mut c, w, id) = setup();
    let old: Vec<Save> = (0..5000)
        .map(|_| {
            let mut data = schedule(&id);
            data.start = "2020-01-05".into();
            data.end = "2020-01-06".into();
            Save {
                workspace_id: w.clone(),
                page_id: None,
                revision: None,
                title: "Old".into(),
                data,
                split_date: None,
            }
        })
        .collect();
    let mut old = old.into_iter().peekable();
    while old.peek().is_some() {
        import(&mut c, &w, old.by_ref().take(1000).collect()).unwrap();
    }
    let current = write(&mut c, &w, schedule(&id));
    let mut series = schedule(&id);
    series.start = "2019-03-01".into();
    series.end = "2019-03-02".into();
    series.recurrence = Some(Repeat {
        frequency: "daily".into(),
        interval: 1,
        days: vec![],
        until: None,
        count: None,
    });
    let series = write(&mut c, &w, series);
    let mut moved = schedule(&id);
    moved.start = "2027-05-01".into();
    moved.end = "2027-05-02".into();
    moved.recurrence = Some(Repeat {
        frequency: "daily".into(),
        interval: 1,
        days: vec![],
        until: None,
        count: None,
    });
    moved.exceptions = vec![Exception {
        date: "2027-05-02".into(),
        cancelled: false,
        start: Some("2026-10-13".into()),
        end: Some("2026-10-14".into()),
    }];
    let moved = write(&mut c, &w, moved);

    let result = snapshot(&c, &w, "2026-10-13", "2026-10-14").unwrap();
    assert!(!result.truncated);
    let mut got: Vec<_> = result.events.iter().map(|e| e.page_id.clone()).collect();
    let mut want = vec![current.page_id, series.page_id, moved.page_id];
    got.sort();
    want.sort();
    assert_eq!(got, want);
}

#[test]
fn a_calendar_never_ends_up_where_the_sidebar_cannot_show_it() {
    let (mut c, w, _) = setup();
    let host = page(&mut c, &w);
    let record = page(&mut c, &w);
    c.execute("UPDATE page SET kind='record' WHERE id=?1", [&record.id])
        .unwrap();
    let made = create_collection_under(&mut c, &w, "From a record", Some(&record.id)).unwrap();
    assert_eq!(made.parent_page_id, None);
    assert!(set_placement(&mut c, &made.id, Some(&record.id)).is_err());

    // A block beneath the calendar does not keep it hidden.
    let cal = create_collection_under(&mut c, &w, "Trip", Some(&host.id)).unwrap();
    let event = write(&mut c, &w, schedule(&cal.id));
    let note = services::page::create(
        &mut c,
        PageCreate {
            workspace_id: w.clone(),
            parent_page_id: Some(event.page_id),
            title: Some("Notes".into()),
            icon: None,
        },
    )
    .unwrap();
    embed(&mut c, &note.id, &cal.id);
    assert_eq!(tree(&c, &w, &host.id), std::slice::from_ref(&cal.id));
}

fn duplicate(c: &mut rusqlite::Connection, id: &str) -> Page {
    services::duplicate::duplicate(
        c,
        services::duplicate::PageDuplicate {
            id: id.into(),
            beside: true,
            include_children: true,
            ..Default::default()
        },
    )
    .unwrap()
    .page
}

#[test]
fn a_copied_page_shares_the_calendar_and_adds_no_events() {
    let (mut c, w, _) = setup();
    let host = page(&mut c, &w);
    let cal = create_collection_under(&mut c, &w, "Trip", Some(&host.id)).unwrap();
    embed(&mut c, &host.id, &cal.id);
    write(&mut c, &w, schedule(&cal.id));
    // Listed in the sidebar or not, it is the page's content that is copied, not the calendar.
    for in_sidebar in [false, true] {
        let target = (!in_sidebar).then_some(host.id.as_str());
        set_placement(&mut c, &cal.id, target).unwrap();
        let copy = duplicate(&mut c, &host.id);
        assert!(tree(&c, &w, &copy.id).is_empty());
        let shown = snapshot(&c, &w, "2026-10-13", "2026-10-14").unwrap();
        assert_eq!((shown.collections.len(), shown.events.len()), (2, 1));
    }
}

#[test]
fn a_page_copied_to_another_workspace_takes_its_calendar_along() {
    let (mut c, w, _) = setup();
    let other = services::workspace::create(
        &mut c,
        WorkspaceCreate {
            name: "Other".into(),
            icon: None,
            ..Default::default()
        },
    )
    .unwrap()
    .id;
    let host = page(&mut c, &w);
    let cal = create_collection_under(&mut c, &w, "Trip", Some(&host.id)).unwrap();
    write(&mut c, &w, schedule(&cal.id));
    services::duplicate::duplicate(
        &mut c,
        services::duplicate::PageDuplicate {
            id: host.id,
            include_children: true,
            target_workspace_id: Some(other.clone()),
            ..Default::default()
        },
    )
    .unwrap();
    let there = snapshot(&c, &other, "2026-10-13", "2026-10-14").unwrap();
    assert_eq!((there.collections.len(), there.events.len()), (1, 1));
}

#[test]
fn duplicating_a_calendar_makes_a_second_one_with_its_own_events() {
    let (mut c, w, id) = setup();
    write(&mut c, &w, schedule(&id));
    let copy = duplicate(&mut c, &id);
    let shown = snapshot_selected(
        &c,
        &w,
        "2026-10-13",
        "2026-10-14",
        Some(vec![copy.id.clone()]),
        false,
    )
    .unwrap();
    assert_eq!(shown.events.len(), 1);
    assert_eq!(shown.events[0].data.calendar_id, copy.id);
    let all = snapshot(&c, &w, "2026-10-13", "2026-10-14").unwrap();
    assert_eq!((all.collections.len(), all.events.len()), (2, 2));
    let block = crate::repositories::block::list(&c, &copy.id).unwrap();
    assert!(block[0].data_json.contains(&copy.id) && !block[0].data_json.contains(&id));
}

#[test]
fn a_long_reminder_reaches_an_all_day_event_a_month_ahead() {
    let (mut c, w, id) = setup();
    for timezone in ["UTC", "Pacific/Kiritimati", "Pacific/Pago_Pago"] {
        let mut d = schedule(&id);
        d.timezone = timezone.into();
        let zone: chrono_tz::Tz = timezone.parse().unwrap();
        // Due within the last day: 30 days before nine in the morning, local to the event.
        let now = chrono::Utc::now().with_timezone(&zone).naive_local();
        let nine = chrono::NaiveTime::from_hms_opt(9, 0, 0).unwrap();
        let ahead = if now.time() > nine { 30 } else { 29 };
        d.start = (now.date() + chrono::Duration::days(ahead)).to_string();
        d.end = (now.date() + chrono::Duration::days(ahead + 1)).to_string();
        d.reminders = vec![43200];
        write(&mut c, &w, d);
        assert_eq!(fire_due(&c).unwrap().len(), 1, "{timezone}");
        assert!(fire_due(&c).unwrap().is_empty(), "{timezone}");
    }
}
