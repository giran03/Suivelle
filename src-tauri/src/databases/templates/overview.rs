//! The page that holds a starter's databases gets a short overview: what it is, a link to each
//! database with a line about it, and live views of the most useful ones. It is ordinary page
//! content, so it can be edited or deleted like any other.

use super::*;
use crate::domain::{Block, BLOCK_SCHEMA_VERSION};

struct Overview {
    intro: &'static str,
    /// One line per database, in the order the starter creates them.
    notes: &'static [&'static str],
    /// Live views to show: (database index, view name, heading).
    embeds: &'static [(usize, &'static str, &'static str)],
}

const PROJECT_NOTES: &[&str] = &[
    "the big goals, with an owner, dates and live progress",
    "checkpoints inside a project, each with a due date",
    "time-boxed batches of tasks",
    "the work itself, with subtasks, dependencies and a Blocked flag",
];

fn overview_of(id: &str) -> Option<Overview> {
    Some(match id {
        "project_manager" => Overview {
            intro: "Plan work from projects down to tasks. Progress rolls up from tasks to milestones, sprints and projects, with a collaborative Canvas, Intake form, and Pivot summary ready to go. Every part is a normal database: rename, extend or delete anything.",
            notes: PROJECT_NOTES,
            embeds: &[(0, "Board", "Projects"), (3, "Current sprint", "Current sprint"), (3, "Summary", "Tasks by status & priority")],
        },
        "software_project" => Overview {
            intro: "The Project Manager setup for software: tasks have a type (feature, bug or chore), a Bugs view, an Intake form for triaging issues, a Canvas, and a Pivot summary.",
            notes: PROJECT_NOTES,
            embeds: &[(3, "Current sprint", "Current sprint"), (3, "Bugs", "Open bugs"), (3, "Summary", "Tasks by status & priority")],
        },
        "task_tracker" => Overview {
            intro: "One list of tasks with subtasks and dependencies. Use the board to move work along, calendar and timeline to see when it is due, canvas to map ideas, quick add form to capture tasks, and summary pivot to check load.",
            notes: &["every task, with status, priority, dates, parent and blockers"],
            embeds: &[(0, "Board", "Board"), (0, "Summary", "Tasks by status & priority")],
        },
        "reading_list" => Overview {
            intro: "Keep track of what you want to read, what you are reading and what you finished. Includes a quick-add form, pages-by-status pivot, and visual canvas.",
            notes: &["one record per book, with author, genres, pages, rating and the day you finished"],
            embeds: &[(0, "Shelf", "On the shelf"), (0, "Pages by status", "Pages by status")],
        },
        "crm" => Overview {
            intro: "A light contact and deal tracker with a pipeline board, deal-value pivot summary, intake form, and canvas board. Never miss a follow-up.",
            notes: &["people and companies, with deal stage and value, last contact and next follow-up"],
            embeds: &[(0, "Pipeline", "Pipeline"), (0, "Follow-ups", "Follow-ups"), (0, "Pipeline summary", "Pipeline value by stage")],
        },
        "content_calendar" => Overview {
            intro: "Plan what gets published, where and when. Includes an idea pitch form, channel-by-status pivot, and visual storyboard canvas.",
            notes: &["every post, article or video, with status, channel, author and publish date"],
            embeds: &[(0, "Calendar", "Coming up"), (0, "Channel × status", "Channel × status")],
        },
        "expense_tracker" => Overview {
            intro: "Log what you spend with the quick-entry form and see where it goes with charts and a category-by-month pivot.",
            notes: &["one record per expense, with amount, category, date and how it was paid"],
            embeds: &[(0, "By category", "Where it goes"), (0, "Category × month", "Category × month")],
        },
        "job_search" => Overview {
            intro: "Follow every application from wishlist to offer with a pipeline board, stage summary pivot, application form, and research canvas.",
            notes: &["one record per application, with stage, salary, dates and contact"],
            embeds: &[(0, "Pipeline", "Pipeline"), (0, "Follow-ups", "Follow-ups"), (0, "Stage summary", "Applications by stage")],
        },
        "inventory" => Overview {
            intro: "Know what you have and what is running low. Stock value and the Low stock flag are calculated for you, with an add-item form and value pivot.",
            notes: &["every item, with quantity, reorder level, price and calculated stock value"],
            embeds: &[(0, "Stock value by category", "Stock value"), (0, "Value summary", "Value summary")],
        },
        "recipes" => Overview {
            intro: "Your recipes in one place with cooking time, rating, favourites, a newest-first feed, an add-recipe form, and a meal-planning canvas.",
            notes: &["one record per recipe, with meal, cuisine, minutes, servings and rating"],
            embeds: &[(0, "Gallery", "Gallery")],
        },
        "meeting_notes" => Overview {
            intro: "Meetings by date and type. Open a meeting to write its notes in the page, browse the recent feed, log meetings with the form, or sketch on the canvas.",
            notes: &["one record per meeting, with attendees and a follow-up status"],
            embeds: &[(0, "Needs follow-up", "Needs follow-up"), (0, "Calendar", "Calendar")],
        },
        "habit_tracker" => Overview {
            intro: "Add a record for each time you do a habit with the quick check-in form. See completion share, weekly minutes chart, and pivot summary.",
            notes: &["the daily log, with habit, done and minutes"],
            embeds: &[(0, "Minutes per week", "Minutes per week"), (0, "Weekly summary", "Weekly summary")],
        },
        "goals_okrs" => Overview {
            intro: "Set objectives and break them into key results. Progress averages up automatically, with a status pivot, alignment canvas, and key-result entry form.",
            notes: &[
                "what you want to achieve this quarter, with the rolled-up progress",
                "the measurable results; link each one to its objective",
            ],
            embeds: &[(0, "By status", "Objectives by status"), (0, "Quarter × status", "Quarter × status")],
        },
        _ => return None,
    })
}

/// Appends blocks to one page.
pub(super) struct Writer<'a> {
    b: &'a Builder<'a>,
    page: String,
    next: f64,
}

impl<'a> Writer<'a> {
    pub(super) fn new(b: &'a Builder<'a>, page: &str) -> Self {
        Writer {
            b,
            page: page.into(),
            next: 1.0,
        }
    }
    pub(super) fn add(&mut self, kind: &str, data: Value) -> AppResult<()> {
        let stamp = now();
        let block = Block {
            id: new_id(),
            page_id: self.page.clone(),
            parent_block_id: None,
            block_type: kind.into(),
            position: self.next,
            data_json: data.to_string(),
            schema_version: BLOCK_SCHEMA_VERSION,
            revision: 1,
            created_at: stamp.clone(),
            updated_at: stamp,
        };
        self.next += 1.0;
        repo::block::insert(self.b.tx, &block)?;
        search::index::upsert_block(
            self.b.tx,
            &self.b.ws,
            &block.page_id,
            &block.id,
            kind,
            BLOCK_SCHEMA_VERSION,
            &block.data_json,
        )?;
        Ok(())
    }
    fn text(&mut self, kind: &str, text: &str) -> AppResult<()> {
        self.add(
            kind,
            json!({ "content": [{ "type": "text", "text": text }] }),
        )
    }
}

/// Writes the overview into the starter's page: what it is, how to use it, a link to each part, and
/// its dashboard, or live views when it has none.
pub(super) fn write(b: &Builder, id: &str, made: &TemplateResult) -> AppResult<()> {
    let written = overview_of(id);
    let recipe = recipe::find(id).or_else(|| recipe::extra(id));
    let intro = written
        .as_ref()
        .map(|o| o.intro)
        .or(recipe.map(|r| r.intro.as_str()))
        .unwrap_or_default();
    let notes = match (&written, recipe) {
        (Some(o), _) => o.notes.to_vec(),
        (None, Some(r)) => recipe::notes(r),
        (None, None) => return Ok(()),
    };
    let mut w = Writer::new(b, &b.root);
    w.text("paragraph", intro)?;
    let steps = recipe.map(|r| r.steps.as_slice()).unwrap_or_default();
    if !steps.is_empty() {
        w.text("heading_2", "How to use it")?;
        for step in steps {
            w.text("numbered_list", step)?;
        }
    }
    w.text("heading_2", "What is inside")?;
    let mut parts: Vec<(&String, &str)> = Vec::new();
    if let Some(page) = &made.dashboard_page_id {
        parts.push((page, "the numbers, charts and lists below, on one page"));
    }
    parts.extend(made.database_page_ids.iter().zip(notes));
    if let Some(page) = &made.calendar_page_id {
        parts.push((page, "events with a time; drag to add or move them"));
    }
    for (page, note) in parts {
        w.add(
            "bullet_list",
            json!({ "content": [
                { "type": "pageMention", "attrs": { "pageId": page } },
                { "type": "text", "text": format!(" – {note}") },
            ] }),
        )?;
    }
    if let Some(page) = &made.dashboard_page_id {
        w.text("heading_2", "At a glance")?;
        return w.add("dashboard", json!({ "pageId": page }));
    }
    for (index, view_name, heading) in written.map(|o| o.embeds).unwrap_or_default() {
        let Some(page) = made.database_page_ids.get(*index) else {
            continue;
        };
        let detail = super::super::service::database_detail_by_page(b.tx, page)?;
        let Some(view) = detail.views.iter().find(|v| v.name == *view_name) else {
            continue;
        };
        w.text("heading_2", heading)?;
        w.add(
            "database_view",
            json!({ "pageId": page, "viewId": view.id, "height": null }),
        )?;
    }
    Ok(())
}
