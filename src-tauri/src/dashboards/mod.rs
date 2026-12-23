//! Dashboards: a page (kind "dashboard") that is a grid of widgets.
//!
//! The layout is one JSON document, validated on every save. Widgets never copy data: a chart
//! asks the database engine, a linked view shows a saved view of any database, and the shared
//! filters narrow every widget whose database has a property of the same name.

pub mod describe;
pub mod edit;
#[cfg(test)]
mod tests;

use crate::databases::{ChartSpec, FilterNode, CHART_TYPES};
use crate::domain::{new_id, now, validate_id, validate_title, Page};
use crate::errors::{AppError, AppResult};
use crate::history;
use crate::repositories as repo;
use crate::search;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};

pub const GRID_COLUMNS: i64 = 12;
pub const MAX_WIDGETS: usize = 40;
pub const MAX_FILTERS: usize = 8;
pub const MAX_ROWS: i64 = 400;
/// The layout format this version writes.
pub const LAYOUT_VERSION: i64 = 2;
/// A widget or filter this version cannot read. Its stored form is kept in `raw` and written back as it was.
pub const UNSUPPORTED: &str = "unsupported";
const WIDGET_KINDS: &[&str] = &[
    "text",
    "chart",
    "linked_view",
    "progress",
    "upcoming",
    "quick_add",
    "calendar",
    "section",
    "page",
    "links",
];
pub const MAX_UPCOMING_DAYS: i64 = 365;
const MAX_LINKS: usize = 50;
const MAX_SOURCES: usize = 8;
const MAX_LAYOUT_BYTES: usize = 1_000_000;
const TONES: &[&str] = &["gray", "blue", "green", "orange", "red", "violet"];
const FILTER_KINDS: &[&str] = &["option", "text", "checkbox", "date_days", "relation"];
const DATE_PRESETS: &[&str] = &[
    "today",
    "this_week",
    "this_month",
    "this_quarter",
    "this_year",
];

fn bad<T>(msg: impl Into<String>) -> AppResult<T> {
    Err(AppError::Validation(msg.into()))
}

fn is_false(b: &bool) -> bool {
    !*b
}

/// One more database for an upcoming list.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpcomingSource {
    pub database_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date_property_id: Option<String>,
}

/// Compares a number with the same number of days before it, by a date property.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Compare {
    pub date_property_id: String,
    pub days: i64,
}

/// Colours a number once it reaches (">=") or falls to ("<=") a value.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Threshold {
    pub op: String,
    pub value: f64,
    pub tone: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Widget {
    pub id: String,
    /// "text", "chart" (including a KPI), "linked_view", "progress" (how many records meet a
    /// condition), "upcoming" (records by date, overdue first), "quick_add" (a new-record field),
    /// "calendar" (today and the next few events), "section" (a heading over the widgets below it),
    /// "page" (another page, shown in place), "links" (a list of pages) or "unsupported".
    #[serde(rename = "type")]
    pub kind: String,
    /// Position and size in grid cells: twelve columns, rows of fixed height.
    pub x: i64,
    pub y: i64,
    pub w: i64,
    pub h: i64,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub database_id: Option<String>,
    #[serde(default)]
    pub view_id: Option<String>,
    #[serde(default)]
    pub chart: Option<ChartSpec>,
    /// A filter this widget always applies (before the dashboard's shared filters).
    #[serde(default)]
    pub filter: Option<FilterNode>,
    /// Progress: the condition a record meets when it counts as done.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub goal: Option<FilterNode>,
    /// Upcoming: the date property to go by, and how many days ahead to look.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date_property_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub days: Option<i64>,
    /// Calendar: the one calendar to list; all of them when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calendar_id: Option<String>,
    /// Upcoming: list calendar events among the records.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub events: Option<bool>,
    /// Upcoming: more databases listed together with the first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sources: Vec<UpcomingSource>,
    /// Upcoming: properties shown on each row. Quick add: extra fields to fill in.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub property_ids: Vec<String>,
    /// Page: the page shown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_id: Option<String>,
    /// Links: "chosen" (`page_ids`), "favorites" or "recent".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub links_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub page_ids: Vec<String>,
    /// Number: a goal, a comparison, a small trend line and colours by value.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub compare: Option<Compare>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub trend: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub thresholds: Vec<Threshold>,
    /// Linked view: show the view tabs' toolbar and the New button.
    #[serde(default, skip_serializing_if = "is_false")]
    pub tools: bool,
    /// Leave the dashboard's shared filters out of this widget (for quick add: do not fill them in).
    #[serde(default, skip_serializing_if = "is_false")]
    pub ignore_filters: bool,
    /// Appearance.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tone: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub hide_title: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub plain: bool,
    /// The stored form of a widget this version cannot read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw: Option<Value>,
}

/// Which property a shared filter uses in one database, so renaming it does not break the match.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FilterBinding {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub property_id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub option_ids: Vec<String>,
    /// The filter is switched off for this database.
    #[serde(default, skip_serializing_if = "is_false")]
    pub off: bool,
}

/// A filter shared by the whole dashboard, matched to each database by `bindings`, or by property
/// name where there is none yet. `option` compares options (a name or a list of names), `text` is
/// "contains", `checkbox` is checked or not, `relation` is a list of `{id, title}` records and
/// `date_days` is "within the last N days" (negative N looks ahead), `{preset}` or `{from, to}`.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SharedFilter {
    pub id: String,
    pub property_name: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub value: Value,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub bindings: BTreeMap<String, FilterBinding>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Layout {
    #[serde(default)]
    pub widgets: Vec<Widget>,
    #[serde(default)]
    pub filters: Vec<SharedFilter>,
    /// "compact" rows; comfortable when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub density: Option<String>,
    /// "narrow" or "wide"; the full width when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardDetail {
    pub page: Page,
    pub layout: Layout,
    /// Goes up with every save. Send it back as `expected_revision`.
    pub revision: i64,
    /// The stored layout is damaged. Nothing can be saved until it is restored or started over.
    pub unreadable: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardCreate {
    pub workspace_id: String,
    pub parent_page_id: Option<String>,
    pub title: Option<String>,
    /// The widgets to start with.
    #[serde(default)]
    pub layout: Option<Layout>,
    /// Made inside a page: left out of the sidebar while a dashboard block shows it.
    #[serde(default)]
    pub inline: Option<bool>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DashboardSave {
    pub page_id: String,
    pub layout: Layout,
    /// The revision this edit started from. A save based on an older one is refused as a conflict.
    #[serde(default)]
    pub expected_revision: Option<i64>,
    /// Replace a layout that could not be read.
    #[serde(default)]
    pub start_over: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardSaved {
    pub layout: Layout,
    pub revision: i64,
}

fn short_id(id: &str, what: &str) -> AppResult<()> {
    if id.is_empty()
        || id.len() > 64
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return bad(format!("invalid {what} id"));
    }
    Ok(())
}

fn trimmed(v: Option<String>, max: usize, what: &str) -> AppResult<Option<String>> {
    let Some(v) = v else {
        return Ok(None);
    };
    if v.chars().count() > max {
        return bad(format!("{what} can be at most {max} characters"));
    }
    Ok((!v.trim().is_empty()).then_some(v))
}

fn one_of(v: &Option<String>, allowed: &[&str], what: &str) -> AppResult<()> {
    match v {
        Some(x) if !allowed.contains(&x.as_str()) => bad(format!("unknown {what} '{x}'")),
        _ => Ok(()),
    }
}

fn normalize_widget(w: Widget) -> AppResult<Widget> {
    short_id(&w.id, "widget")?;
    if !(1..=GRID_COLUMNS).contains(&w.w)
        || !(1..=40).contains(&w.h)
        || w.x < 0
        || w.x > GRID_COLUMNS - w.w
        || !(0..=MAX_ROWS).contains(&w.y)
        || (w.w < 2 && w.kind != UNSUPPORTED)
    {
        return bad("a widget does not fit on the dashboard grid");
    }
    if w.kind == UNSUPPORTED {
        if !w.raw.as_ref().is_some_and(Value::is_object) {
            return bad("an unreadable widget has lost its contents");
        }
        return Ok(Widget {
            id: w.id,
            kind: w.kind,
            x: w.x,
            y: w.y,
            w: w.w,
            h: w.h,
            raw: w.raw,
            ..Default::default()
        });
    }
    if !WIDGET_KINDS.contains(&w.kind.as_str()) {
        return bad(format!("unknown widget type '{}'", w.kind));
    }
    for (id, what) in [
        (&w.database_id, "database"),
        (&w.view_id, "view"),
        (&w.date_property_id, "property"),
        (&w.calendar_id, "calendar"),
        (&w.page_id, "page"),
    ] {
        if let Some(id) = id {
            validate_id(id, what)?;
        }
    }
    if w.sources.len() > MAX_SOURCES {
        return bad(format!(
            "an upcoming list can add at most {MAX_SOURCES} databases"
        ));
    }
    for s in &w.sources {
        validate_id(&s.database_id, "database")?;
        if let Some(p) = &s.date_property_id {
            validate_id(p, "property")?;
        }
    }
    if w.property_ids.len() > 6 {
        return bad("a widget can show at most 6 properties");
    }
    for p in &w.property_ids {
        validate_id(p, "property")?;
    }
    if w.page_ids.len() > MAX_LINKS {
        return bad(format!("a widget can list at most {MAX_LINKS} pages"));
    }
    for p in &w.page_ids {
        validate_id(p, "page")?;
    }
    if w.days
        .is_some_and(|d| !(0..=MAX_UPCOMING_DAYS).contains(&d))
    {
        return bad(format!(
            "an upcoming list can look at most {MAX_UPCOMING_DAYS} days ahead"
        ));
    }
    if let Some(c) = &w.compare {
        validate_id(&c.date_property_id, "property")?;
        if !(1..=MAX_UPCOMING_DAYS).contains(&c.days) {
            return bad(format!(
                "a comparison can cover at most {MAX_UPCOMING_DAYS} days"
            ));
        }
    }
    if w.target.is_some_and(|t| !t.is_finite()) || w.thresholds.len() > 5 {
        return bad("a number widget has an invalid target or too many colours");
    }
    for t in &w.thresholds {
        if !matches!(t.op.as_str(), ">=" | "<=")
            || !t.value.is_finite()
            || !TONES.contains(&t.tone.as_str())
        {
            return bad("a number widget has an invalid colour rule");
        }
    }
    one_of(&w.tone, TONES, "widget colour")?;
    one_of(
        &w.links_mode,
        &["chosen", "favorites", "recent"],
        "list of pages",
    )?;
    let kind = w.kind.as_str();
    match kind {
        "progress" | "upcoming" | "quick_add" if w.database_id.is_none() => {
            return bad("this widget needs a database");
        }
        "chart" => {
            if w.database_id.is_none() {
                return bad("a chart widget needs a database");
            }
            if let Some(c) = &w.chart {
                if !c.chart_type.is_empty() && !CHART_TYPES.contains(&c.chart_type.as_str()) {
                    return bad("unknown chart type");
                }
            }
        }
        "linked_view" if w.database_id.is_none() || w.view_id.is_none() => {
            return bad("a linked view needs a database and a view");
        }
        "page" if w.page_id.is_none() => return bad("this widget needs a page"),
        _ => {}
    }
    let is = |kinds: &[&str]| kinds.contains(&kind);
    let chosen = is(&["links"]) && w.links_mode.as_deref().unwrap_or("chosen") == "chosen";
    let kpi = is(&["chart"]) && w.chart.as_ref().is_some_and(|c| c.chart_type == "kpi");
    // Only what the widget type uses is kept.
    Ok(Widget {
        title: trimmed(w.title, 80, "a widget title")?,
        text: trimmed(w.text, 5_000, "text")?,
        icon: trimmed(w.icon, 64, "an icon")?,
        tone: w.tone,
        hide_title: w.hide_title && !is(&["section"]),
        plain: w.plain && !is(&["section"]),
        database_id: w
            .database_id
            .filter(|_| is(&["chart", "linked_view", "progress", "upcoming", "quick_add"])),
        view_id: w.view_id.filter(|_| is(&["linked_view"])),
        chart: w.chart.filter(|_| is(&["chart"])),
        filter: w
            .filter
            .filter(|_| is(&["chart", "progress", "upcoming", "linked_view"])),
        goal: w.goal.filter(|_| is(&["progress"])),
        date_property_id: w.date_property_id.filter(|_| is(&["upcoming", "progress"])),
        days: w.days.filter(|_| is(&["upcoming", "calendar"])),
        calendar_id: w.calendar_id.filter(|_| is(&["calendar"])),
        events: w.events.filter(|_| is(&["upcoming"])),
        sources: if is(&["upcoming"]) { w.sources } else { vec![] },
        property_ids: if is(&["upcoming", "quick_add"]) {
            w.property_ids
        } else {
            vec![]
        },
        page_id: w.page_id.filter(|_| is(&["page"])),
        links_mode: w.links_mode.filter(|_| is(&["links"])),
        page_ids: if chosen { w.page_ids } else { vec![] },
        target: w.target.filter(|_| kpi),
        compare: w.compare.filter(|_| kpi),
        trend: w.trend && kpi,
        thresholds: if kpi { w.thresholds } else { vec![] },
        tools: w.tools && is(&["linked_view"]),
        ignore_filters: w.ignore_filters && !is(&["text", "section", "page", "links"]),
        raw: None,
        id: w.id,
        kind: w.kind,
        x: w.x,
        y: w.y,
        w: w.w,
        h: w.h,
    })
}

fn valid_day(v: Option<&Value>) -> bool {
    v.and_then(Value::as_str)
        .is_some_and(|d| chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_ok())
}

/// A custom range may leave one end open.
fn valid_range(v: &Value) -> bool {
    let ends = [v.get("from"), v.get("to")];
    ends.iter().any(Option::is_some) && ends.into_iter().flatten().all(|d| valid_day(Some(d)))
}

fn valid_filter_value(kind: &str, v: &Value) -> bool {
    let short = |s: &str| s.chars().count() <= 200;
    match kind {
        "option" => {
            v.as_str().is_some_and(short)
                || v.as_array().is_some_and(|a| {
                    a.len() <= 50 && a.iter().all(|x| x.as_str().is_some_and(short))
                })
        }
        "text" => v.as_str().is_some_and(short),
        "checkbox" => v.is_boolean(),
        "relation" => v.as_array().is_some_and(|a| {
            a.len() <= 50
                && a.iter().all(|r| {
                    r["id"]
                        .as_str()
                        .is_some_and(|id| validate_id(id, "record").is_ok())
                        && r["title"]
                            .as_str()
                            .is_some_and(|t| t.chars().count() <= 500)
                })
        }),
        _ => {
            v.as_i64().is_some_and(|n| n.abs() <= 36_500)
                || v["preset"]
                    .as_str()
                    .is_some_and(|p| DATE_PRESETS.contains(&p))
                || valid_range(v)
        }
    }
}

fn normalize_filter(f: SharedFilter) -> AppResult<SharedFilter> {
    short_id(&f.id, "filter")?;
    if f.kind == UNSUPPORTED && f.raw.as_ref().is_some_and(Value::is_object) {
        return Ok(f);
    }
    if !FILTER_KINDS.contains(&f.kind.as_str()) {
        return bad("invalid dashboard filter");
    }
    let name = f.property_name.trim().to_string();
    if name.is_empty() || name.chars().count() > 60 {
        return bad("filter property names must be 1-60 characters");
    }
    if !valid_filter_value(&f.kind, &f.value) {
        return bad("a dashboard filter has an invalid value");
    }
    if f.bindings.len() > MAX_WIDGETS {
        return bad("a dashboard filter names too many databases");
    }
    for (db, b) in &f.bindings {
        validate_id(db, "database")?;
        if let Some(p) = &b.property_id {
            validate_id(p, "property")?;
        }
        if b.option_ids.len() > 50 || b.option_ids.iter().any(|o| o.len() > 64) {
            return bad("a dashboard filter has an invalid value");
        }
    }
    Ok(SharedFilter {
        property_name: name,
        raw: None,
        ..f
    })
}

/// Checks a layout and returns it in canonical form.
pub fn normalize(layout: Layout) -> AppResult<Layout> {
    if layout.widgets.len() > MAX_WIDGETS {
        return bad(format!(
            "a dashboard can have at most {MAX_WIDGETS} widgets"
        ));
    }
    if layout.filters.len() > MAX_FILTERS {
        return bad(format!(
            "a dashboard can have at most {MAX_FILTERS} filters"
        ));
    }
    one_of(&layout.density, &["compact"], "row height")?;
    one_of(&layout.width, &["narrow", "wide"], "width")?;
    let mut seen = HashSet::new();
    let mut widgets = Vec::new();
    for w in layout.widgets {
        let w = normalize_widget(w)?;
        if !seen.insert(w.id.clone()) {
            return bad("two widgets have the same id");
        }
        widgets.push(w);
    }
    let mut filter_ids = HashSet::new();
    let mut filters = Vec::new();
    for f in layout.filters {
        let f = normalize_filter(f)?;
        if !filter_ids.insert(f.id.clone()) {
            return bad("invalid dashboard filter");
        }
        filters.push(f);
    }
    Ok(Layout {
        widgets,
        filters,
        ..layout
    })
}

/// The JSON a layout is stored and exported as. What this version could not read goes back in its
/// own form, moved to where the widget is now.
pub fn to_stored(layout: &Layout) -> AppResult<Value> {
    let mut v = serde_json::to_value(layout).map_err(|e| AppError::Internal(e.to_string()))?;
    v["version"] = LAYOUT_VERSION.into();
    for list in ["widgets", "filters"] {
        for item in v[list].as_array_mut().into_iter().flatten() {
            if item["type"] != UNSUPPORTED {
                continue;
            }
            let mut raw = item["raw"].take();
            if list == "widgets" {
                for k in ["x", "y", "w", "h"] {
                    raw[k] = item[k].take();
                }
            }
            raw["id"] = item["id"].take();
            *item = raw;
        }
    }
    Ok(v)
}

/// Reads a stored layout. One widget or filter that cannot be read becomes "unsupported" and does
/// not take the rest with it. `None` when the document as a whole is not a layout.
pub fn from_stored(v: &Value) -> Option<Layout> {
    let o = v.as_object()?;
    let list = |key: &str| match o.get(key) {
        None | Some(Value::Null) => Some(Vec::new()),
        Some(Value::Array(a)) => Some(a.clone()),
        Some(_) => None,
    };
    let text = |key: &str, allowed: &[&str]| {
        o.get(key)
            .and_then(Value::as_str)
            .filter(|s| allowed.contains(s))
            .map(String::from)
    };
    let mut ids = HashSet::new();
    // Keeps the item's own id when it has a usable one that is still free.
    let mut id_for = |raw: &Value, i: usize| {
        let own = raw["id"].as_str().filter(|s| short_id(s, "").is_ok());
        let mut id = own.map_or_else(|| format!("item{i}"), String::from);
        while !ids.insert(id.clone()) {
            id = new_id();
        }
        id
    };
    let mut widgets = Vec::new();
    for (i, raw) in list("widgets")?.into_iter().enumerate() {
        if !raw.is_object() {
            continue;
        }
        let id = id_for(&raw, i);
        let read = serde_json::from_value::<Widget>(raw.clone())
            .ok()
            .filter(|w| w.kind != UNSUPPORTED)
            .and_then(|w| {
                normalize_widget(Widget {
                    id: id.clone(),
                    ..w
                })
                .ok()
            });
        widgets.push(read.unwrap_or_else(|| {
            let n = |k: &str, or: i64| raw[k].as_i64().unwrap_or(or);
            let w = n("w", 4).clamp(1, GRID_COLUMNS);
            Widget {
                id,
                kind: UNSUPPORTED.into(),
                x: n("x", 0).clamp(0, GRID_COLUMNS - w),
                y: n("y", 0).clamp(0, MAX_ROWS),
                w,
                h: n("h", 2).clamp(1, 40),
                raw: Some(raw),
                ..Default::default()
            }
        }));
    }
    let mut filters = Vec::new();
    for (i, raw) in list("filters")?.into_iter().enumerate() {
        if !raw.is_object() {
            continue;
        }
        let id = id_for(&raw, i + 1000);
        let read = serde_json::from_value::<SharedFilter>(raw.clone())
            .ok()
            .filter(|f| f.kind != UNSUPPORTED)
            .and_then(|f| {
                normalize_filter(SharedFilter {
                    id: id.clone(),
                    ..f
                })
                .ok()
            });
        filters.push(read.unwrap_or_else(|| SharedFilter {
            id,
            property_name: raw["propertyName"].as_str().unwrap_or("Filter").into(),
            kind: UNSUPPORTED.into(),
            raw: Some(raw),
            ..Default::default()
        }));
    }
    Some(Layout {
        widgets,
        filters,
        density: text("density", &["compact"]),
        width: text("width", &["narrow", "wide"]),
    })
}

/// A widget in a few words, for version history.
pub fn summary(data_json: &str) -> String {
    let v: Value = serde_json::from_str(data_json).unwrap_or_default();
    ["title", "text", "propertyName"]
        .iter()
        .find_map(|k| v[*k].as_str().filter(|s| !s.trim().is_empty()))
        .unwrap_or_default()
        .to_string()
}

pub fn stored_json(conn: &Connection, page_id: &str) -> AppResult<Option<(String, i64)>> {
    Ok(conn
        .query_row(
            "SELECT layout_json, revision FROM dashboard WHERE page_id = ?1",
            [page_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?)
}

/// Replaces the stored document as it is. Callers check it, the lock and the revision first.
pub fn write_stored(conn: &Connection, page: &Page, json: &str) -> AppResult<i64> {
    if json.len() > MAX_LAYOUT_BYTES {
        return bad("this dashboard is too large to save");
    }
    search::index::upsert_dashboard(conn, &page.workspace_id, &page.id, json)?;
    Ok(conn.query_row(
        "INSERT INTO dashboard (page_id, workspace_id, layout_json, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)
         ON CONFLICT(page_id) DO UPDATE SET layout_json = excluded.layout_json, revision = revision + 1, updated_at = excluded.updated_at
         RETURNING revision",
        params![page.id, page.workspace_id, json, now()],
        |r| r.get(0),
    )?)
}

/// Puts an earlier stored layout back as it was (reverting an agent's change). The one replaced
/// goes to version history first.
pub fn put_back(conn: &mut Connection, page_id: &str, json: &str) -> AppResult<()> {
    let tx = conn.transaction()?;
    let page = load_dashboard_page(&tx, page_id)?;
    if page.locked {
        return bad("This page is locked. Unlock it before editing.");
    }
    history::before_edit(&tx, page_id, history::STRUCTURAL_OPS)?;
    write_stored(&tx, &page, json)?;
    tx.commit()?;
    Ok(())
}

fn load_dashboard_page(conn: &Connection, page_id: &str) -> AppResult<Page> {
    validate_id(page_id, "page")?;
    repo::page::get(conn, page_id)?
        .filter(|p| p.deleted_at.is_none() && p.kind == "dashboard")
        .ok_or_else(|| AppError::NotFound("dashboard".into()))
}

pub fn get(conn: &Connection, page_id: &str) -> AppResult<DashboardDetail> {
    let page = load_dashboard_page(conn, page_id)?;
    let (layout, revision) = match stored_json(conn, page_id)? {
        Some((json, revision)) => (
            serde_json::from_str(&json)
                .ok()
                .and_then(|v| from_stored(&v)),
            revision,
        ),
        None => (Some(Layout::default()), 0),
    };
    Ok(DashboardDetail {
        page,
        unreadable: layout.is_none(),
        layout: layout.unwrap_or_default(),
        revision,
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Whereabouts {
    pub id: String,
    pub page_id: String,
    pub title: String,
    pub deleted: bool,
}

/// Where databases a dashboard still names have gone. Ones deleted for good are left out.
pub fn whereabouts(conn: &Connection, ids: &[String]) -> AppResult<Vec<Whereabouts>> {
    let ids = serde_json::to_string(ids).map_err(|e| AppError::Internal(e.to_string()))?;
    let mut stmt = conn.prepare(
        "SELECT d.id, d.page_id, p.title, p.deleted_at IS NOT NULL FROM db_database d
         JOIN page p ON p.id = d.page_id WHERE d.id IN (SELECT value FROM json_each(?1))",
    )?;
    let rows = stmt.query_map([ids], |r| {
        Ok(Whereabouts {
            id: r.get(0)?,
            page_id: r.get(1)?,
            title: r.get(2)?,
            deleted: r.get(3)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[derive(Debug, Serialize)]
pub struct Placement {
    pub page: Page,
    /// Made to live inside its page.
    pub inline: bool,
    /// The sidebar leaves it out right now, because a live page's dashboard block shows it.
    pub hidden: bool,
}

/// Pages that have a body a dashboard block can live in, and that the sidebar lists.
fn can_hold_dashboard(page: &Page) -> bool {
    matches!(page.kind.as_str(), "page" | "canvas")
}

pub fn placement(conn: &Connection, page_id: &str) -> AppResult<Placement> {
    validate_id(page_id, "page")?;
    let page = repo::page::get(conn, page_id)?
        .filter(|p| p.kind == "dashboard")
        .ok_or_else(|| AppError::NotFound("dashboard".into()))?;
    let in_sidebar: bool = conn
        .query_row(
            "SELECT in_sidebar FROM dashboard WHERE page_id = ?1",
            [page_id],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(true);
    Ok(Placement {
        inline: page.parent_page_id.is_some() && !in_sidebar,
        hidden: repo::page::is_hidden_child(conn, page_id)?,
        page,
    })
}

/// Keeps a dashboard inside `host`, or lists it in the sidebar when there is no host.
pub fn set_placement(
    conn: &mut Connection,
    page_id: &str,
    host: Option<&str>,
) -> AppResult<Placement> {
    let tx = conn.transaction()?;
    let found = placement(&tx, page_id)?.page;
    if found.deleted_at.is_some() {
        return bad("the dashboard is in the trash");
    }
    if let Some(host) = host {
        validate_id(host, "parent page")?;
        let host = repo::page::get(&tx, host)?
            .filter(|p| p.workspace_id == found.workspace_id && p.deleted_at.is_none())
            .ok_or_else(|| AppError::NotFound("parent page".into()))?;
        if !can_hold_dashboard(&host) {
            return bad("keep a dashboard in an ordinary page or canvas");
        }
        if host.locked {
            return bad("unlock this page before keeping a dashboard in it");
        }
        if found.parent_page_id.as_deref() != Some(host.id.as_str()) {
            let position = repo::page::next_position(&tx, &found.workspace_id, Some(&host.id))?;
            repo::page::set_parent_position(&tx, page_id, Some(&host.id), position, &now())?;
        }
    } else if let Some(parent) = &found.parent_page_id {
        // Listing it must put it somewhere the sidebar shows.
        if repo::page::get(&tx, parent)?.is_some_and(|p| !can_hold_dashboard(&p)) {
            let position = repo::page::next_position(&tx, &found.workspace_id, None)?;
            repo::page::set_parent_position(&tx, page_id, None, position, &now())?;
        }
    }
    tx.execute(
        "UPDATE dashboard SET in_sidebar = ?2 WHERE page_id = ?1",
        params![page_id, host.is_none()],
    )?;
    let out = placement(&tx, page_id)?;
    tx.commit()?;
    Ok(out)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub page_id: String,
    pub title: String,
}

/// Live dashboards whose layout names any of these databases, views, properties, options or pages.
pub fn usage(conn: &Connection, ids: &[String]) -> AppResult<Vec<Usage>> {
    if ids.len() > 200 {
        return bad("too many ids requested");
    }
    for id in ids {
        validate_id(id, "item")?;
    }
    let ids = serde_json::to_string(ids).map_err(|e| AppError::Internal(e.to_string()))?;
    // Keys count too: filter bindings are kept by database id.
    let mut stmt = conn.prepare(
        "WITH wanted(id) AS (SELECT value FROM json_each(?1))
         SELECT p.id, p.title FROM dashboard d
         JOIN page p ON p.id = d.page_id AND p.deleted_at IS NULL
         WHERE EXISTS (SELECT 1 FROM json_tree(CASE WHEN json_valid(d.layout_json) THEN d.layout_json ELSE '{}' END) j
                       WHERE (j.type = 'text' AND j.value IN wanted) OR j.key IN wanted)
            OR EXISTS (SELECT 1 FROM dashboard_link l
                       WHERE l.source_page_id = d.page_id AND l.target_page_id IN wanted)
         ORDER BY p.title, p.id",
    )?;
    let rows = stmt.query_map([ids], |r| {
        Ok(Usage {
            page_id: r.get(0)?,
            title: r.get(1)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// A copy of a layout with new widget and filter ids that shows the same databases. Pages that were
/// copied along with it (`pages`: original to copy) are the ones the copy shows.
pub fn copy_layout(json: &str, pages: &std::collections::HashMap<String, String>) -> String {
    let Some(mut layout) = serde_json::from_str(json)
        .ok()
        .and_then(|v| from_stored(&v))
    else {
        // Unreadable: kept exactly, so it can still be recovered from the copy.
        return json.to_string();
    };
    let retarget = |id: &mut String| {
        if let Some(to) = pages.get(id.as_str()) {
            id.clone_from(to);
        }
    };
    for w in &mut layout.widgets {
        w.id = new_id();
        w.page_id.iter_mut().for_each(retarget);
        w.calendar_id.iter_mut().for_each(retarget);
        w.page_ids.iter_mut().for_each(retarget);
    }
    for f in &mut layout.filters {
        f.id = new_id();
    }
    to_stored(&layout).map_or_else(|_| json.to_string(), |v| v.to_string())
}

pub fn create(conn: &mut Connection, input: DashboardCreate) -> AppResult<DashboardDetail> {
    let tx = conn.transaction()?;
    let out = create_in(&tx, input)?;
    tx.commit()?;
    Ok(out)
}

/// The body of [`create`], for callers that already hold a transaction.
pub fn create_in(tx: &Connection, input: DashboardCreate) -> AppResult<DashboardDetail> {
    validate_id(&input.workspace_id, "workspace")?;
    if let Some(p) = &input.parent_page_id {
        validate_id(p, "parent page")?;
    }
    let title = input.title.unwrap_or_default();
    validate_title(&title)?;
    let title = if title.trim().is_empty() {
        "Untitled dashboard".to_string()
    } else {
        title
    };
    let layout = to_stored(&normalize(input.layout.unwrap_or_default())?)?.to_string();
    if repo::workspace::get(tx, &input.workspace_id)?.is_none() {
        return Err(AppError::NotFound("workspace".into()));
    }
    let inline = input.inline.unwrap_or(false);
    let mut parent = input.parent_page_id.clone();
    if let Some(pid) = &input.parent_page_id {
        let host = repo::page::get(tx, pid)?
            .filter(|p| p.workspace_id == input.workspace_id && p.deleted_at.is_none())
            .ok_or_else(|| AppError::NotFound("parent page".into()))?;
        if inline && host.kind == "record" {
            // The sidebar lists no records, so a dashboard made in one starts at the top level.
            parent = None;
        } else if host.kind != "page" && !(inline && can_hold_dashboard(&host)) {
            return Err(AppError::NotFound("parent page".into()));
        }
    }
    let stamp = now();
    let page = Page {
        id: new_id(),
        workspace_id: input.workspace_id.clone(),
        parent_page_id: parent.clone(),
        title,
        icon: None,
        cover: None,
        position: repo::page::next_position(tx, &input.workspace_id, parent.as_deref())?,
        favorite: false,
        archived: false,
        locked: false,
        deleted_at: None,
        revision: 1,
        created_at: stamp.clone(),
        updated_at: stamp.clone(),
        child_count: 0,
        kind: "dashboard".into(),
    };
    repo::page::insert(tx, &page)?;
    search::index::upsert_page(tx, &page)?;
    tx.execute(
        "INSERT INTO dashboard (page_id, workspace_id, layout_json, created_at, updated_at, in_sidebar) VALUES (?1, ?2, ?3, ?4, ?4, ?5)",
        params![page.id, page.workspace_id, layout, stamp, !(inline && parent.is_some())],
    )?;
    search::index::upsert_dashboard(tx, &page.workspace_id, &page.id, &layout)?;
    get(tx, &page.id)
}

/// Replaces the layout. The whole document is validated, so a bad save changes nothing. The layout
/// as it was goes to version history when there is no recent version, or when widgets or filters go.
pub fn save(conn: &mut Connection, input: DashboardSave) -> AppResult<DashboardSaved> {
    let tx = conn.transaction()?;
    let out = save_in(&tx, input)?;
    tx.commit()?;
    Ok(out)
}

/// The body of [`save`], for callers that already hold a transaction.
pub fn save_in(tx: &Connection, input: DashboardSave) -> AppResult<DashboardSaved> {
    let layout = normalize(input.layout)?;
    let before = get(tx, &input.page_id)?;
    if before.page.locked {
        return bad("This page is locked. Unlock it before editing.");
    }
    if before.unreadable && !input.start_over {
        return bad("This dashboard could not be read. Restore an earlier version or start over.");
    }
    if input
        .expected_revision
        .is_some_and(|r| r != before.revision)
    {
        return Err(AppError::Conflict(
            "This dashboard was changed somewhere else.".into(),
        ));
    }
    let widgets: HashSet<&str> = layout.widgets.iter().map(|w| w.id.as_str()).collect();
    let filters: HashSet<&str> = layout.filters.iter().map(|f| f.id.as_str()).collect();
    let loses = before.unreadable
        || before
            .layout
            .widgets
            .iter()
            .any(|w| !widgets.contains(w.id.as_str()))
        || before
            .layout
            .filters
            .iter()
            .any(|f| !filters.contains(f.id.as_str()));
    let ops = if loses { history::STRUCTURAL_OPS } else { 1 };
    history::before_edit(tx, &input.page_id, ops)?;
    let revision = write_stored(tx, &before.page, &to_stored(&layout)?.to_string())?;
    Ok(DashboardSaved { layout, revision })
}
