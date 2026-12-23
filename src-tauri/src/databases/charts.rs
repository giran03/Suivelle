//! Charts: a view type whose records are aggregated by the database engine on every draw.
//! Nothing is stored beside the view's `ChartSpec`; a chart is always as current as the data.

use super::query;
use super::service::{load_database, load_properties, load_view_by_id};
use super::*;
use crate::errors::{AppError, AppResult};
use rusqlite::{params_from_iter, Connection};

fn bad<T>(msg: impl Into<String>) -> AppResult<T> {
    Err(AppError::Validation(msg.into()))
}

/// Date properties are drawn per bucket; everything else chooses its own keys.
fn x_ok(p: &Property) -> bool {
    query::can_group(&p.property_type)
}

fn series_ok(p: &Property) -> bool {
    matches!(p.property_type.as_str(), "select" | "status" | "checkbox")
}

/// The default chart for a database: records per status (or select, or date, or checkbox).
pub fn default_spec(props: &[Property]) -> ChartSpec {
    let x = props
        .iter()
        .find(|p| p.property_type == "status")
        .or_else(|| props.iter().find(|p| p.property_type == "select"))
        .or_else(|| props.iter().find(|p| p.property_type == "date"))
        .or_else(|| props.iter().find(|p| p.property_type == "checkbox"))
        .or_else(|| props.iter().find(|p| p.property_type == "created_time"));
    ChartSpec {
        chart_type: "bar".into(),
        x_property_id: x.map(|p| p.id.clone()),
        bucket: None,
        y_property_id: None,
        aggregation: "count".into(),
        group_property_id: None,
        sort: "x".into(),
    }
}

/// Validates a chart against the database's properties. References to properties that no longer
/// exist are cleared, so a chart keeps working when a property is deleted.
pub fn normalize(spec: ChartSpec, props: &[Property]) -> AppResult<ChartSpec> {
    let chart_type = if spec.chart_type.is_empty() {
        "bar".to_string()
    } else {
        spec.chart_type
    };
    if !CHART_TYPES.contains(&chart_type.as_str()) {
        return bad(format!("unknown chart type '{chart_type}'"));
    }
    let aggregation = if spec.aggregation.is_empty() {
        "count".to_string()
    } else {
        spec.aggregation
    };
    if !AGGREGATIONS.contains(&aggregation.as_str()) {
        return bad(format!("unknown aggregation '{aggregation}'"));
    }
    let sort = if spec.sort.is_empty() {
        "x".to_string()
    } else {
        spec.sort
    };
    if !matches!(sort.as_str(), "x" | "value_desc" | "value_asc") {
        return bad("chart sort must be x, value_desc or value_asc");
    }
    let find = |id: &Option<String>| id.as_deref().and_then(|i| props.iter().find(|p| p.id == i));
    let kpi = chart_type == "kpi";

    let x = if kpi { None } else { find(&spec.x_property_id) };
    if let Some(p) = x {
        if !x_ok(p) {
            return bad(format!(
                "a chart cannot be drawn across a {} property",
                p.property_type
            ));
        }
    }
    let bucket = match x {
        Some(p) if query::is_date_like(&p.property_type) => match spec.bucket.as_deref() {
            None => Some("month".to_string()),
            Some(v @ ("day" | "week" | "month" | "year")) => Some(v.to_string()),
            Some(_) => return bad("date axis must be day, week, month or year"),
        },
        _ => None,
    };
    let series = if kpi || matches!(chart_type.as_str(), "pie" | "donut") {
        None
    } else {
        find(&spec.group_property_id)
    };
    if let Some(p) = series {
        if !series_ok(p) {
            return bad("series can be split by a select, status or checkbox property");
        }
    }
    let series = series.filter(|p| Some(&p.id) != x.map(|x| &x.id));
    let y = if aggregation == "count" {
        None
    } else {
        find(&spec.y_property_id)
    };
    if let Some(p) = y {
        if !query::is_numeric(p) {
            return bad("only number properties can be summed or averaged");
        }
    }
    Ok(ChartSpec {
        chart_type,
        x_property_id: x.map(|p| p.id.clone()),
        bucket,
        y_property_id: y.map(|p| p.id.clone()),
        aggregation,
        group_property_id: series.map(|p| p.id.clone()),
        sort,
    })
}

/// A chart query made ready to compile: the database's properties, the filters in force and the
/// chart as it will be drawn. The count and the list behind it both start here, so they cannot differ.
struct Prepared {
    db_id: String,
    props: Vec<Property>,
    cfg: ViewConfig,
    spec: ChartSpec,
}

fn prepare(
    conn: &Connection,
    database_id: &str,
    view_id: Option<&str>,
    chart: Option<ChartSpec>,
    filter: Option<FilterNode>,
    goal: Option<&FilterNode>,
) -> AppResult<Prepared> {
    crate::domain::validate_id(database_id, "database")?;
    let db = load_database(conn, database_id)?;
    let props = load_properties(conn, &db.id)?;
    let mut cfg = ViewConfig::default();
    let mut spec = chart;
    if let Some(vid) = view_id {
        crate::domain::validate_id(vid, "view")?;
        let view = load_view_by_id(conn, vid)?;
        if view.database_id != db.id {
            return bad("that view belongs to another database");
        }
        if spec.is_none() {
            spec = view.config.chart.clone();
        }
        cfg = view.config;
    }
    cfg.filter = super::service::and_filters(cfg.filter.take(), filter);
    let spec = normalize(spec.unwrap_or_else(|| default_spec(&props)), &props)?;
    if spec.chart_type != "kpi" && spec.x_property_id.is_none() {
        return bad("choose what to chart across");
    }
    cfg.sorts.clear();
    // The goal may use a formula or rollup the filter does not.
    let both = ViewConfig {
        filter: super::service::and_filters(cfg.filter.clone(), goal.cloned()),
        ..cfg.clone()
    };
    super::calc::prepare(conn, &db.id, &chart_calc(&props, &both, &spec))?;
    Ok(Prepared {
        db_id: db.id,
        props,
        cfg,
        spec,
    })
}

/// Whether every condition names a property the database still has.
fn all_known(f: &FilterNode, props: &[Property]) -> bool {
    match f {
        FilterNode::Group { children, .. } => children.iter().all(|c| all_known(c, props)),
        FilterNode::Leaf { property_id, .. } => {
            property_id == query::SEARCH_ALL || props.iter().any(|p| &p.id == property_id)
        }
    }
}

/// Computes a chart. The filter of the view (if any), then the caller's extra filter, narrow it.
pub fn data(conn: &Connection, input: &ChartQuery) -> AppResult<ChartData> {
    let p = prepare(
        conn,
        &input.database_id,
        input.view_id.as_deref(),
        input.chart.clone(),
        input.filter.clone(),
        input.goal.as_ref(),
    )?;
    // A goal on a deleted property would be skipped and count everything, so no number is given.
    let goal = input.goal.as_ref().filter(|g| all_known(g, &p.props));
    let (sql, params) = query::build_chart_grouped(
        &p.db_id,
        &p.props,
        &p.cfg,
        &p.spec,
        None,
        goal,
        chrono::Local::now().date_naive(),
    )?;
    let mut stmt = conn.prepare(&sql)?;
    let mut rows: Vec<(ChartPoint, Option<i64>)> = stmt
        .query_map(params_from_iter(params.iter()), |r| {
            Ok((
                ChartPoint {
                    x: r.get(0)?,
                    group: r.get(1)?,
                    value: r.get(2)?,
                    count: r.get(3)?,
                },
                r.get(4)?,
            ))
        })?
        .collect::<Result<_, _>>()?;
    let truncated = rows.len() > MAX_CHART_ROWS;
    rows.truncate(MAX_CHART_ROWS);
    let met = goal.map(|_| rows.iter().filter_map(|r| r.1).sum());
    let points: Vec<ChartPoint> = rows.into_iter().map(|r| r.0).collect();
    let records = points.iter().map(|p| p.count).sum();
    Ok(ChartData {
        points,
        truncated,
        records,
        met,
    })
}

const RECORDS_PAGE: i64 = 50;

/// The records a chart counts, or those of one of its points, oldest first.
pub fn records(conn: &Connection, input: &ChartRecordsQuery) -> AppResult<RecordPage> {
    let p = prepare(
        conn,
        &input.database_id,
        input.view_id.as_deref(),
        Some(input.chart.clone()),
        input.filter.clone(),
        input.goal.as_ref(),
    )?;
    // Skipping a condition on a deleted property would list every record as meeting it.
    if input.goal.as_ref().is_some_and(|g| !all_known(g, &p.props)) {
        return Err(AppError::Validation(
            "The property this counts by was deleted.".into(),
        ));
    }
    let live: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM db_database d JOIN page p ON p.id = d.page_id
         WHERE d.id = ?1 AND p.deleted_at IS NULL)",
        [&p.db_id],
        |r| r.get(0),
    )?;
    if !live {
        return Err(AppError::NotFound("database".into()));
    }
    // The cursor is the last record's number, so records added or removed meanwhile do not shift pages.
    let after = input
        .cursor
        .as_deref()
        .map(|c| {
            c.strip_prefix("u:")
                .and_then(|n| n.parse::<i64>().ok())
                .ok_or_else(|| AppError::Validation("invalid cursor".into()))
        })
        .transpose()?;
    let limit = input.limit.unwrap_or(RECORDS_PAGE).clamp(1, MAX_PAGE_SIZE);
    let point = input
        .point
        .as_ref()
        .map(|k| (k.x.as_deref(), k.group.as_deref()));
    let (where_sql, params) = query::build_chart_records(
        &p.db_id,
        &p.props,
        &p.cfg,
        &p.spec,
        point,
        input.goal.as_ref(),
        chrono::Local::now().date_naive(),
    )?;
    let from = format!(
        "FROM db_record r JOIN page p ON p.id = r.page_id
         WHERE r.database_id = ?1 AND p.deleted_at IS NULL AND {where_sql}"
    );
    let total = match after {
        Some(_) => None,
        None => Some(conn.query_row(
            &format!("SELECT COUNT(*) {from}"),
            params_from_iter(params.iter()),
            |r| r.get(0),
        )?),
    };
    let mut stmt = conn.prepare(&format!(
        "SELECT r.id, r.unique_id {from} AND r.unique_id > {} ORDER BY r.unique_id LIMIT {}",
        after.unwrap_or(i64::MIN),
        limit + 1
    ))?;
    let mut found: Vec<(String, i64)> = stmt
        .query_map(params_from_iter(params.iter()), |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?
        .collect::<Result<_, _>>()?;
    let has_more = found.len() as i64 > limit;
    found.truncate(limit as usize);
    let next_cursor = found
        .last()
        .filter(|_| has_more)
        .map(|(_, n)| format!("u:{n}"));
    let ids: Vec<String> = found.into_iter().map(|(id, _)| id).collect();
    Ok(RecordPage {
        rows: super::service::load_rows(conn, &ids)?,
        total,
        next_cursor,
    })
}

/// The calculated properties the chart's filter or value depend on.
pub(super) fn chart_calc<'a>(
    props: &'a [Property],
    cfg: &ViewConfig,
    spec: &ChartSpec,
) -> Vec<&'a Property> {
    let mut used = super::calc::used_by(props, cfg);
    if let Some(id) = &spec.y_property_id {
        if let Some(p) = props
            .iter()
            .find(|p| &p.id == id && super::calc::is_calculated(&p.property_type))
        {
            if !used.iter().any(|u| u.id == p.id) {
                used.push(p);
            }
        }
    }
    used
}
