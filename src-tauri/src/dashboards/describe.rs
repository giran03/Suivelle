//! A dashboard in words: what each widget shows, for exports and for agents.
//!
//! Callers say which pages may be read; anything about another page or database is withheld.

use super::{FilterBinding, Layout, SharedFilter, Widget, UNSUPPORTED};
use crate::databases::service::{load_database, load_properties, load_view_by_id};
use crate::databases::{charts, ChartQuery, ChartSpec, FilterNode, Property};
use crate::errors::AppResult;
use crate::repositories as repo;
use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;
use serde_json::Value;

const HIDDEN: &str = "(outside your access)";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetInfo {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub title: String,
    /// The databases or pages it reads.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub sources: Vec<String>,
    pub x: i64,
    pub y: i64,
    pub w: i64,
    pub h: i64,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub summary: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// The current value of a number or progress widget, before the dashboard's shared filters.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current: Option<String>,
}

/// Looks pages up for one reader.
struct Reader<'a> {
    conn: &'a Connection,
    may_read: &'a dyn Fn(&str) -> bool,
}

struct Source {
    name: String,
    props: Vec<Property>,
}

impl Reader<'_> {
    fn title(&self, page_id: &str) -> AppResult<String> {
        let Some(page) = repo::page::get(self.conn, page_id)? else {
            return Ok("(deleted page)".into());
        };
        if !(self.may_read)(page_id) {
            return Ok(HIDDEN.into());
        }
        let title = if page.title.is_empty() {
            "Untitled"
        } else {
            &page.title
        };
        Ok(match page.deleted_at {
            Some(_) => format!("{title} (in the trash)"),
            None => title.to_string(),
        })
    }

    /// The database's name, and its properties when it can be queried.
    fn database(&self, id: &str) -> AppResult<Source> {
        let Ok(db) = load_database(self.conn, id) else {
            return Ok(Source {
                name: "(deleted database)".into(),
                props: Vec::new(),
            });
        };
        let live = repo::page::get(self.conn, &db.page_id)?.is_some_and(|p| p.deleted_at.is_none());
        let props = if live && (self.may_read)(&db.page_id) {
            load_properties(self.conn, &db.id)?
        } else {
            Vec::new()
        };
        Ok(Source {
            name: self.title(&db.page_id)?,
            props,
        })
    }
}

fn prop_name<'a>(props: &'a [Property], id: &Option<String>) -> &'a str {
    id.as_deref()
        .and_then(|id| props.iter().find(|p| p.id == id))
        .map_or("a deleted property", |p| p.name.as_str())
}

fn chart_words(spec: &ChartSpec, props: &[Property]) -> String {
    let what = if spec.aggregation.is_empty() || spec.aggregation == "count" {
        "Count of records".to_string()
    } else {
        format!(
            "{} of {}",
            spec.aggregation,
            prop_name(props, &spec.y_property_id)
        )
    };
    if spec.chart_type == "kpi" {
        return format!("Number: {what}");
    }
    let split = match &spec.group_property_id {
        Some(_) => format!(", split by {}", prop_name(props, &spec.group_property_id)),
        None => String::new(),
    };
    let kind = if spec.chart_type.is_empty() {
        "bar"
    } else {
        &spec.chart_type
    };
    format!(
        "{kind} chart: {what} by {}{split}",
        prop_name(props, &spec.x_property_id)
    )
}

/// Whether a condition names a property the database no longer has.
fn lost(f: Option<&FilterNode>, props: &[Property]) -> bool {
    match f {
        None => false,
        Some(FilterNode::Group { children, .. }) => children.iter().any(|c| lost(Some(c), props)),
        Some(FilterNode::Leaf { property_id, .. }) => {
            property_id != "*" && !props.iter().any(|p| &p.id == property_id)
        }
    }
}

/// How a database says a record is finished when a progress widget does not: a status in the Done
/// group, or else its first checkbox (as the app does).
fn done_filter(props: &[Property]) -> Option<FilterNode> {
    let leaf = |p: &Property, value: Value| FilterNode::Leaf {
        property_id: p.id.clone(),
        operator: "=".into(),
        value,
    };
    for p in props.iter().filter(|p| p.property_type == "status") {
        let done: Vec<FilterNode> = p.config["options"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|o| o["group"] == "done")
            .map(|o| leaf(p, o["id"].clone()))
            .collect();
        if !done.is_empty() {
            return Some(FilterNode::Group {
                op: "or".into(),
                children: done,
            });
        }
    }
    props
        .iter()
        .find(|p| p.property_type == "checkbox")
        .map(|p| leaf(p, Value::Bool(true)))
}

/// The number a number or progress widget shows, or why it has none.
fn current(conn: &Connection, w: &Widget, source: &Source) -> Option<String> {
    let kpi = w.chart.as_ref().filter(|c| c.chart_type == "kpi");
    if (w.kind != "progress" && kpi.is_none()) || source.props.is_empty() {
        return None;
    }
    let goal = match w.kind.as_str() {
        "progress" => Some(w.goal.clone().or_else(|| done_filter(&source.props))?),
        _ => None,
    };
    if lost(w.filter.as_ref(), &source.props) || lost(goal.as_ref(), &source.props) {
        return Some("unavailable: a property it used was deleted".into());
    }
    let chart = kpi.cloned().unwrap_or_else(|| ChartSpec {
        chart_type: "kpi".into(),
        aggregation: "count".into(),
        ..Default::default()
    });
    let data = charts::data(
        conn,
        &ChartQuery {
            database_id: w.database_id.clone()?,
            view_id: None,
            chart: Some(chart),
            filter: w.filter.clone(),
            goal,
        },
    );
    Some(match data {
        Err(e) => format!("unavailable: {e}"),
        Ok(d) => match d.met {
            Some(met) => {
                let percent = (met * 100).checked_div(d.records).unwrap_or(0);
                format!("{percent}% ({met} of {} done)", d.records)
            }
            None => {
                let value = d.points.first().and_then(|p| p.value).unwrap_or(0.0);
                format!("{}", (value * 100.0).round() / 100.0)
            }
        },
    })
}

fn widget_info(r: &Reader, w: &Widget) -> AppResult<WidgetInfo> {
    let source = match &w.database_id {
        Some(id) => Some(r.database(id)?),
        None => None,
    };
    let mut sources: Vec<String> = source.iter().map(|s| s.name.clone()).collect();
    for more in &w.sources {
        sources.push(r.database(&more.database_id)?.name);
    }
    let name = source.as_ref().map_or("Untitled", |s| s.name.as_str());
    let props = source.as_ref().map_or(&[][..], |s| s.props.as_slice());
    let (mut title, summary) = match w.kind.as_str() {
        "text" => (String::new(), "Text".to_string()),
        "section" => ("Untitled section".into(), "Section heading".into()),
        "chart" => {
            let words = w
                .chart
                .as_ref()
                .filter(|_| !props.is_empty())
                .map_or_else(|| "Chart".into(), |c| chart_words(c, props));
            (words.clone(), words)
        }
        "progress" => (
            format!("{name} progress"),
            "Progress: how many records are done".into(),
        ),
        "upcoming" => (
            format!("Coming up in {name}"),
            format!(
                "Records by date, overdue first, {} days ahead",
                w.days.unwrap_or(7)
            ),
        ),
        "quick_add" => (format!("New in {name}"), "A field to add a record".into()),
        "linked_view" => {
            let view = w
                .view_id
                .as_deref()
                .filter(|_| !props.is_empty())
                .and_then(|id| load_view_by_id(r.conn, id).ok());
            match view {
                Some(v) => (
                    format!("{name} · {}", v.name),
                    format!("The {} view “{}”", v.view_type, v.name),
                ),
                None => (name.to_string(), "A saved view".into()),
            }
        }
        "calendar" => {
            if let Some(id) = &w.calendar_id {
                sources.push(r.title(id)?);
            }
            ("Calendar".into(), "Today and the next events".into())
        }
        "page" => {
            if let Some(id) = &w.page_id {
                sources.push(r.title(id)?);
            }
            (
                sources.first().cloned().unwrap_or_default(),
                "A page shown in place".into(),
            )
        }
        "links" => {
            for id in &w.page_ids {
                sources.push(r.title(id)?);
            }
            let mode = w.links_mode.as_deref().unwrap_or("chosen");
            ("Links".into(), format!("Links to {mode} pages"))
        }
        _ => (
            "Unreadable widget".into(),
            "Made by a newer version of the app".into(),
        ),
    };
    if let Some(own) = w.title.as_deref().filter(|t| !t.trim().is_empty()) {
        title = own.trim().to_string();
    }
    let current = source.as_ref().and_then(|s| current(r.conn, w, s));
    let kind = match (w.kind.as_str(), &w.raw) {
        (UNSUPPORTED, Some(raw)) => raw["type"].as_str().unwrap_or(UNSUPPORTED).to_string(),
        _ => w.kind.clone(),
    };
    Ok(WidgetInfo {
        id: w.id.clone(),
        kind,
        title,
        sources,
        x: w.x,
        y: w.y,
        w: w.w,
        h: w.h,
        summary,
        text: w.text.clone(),
        current,
    })
}

/// The widgets in reading order.
pub fn widgets(
    conn: &Connection,
    layout: &Layout,
    may_read: &dyn Fn(&str) -> bool,
) -> AppResult<Vec<WidgetInfo>> {
    let reader = Reader { conn, may_read };
    let mut ordered: Vec<&Widget> = layout.widgets.iter().collect();
    ordered.sort_by_key(|w| (w.y, w.x));
    ordered
        .into_iter()
        .map(|w| widget_info(&reader, w))
        .collect()
}

/// What a shared filter does in one database, by name.
pub fn binding_words(conn: &Connection, database: &str, b: &FilterBinding) -> AppResult<String> {
    let title: Option<String> = conn
        .query_row(
            "SELECT p.title FROM db_database d JOIN page p ON p.id = d.page_id WHERE d.id = ?1",
            [database],
            |r| r.get(0),
        )
        .optional()?;
    let title = match title.as_deref() {
        Some("") => "Untitled",
        Some(t) => t,
        None => "a deleted database",
    };
    if b.off {
        return Ok(format!("Not used in {title}"));
    }
    let property: Option<String> = match &b.property_id {
        Some(id) => conn
            .query_row("SELECT name FROM db_property WHERE id = ?1", [id], |r| {
                r.get(0)
            })
            .optional()?,
        None => None,
    };
    Ok(match property {
        Some(p) => format!("In {title}: {p}"),
        None => format!("In {title}: the property with the same name"),
    })
}

/// A shared filter in a sentence. Related records are counted, not named: their titles belong to
/// a database the reader may not see.
pub fn filter_words(f: &SharedFilter) -> String {
    let value = match (&f.value, f.kind.as_str()) {
        (v, "relation") => format!("{} records", v.as_array().map_or(0, Vec::len)),
        (Value::String(s), _) => s.clone(),
        (Value::Array(a), _) => a
            .iter()
            .filter_map(Value::as_str)
            .collect::<Vec<_>>()
            .join(", "),
        (v, "date_days") if v.is_i64() => format!("last {v} days"),
        (v, _) => v.to_string(),
    };
    format!("{}: {value}", f.property_name)
}
