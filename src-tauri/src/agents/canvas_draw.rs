//! Compact geometry compilation and token-efficient guides for agent canvas drawing.
//!
//! Produces `kind: "ink"` stroke payloads matching `src/features/ink/inkEngine.ts` exactly:
//! - points are `[x, y, pressure, tiltX, tiltY, tMs]` in world coordinates (quantized to 0.1px)
//! - `pressure = 0.647` renders at `1.0x` nominal width (`0.45 + 0.85 * 0.647 ≈ 1.0`)
//! - `sharp: true` uses crisp straight segments with miter joins
//! - arrows emit 5 points `[start, tip, wing1, tip, wing2]` to match `isLegacyArrow`

use crate::databases::canvas::CanvasItem;
use crate::domain::new_id;
use crate::errors::{AppError, AppResult};
use serde_json::{json, Value};
use std::f64::consts::TAU;

/// Pressure yielding ~1.0x nominal stroke width in `inkEngine.ts` (`0.45 + 0.85 * p`).
const UNIFORM_PRESSURE: f64 = 0.647;
const MIN_INK_BOX: f64 = 48.0;
const MAX_SHAPES_PER_CALL: usize = 200;
const MAX_POINTS_PER_STROKE: usize = 512;

fn q1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn pt(x: f64, y: f64, t_ms: u64) -> Value {
    json!([q1(x), q1(y), UNIFORM_PRESSURE, 0, 0, t_ms])
}

fn bad<T>(msg: impl Into<String>) -> AppResult<T> {
    Err(AppError::Validation(msg.into()))
}

fn valid_tool(raw: Option<&str>, fallback: &str) -> &'static str {
    match raw.unwrap_or(fallback) {
        "fountain" => "fountain",
        "pencil" => "pencil",
        "highlighter" => "highlighter",
        _ => "pen",
    }
}

fn valid_color(raw: Option<&str>, fallback: &str) -> String {
    let c = raw
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback);
    if c.len() <= 32 {
        c.to_string()
    } else {
        "ink".to_string()
    }
}

fn clamp_width(w: f64) -> f64 {
    if w.is_finite() {
        w.clamp(1.0, 24.0)
    } else {
        2.5
    }
}

fn valid_coord(v: f64, label: &str) -> AppResult<f64> {
    if !v.is_finite() || v.abs() > 1_000_000.0 {
        return bad(format!("{label} is out of range"));
    }
    Ok(v)
}

/// Port coordinates on a canvas item (`top`, `right`, `bottom`, `left`, `center`).
pub fn item_port(item: &CanvasItem, port: &str) -> (f64, f64) {
    let cx = item.x + item.w / 2.0;
    let cy = item.y + item.h / 2.0;
    match port {
        "top" => (cx, item.y),
        "right" => (item.x + item.w, cy),
        "bottom" => (cx, item.y + item.h),
        "left" => (item.x, cy),
        _ => (cx, cy),
    }
}

/// Choose nearest facing ports when snapping a line/arrow between two cards.
fn auto_ports(a: &CanvasItem, b: &CanvasItem) -> (&'static str, &'static str) {
    let dx = (b.x + b.w / 2.0) - (a.x + a.w / 2.0);
    let dy = (b.y + b.h / 2.0) - (a.y + a.h / 2.0);
    if dx.abs() >= dy.abs() {
        if dx >= 0.0 {
            ("right", "left")
        } else {
            ("left", "right")
        }
    } else if dy >= 0.0 {
        ("bottom", "top")
    } else {
        ("top", "bottom")
    }
}

fn resolve_endpoint(
    raw: &Value,
    coord_keys: (&str, &str),
    item_key: &str,
    port_key: &str,
    other_item: Option<&CanvasItem>,
    items: &[CanvasItem],
    is_from: bool,
) -> AppResult<(f64, f64)> {
    if let (Some(x), Some(y)) = (
        raw.get(coord_keys.0).and_then(Value::as_f64),
        raw.get(coord_keys.1).and_then(Value::as_f64),
    ) {
        return Ok((valid_coord(x, coord_keys.0)?, valid_coord(y, coord_keys.1)?));
    }
    if let Some(id) = raw
        .get(item_key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        let item = items
            .iter()
            .find(|i| i.id == id)
            .ok_or_else(|| AppError::NotFound(format!("canvas item `{id}`")))?;
        let explicit_port = raw
            .get(port_key)
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty());
        let port = match (explicit_port, other_item) {
            (Some(p), _) => p,
            (None, Some(other)) => {
                let (fp, tp) = auto_ports(
                    if is_from { item } else { other },
                    if is_from { other } else { item },
                );
                if is_from {
                    fp
                } else {
                    tp
                }
            }
            (None, None) => "center",
        };
        return Ok(item_port(item, port));
    }
    bad(format!(
        "shape endpoint requires ({}, {}) or {item_key}",
        coord_keys.0, coord_keys.1
    ))
}

fn build_arrow_points(x1: f64, y1: f64, x2: f64, y2: f64, head_size: f64) -> Vec<Value> {
    let dx = x2 - x1;
    let dy = y2 - y1;
    let len = dx.hypot(dy);
    if len < 1.0 {
        return vec![pt(x1, y1, 0), pt(x2, y2, 16)];
    }
    let angle = dy.atan2(dx);
    let wing = head_size.clamp(6.0, 48.0).min(len * 0.45);
    let spread = 0.48; // ~27.5 deg
    let w1x = x2 - wing * (angle - spread).cos();
    let w1y = y2 - wing * (angle - spread).sin();
    let w2x = x2 - wing * (angle + spread).cos();
    let w2y = y2 - wing * (angle + spread).sin();
    // Exact 5-point layout recognized by `isLegacyArrow` in inkEngine.ts
    vec![
        pt(x1, y1, 0),
        pt(x2, y2, 16),
        pt(w1x, w1y, 32),
        pt(x2, y2, 48),
        pt(w2x, w2y, 64),
    ]
}

fn build_line_points(x1: f64, y1: f64, x2: f64, y2: f64) -> Vec<Value> {
    vec![pt(x1, y1, 0), pt(x2, y2, 16)]
}

fn build_rect_points(x: f64, y: f64, w: f64, h: f64) -> Vec<Value> {
    vec![
        pt(x, y, 0),
        pt(x + w, y, 16),
        pt(x + w, y + h, 32),
        pt(x, y + h, 48),
        pt(x, y, 64),
    ]
}

fn build_ellipse_points(x: f64, y: f64, w: f64, h: f64, segments: usize) -> Vec<Value> {
    let segs = segments.clamp(12, 72);
    let cx = x + w / 2.0;
    let cy = y + h / 2.0;
    let rx = w / 2.0;
    let ry = h / 2.0;
    (0..=segs)
        .map(|i| {
            let a = (i as f64 / segs as f64) * TAU;
            pt(cx + rx * a.cos(), cy + ry * a.sin(), (i as u64) * 8)
        })
        .collect()
}

/// Compile compact shape specifications into `InkStroke` JSON objects.
pub fn compile_shapes(
    shapes: &[Value],
    existing: &[CanvasItem],
    default_color: &str,
    default_width: f64,
    default_tool: &str,
) -> AppResult<Vec<Value>> {
    if shapes.is_empty() {
        return bad("shapes array must not be empty");
    }
    if shapes.len() > MAX_SHAPES_PER_CALL {
        return bad(format!(
            "at most {MAX_SHAPES_PER_CALL} shapes per draw call"
        ));
    }
    let mut strokes = Vec::with_capacity(shapes.len());
    for raw in shapes {
        let kind = raw.get("kind").and_then(Value::as_str).unwrap_or("line");
        let color = valid_color(raw.get("color").and_then(Value::as_str), default_color);
        let width = clamp_width(
            raw.get("width")
                .and_then(Value::as_f64)
                .unwrap_or(default_width),
        );
        let tool = valid_tool(raw.get("tool").and_then(Value::as_str), default_tool);
        let mut sharp = raw.get("sharp").and_then(Value::as_bool).unwrap_or(true);

        let points: Vec<Value> = match kind {
            "line" | "arrow" => {
                let from_id = raw.get("from_item").or_else(|| raw.get("from")).and_then(Value::as_str);
                let to_id = raw.get("to_item").or_else(|| raw.get("to")).and_then(Value::as_str);
                let from_item = from_id.and_then(|id| existing.iter().find(|i| i.id == id));
                let to_item = to_id.and_then(|id| existing.iter().find(|i| i.id == id));
                let (x1, y1) = resolve_endpoint(
                    raw,
                    ("x1", "y1"),
                    if raw.get("from_item").is_some() { "from_item" } else { "from" },
                    "from_port",
                    to_item,
                    existing,
                    true,
                )?;
                let (x2, y2) = resolve_endpoint(
                    raw,
                    ("x2", "y2"),
                    if raw.get("to_item").is_some() { "to_item" } else { "to" },
                    "to_port",
                    from_item,
                    existing,
                    false,
                )?;
                let is_arrow = kind == "arrow" || raw.get("arrow").and_then(Value::as_bool).unwrap_or(false);
                if is_arrow {
                    let hs = raw
                        .get("head_size")
                        .and_then(Value::as_f64)
                        .unwrap_or((width * 4.5).max(12.0));
                    build_arrow_points(x1, y1, x2, y2, hs)
                } else {
                    build_line_points(x1, y1, x2, y2)
                }
            }
            "rect" | "box" => {
                let x = valid_coord(raw.get("x").and_then(Value::as_f64).ok_or_else(|| AppError::Validation("rect requires x".into()))?, "x")?;
                let y = valid_coord(raw.get("y").and_then(Value::as_f64).ok_or_else(|| AppError::Validation("rect requires y".into()))?, "y")?;
                let w = valid_coord(raw.get("w").and_then(Value::as_f64).ok_or_else(|| AppError::Validation("rect requires w".into()))?, "w")?;
                let h = valid_coord(raw.get("h").and_then(Value::as_f64).ok_or_else(|| AppError::Validation("rect requires h".into()))?, "h")?;
                if w <= 0.0 || h <= 0.0 {
                    return bad("rect w and h must be positive");
                }
                build_rect_points(x, y, w, h)
            }
            "ellipse" | "circle" => {
                let x = valid_coord(raw.get("x").and_then(Value::as_f64).ok_or_else(|| AppError::Validation("ellipse requires x".into()))?, "x")?;
                let y = valid_coord(raw.get("y").and_then(Value::as_f64).ok_or_else(|| AppError::Validation("ellipse requires y".into()))?, "y")?;
                let (cx, cy, w, h, centered) = if kind == "circle" {
                    if let Some(rv) = raw.get("r").and_then(Value::as_f64) {
                        if !rv.is_finite() || rv <= 0.0 {
                            return bad("circle r must be positive");
                        }
                        (x, y, rv * 2.0, rv * 2.0, true)
                    } else {
                        let wv = valid_coord(raw.get("w").and_then(Value::as_f64).ok_or_else(|| AppError::Validation("circle requires r or w/h".into()))?, "w")?;
                        let hv = valid_coord(raw.get("h").and_then(Value::as_f64).unwrap_or(wv), "h")?;
                        (x, y, wv, hv, false)
                    }
                } else {
                    (
                        x,
                        y,
                        valid_coord(raw.get("w").and_then(Value::as_f64).ok_or_else(|| AppError::Validation("ellipse requires w".into()))?, "w")?,
                        valid_coord(raw.get("h").and_then(Value::as_f64).ok_or_else(|| AppError::Validation("ellipse requires h".into()))?, "h")?,
                        false,
                    )
                };
                if w <= 0.0 || h <= 0.0 {
                    return bad("ellipse w and h must be positive");
                }
                let (ex, ey) = if centered { (cx - w / 2.0, cy - h / 2.0) } else { (cx, cy) };
                let segs = raw.get("segments").and_then(Value::as_u64).unwrap_or(32) as usize;
                build_ellipse_points(ex, ey, w, h, segs)
            }
            "polyline" | "stroke" | "polygon" => {
                if kind == "stroke" && raw.get("sharp").is_none() {
                    sharp = false;
                }
                let arr = raw
                    .get("points")
                    .and_then(Value::as_array)
                    .ok_or_else(|| AppError::Validation(format!("{kind} requires points array")))?;
                if arr.len() < 2 {
                    return bad(format!("{kind} requires at least 2 points"));
                }
                if arr.len() > MAX_POINTS_PER_STROKE {
                    return bad(format!("at most {MAX_POINTS_PER_STROKE} points per stroke"));
                }
                let mut pts = Vec::with_capacity(arr.len() + 1);
                let mut first: Option<(f64, f64)> = None;
                for (i, p) in arr.iter().enumerate() {
                    let (px, py) = if let Some(a) = p.as_array() {
                        if a.len() < 2 {
                            return bad("each point must be [x, y]");
                        }
                        (
                            valid_coord(a[0].as_f64().ok_or_else(|| AppError::Validation("point x must be number".into()))?, "x")?,
                            valid_coord(a[1].as_f64().ok_or_else(|| AppError::Validation("point y must be number".into()))?, "y")?,
                        )
                    } else if let (Some(ox), Some(oy)) = (
                        p.get("x").and_then(Value::as_f64),
                        p.get("y").and_then(Value::as_f64),
                    ) {
                        (valid_coord(ox, "x")?, valid_coord(oy, "y")?)
                    } else {
                        return bad("each point must be [x, y] or {x, y}");
                    };
                    if i == 0 {
                        first = Some((px, py));
                    }
                    pts.push(pt(px, py, (i as u64) * 16));
                }
                let closed = kind == "polygon"
                    || raw.get("closed").and_then(Value::as_bool).unwrap_or(false);
                if closed {
                    if let Some((fx, fy)) = first {
                        let last = arr.len() as u64;
                        pts.push(pt(fx, fy, last * 16));
                    }
                }
                pts
            }
            other => return bad(format!("unknown shape kind `{other}` (use line, arrow, rect, ellipse, circle, polyline, polygon, stroke)")),
        };

        strokes.push(json!({
            "id": new_id(),
            "tool": tool,
            "color": color,
            "width": width,
            "sharp": sharp,
            "points": points,
        }));
    }
    Ok(strokes)
}

/// Bounding box `(x, y, w, h)` for a slice of compiled `InkStroke` values, clamped to `>= 48px`.
pub fn stroke_bounds(strokes: &[Value]) -> (f64, f64, f64, f64) {
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    let mut pad = 4.0_f64;
    for s in strokes {
        if let Some(w) = s.get("width").and_then(Value::as_f64) {
            pad = pad.max(w * 2.0);
        }
        if let Some(pts) = s.get("points").and_then(Value::as_array) {
            for p in pts {
                if let (Some(x), Some(y)) = (
                    p.get(0).and_then(Value::as_f64),
                    p.get(1).and_then(Value::as_f64),
                ) {
                    min_x = min_x.min(x);
                    min_y = min_y.min(y);
                    max_x = max_x.max(x);
                    max_y = max_y.max(y);
                }
            }
        }
    }
    if !min_x.is_finite() {
        return (0.0, 0.0, MIN_INK_BOX, MIN_INK_BOX);
    }
    let x = (min_x - pad).round();
    let y = (min_y - pad).round();
    let w = (max_x - min_x + pad * 2.0).max(MIN_INK_BOX).round();
    let h = (max_y - min_y + pad * 2.0).max(MIN_INK_BOX).round();
    (x, y, w, h)
}

/// Count strokes stored inside an `ink` item's `meta_json`.
pub fn count_strokes(meta_json: &str) -> usize {
    serde_json::from_str::<Value>(meta_json)
        .ok()
        .and_then(|v| v.get("strokes").and_then(Value::as_array).map(|a| a.len()))
        .unwrap_or(0)
}

/// Compact summary of non-default edge styling (e.g. `elbow dashed #3d63f0 2.5px both`).
pub fn summarize_edge_style(style_json: &str) -> String {
    let Ok(v) = serde_json::from_str::<Value>(style_json) else {
        return String::new();
    };
    let mut parts = Vec::new();
    if let Some(r) = v.get("routing").and_then(Value::as_str) {
        if r != "curved" {
            parts.push(r.to_string());
        }
    }
    if let Some(ls) = v.get("lineStyle").and_then(Value::as_str) {
        if ls != "solid" {
            parts.push(ls.to_string());
        }
    } else if v.get("dashed").and_then(Value::as_bool) == Some(true) {
        parts.push("dashed".to_string());
    }
    if let Some(h) = v.get("heads").and_then(Value::as_str) {
        if h != "end" {
            parts.push(h.to_string());
        }
    }
    if let Some(w) = v.get("width").and_then(Value::as_f64) {
        if (w - 1.5).abs() > 0.05 {
            parts.push(format!("{w:.1}px"));
        }
    }
    if let Some(c) = v
        .get("color")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        parts.push(c.to_string());
    }
    parts.join(" ")
}

/// Bounding box of non-ink items: `Some((min_x, min_y, max_x, max_y))`.
pub fn board_bounds(items: &[CanvasItem]) -> Option<(f64, f64, f64, f64)> {
    let mut it = items.iter().filter(|i| i.kind != "ink");
    let first = it.next()?;
    let mut min_x = first.x;
    let mut min_y = first.y;
    let mut max_x = first.x + first.w;
    let mut max_y = first.y + first.h;
    for i in it {
        min_x = min_x.min(i.x);
        min_y = min_y.min(i.y);
        max_x = max_x.max(i.x + i.w);
        max_y = max_y.max(i.y + i.h);
    }
    Some((min_x, min_y, max_x, max_y))
}

/// Return `(text, cx, cy)` for an optional non-empty `"label"` on a shape spec.
pub fn shape_label_anchor(raw: &Value, stroke: &Value) -> Option<(String, f64, f64)> {
    let label = raw
        .get("label")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?;
    let pts = stroke.get("points").and_then(Value::as_array)?;
    if pts.is_empty() {
        return None;
    }
    let kind = raw.get("kind").and_then(Value::as_str).unwrap_or("line");
    let xy = |i: usize| -> Option<(f64, f64)> {
        let p = pts.get(i)?;
        Some((p.get(0)?.as_f64()?, p.get(1)?.as_f64()?))
    };
    let (cx, cy) = match kind {
        "line" | "arrow" if pts.len() >= 2 => {
            let (x1, y1) = xy(0)?;
            let (x2, y2) = xy(1)?;
            ((x1 + x2) / 2.0, (y1 + y2) / 2.0)
        }
        "rect" | "box" | "ellipse" | "circle" => {
            let (mut min_x, mut min_y, mut max_x, mut max_y) = (
                f64::INFINITY,
                f64::INFINITY,
                f64::NEG_INFINITY,
                f64::NEG_INFINITY,
            );
            for i in 0..pts.len() {
                if let Some((px, py)) = xy(i) {
                    min_x = min_x.min(px);
                    min_y = min_y.min(py);
                    max_x = max_x.max(px);
                    max_y = max_y.max(py);
                }
            }
            ((min_x + max_x) / 2.0, (min_y + max_y) / 2.0)
        }
        _ => xy(pts.len() / 2)?,
    };
    Some((label.to_string(), cx, cy))
}

/// Arrange items in place using `row`, `column`, `grid`, `masonry`/`gallery`, alignment, or distribution modes.
pub fn arrange_items(
    mut items: Vec<CanvasItem>,
    mode: &str,
    gap: f64,
    columns: Option<usize>,
    column_width: Option<f64>,
    origin: (f64, f64),
) -> AppResult<Vec<CanvasItem>> {
    if items.is_empty() {
        return bad("no items to arrange");
    }
    let gap = if gap.is_finite() {
        gap.clamp(0.0, 600.0)
    } else {
        48.0
    };
    let (ox, oy) = origin;
    match mode.trim().to_ascii_lowercase().as_str() {
        "row" | "horizontal" => {
            let mut cx = ox;
            for it in &mut items {
                it.x = cx.round();
                it.y = oy.round();
                cx += it.w + gap;
            }
        }
        "column" | "col" | "vertical" => {
            let mut cy = oy;
            for it in &mut items {
                it.x = ox.round();
                it.y = cy.round();
                cy += it.h + gap;
            }
        }
        "grid" => {
            let n = items.len();
            let cols = columns
                .filter(|&c| c > 0)
                .unwrap_or_else(|| (n as f64).sqrt().ceil() as usize)
                .max(1);
            let mut col_w = vec![0.0_f64; cols];
            let mut row_h = vec![0.0_f64; n.div_ceil(cols)];
            for (idx, it) in items.iter().enumerate() {
                col_w[idx % cols] = col_w[idx % cols].max(it.w);
                row_h[idx / cols] = row_h[idx / cols].max(it.h);
            }
            for (idx, it) in items.iter_mut().enumerate() {
                let c = idx % cols;
                let r = idx / cols;
                let x = ox + col_w[..c].iter().sum::<f64>() + (c as f64) * gap;
                let y = oy + row_h[..r].iter().sum::<f64>() + (r as f64) * gap;
                it.x = x.round();
                it.y = y.round();
            }
        }
        "masonry" | "gallery" => {
            let n = items.len();
            let cols = columns
                .filter(|&c| c > 0)
                .unwrap_or_else(|| n.min(3))
                .max(1);
            let target_w = column_width
                .filter(|w| w.is_finite() && *w > 0.0)
                .map(|w| w.clamp(120.0, 800.0))
                .unwrap_or(280.0);
            let mut col_y = vec![oy; cols];
            for it in &mut items {
                if it.w > 0.0 && it.h > 0.0 {
                    let scale = target_w / it.w;
                    it.w = target_w.round();
                    it.h = (it.h * scale).round().clamp(80.0, 900.0);
                } else {
                    it.w = target_w.round();
                }
                let (col, &cy) = col_y
                    .iter()
                    .enumerate()
                    .min_by(|a, b| a.1.total_cmp(b.1))
                    .unwrap();
                it.x = (ox + (col as f64) * (target_w.round() + gap)).round();
                it.y = cy.round();
                col_y[col] = cy + it.h + gap;
            }
        }
        "align_left" => {
            let target = items
                .iter()
                .map(|i| i.x)
                .fold(f64::INFINITY, f64::min)
                .round();
            for it in &mut items {
                it.x = target;
            }
        }
        "align_right" => {
            let target = items
                .iter()
                .map(|i| i.x + i.w)
                .fold(f64::NEG_INFINITY, f64::max);
            for it in &mut items {
                it.x = (target - it.w).round();
            }
        }
        "align_top" => {
            let target = items
                .iter()
                .map(|i| i.y)
                .fold(f64::INFINITY, f64::min)
                .round();
            for it in &mut items {
                it.y = target;
            }
        }
        "align_bottom" => {
            let target = items
                .iter()
                .map(|i| i.y + i.h)
                .fold(f64::NEG_INFINITY, f64::max);
            for it in &mut items {
                it.y = (target - it.h).round();
            }
        }
        "align_center_x" => {
            let avg = items.iter().map(|i| i.x + i.w / 2.0).sum::<f64>() / items.len() as f64;
            for it in &mut items {
                it.x = (avg - it.w / 2.0).round();
            }
        }
        "align_center_y" => {
            let avg = items.iter().map(|i| i.y + i.h / 2.0).sum::<f64>() / items.len() as f64;
            for it in &mut items {
                it.y = (avg - it.h / 2.0).round();
            }
        }
        "distribute_x" if items.len() >= 3 => {
            items.sort_by(|a, b| a.x.total_cmp(&b.x));
            let min_x = items.first().unwrap().x;
            let max_end = items.last().unwrap().x + items.last().unwrap().w;
            let total_w: f64 = items.iter().map(|i| i.w).sum();
            let step = (max_end - min_x - total_w) / ((items.len() - 1) as f64);
            let mut cx = min_x;
            for it in &mut items {
                it.x = cx.round();
                cx += it.w + step;
            }
        }
        "distribute_y" if items.len() >= 3 => {
            items.sort_by(|a, b| a.y.total_cmp(&b.y));
            let min_y = items.first().unwrap().y;
            let max_end = items.last().unwrap().y + items.last().unwrap().h;
            let total_h: f64 = items.iter().map(|i| i.h).sum();
            let step = (max_end - min_y - total_h) / ((items.len() - 1) as f64);
            let mut cy = min_y;
            for it in &mut items {
                it.y = cy.round();
                cy += it.h + step;
            }
        }
        "distribute_x" | "distribute_y" => return bad("distribute requires at least 3 items"),
        other => {
            return bad(format!(
                "unknown arrange mode `{other}` (use row, column, grid, masonry, gallery, align_left/right/top/bottom/center_x/center_y, distribute_x/y)"
            ));
        }
    }
    Ok(items)
}

/// Compact, token-efficient guide returned on demand by `canvas_collab(action="guide")` and `command(name="canvas")`.
pub fn canvas_guide(topic: Option<&str>) -> String {
    let t = topic.unwrap_or("all").trim().to_ascii_lowercase();
    let layout = "## Layout, positioning & sizing (`layout`)\n\
- Coordinates: origin `(0,0)`, units px. Defaults: `note` `240x140+` (borderless heading `meta:{\"variant\":\"text\"}` `240x48`), `question` `320x220+`, `frame` `640x440`, `link` `280x110`, `paper` `320x420`, `page`/`record` `280x180`, `image` auto aspect ratio, `video` `504x316`, `audio` `320x112`, `pdf` `300x160`, `file` `260x140`.\n\
- **Spacing:** `auto` uses `48px` gaps, `arrange` defaults to `80px`. **Use `gap >= 120` whenever cards have labeled edges** so labels never clip. Use `gap: 24–36` for galleries.\n\
- **Frames:** group sections with `kind:\"frame\"` (`pad_top >= 56`, `pad_x >= 28`). In `create_board`, items with `parentId` pointing to a frame in the same call auto-place inside that frame. `arrange` inside `frame_id` anchors to `(frame.x+28, frame.y+56)` and auto-expands the frame. Use `fit_frame(frame_id)` or `auto_fit` after edits.\n\
- **Batching & grouping:** `create_board` returns created item/question IDs directly. Use `batch_update` for multi-card edits, `meta:{\"groupId\":\"...\"}` to bind cards into a drag group, and `get_board(compact=true, frame_id=...)` to inspect space (`Bounds:` + `Next free:`).";

    let style = "## Styling, colors & Markdown (`style`)\n\
- **Colors:** `note` and `frame` accept named tones `yellow` (default note), `blue`, `green`, `pink` OR 6-digit `#rrggbb` hex (notes auto-pick dark/light ink; frames get subtle translucent tints). `page` uses `color` as `--card-accent`. Avoid other color names.\n\
- **Borderless headings:** `{\"kind\":\"note\",\"text\":\"## Section\",\"meta\":{\"variant\":\"text\"}}` renders as clean floating typography without a sticky-note box.\n\
- **Note Markdown subset:** notes render `#`/`##`/`###`, `-`/`*` bullets, `- [ ]`/`- [x]` checklists, `` `code` ``, `**bold**`, `*italic*`. They do **not** render Markdown tables, fenced ` ``` ` code blocks, or `[text](url)` links — put long specs/tables/code in a workspace page and embed it with `kind:\"page\", pageId:\"<id>\"`.";

    let gallery = "## Gallery & moodboard mode (`gallery`)\n\
- Batch images/media in `create_board` or `add_items` (pass `url` or `local_path`; natural aspect ratios are auto-sized). Never scatter multiple photos with `auto` around unrelated notes.\n\
- **Masonry / Gallery:** call `arrange(placement=\"masonry\", frame_id=..., meta:{\"columns\":3,\"gap\":24,\"column_width\":280})` to pack mixed portrait + landscape images tightly with uniform column widths and zero ragged row gaps (auto-expands parent frame).\n\
- **Filmstrip:** use `arrange(placement=\"row\", meta:{\"gap\":24})` inside a wide frame for before/after or sequential frames.\n\
- **Captions & mixed media:** keep `caption` to 1–4 words on portrait cards; put longer commentary in an adjacent `note`. Mix `image`, `video`, `audio`, `pdf`, and `link` cards cleanly, and add a `question` card below when voting on options.";

    let files = "## Files, URLs & attachments (`files`)\n\
- **Public media URLs** (`image/*`, `video/*`, `audio/*`, `application/pdf`, <=256 MB): pass `\"url\":\"https://…\"` directly in `attach_asset` or `items[]`. Never shell-download or base64-encode web images.\n\
- **Webpages / docs / Figma / GitHub:** use `{\"kind\":\"link\",\"url\":\"https://…\",\"meta\":{\"title\":\"…\",\"description\":\"…\"}}` — never `attach_asset` (which rejects HTML).\n\
- **Local files** (any type, <=256 MB): pass `local_path` (must be inside user-approved folders in `Settings > Agents`; if rejected, ask the user to approve the folder or use `base64` for small files).\n\
- **Small generated/in-memory files** (<= ~5 MB raw due to 8 MB JSON-RPC frame): pass `base64` + required `file_name`.\n\
- **Reading assets:** `read_asset(hash, max_dimension=1024)` returns downscaled images, or decoded UTF-8 text for small text/JSON/CSV/MD files. For >4 MB non-images (video/audio/PDF), check `get_board` metadata first.";

    let draw = "## Drawing lines & shapes (`draw`)\n\
Pass `shapes: [...]` (batch in 1 call; auto-grouped into 1 `ink` item unless `meta.group_strokes=false`).\n\
- **Card-snapped line/arrow** (preferred, zero math): `{\"kind\":\"arrow\",\"from_item\":\"<id>\",\"to_item\":\"<id>\",\"from_port\":\"right\",\"to_port\":\"left\",\"color\":\"#3d63f0\",\"width\":2.5,\"label\":\"optional\"}` (omit ports for auto nearest side).\n\
- **Exact line/arrow / shapes:** `{\"kind\":\"line\"|\"arrow\",\"x1\":0,\"y1\":0,\"x2\":200,\"y2\":100,\"head_size\":14,\"label\":\"optional\"}`, `{\"kind\":\"rect\"|\"ellipse\",\"x\":0,\"y\":0,\"w\":160,\"h\":80}`, `{\"kind\":\"circle\",\"x\":cx,\"y\":cy,\"r\":40}`, `{\"kind\":\"polyline\"|\"polygon\"|\"stroke\",\"points\":[[x,y],…],\"closed\":false}`.\n\
- **Clear agent ink:** `clear_ink` soft-archives your own ink (optional `item_id`, `frame_id`, or `meta.all_agents=true`; recoverable via `restore_item`). Never touches user sketches.\n\
Tools: `pen` (default), `fountain`, `pencil`, `highlighter`. Colors: `ink` (adaptive), `#3d63f0`, `#e04f4f`, `#2ea063`, `#f2c94c`, `#d99226`, `#8b5cf6`, or any `#rrggbb`.";

    let edges = "## Edges between cards (`edges`)\n\
Use real `connect` edges for card relationships (they follow dragged cards automatically).\n\
- `connect`: `edges: [{\"from\":\"<id>\",\"to\":\"<id>\",\"label\":\"optional\",\"style\":{\"routing\":\"elbow\"|\"curved\"|\"straight\",\"lineStyle\":\"solid\"|\"dashed\"|\"dotted\",\"heads\":\"end\"|\"both\"|\"none\",\"width\":2,\"color\":\"ink\"|\"#hex\"}}]`\n\
- Pass `id` on an edge to restyle/relabel it; remove with `remove_edge(edge_id)`. Use `elbow` for architectures, `curved` for mindmaps, `color:\"ink\"` for neutral arrows, and never route an edge straight through a middle card.";

    let scenarios = "## Scenario recipes (`scenarios`)\n\
1. **Gallery / Moodboard:** `frame` (`color:\"blue\"`) + batched `url`/`local_path` images + `arrange(placement:\"masonry\", frame_id=..., meta:{\"columns\":3,\"gap\":24,\"column_width\":280})` + optional voting `question`.\n\
2. **Architecture / Flowchart:** left-to-right or top-to-bottom `frame` lanes + `note` nodes + `connect` (`routing:\"elbow\"`, `gap >= 120`).\n\
3. **Option Comparison:** 2–3 equal `frame`s (`yellow`/`blue`/`green`) with pros/cons notes + `image`/`link` evidence + blocking `question` below.\n\
4. **Research / Spec Synthesis:** embed full docs as `kind:\"page\"` (`pageId`) + `link` cards + clustered `note` takeaways.\n\
5. **Design / Image Critique:** `read_asset` → `draw` callout arrows/highlighter + `comment` pins (`anchor_x`/`anchor_y`) → `request_review` → `wait` → `resolve_thread`.\n\
6. **Study / Paper Workspace:** `kind:\"paper\"` (`meta:{\"template\":\"cornell\"|\"dot\"|\"grid\"|\"lined\",\"pageSize\":\"a4\"|\"letter\"|\"square\"|\"wide\",\"tone\":\"auto\"|\"light\"|\"warm\"|\"dark\"}`) + reference notes.";

    let collab = "## Collaboration, review & lifecycle (`collab`)\n\
- Session link (`suivelle://session/…`): call `session_open(link)` first and keep it open across turns while collaborating or awaiting answers/review; only call `session_close` when the user explicitly asks to end it or it expires.\n\
- Delta polling: reuse `cursor` from `get_board` as `since` in `get_updates`.\n\
- **Comment pins (`comment`):** pass `item_id`, `anchor_x`, `anchor_y` (normalized `0..1` relative to the card, rendered clamped `0.04..0.94`; all three are required for a pin to appear on the card), `body`, and optional `kind` (`note` default, `feedback`, `question`, `answer`, `decision`). Reply with `parent_id=\"<thread_id>\"` and close with `resolve_thread(thread_id, status=\"resolved\", body=...)`.\n\
  - *When to use pins:* localized critique, spot-specific feedback, review comments, or targeted questions tied to a region of an image, PDF, paper, or card—keeps the board uncluttered and tracks open/resolved status in the Review rail. Use a sticky `note` card for visible standalone content/summaries, a `question` card for blocking or multi-option choices, and `draw` callouts when visual arrows/highlights help (pair a `draw` callout with a pin to explain the note).\n\
- Questions: `question` (`body`, `options`, `multi_select`, `blocking`, `allow_attachment`).\n\
- Review & wait: `request_review(summary)` → `wait(wait_for=\"any\"|\"questions\"|\"review\"|\"user_activity\")` (wakes on answers, threads, review decisions, and user sketches/edits).\n\
- **Before you wrap up or end a turn:** if you added or edited cards, call `auto_fit` on each board or view you changed (the wand button in the app), so no card is left clipped or overlapping.\n\
- Lifecycle: `rename_board(name)`, `archive_item(item_id)`, `list_archived`, `restore_item(item_id)` — nothing is hard-deleted.";

    match t.as_str() {
        "layout" | "batch" | "coords" | "arrange" => layout.to_string(),
        "style" | "colors" | "markdown" | "styling" => style.to_string(),
        "gallery" | "moodboard" | "photos" | "media" => gallery.to_string(),
        "files" | "assets" | "uploads" | "links" => files.to_string(),
        "draw" | "ink" | "lines" => draw.to_string(),
        "edges" | "connect" | "arrows" => edges.to_string(),
        "scenarios" | "recipes" | "examples" | "patterns" => scenarios.to_string(),
        "collab" | "wait" | "session" | "review" => collab.to_string(),
        _ => format!(
            "# Canvas Agent Guide\n\n{layout}\n\n{style}\n\n{gallery}\n\n{files}\n\n{draw}\n\n{edges}\n\n{scenarios}\n\n{collab}"
        ),
    }
}
