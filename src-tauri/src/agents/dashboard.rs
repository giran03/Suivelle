//! A dashboard as `page_read` gives it: what its widgets show and the settings an agent needs to
//! change them.

use super::{ops, Agent};
use crate::dashboards::{self, describe};
use crate::databases::service::load_database;
use crate::errors::{AppError, AppResult};
use rusqlite::Connection;
use serde_json::Value;

/// Whether everything a widget or filter points at is within the agent's own workspaces.
fn readable(conn: &Connection, agent: &Agent, targets: &[ops::Target]) -> bool {
    targets.iter().all(|t| match t {
        ops::Target::Page(id) => agent.page(conn, id).is_ok(),
        ops::Target::Database(id) => {
            load_database(conn, id).is_ok_and(|db| agent.page(conn, &db.page_id).is_ok())
        }
        ops::Target::View(..) => true,
    })
}

fn json(v: &impl serde::Serialize) -> AppResult<String> {
    serde_json::to_string(v).map_err(|e| AppError::Internal(e.to_string()))
}

/// Widgets and filters, one JSON line each. Names, numbers and settings that come from outside the
/// agent's workspaces are withheld, whatever let it read the dashboard itself.
pub fn text(conn: &Connection, agent: &Agent, page_id: &str) -> AppResult<String> {
    let found = dashboards::get(conn, page_id)?;
    if found.unreadable {
        return Ok("This dashboard could not be read. The user can restore it in the app.".into());
    }
    let may_read = |id: &str| agent.page(conn, id).is_ok();
    let mut s = format!(
        "revision: {} (pass it to dashboard_update as base_revision)\n\n## Widgets, in reading order (12 columns)\n",
        found.revision
    );
    for mut info in describe::widgets(conn, &found.layout, &may_read)? {
        // Numbers are database contents.
        if !agent.can_use("db") {
            info.current = None;
        }
        let Some(widget) = found.layout.widgets.iter().find(|w| w.id == info.id) else {
            continue;
        };
        let mut line =
            serde_json::to_value(&info).map_err(|e| AppError::Internal(e.to_string()))?;
        if readable(conn, agent, &ops::widget_targets(widget)) && widget.raw.is_none() {
            let mut settings =
                serde_json::to_value(widget).map_err(|e| AppError::Internal(e.to_string()))?;
            if let Some(o) = settings.as_object_mut() {
                // Already on the line, or empty.
                o.retain(|k, v| {
                    line.get(k).is_none()
                        && !v.is_null()
                        && *v != Value::Bool(false)
                        && v.as_array().is_none_or(|a| !a.is_empty())
                });
                if !o.is_empty() {
                    line["settings"] = settings;
                }
            }
        }
        s.push_str(&format!("- {}\n", json(&line)?));
    }
    if found.layout.widgets.is_empty() {
        s.push_str("(none)\n");
    }
    s.push_str("\n## Shared filters\n");
    for f in &found.layout.filters {
        // Related records carry their titles, so each must say which database it is from.
        let named = f.kind != "relation"
            || f.value
                .as_array()
                .is_none_or(|a| a.iter().all(|r| r["databaseId"].is_string()));
        if named && f.raw.is_none() && readable(conn, agent, &ops::filter_targets(f)) {
            s.push_str(&format!("- {}\n", json(f)?));
        } else {
            s.push_str(&format!(
                "- id {}: a filter this session cannot read; replacing the filters removes it\n",
                f.id
            ));
        }
    }
    if found.layout.filters.is_empty() {
        s.push_str("(none)\n");
    }
    Ok(s)
}
