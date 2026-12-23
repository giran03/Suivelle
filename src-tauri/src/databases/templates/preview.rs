//! What a starter makes, for looking at before choosing it. The starter is really built, with its
//! examples, in a workspace that lives in memory and is thrown away, so the preview cannot differ
//! from the result and nothing of the user's is touched.

use super::*;
use crate::dashboards::{self, Layout};
use crate::database::open_in_memory;
use crate::domain::{Block, WorkspaceCreate};

/// Records read for one view. Examples are far fewer.
const MAX_ROWS: i64 = 200;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    /// The day the example dates count from.
    pub today: String,
    /// The page that holds it all, as written.
    pub blocks: Vec<Block>,
    pub databases: Vec<DatabasePreview>,
    pub dashboard: Option<DashboardPreview>,
    pub calendar: Option<CalendarPreview>,
    /// What is written inside the example records, by page.
    pub record_blocks: HashMap<String, Vec<Block>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabasePreview {
    pub detail: DatabaseDetail,
    pub rows: Vec<RecordRow>,
    /// The records each view lists, in its order, by view and then by group ("" without groups).
    pub views: HashMap<String, Vec<(String, Vec<String>)>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardPreview {
    pub page: Page,
    pub layout: Layout,
    /// The figures behind each chart, number and progress widget.
    pub charts: HashMap<String, ChartData>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarPreview {
    pub page: Page,
    pub events: Vec<crate::calendar::Event>,
    pub occurrences: Vec<crate::calendar::Occurrence>,
}

pub fn build(template: &str) -> AppResult<Preview> {
    let mut conn = open_in_memory()?;
    let ws = crate::services::workspace::create(
        &mut conn,
        WorkspaceCreate {
            name: "Preview".into(),
            icon: None,
            ..Default::default()
        },
    )?;
    let made = create_from_template(
        &mut conn,
        TemplateCreate {
            workspace_id: ws.id.clone(),
            parent_page_id: None,
            template: template.into(),
            sample_data: true,
            into_page_id: None,
            timezone: None,
        },
    )?;
    let conn = &conn;
    let mut record_blocks = HashMap::new();
    let mut databases = Vec::new();
    for page in &made.database_page_ids {
        let d = database_preview(conn, page)?;
        for r in &d.rows {
            let blocks = repo::block::list(conn, &r.page_id)?;
            if !blocks.is_empty() {
                record_blocks.insert(r.page_id.clone(), blocks);
            }
        }
        databases.push(d);
    }
    let today = chrono::Local::now().date_naive();
    Ok(Preview {
        today: today.to_string(),
        blocks: repo::block::list(conn, &made.page_id)?,
        dashboard: match &made.dashboard_page_id {
            Some(id) => Some(dashboard_preview(conn, id, &databases)?),
            None => None,
        },
        calendar: match &made.calendar_page_id {
            Some(id) => Some(calendar_preview(conn, id, &ws.id, today)?),
            None => None,
        },
        databases,
        record_blocks,
    })
}

fn database_preview(conn: &Connection, page: &str) -> AppResult<DatabasePreview> {
    use super::super::service::{database_detail_by_page, group_counts, query_records};
    let detail = database_detail_by_page(conn, page)?;
    let database_id = &detail.database.id;
    let read = |view: Option<&DbView>, group: Option<String>| {
        query_records(
            conn,
            &RecordQuery {
                extra_filter: None,
                database_id: database_id.clone(),
                view_id: view.map(|v| v.id.clone()),
                group_key: group,
                subgroup_key: None,
                cursor: None,
                limit: Some(MAX_ROWS),
                skip_total: true,
                range: None,
            },
        )
        .map(|p| p.rows)
    };
    let ids = |rows: Vec<RecordRow>| rows.into_iter().map(|r| r.id).collect::<Vec<_>>();
    let mut views = HashMap::new();
    for v in &detail.views {
        let groups = match v.view_type.as_str() {
            // Drawn by the charts, or nothing to list.
            "chart" | "pivot" | "form" | "canvas" => continue,
            _ if v.config.group.is_some() => group_counts(
                conn,
                &GroupCountsQuery {
                    extra_filter: None,
                    database_id: database_id.clone(),
                    view_id: Some(v.id.clone()),
                },
            )?
            .into_iter()
            .map(|g| Ok((g.key.clone(), ids(read(Some(v), Some(g.key))?))))
            .collect::<AppResult<Vec<_>>>()?,
            _ => vec![(String::new(), ids(read(Some(v), None)?))],
        };
        views.insert(v.id.clone(), groups);
    }
    Ok(DatabasePreview {
        rows: read(None, None)?,
        views,
        detail,
    })
}

fn dashboard_preview(
    conn: &Connection,
    page: &str,
    databases: &[DatabasePreview],
) -> AppResult<DashboardPreview> {
    let found = dashboards::get(conn, page)?;
    let mut charts = HashMap::new();
    for w in &found.layout.widgets {
        let (chart, goal) = match w.kind.as_str() {
            "chart" => (w.chart.clone(), None),
            "progress" => (
                Some(ChartSpec {
                    chart_type: "kpi".into(),
                    x_property_id: None,
                    bucket: None,
                    y_property_id: None,
                    aggregation: "count".into(),
                    group_property_id: None,
                    sort: "x".into(),
                }),
                w.goal
                    .clone()
                    .or_else(|| finished(databases, w.database_id.as_deref())),
            ),
            _ => continue,
        };
        let Some(database_id) = &w.database_id else {
            continue;
        };
        let data = super::super::charts::data(
            conn,
            &ChartQuery {
                database_id: database_id.clone(),
                view_id: None,
                chart,
                filter: w.filter.clone(),
                goal,
            },
        )?;
        charts.insert(w.id.clone(), data);
    }
    Ok(DashboardPreview {
        page: found.page,
        layout: found.layout,
        charts,
    })
}

/// How a database says a record is finished, as the dashboard decides it when no goal is set: a
/// status in the Done group, or else its first checkbox.
fn finished(databases: &[DatabasePreview], id: Option<&str>) -> Option<FilterNode> {
    let props = &databases
        .iter()
        .find(|d| Some(d.detail.database.id.as_str()) == id)?
        .detail
        .properties;
    for p in props.iter().filter(|p| p.property_type == "status") {
        let done: Vec<FilterNode> = p.config["options"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|o| o["group"] == "done")
            .map(|o| leaf(p, "=", o["id"].clone()))
            .collect();
        if !done.is_empty() {
            return Some(FilterNode::Group {
                op: "or".into(),
                children: done,
            });
        }
    }
    let tick = props.iter().find(|p| p.property_type == "checkbox")?;
    Some(leaf(tick, "=", json!(true)))
}

fn calendar_preview(
    conn: &Connection,
    page: &str,
    workspace: &str,
    today: NaiveDate,
) -> AppResult<CalendarPreview> {
    let until = today + Duration::days(13);
    let found = crate::calendar::snapshot(conn, workspace, &today.to_string(), &until.to_string())?;
    Ok(CalendarPreview {
        page: repo::page::get(conn, page)?
            .ok_or_else(|| AppError::Internal("the template's calendar is missing".into()))?,
        events: found.events,
        occurrences: found.occurrences,
    })
}
