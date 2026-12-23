//! Starters written as data. Each file in `recipes/` describes ordinary databases, a calendar, a
//! dashboard, example records and the page that holds them, and the shared `Builder` makes them.
//! `extras.json` adds a dashboard and more examples to the starters that are written in Rust.
//! Every recipe is built by the tests, so a wrong property or option name cannot ship.

use super::overview::Writer;
use super::*;
use std::sync::LazyLock;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Recipe {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub blurb: String,
    pub category: String,
    #[serde(default)]
    pub icon: String,
    pub tone: String,
    /// The first line of the page.
    #[serde(default)]
    pub intro: String,
    /// How to use it, one step a line.
    #[serde(default)]
    pub steps: Vec<String>,
    #[serde(default)]
    pub databases: Vec<DbSpec>,
    /// More example records for a starter written in Rust, by database.
    #[serde(default)]
    pub rows: HashMap<String, Vec<RowSpec>>,
    #[serde(default)]
    pub calendar: Option<CalendarSpec>,
    #[serde(default)]
    pub dashboard: Vec<WidgetSpec>,
    /// A page starter: the page's own blocks, and no databases.
    #[serde(default)]
    pub page: Vec<BlockSpec>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct DbSpec {
    title: String,
    /// What it holds, shown beside its link.
    note: String,
    /// `[name, type, setting]`: options as `[name, color, group]`, a relation as
    /// `[database, reverse name]`, a rollup as `[relation, property, function]`, a formula's text.
    props: Vec<(String, String, Value)>,
    #[serde(default)]
    rows: Vec<RowSpec>,
    views: Vec<ViewSpec>,
}

/// `[title, values, page content]`.
#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub(super) enum RowSpec {
    Plain(String, Map<String, Value>),
    WithPage(String, Map<String, Value>, Vec<BlockSpec>),
}

impl RowSpec {
    fn parts(&self) -> (&str, &Map<String, Value>, &[BlockSpec]) {
        match self {
            RowSpec::Plain(t, v) => (t, v, &[]),
            RowSpec::WithPage(t, v, page) => (t, v, page),
        }
    }
}

/// `[kind, text]`, with "todo_done" for a ticked to-do and "callout:tone" for a tone.
type BlockSpec = (String, String);

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ViewSpec {
    #[serde(rename = "type")]
    kind: String,
    name: String,
    #[serde(default)]
    show: Vec<String>,
    #[serde(default)]
    sort: Option<(String, String)>,
    /// `[property, operator, value]`, all of which must hold.
    #[serde(default)]
    filter: Vec<Condition>,
    #[serde(default)]
    group: Option<String>,
    #[serde(default)]
    date: Option<String>,
    #[serde(default)]
    totals: HashMap<String, String>,
    #[serde(default)]
    chart: Option<ChartKind>,
    /// Form: the intro line and the button.
    #[serde(default)]
    form: Option<(String, String)>,
}

type Condition = (String, String, Value);

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ChartKind {
    kind: String,
    #[serde(default)]
    x: Option<String>,
    #[serde(default)]
    y: Option<String>,
    #[serde(default)]
    agg: Option<String>,
    #[serde(default)]
    bucket: Option<String>,
    #[serde(default)]
    group: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct CalendarSpec {
    title: String,
    events: Vec<EventSpec>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct EventSpec {
    title: String,
    /// Days from today, or the next such weekday (0 is Monday).
    #[serde(default)]
    day: i64,
    #[serde(default)]
    weekday: Option<u32>,
    /// "09:00-10:00"; an all-day event when absent.
    #[serde(default)]
    time: Option<String>,
    /// How many days an all-day event lasts.
    #[serde(default)]
    days: Option<i64>,
    #[serde(default)]
    repeat: Option<String>,
    #[serde(default)]
    location: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct WidgetSpec {
    /// "number", or a dashboard widget type.
    kind: String,
    w: i64,
    h: i64,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    db: Option<String>,
    #[serde(default)]
    view: Option<String>,
    #[serde(default)]
    chart: Option<ChartKind>,
    #[serde(default)]
    filter: Vec<Condition>,
    #[serde(default)]
    date: Option<String>,
    #[serde(default)]
    days: Option<i64>,
    /// Upcoming and quick add: properties shown or filled in.
    #[serde(default)]
    fields: Vec<String>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    target: Option<f64>,
    #[serde(default)]
    tone: Option<String>,
}

const FILES: &[&str] = &[
    include_str!("recipes/weekly_planner.json"),
    include_str!("recipes/client_work.json"),
    include_str!("recipes/hiring.json"),
    include_str!("recipes/event_planner.json"),
    include_str!("recipes/student_planner.json"),
    include_str!("recipes/budget_planner.json"),
    include_str!("recipes/trip_planner.json"),
    include_str!("recipes/workout_log.json"),
    include_str!("recipes/home_upkeep.json"),
];

/// A file that does not parse is left out with a log line; the tests count them.
fn parse<T: serde::de::DeserializeOwned>(text: &str) -> Option<T> {
    serde_json::from_str(text)
        .map_err(|error| tracing::error!(%error, "a built-in template could not be read"))
        .ok()
}

/// Starters that are nothing but a recipe, in gallery order.
static RECIPES: LazyLock<Vec<Recipe>> = LazyLock::new(|| {
    let pages: Vec<Recipe> = parse(include_str!("recipes/pages.json")).unwrap_or_default();
    FILES
        .iter()
        .filter_map(|text| parse(text))
        .chain(pages)
        .collect()
});

/// What the starters written in Rust get on top.
static EXTRAS: LazyLock<Vec<Recipe>> =
    LazyLock::new(|| parse(include_str!("recipes/extras.json")).unwrap_or_default());

pub(super) fn find(id: &str) -> Option<&'static Recipe> {
    RECIPES.iter().find(|r| r.id == id)
}

pub(super) fn extra(id: &str) -> Option<&'static Recipe> {
    EXTRAS.iter().find(|r| r.id == id)
}

pub(super) fn infos() -> impl Iterator<Item = TemplateInfo> {
    RECIPES.iter().map(|r| {
        TemplateInfo {
            id: &r.id,
            name: &r.name,
            blurb: &r.blurb,
            databases: r.databases.iter().map(|d| d.title.as_str()).collect(),
            ..Default::default()
        }
        .with(r)
    })
}

impl TemplateInfo {
    pub(super) fn with(mut self, r: &'static Recipe) -> Self {
        self.category = &r.category;
        self.tone = &r.tone;
        if !r.icon.is_empty() {
            self.icon = &r.icon;
        }
        self.dashboard = !r.dashboard.is_empty();
        self.calendar = r.calendar.as_ref().map(|c| c.title.as_str());
        self.page_only = !r.page.is_empty();
        self
    }
}

type Dbs = Vec<(String, Db)>;

fn named<'a>(dbs: &'a Dbs, title: &str) -> AppResult<&'a Db> {
    dbs.iter()
        .find(|(t, _)| t == title)
        .map(|(_, d)| d)
        .ok_or_else(|| AppError::Internal(format!("template refers to missing database '{title}'")))
}

fn slot(dbs: &Dbs, title: &str) -> AppResult<usize> {
    dbs.iter()
        .position(|(t, _)| t == title)
        .ok_or_else(|| AppError::Internal(format!("template refers to missing database '{title}'")))
}

fn wrong<T>(what: &str) -> AppResult<T> {
    Err(AppError::Internal(format!("template has a bad {what}")))
}

fn strings(v: &Value) -> Vec<&str> {
    v.as_array()
        .map(|a| a.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default()
}

/// The recipe's databases, filled in when examples are wanted.
pub(super) fn build(b: &Builder, r: &Recipe) -> AppResult<Vec<String>> {
    let mut dbs: Dbs = Vec::new();
    for d in &r.databases {
        let mut db = b.database(&d.title)?;
        for (name, kind, setting) in &d.props {
            let config = match kind.as_str() {
                "relation" | "rollup" | "formula" => continue,
                "select" | "multi_select" | "status" => {
                    let list: Vec<Vec<&str>> = setting
                        .as_array()
                        .into_iter()
                        .flatten()
                        .map(strings)
                        .collect();
                    options(
                        &list
                            .iter()
                            .map(|o| {
                                (
                                    o[0],
                                    o.get(1).copied().unwrap_or("gray"),
                                    o.get(2).copied().unwrap_or(""),
                                )
                            })
                            .collect::<Vec<_>>(),
                    )
                }
                _ => json!({}),
            };
            b.prop(&mut db, name, kind, config)?;
        }
        dbs.push((d.title.clone(), db));
    }
    // What refers to other databases comes once they all exist, and formulas last: they may read rollups.
    for phase in ["relation", "rollup", "formula"] {
        for d in &r.databases {
            for (name, kind, setting) in d.props.iter().filter(|p| p.1 == phase) {
                let at = slot(&dbs, &d.title)?;
                match (kind.as_str(), strings(setting).as_slice()) {
                    ("relation", [target, reverse]) => {
                        let to = slot(&dbs, target)?;
                        let config = json!({ "targetDatabaseId": dbs[to].1.id, "twoWay": true, "reverseName": reverse });
                        b.prop(&mut dbs[at].1, name, "relation", config)?;
                        dbs[to].1.refresh(b.tx)?;
                    }
                    ("rollup", [relation, target, function]) => {
                        let to = dbs[at].1.p(relation)?.config["targetDatabaseId"].clone();
                        let Some((_, there)) = dbs.iter().find(|(_, d)| json!(d.id) == to) else {
                            return wrong("rollup");
                        };
                        let target = there.p(target)?.clone();
                        b.rollup(&mut dbs[at].1, name, relation, &target, function)?;
                    }
                    ("formula", _) => {
                        b.prop(
                            &mut dbs[at].1,
                            name,
                            "formula",
                            json!({ "expression": setting }),
                        )?;
                    }
                    _ => return wrong("property"),
                }
            }
        }
    }
    for (d, (_, db)) in r.databases.iter().zip(&dbs) {
        for (i, v) in d.views.iter().enumerate() {
            add_view(b, db, v, i == 0)?;
        }
    }
    if b.sample {
        let groups: Vec<_> = r.databases.iter().map(|d| (&d.title, &d.rows)).collect();
        add_rows(b, &dbs, &groups)?;
    }
    Ok(dbs.into_iter().map(|(_, d)| d.page_id).collect())
}

/// Example records. Links are set once every record exists, so rows can name later ones.
fn add_rows(b: &Builder, dbs: &Dbs, groups: &[(&String, &Vec<RowSpec>)]) -> AppResult<()> {
    let mut made: HashMap<(String, String), String> = HashMap::new();
    let mut links = Vec::new();
    for (title, rows) in groups {
        let db = named(dbs, title)?;
        for row in *rows {
            let (name, cells, page) = row.parts();
            let mut values = Vec::new();
            for (prop, v) in cells {
                if db.p(prop)?.property_type == "relation" {
                    links.push((db, name, prop, strings(v)));
                } else {
                    values.push((prop.as_str(), cell(b, db, prop, v)?));
                }
            }
            let id = b.record(db, name, &values)?;
            if !page.is_empty() {
                let page_id: String =
                    b.tx.query_row("SELECT page_id FROM db_record WHERE id = ?1", [&id], |r| {
                        r.get(0)
                    })?;
                write_blocks(&mut Writer::new(b, &page_id), page)?;
            }
            made.insert((db.id.clone(), name.to_string()), id);
        }
    }
    for (db, name, prop, targets) in links {
        let there = db.p(prop)?.config["targetDatabaseId"]
            .as_str()
            .unwrap_or("")
            .to_string();
        let ids = targets
            .iter()
            .map(|t| {
                made.get(&(there.clone(), t.to_string())).ok_or_else(|| {
                    AppError::Internal(format!("template links to missing record '{t}'"))
                })
            })
            .collect::<AppResult<Vec<_>>>()?;
        b.link(db, &made[&(db.id.clone(), name.to_string())], prop, &ids)?;
    }
    Ok(())
}

/// A value as it is stored: options by name, dates as days from today.
fn cell(b: &Builder, db: &Db, prop: &str, v: &Value) -> AppResult<Value> {
    Ok(match (db.p(prop)?.property_type.as_str(), v) {
        ("select" | "status", Value::String(name)) => json!(db.option(prop, name)?),
        ("multi_select", _) => json!(strings(v)
            .iter()
            .map(|n| db.option(prop, n))
            .collect::<AppResult<Vec<_>>>()?),
        ("date", Value::Number(n)) => {
            json!({ "start": b.day(n.as_i64().unwrap_or(0)) })
        }
        ("date", Value::Array(a)) => match a.iter().map(Value::as_i64).collect::<Vec<_>>()[..] {
            [Some(from), Some(to)] => b.span(from, to),
            _ => return wrong("date"),
        },
        _ => v.clone(),
    })
}

fn conditions(db: &Db, list: &[Condition]) -> AppResult<Option<FilterNode>> {
    let mut leaves = list
        .iter()
        .map(|(prop, op, v)| {
            let p = db.p(prop)?;
            let v = match (p.property_type.as_str(), v) {
                ("select" | "status" | "multi_select", Value::String(name)) => {
                    json!(db.option(prop, name)?)
                }
                _ => v.clone(),
            };
            Ok(leaf(p, op, v))
        })
        .collect::<AppResult<Vec<_>>>()?;
    Ok(match leaves.len() {
        0 => None,
        1 => leaves.pop(),
        _ => Some(FilterNode::Group {
            op: "and".into(),
            children: leaves,
        }),
    })
}

fn chart_spec(db: &Db, c: &ChartKind) -> AppResult<ChartSpec> {
    let id = |name: &Option<String>| name.as_deref().map(|n| db.id_of(n)).transpose();
    let by_time = c.bucket.is_some() || matches!(c.kind.as_str(), "line" | "area" | "kpi");
    Ok(ChartSpec {
        chart_type: c.kind.clone(),
        x_property_id: id(&c.x)?,
        bucket: c.bucket.clone(),
        y_property_id: id(&c.y)?,
        aggregation: c
            .agg
            .clone()
            .unwrap_or_else(|| if c.y.is_some() { "sum" } else { "count" }.into()),
        group_property_id: id(&c.group)?,
        sort: if by_time { "x" } else { "value_desc" }.into(),
    })
}

fn add_view(b: &Builder, db: &Db, v: &ViewSpec, first: bool) -> AppResult<()> {
    let show: Vec<&str> = v.show.iter().map(String::as_str).collect();
    let filter = conditions(db, &v.filter)?;
    let sorts = match &v.sort {
        Some((prop, dir)) => vec![sort(db.p(prop)?, dir)],
        None => vec![],
    };
    if first {
        // The database already has a table; it becomes the recipe's first view.
        if v.kind != "table" {
            return wrong("first view");
        }
        b.table(db, &v.name, &show, None)?;
        let view = load_views_of(b.tx, &db.id)?;
        let mut config = view.config.clone();
        config.sorts = sorts;
        config.filter = filter;
        for (prop, how) in &v.totals {
            let id = db.id_of(prop)?;
            for c in config.columns.iter_mut().filter(|c| c.property_id == id) {
                c.aggregate = Some(how.clone());
            }
        }
        update_view_in(
            b.tx,
            ViewUpdate {
                view_id: view.id,
                name: None,
                config,
            },
        )?;
        return Ok(());
    }
    b.view(db, &v.kind, &v.name, &show, |c| {
        c.filter = filter;
        c.sorts = sorts;
        if let Some(g) = &v.group {
            c.group = Some(group_by(db.p(g)?));
        }
        if let Some(d) = &v.date {
            c.date_property_id = Some(db.id_of(d)?);
        }
        if let Some(spec) = &v.chart {
            c.chart = Some(chart_spec(db, spec)?);
        }
        if let Some((intro, button)) = &v.form {
            c.form = Some(FormSpec {
                fields: show
                    .iter()
                    .map(|name| {
                        Ok(FormField {
                            property_id: db.id_of(name)?,
                            label: None,
                            help: None,
                            required: false,
                        })
                    })
                    .collect::<AppResult<Vec<_>>>()?,
                intro: Some(intro.clone()),
                submit_label: Some(button.clone()),
                success_message: Some("Saved.".into()),
            });
        }
        Ok(())
    })
}

fn write_blocks(w: &mut Writer, blocks: &[BlockSpec]) -> AppResult<()> {
    for (kind, text) in blocks {
        let content = if text.is_empty() {
            json!([])
        } else {
            json!([{ "type": "text", "text": text }])
        };
        match kind.split_once(':') {
            Some(("callout", tone)) => {
                w.add("callout", json!({ "content": content, "tone": tone }))?
            }
            _ => match kind.as_str() {
                "divider" => w.add("divider", json!({}))?,
                "todo" | "todo_done" => w.add(
                    "todo",
                    json!({ "content": content, "checked": kind == "todo_done" }),
                )?,
                k => w.add(k, json!({ "content": content }))?,
            },
        }
    }
    Ok(())
}

pub(super) fn write_page(b: &Builder, r: &Recipe) -> AppResult<()> {
    write_blocks(&mut Writer::new(b, &b.root), &r.page)
}

/// Everything around the databases: more examples, the calendar and the dashboard. Returns the
/// calendar's and the dashboard's page ids.
pub(super) fn finish(
    b: &Builder,
    r: &Recipe,
    pages: &[String],
) -> AppResult<(Option<String>, Option<String>)> {
    let mut dbs: Dbs = Vec::new();
    for page in pages {
        let detail = super::super::service::database_detail_by_page(b.tx, page)?;
        let mut db = Db {
            id: detail.database.id,
            page_id: page.clone(),
            props: HashMap::new(),
        };
        db.refresh(b.tx)?;
        dbs.push((detail.page.title, db));
    }
    if b.sample && !r.rows.is_empty() {
        let groups: Vec<_> = r.rows.iter().collect();
        add_rows(b, &dbs, &groups)?;
    }
    let calendar = match &r.calendar {
        Some(c) => Some(add_calendar(b, c)?),
        None => None,
    };
    let dashboard = if r.dashboard.is_empty() {
        None
    } else {
        Some(add_dashboard(b, r, &dbs, calendar.as_deref())?)
    };
    Ok((calendar, dashboard))
}

fn add_calendar(b: &Builder, c: &CalendarSpec) -> AppResult<String> {
    use chrono::Datelike;
    let page = crate::calendar::create_collection_in(b.tx, &b.ws, &c.title, Some(&b.root))?;
    if !b.sample {
        return Ok(page.id);
    }
    for e in &c.events {
        let day = match e.weekday {
            Some(want) => i64::from((want + 7 - b.today.weekday().num_days_from_monday()) % 7),
            None => e.day,
        };
        let (start, end) = match &e.time {
            Some(time) => {
                let Some((from, to)) = time.split_once('-') else {
                    return wrong("event time");
                };
                let day = b.day(day);
                (format!("{day}T{from}"), format!("{day}T{to}"))
            }
            // An all-day event ends on the day after its last one.
            None => (b.day(day), b.day(day + e.days.unwrap_or(1))),
        };
        let data = json!({
            "calendarId": page.id,
            "start": start,
            "end": end,
            "allDay": e.time.is_none(),
            "timezone": b.timezone,
            "recurrence": e.repeat.as_ref().map(|f| json!({ "frequency": f, "interval": 1, "days": [], "until": null, "count": null })),
            "location": e.location,
        });
        let data = serde_json::from_value(data)
            .map_err(|e| AppError::Internal(format!("template event: {e}")))?;
        crate::calendar::save_in(
            b.tx,
            crate::calendar::Save {
                workspace_id: b.ws.clone(),
                page_id: None,
                revision: None,
                title: e.title.clone(),
                data,
                split_date: None,
            },
        )?;
    }
    Ok(page.id)
}

fn add_dashboard(b: &Builder, r: &Recipe, dbs: &Dbs, calendar: Option<&str>) -> AppResult<String> {
    let mut widgets = Vec::new();
    let (mut x, mut y, mut tallest) = (0, 0, 0);
    for spec in &r.dashboard {
        if x + spec.w > crate::dashboards::GRID_COLUMNS {
            (x, y, tallest) = (0, y + tallest, 0);
        }
        let mut w = json!({
            "id": new_id(),
            "type": if spec.kind == "number" { "chart" } else { &spec.kind },
            "x": x, "y": y, "w": spec.w, "h": spec.h,
            "title": spec.title,
            "text": spec.text,
            "days": spec.days,
            "target": spec.target,
            "tone": spec.tone,
        });
        if let Some(title) = &spec.db {
            let db = named(dbs, title)?;
            w["databaseId"] = json!(db.id);
            w["filter"] = json!(conditions(db, &spec.filter)?);
            w["propertyIds"] = json!(spec
                .fields
                .iter()
                .map(|f| db.id_of(f))
                .collect::<AppResult<Vec<_>>>()?);
            if let Some(date) = &spec.date {
                w["datePropertyId"] = json!(db.id_of(date)?);
            }
            if let Some(chart) = &spec.chart {
                w["chart"] = json!(chart_spec(db, chart)?);
            }
            if let Some(name) = &spec.view {
                let views = super::super::service::load_views(b.tx, &db.id)?;
                let Some(view) = views.iter().find(|v| v.name == *name) else {
                    return wrong(&format!("view '{name}'"));
                };
                w["viewId"] = json!(view.id);
            }
        }
        if spec.kind == "calendar" {
            w["calendarId"] = json!(calendar);
        }
        widgets.push(w);
        x += spec.w;
        tallest = tallest.max(spec.h);
    }
    let layout = serde_json::from_value(json!({ "widgets": widgets, "filters": [] }))
        .map_err(|e| AppError::Internal(format!("template dashboard: {e}")))?;
    let made = crate::dashboards::create_in(
        b.tx,
        crate::dashboards::DashboardCreate {
            workspace_id: b.ws.clone(),
            parent_page_id: Some(b.root.clone()),
            title: Some("Dashboard".into()),
            layout: Some(layout),
            inline: None,
        },
    )?;
    Ok(made.page.id)
}

pub(super) fn notes(r: &Recipe) -> Vec<&str> {
    r.databases.iter().map(|d| d.note.as_str()).collect()
}
