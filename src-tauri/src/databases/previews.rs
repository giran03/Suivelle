//! Gallery & board card previews: batched image, text excerpt, attachment count, and agent provenance.

use super::RecordPreview;
use crate::domain::validate_id;
use crate::errors::{AppError, AppResult};
use crate::search::text::plain_text;
use rusqlite::{params_from_iter, Connection};
use serde_json::Value;
use std::collections::HashMap;

const MAX_IDS: usize = 100;
const EXCERPT_CHARS: usize = 160;

fn is_media_block(kind: &str) -> bool {
    matches!(
        kind,
        "image" | "audio" | "video" | "pdf" | "file" | "sketch"
    )
}

pub fn previews(conn: &Connection, record_ids: &[String]) -> AppResult<Vec<RecordPreview>> {
    if record_ids.is_empty() {
        return Ok(Vec::new());
    }
    if record_ids.len() > MAX_IDS {
        return Err(AppError::Validation(format!(
            "previews can be loaded for at most {MAX_IDS} records at a time"
        )));
    }
    for id in record_ids {
        validate_id(id, "record")?;
    }

    let placeholders: String = (1..=record_ids.len())
        .map(|i| format!("?{i}"))
        .collect::<Vec<_>>()
        .join(", ");

    let mut created_by_map: HashMap<String, Option<String>> =
        HashMap::with_capacity(record_ids.len());
    {
        let sql = format!(
            "SELECT r.id, COALESCE(a.name, '') FROM db_record r \
             JOIN page p ON p.id = r.page_id \
             LEFT JOIN agent a ON a.id = p.created_by \
             WHERE r.id IN ({placeholders})"
        );
        let mut stmt = conn.prepare(&sql)?;
        let mut rows = stmt.query(params_from_iter(record_ids.iter()))?;
        while let Some(row) = rows.next()? {
            let rid: String = row.get(0)?;
            let name: String = row.get(1)?;
            created_by_map.insert(rid, (!name.is_empty()).then_some(name));
        }
    }

    struct Acc {
        image_hash: Option<String>,
        image_name: Option<String>,
        text: Option<String>,
        attachment_count: u32,
        has_sketch: bool,
    }
    let mut acc_map: HashMap<String, Acc> = HashMap::with_capacity(record_ids.len());
    {
        let sql = format!(
            "SELECT r.id, b.type, b.schema_version, b.data_json \
             FROM db_record r JOIN block b ON b.page_id = r.page_id \
             WHERE r.id IN ({placeholders}) \
             ORDER BY r.id, b.parent_block_id IS NOT NULL, b.position, b.id"
        );
        let mut stmt = conn.prepare(&sql)?;
        let mut rows = stmt.query(params_from_iter(record_ids.iter()))?;
        while let Some(row) = rows.next()? {
            let rid: String = row.get(0)?;
            let kind: String = row.get(1)?;
            let version: i64 = row.get(2)?;
            let data: String = row.get(3)?;
            let entry = acc_map.entry(rid).or_insert_with(|| Acc {
                image_hash: None,
                image_name: None,
                text: None,
                attachment_count: 0,
                has_sketch: false,
            });
            if is_media_block(&kind) {
                entry.attachment_count = entry.attachment_count.saturating_add(1);
                if kind == "sketch" {
                    entry.has_sketch = true;
                }
                if (kind == "image" || kind == "sketch") && entry.image_hash.is_none() {
                    if let Ok(v) = serde_json::from_str::<Value>(&data) {
                        if let Some(hash) = v
                            .pointer("/attachment/hash")
                            .or_else(|| v.get("previewHash"))
                            .and_then(Value::as_str)
                        {
                            entry.image_hash = Some(hash.to_string());
                            entry.image_name = v
                                .pointer("/attachment/name")
                                .or_else(|| v.get("title"))
                                .and_then(Value::as_str)
                                .map(String::from);
                        }
                    }
                }
            } else if entry.text.is_none() {
                let t = plain_text(&kind, version, &data);
                if !t.is_empty() {
                    let cut: String = t.chars().take(EXCERPT_CHARS).collect();
                    entry.text = Some(if t.chars().count() > EXCERPT_CHARS {
                        format!("{}…", cut.trim_end())
                    } else {
                        cut
                    });
                }
            }
        }
    }

    let mut card_stats = crate::agents::card_review::batch_preview_stats(conn, record_ids)?;

    Ok(record_ids
        .iter()
        .map(|id| {
            let acc = acc_map.remove(id);
            let created_by = created_by_map.get(id).cloned().flatten();
            let stats = card_stats.remove(id);
            RecordPreview {
                record_id: id.clone(),
                image_hash: acc.as_ref().and_then(|a| a.image_hash.clone()),
                image_name: acc.as_ref().and_then(|a| a.image_name.clone()),
                text: acc.as_ref().and_then(|a| a.text.clone()),
                attachment_count: acc.as_ref().map_or(0, |a| a.attachment_count),
                has_sketch: acc.as_ref().is_some_and(|a| a.has_sketch),
                created_by,
                open_questions: stats.as_ref().map_or(0, |s| s.open_questions),
                note_count: stats.as_ref().map_or(0, |s| s.note_count),
                review_status: stats.as_ref().and_then(|s| s.review_status.clone()),
                agent_waiting: stats.as_ref().is_some_and(|s| s.agent_waiting),
            }
        })
        .collect())
}
