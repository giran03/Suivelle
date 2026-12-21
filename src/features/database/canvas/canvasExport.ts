import type { CanvasEdge, CanvasItem } from "../../../types";
import { HIGHLIGHTER_WIDTH_MULT, parseInkStrokes, renderStroke, resolvePaperColors, type InkStroke } from "../../ink/inkEngine";
import { autoInkFor, FONT_FAMILY_CSS, parseItemStyle, resolveRadiusPx, resolveToneOrHex } from "./itemStyle";
import { edgePath, type EdgeRouting, arrowBetween } from "./viewport";

const NOTE_TONE_FILLS: Record<string, string> = {
  yellow: "#fff4b8",
  blue: "#cfe6ff",
  green: "#d3f0cf",
  pink: "#ffd9e6",
};

function resolveItemFill(item: CanvasItem): string {
  const bg = parseItemStyle(item.metaJson).bgColor;
  if (bg === "none") return "none";
  const custom = resolveToneOrHex(bg);
  if (custom) return custom;
  if (item.kind === "frame") return "none";
  if (item.kind === "note") {
    if (item.color && /^#[0-9a-f]{6}$/i.test(item.color)) return item.color;
    if (item.color && item.color in NOTE_TONE_FILLS) return NOTE_TONE_FILLS[item.color];
    return "#fff4b8";
  }
  return "#ffffff";
}

function resolveItemStroke(item: CanvasItem): string {
  const border = parseItemStyle(item.metaJson).borderColor;
  if (border === "none") return "none";
  const custom = resolveToneOrHex(border);
  if (custom) return custom;
  if (item.kind === "frame" && item.color && /^#[0-9a-f]{6}$/i.test(item.color)) return item.color;
  return "#cbd2df";
}

interface ParsedEdgeStyle {
  routing: EdgeRouting;
  lineStyle: "solid" | "dashed" | "dotted";
  width: number;
  color: string;
  heads: "end" | "both" | "none";
}

function parseExportEdgeStyle(edge: CanvasEdge): ParsedEdgeStyle {
  try {
    const s = JSON.parse(edge.styleJson || "{}") as Record<string, unknown>;
    const routing: EdgeRouting = s.routing === "straight" || s.routing === "elbow" ? s.routing : "curved";
    const lineStyle = s.lineStyle === "dashed" || s.lineStyle === "dotted" || s.lineStyle === "solid" ? s.lineStyle : s.dashed ? "dashed" : "solid";
    const width = typeof s.width === "number" && Number.isFinite(s.width) ? Math.max(1, Math.min(12, s.width)) : 1.5;
    const color = typeof s.color === "string" && s.color.trim() && s.color !== "ink" ? s.color.trim() : "#4f5a72";
    const heads = s.heads === "both" || s.heads === "none" ? s.heads : "end";
    return { routing, lineStyle, width, color, heads };
  } catch {
    return { routing: "curved", lineStyle: "solid", width: 1.5, color: "#4f5a72", heads: "end" };
  }
}

function strokeSvgPath(stroke: InkStroke): string {
  const pts = stroke.points;
  if (pts.length < 2) return "";
  const parts = [`M${pts[0][0]} ${pts[0][1]}`];
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = Math.round(((pts[i][0] + pts[i + 1][0]) / 2) * 10) / 10;
    const my = Math.round(((pts[i][1] + pts[i + 1][1]) / 2) * 10) / 10;
    parts.push(`Q${pts[i][0]} ${pts[i][1]} ${mx} ${my}`);
  }
  const last = pts[pts.length - 1];
  parts.push(`L${last[0]} ${last[1]}`);
  return parts.join(" ");
}

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildMarkdownBrief(items: readonly CanvasItem[], edges: readonly CanvasEdge[], title = "Canvas brief"): string {
  const lines: string[] = [`# ${title}`, ""];
  const frames = items.filter((i) => i.kind === "frame");
  const questions = items.filter((i) => i.kind === "question");
  const notes = items.filter((i) => i.kind === "note");
  if (frames.length) {
    lines.push("## Frames", ...frames.map((f) => `- **${f.text || "Frame"}** (${items.filter((c) => c.parentId === f.id).length} items)`), "");
  }
  if (questions.length) {
    lines.push("## Questions", ...questions.map((q) => `- ${q.text}`), "");
  }
  if (notes.length) {
    lines.push("## Notes", ...notes.map((n) => `- ${n.text.replace(/\r?\n/g, " ")}`), "");
  }
  if (edges.length) {
    const byId = new Map(items.map((i) => [i.id, i]));
    lines.push(
      "## Connections",
      ...edges.map((e) => {
        const a = byId.get(e.fromItem)?.text || e.fromItem;
        const b = byId.get(e.toItem)?.text || e.toItem;
        return `- ${a} -> ${b}${e.label ? ` (${e.label})` : ""}`;
      }),
      "",
    );
  }
  return lines.join("\n");
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function buildCanvasSvg(items: readonly CanvasItem[], edges: readonly CanvasEdge[]): string {
  if (!items.length) return "";
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const i of items) {
    minX = Math.min(minX, i.x);
    minY = Math.min(minY, i.y);
    maxX = Math.max(maxX, i.x + i.w);
    maxY = Math.max(maxY, i.y + i.h);
  }
  const pad = 32;
  const w = Math.max(200, maxX - minX + pad * 2);
  const h = Math.max(200, maxY - minY + pad * 2);
  const ox = minX - pad;
  const oy = minY - pad;
  const byId = new Map(items.map((i) => [i.id, i]));
  const defaultInk = resolvePaperColors("white", false).ink;

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${ox} ${oy} ${w} ${h}">`,
    `<defs>`,
    `<marker id="cv-exp-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="context-stroke"/></marker>`,
    `</defs>`,
    `<rect x="${ox}" y="${oy}" width="${w}" height="${h}" fill="#f7f6f2"/>`,
  ];
  for (const i of items) {
    if (i.kind === "ink") continue;
    const itemStyle = parseItemStyle(i.metaJson);
    const fill = escapeXml(resolveItemFill(i));
    const stroke = escapeXml(itemStyle.borderStyle === "none" ? "none" : resolveItemStroke(i));
    const strokeW = itemStyle.borderWidth !== undefined ? itemStyle.borderWidth : 1;
    const rx = resolveRadiusPx(itemStyle.radius) ?? 10;
    const opacityAttr = itemStyle.opacity !== undefined && itemStyle.opacity < 1 ? ` opacity="${itemStyle.opacity}"` : "";
    const dash =
      itemStyle.borderStyle === "dashed"
        ? ` stroke-dasharray="6 4"`
        : itemStyle.borderStyle === "dotted"
          ? ` stroke-dasharray="2 3"`
          : !itemStyle.borderStyle && i.kind === "frame"
            ? ` stroke-dasharray="6 4"`
            : "";
    parts.push(`<rect x="${i.x}" y="${i.y}" width="${i.w}" height="${i.h}" rx="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeW}"${dash}${opacityAttr}/>`);
    if (i.text) {
      const textFill = escapeXml(
        itemStyle.textColor ?? (fill !== "none" && /^#[0-9a-f]{6}$/i.test(fill) ? autoInkFor(fill) : "#151b2e"),
      );
      const fontSize = itemStyle.fontSize ?? 13;
      const fontFam = escapeXml(itemStyle.fontFamily ? FONT_FAMILY_CSS[itemStyle.fontFamily].replace(/var\([^)]+\)/g, "sans-serif") : "sans-serif");
      parts.push(`<text x="${i.x + 12}" y="${i.y + 12 + fontSize}" font-family="${fontFam}" font-size="${fontSize}" fill="${textFill}"${opacityAttr}>${escapeXml(i.text.slice(0, 120))}</text>`);
    }
  }
  for (const e of edges) {
    const a = byId.get(e.fromItem);
    const b = byId.get(e.toItem);
    if (!a || !b) continue;
    const ab = arrowBetween(a, b);
    const st = parseExportEdgeStyle(e);
    const dashAttr = st.lineStyle === "dashed" ? ` stroke-dasharray="6 4"` : st.lineStyle === "dotted" ? ` stroke-dasharray="${Math.max(1, st.width * 0.4)} ${Math.max(4, st.width * 1.9)}" stroke-linecap="round"` : "";
    const markerStart = st.heads === "both" ? ` marker-start="url(#cv-exp-arrow)"` : "";
    const markerEnd = st.heads !== "none" ? ` marker-end="url(#cv-exp-arrow)"` : "";
    parts.push(`<path d="${edgePath(ab.a, ab.b, st.routing)}" fill="none" stroke="${escapeXml(st.color)}" stroke-width="${st.width}"${dashAttr}${markerStart}${markerEnd}/>`);
  }
  for (const i of items) {
    if (i.kind !== "ink") continue;
    for (const s of parseInkStrokes(i)) {
      if (!s.points.length) continue;
      const strokeColor = escapeXml(s.color === "ink" ? defaultInk : s.color);
      const sw = s.tool === "highlighter" ? s.width * HIGHLIGHTER_WIDTH_MULT : s.width;
      const cap = s.tool === "highlighter" ? "butt" : "round";
      const opacity = s.tool === "highlighter" ? ` stroke-opacity="0.28"` : s.tool === "pencil" ? ` stroke-opacity="0.68"` : "";
      const blend = s.tool === "highlighter" ? ` style="mix-blend-mode:multiply"` : "";
      if (s.points.length === 1) {
        parts.push(`<circle cx="${s.points[0][0]}" cy="${s.points[0][1]}" r="${sw / 2}" fill="${strokeColor}"${s.tool === "highlighter" ? ` fill-opacity="0.28"` : s.tool === "pencil" ? ` fill-opacity="0.68"` : ""}${blend}/>`);
      } else {
        parts.push(`<path d="${strokeSvgPath(s)}" fill="none" stroke="${strokeColor}" stroke-width="${sw}" stroke-linecap="${cap}" stroke-linejoin="round"${opacity}${blend}/>`);
      }
    }
  }
  parts.push("</svg>");
  return parts.join("\n");
}

export function exportCanvasSvg(items: readonly CanvasItem[], edges: readonly CanvasEdge[], name = "canvas"): void {
  const svg = buildCanvasSvg(items, edges);
  if (!svg) return;
  downloadText(`${name.replace(/[^a-z0-9-_]+/gi, "-") || "canvas"}.svg`, svg, "image/svg+xml");
}

export async function exportCanvasPng(items: readonly CanvasItem[], edges: readonly CanvasEdge[], name = "canvas"): Promise<void> {
  if (!items.length) return;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const i of items) {
    minX = Math.min(minX, i.x);
    minY = Math.min(minY, i.y);
    maxX = Math.max(maxX, i.x + i.w);
    maxY = Math.max(maxY, i.y + i.h);
  }
  const pad = 32;
  const rawW = Math.max(200, Math.round(maxX - minX + pad * 2));
  const rawH = Math.max(200, Math.round(maxY - minY + pad * 2));
  const maxDim = Math.max(rawW, rawH);
  const scale = maxDim > 4096 ? 4096 / maxDim : 1;
  const w = Math.max(1, Math.round(rawW * scale));
  const h = Math.max(1, Math.round(rawH * scale));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = "#f7f6f2";
  ctx.fillRect(0, 0, w, h);
  ctx.scale(scale, scale);
  ctx.translate(-(minX - pad), -(minY - pad));
  for (const i of items) {
    if (i.kind === "ink") continue;
    ctx.fillStyle = i.kind === "frame" ? "rgba(255,255,255,0.4)" : resolveItemFill(i);
    ctx.strokeStyle = resolveItemStroke(i);
    ctx.lineWidth = 1.5;
    ctx.setLineDash(i.kind === "frame" ? [6, 4] : []);
    ctx.fillRect(i.x, i.y, i.w, i.h);
    ctx.strokeRect(i.x, i.y, i.w, i.h);
    ctx.setLineDash([]);
    if (i.text) {
      ctx.fillStyle = "#151b2e";
      ctx.font = "13px sans-serif";
      ctx.fillText(i.text.slice(0, 60), i.x + 10, i.y + 24, i.w - 20);
    }
  }
  const byId = new Map(items.map((i) => [i.id, i]));
  const drawArrowhead = (tipX: number, tipY: number, angle: number, size: number, color: string) => {
    ctx.save();
    ctx.translate(tipX, tipY);
    ctx.rotate(angle);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-size, -size * 0.5);
    ctx.lineTo(-size, size * 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
  for (const e of edges) {
    const a = byId.get(e.fromItem);
    const b = byId.get(e.toItem);
    if (!a || !b) continue;
    const ab = arrowBetween(a, b);
    const st = parseExportEdgeStyle(e);
    ctx.save();
    ctx.strokeStyle = st.color;
    ctx.lineWidth = st.width;
    if (st.lineStyle === "dashed") ctx.setLineDash([6, 4]);
    else if (st.lineStyle === "dotted") {
      ctx.lineCap = "round";
      ctx.setLineDash([Math.max(1, st.width * 0.4), Math.max(4, st.width * 1.9)]);
    }
    const p = new Path2D(edgePath(ab.a, ab.b, st.routing));
    ctx.stroke(p);
    ctx.restore();
    const angle = Math.atan2(ab.b.y - ab.a.y, ab.b.x - ab.a.x);
    const headSize = 7 + st.width;
    if (st.heads !== "none") drawArrowhead(ab.b.x, ab.b.y, angle, headSize, st.color);
    if (st.heads === "both") drawArrowhead(ab.a.x, ab.a.y, angle + Math.PI, headSize, st.color);
  }
  for (const i of items) {
    if (i.kind !== "ink") continue;
    for (const s of parseInkStrokes(i)) renderStroke(ctx, s, "white", false);
  }
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name.replace(/[^a-z0-9-_]+/gi, "-") || "canvas"}.png`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportCanvasMarkdown(items: readonly CanvasItem[], edges: readonly CanvasEdge[], name = "canvas"): void {
  downloadText(`${name.replace(/[^a-z0-9-_]+/gi, "-") || "canvas"}.md`, buildMarkdownBrief(items, edges, name), "text/markdown");
}
