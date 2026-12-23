//! Changes to a dashboard one widget at a time, as agents ask for them.

use super::{bad, normalize, Layout, SharedFilter, Widget, UNSUPPORTED};
use crate::domain::new_id;
use crate::errors::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Edit {
    /// New widgets. Without a position they go under what is there.
    #[serde(default)]
    pub add: Vec<Value>,
    /// `{id, …}`: the fields to set on that widget; null clears one.
    #[serde(default)]
    pub change: Vec<Value>,
    #[serde(default)]
    pub remove: Vec<String>,
    /// The shared filters, all of them, when they are to change.
    #[serde(default)]
    pub filters: Option<Vec<Value>>,
}

impl Edit {
    pub fn is_empty(&self) -> bool {
        self.add.is_empty()
            && self.change.is_empty()
            && self.remove.is_empty()
            && self.filters.is_none()
    }

    /// Only puts new widgets on the dashboard; nothing there changes.
    pub fn only_adds(&self) -> bool {
        self.change.is_empty() && self.remove.is_empty() && self.filters.is_none()
    }
}

/// The fields a widget has. A misspelled one is refused rather than silently ignored.
const FIELDS: &[&str] = &[
    "id",
    "type",
    "x",
    "y",
    "w",
    "h",
    "title",
    "text",
    "databaseId",
    "viewId",
    "chart",
    "filter",
    "goal",
    "datePropertyId",
    "days",
    "calendarId",
    "events",
    "sources",
    "propertyIds",
    "pageId",
    "linksMode",
    "pageIds",
    "target",
    "compare",
    "trend",
    "thresholds",
    "tools",
    "ignoreFilters",
    "icon",
    "tone",
    "hideTitle",
    "plain",
];

fn fields(v: &Value) -> AppResult<Map<String, Value>> {
    let Some(o) = v.as_object() else {
        return bad("each widget must be an object");
    };
    if let Some(k) = o.keys().find(|k| !FIELDS.contains(&k.as_str())) {
        return bad(format!("a widget has no field '{k}'"));
    }
    Ok(o.clone())
}

fn widget(o: Map<String, Value>) -> AppResult<Widget> {
    let w: Widget = serde_json::from_value(Value::Object(o))
        .map_err(|e| AppError::Validation(format!("Invalid widget: {e}")))?;
    if w.kind == UNSUPPORTED {
        return bad("that widget type cannot be written");
    }
    Ok(w)
}

fn position(layout: &Layout, id: &str) -> AppResult<usize> {
    layout
        .widgets
        .iter()
        .position(|w| w.id == id)
        .ok_or_else(|| AppError::NotFound(format!("widget {id}")))
}

/// The layout with the changes made, checked as any save is.
pub fn apply(mut layout: Layout, edit: &Edit) -> AppResult<Layout> {
    if edit.is_empty() {
        return bad("Nothing to change: give add, change, remove or filters.");
    }
    for id in &edit.remove {
        let at = position(&layout, id)?;
        layout.widgets.remove(at);
    }
    for patch in &edit.change {
        let patch = fields(patch)?;
        let Some(id) = patch.get("id").and_then(Value::as_str) else {
            return bad("a changed widget needs its id");
        };
        let at = position(&layout, id)?;
        let old = &layout.widgets[at];
        if old.kind == UNSUPPORTED {
            return bad(
                "this widget was made by a newer version of the app; it can only be removed",
            );
        }
        if patch
            .get("type")
            .is_some_and(|t| t.as_str() != Some(&old.kind))
        {
            return bad("a widget's type cannot change; remove it and add another");
        }
        let mut merged = serde_json::to_value(old)
            .map_err(|e| AppError::Internal(e.to_string()))?
            .as_object()
            .cloned()
            .unwrap_or_default();
        for (key, value) in patch {
            if value.is_null() {
                merged.remove(&key);
            } else {
                merged.insert(key, value);
            }
        }
        layout.widgets[at] = widget(merged)?;
    }
    for new in &edit.add {
        let mut new = fields(new)?;
        let bottom = layout
            .widgets
            .iter()
            .map(|w| w.y.saturating_add(w.h))
            .max()
            .unwrap_or(0);
        for (key, value) in [("x", 0), ("y", bottom), ("w", 6), ("h", 4)] {
            new.entry(key).or_insert_with(|| value.into());
        }
        new.entry("id").or_insert_with(|| new_id().into());
        layout.widgets.push(widget(new)?);
    }
    if let Some(filters) = &edit.filters {
        // Filters this version cannot read are not shown to be replaced, so they stay.
        let kept: Vec<SharedFilter> = layout
            .filters
            .drain(..)
            .filter(|f| f.kind == UNSUPPORTED)
            .collect();
        for filter in filters {
            let mut filter = filter.clone();
            if let Some(o) = filter.as_object_mut() {
                o.entry("id").or_insert_with(|| new_id().into());
            }
            let filter: SharedFilter = serde_json::from_value(filter)
                .map_err(|e| AppError::Validation(format!("Invalid filter: {e}")))?;
            if filter.kind == UNSUPPORTED {
                return bad("that filter type cannot be written");
            }
            layout.filters.push(filter);
        }
        layout.filters.extend(kept);
    }
    normalize(layout)
}
