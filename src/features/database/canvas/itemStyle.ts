import type { CSSProperties } from "react";
import type { CanvasItem } from "../../../types";
import {
  type GoogleFontValue,
  formatGoogleFontCss,
  isGoogleFontValue,
  parseGoogleFontValue,
} from "../../../lib/googleFonts";

export type BuiltinCardFontFamily = "sans" | "serif" | "mono" | "display";
export type CardFontFamily = BuiltinCardFontFamily | GoogleFontValue;
export type CardTextAlign = "left" | "center" | "right";
export type CardBorderStyle = "solid" | "dashed" | "dotted" | "none";
export type CardShadow = "none" | "soft" | "elevated";
export type CardRadius = "sharp" | "soft" | "round" | "pill";
export type CardFontWeight = 400 | 500 | 600 | 700;
export type CardImageFit = "cover" | "contain";

export interface CanvasItemStyle {
  // Colors
  bgColor?: string | null;
  textColor?: string | null;
  borderColor?: string | null;
  opacity?: number;

  // Typography
  fontFamily?: CardFontFamily;
  fontSize?: number;
  fontWeight?: CardFontWeight;
  textAlign?: CardTextAlign;
  lineHeight?: number;

  // Surface & Border
  borderStyle?: CardBorderStyle;
  borderWidth?: number;
  radius?: number | CardRadius;
  shadow?: CardShadow;
  padding?: number;

  // Media / Card display
  imageFit?: CardImageFit;
  showHeader?: boolean;
  showCaption?: boolean;
}

/** Sentinel returned when a multi-selection has differing values for a property. */
export const MIXED = Symbol("mixed");
export type SharedValue<T> = T | undefined | typeof MIXED;

export const CANVAS_MIN_SIZE = 40;
export const CANVAS_MAX_SIZE = 4000;
export const CANVAS_MAX_COORD = 1_000_000;

export const NOTE_TONE_HEX: Record<string, string> = {
  yellow: "#fff4b8",
  blue: "#cfe6ff",
  green: "#d3f0cf",
  pink: "#ffd9e6",
};

export const FONT_FAMILY_CSS: Record<BuiltinCardFontFamily, string> = {
  sans: "var(--font-ui, system-ui, sans-serif)",
  serif: 'Cambria, Georgia, "Times New Roman", serif',
  mono: '"Cascadia Mono", Consolas, ui-monospace, monospace',
  display: "var(--font-display, var(--font-ui, system-ui, sans-serif))",
};

export function fontFamilyCss(family: CardFontFamily): string {
  const gfont = parseGoogleFontValue(family);
  if (gfont) return formatGoogleFontCss(gfont);
  return FONT_FAMILY_CSS[family as BuiltinCardFontFamily] ?? FONT_FAMILY_CSS.sans;
}

export const RADIUS_PRESET_PX: Record<CardRadius, number> = {
  sharp: 4,
  soft: 10,
  round: 16,
  pill: 24,
};

export const SHADOW_CSS: Record<CardShadow, string> = {
  none: "none",
  soft: "0 2px 8px light-dark(rgba(20, 30, 50, 0.10), rgba(0, 0, 0, 0.30)), 0 1px 2px light-dark(rgba(20, 30, 50, 0.06), rgba(0, 0, 0, 0.22))",
  elevated: "0 10px 28px light-dark(rgba(20, 30, 50, 0.18), rgba(0, 0, 0, 0.48)), 0 2px 6px light-dark(rgba(20, 30, 50, 0.10), rgba(0, 0, 0, 0.30))",
};

export const TEXT_BEARING_KINDS = new Set(["note", "question", "frame", "link", "page", "record"]);
export const MEDIA_KINDS = new Set(["image", "sketch", "asset"]);

const VALID_FONTS = new Set<string>(["sans", "serif", "mono", "display"]);
const VALID_ALIGNS = new Set<CardTextAlign>(["left", "center", "right"]);
const VALID_BORDER_STYLES = new Set<CardBorderStyle>(["solid", "dashed", "dotted", "none"]);
const VALID_SHADOWS = new Set<CardShadow>(["none", "soft", "elevated"]);
const VALID_WEIGHTS = new Set<number>([400, 500, 600, 700]);
const VALID_RADII = new Set<CardRadius>(["sharp", "soft", "round", "pill"]);

export function isValidHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value.trim());
}

/** Picks a high-contrast foreground color (#2b2a24 or #fdfcf8) for a #rrggbb background. */
export function autoInkFor(hex: string): string {
  const clean = hex.trim();
  if (!isValidHexColor(clean)) return "#2b2a24";
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#2b2a24" : "#fdfcf8";
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function parseMetaObject(raw?: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function resolveRadiusPx(radius: number | CardRadius | undefined): number | undefined {
  if (typeof radius === "number" && Number.isFinite(radius)) {
    return Math.round(clampNumber(radius, 0, 48));
  }
  if (radius && radius in RADIUS_PRESET_PX) {
    return RADIUS_PRESET_PX[radius as CardRadius];
  }
  return undefined;
}

/** Safely parses `metaJson.style` into a validated CanvasItemStyle object. */
export function parseItemStyle(metaJson?: string): CanvasItemStyle {
  const meta = parseMetaObject(metaJson);
  const raw = meta.style;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const s = raw as Record<string, unknown>;
  const out: CanvasItemStyle = {};

  if (typeof s.bgColor === "string" && (s.bgColor === "auto" || s.bgColor === "none" || isValidHexColor(s.bgColor) || s.bgColor in NOTE_TONE_HEX)) {
    out.bgColor = s.bgColor.trim().toLowerCase();
  }
  if (typeof s.textColor === "string" && isValidHexColor(s.textColor)) {
    out.textColor = s.textColor.trim().toLowerCase();
  }
  if (typeof s.borderColor === "string" && (s.borderColor === "auto" || s.borderColor === "none" || isValidHexColor(s.borderColor) || s.borderColor in NOTE_TONE_HEX)) {
    out.borderColor = s.borderColor.trim().toLowerCase();
  }
  if (typeof s.opacity === "number" && Number.isFinite(s.opacity)) {
    out.opacity = Math.round(clampNumber(s.opacity, 0.15, 1) * 100) / 100;
  }
  if (typeof s.fontFamily === "string" && (VALID_FONTS.has(s.fontFamily) || isGoogleFontValue(s.fontFamily))) {
    out.fontFamily = s.fontFamily as CardFontFamily;
  }
  if (typeof s.fontSize === "number" && Number.isFinite(s.fontSize)) {
    out.fontSize = Math.round(clampNumber(s.fontSize, 10, 72));
  }
  if (typeof s.fontWeight === "number" && VALID_WEIGHTS.has(s.fontWeight)) {
    out.fontWeight = s.fontWeight as CardFontWeight;
  }
  if (typeof s.textAlign === "string" && VALID_ALIGNS.has(s.textAlign as CardTextAlign)) {
    out.textAlign = s.textAlign as CardTextAlign;
  }
  if (typeof s.lineHeight === "number" && Number.isFinite(s.lineHeight)) {
    out.lineHeight = Math.round(clampNumber(s.lineHeight, 1.1, 2.2) * 100) / 100;
  }
  if (typeof s.borderStyle === "string" && VALID_BORDER_STYLES.has(s.borderStyle as CardBorderStyle)) {
    out.borderStyle = s.borderStyle as CardBorderStyle;
  }
  if (typeof s.borderWidth === "number" && Number.isFinite(s.borderWidth)) {
    out.borderWidth = Math.round(clampNumber(s.borderWidth, 0, 6));
  }
  if (typeof s.radius === "number" && Number.isFinite(s.radius)) {
    out.radius = Math.round(clampNumber(s.radius, 0, 48));
  } else if (typeof s.radius === "string" && VALID_RADII.has(s.radius as CardRadius)) {
    out.radius = s.radius as CardRadius;
  }
  if (typeof s.shadow === "string" && VALID_SHADOWS.has(s.shadow as CardShadow)) {
    out.shadow = s.shadow as CardShadow;
  }
  if (typeof s.padding === "number" && Number.isFinite(s.padding)) {
    out.padding = Math.round(clampNumber(s.padding, 0, 48));
  }
  if (s.imageFit === "cover" || s.imageFit === "contain") {
    out.imageFit = s.imageFit;
  }
  if (typeof s.showHeader === "boolean") {
    out.showHeader = s.showHeader;
  }
  if (typeof s.showCaption === "boolean") {
    out.showCaption = s.showCaption;
  }

  return out;
}

export type CanvasItemStylePatch = {
  [K in keyof CanvasItemStyle]?: CanvasItemStyle[K] | null;
};

/** Merges a partial style patch into `metaJson.style` without clobbering other meta keys. */
export function patchItemMetaStyle(metaJson: string | undefined, patch: CanvasItemStylePatch): string {
  const meta = parseMetaObject(metaJson);
  const current = parseItemStyle(metaJson);
  const next: Record<string, unknown> = { ...current };

  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null) {
      delete next[k];
    } else {
      next[k] = v;
    }
  }

  if (Object.keys(next).length === 0) {
    delete meta.style;
  } else {
    meta.style = next;
  }
  return JSON.stringify(meta);
}

/** Patches arbitrary top-level metaJson keys (caption, variant, role, template, etc.) without clobbering style or other keys. */
export function patchItemMeta(metaJson: string | undefined, patch: Record<string, unknown>): string {
  const meta = parseMetaObject(metaJson);
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null) {
      delete meta[k];
    } else {
      meta[k] = v;
    }
  }
  return JSON.stringify(meta);
}

/** Produces an updated item with `metaJson.style` patched and `item.color` kept in sync where appropriate. */
export function applyStylePatchToItem(item: CanvasItem, patch: CanvasItemStylePatch): CanvasItem {
  const nextMeta = patchItemMetaStyle(item.metaJson, patch);
  let nextColor = item.color;

  if ("bgColor" in patch && item.kind === "note") {
    nextColor = patch.bgColor === "auto" || patch.bgColor === "none" ? null : (patch.bgColor ?? null);
  } else if ("borderColor" in patch && (item.kind === "frame" || item.kind === "page")) {
    nextColor = patch.borderColor === "auto" || patch.borderColor === "none" ? null : (patch.borderColor ?? null);
  }

  return {
    ...item,
    color: nextColor,
    metaJson: nextMeta,
  };
}

/** Resolves a color token or hex string to a concrete CSS hex color when possible. */
export function resolveToneOrHex(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim().toLowerCase();
  if (isValidHexColor(trimmed)) return trimmed;
  if (trimmed in NOTE_TONE_HEX) return NOTE_TONE_HEX[trimmed];
  return null;
}

/** Returns inline CSS custom properties to attach to `.cv-item` for per-item styling. */
export function resolveItemCssVars(item: CanvasItem, parsedStyle?: CanvasItemStyle): CSSProperties {
  const style = parsedStyle ?? parseItemStyle(item.metaJson);
  const vars: Record<string, string> = {};

  if (style.bgColor === "none") {
    vars["--cv-item-bg"] = "transparent";
    if (item.kind === "note") {
      vars["--note-bg"] = "transparent";
      if (!style.textColor) {
        vars["--cv-item-fg"] = "var(--fg)";
        vars["--note-ink"] = "var(--fg)";
      }
    }
  } else {
    const bgHex = resolveToneOrHex(style.bgColor);
    if (bgHex) {
      vars["--cv-item-bg"] = bgHex;
      // Keep note-specific variables aligned so hover/selected border shades derive from custom color.
      if (item.kind === "note") {
        vars["--note-bg"] = bgHex;
      }
      if (!style.textColor) {
        const ink = autoInkFor(bgHex);
        vars["--cv-item-fg"] = ink;
        if (item.kind === "note") vars["--note-ink"] = ink;
      }
    }
  }

  if (style.textColor) {
    vars["--cv-item-fg"] = style.textColor;
    if (item.kind === "note") vars["--note-ink"] = style.textColor;
  }

  if (style.borderColor === "none") {
    vars["--cv-item-border"] = "transparent";
    vars["--cv-item-border-style"] = "none";
  } else {
    const borderHex = resolveToneOrHex(style.borderColor);
    if (borderHex) {
      vars["--cv-item-border"] = borderHex;
      if (item.kind === "frame") vars["--frame-accent"] = borderHex;
      if (item.kind === "page") vars["--card-accent"] = borderHex;
    }
  }

  if (style.opacity !== undefined && style.opacity < 1) {
    vars["--cv-item-opacity"] = String(style.opacity);
  }
  if (style.fontFamily) {
    vars["--cv-item-font"] = fontFamilyCss(style.fontFamily);
  }
  if (style.fontSize !== undefined) {
    vars["--cv-item-font-size"] = `${style.fontSize}px`;
  }
  if (style.fontWeight !== undefined) {
    vars["--cv-item-font-weight"] = String(style.fontWeight);
  }
  if (style.textAlign) {
    vars["--cv-item-align"] = style.textAlign;
  }
  if (style.lineHeight !== undefined) {
    vars["--cv-item-leading"] = String(style.lineHeight);
  }
  if (style.borderStyle) {
    vars["--cv-item-border-style"] = style.borderStyle;
  }
  if (style.borderWidth !== undefined) {
    vars["--cv-item-border-w"] = `${style.borderWidth}px`;
  }
  const radiusPx = resolveRadiusPx(style.radius);
  if (radiusPx !== undefined) {
    vars["--cv-item-radius"] = `${radiusPx}px`;
  }
  if (style.shadow) {
    vars["--cv-item-shadow"] = SHADOW_CSS[style.shadow];
  }
  if (style.padding !== undefined) {
    vars["--cv-item-pad"] = `${style.padding}px`;
  }
  if (style.imageFit) {
    vars["--cv-item-fit"] = style.imageFit;
  }

  return vars as CSSProperties;
}

/** Computes a shared value across a selection of items, or MIXED if values differ. */
export function sharedStyleValue<K extends keyof CanvasItemStyle>(
  items: readonly CanvasItem[],
  key: K,
): SharedValue<CanvasItemStyle[K]> {
  if (items.length === 0) return undefined;
  const first = parseItemStyle(items[0].metaJson)[key];
  for (let i = 1; i < items.length; i++) {
    const val = parseItemStyle(items[i].metaJson)[key];
    if (val !== first) return MIXED;
  }
  return first;
}

/** Returns the true rendered default style values for an item based on its kind & meta. */
export function defaultStyleForItem(item: CanvasItem): {
  opacity: number;
  borderStyle: CardBorderStyle;
  borderWidth: number;
  radius: number;
  shadow: CardShadow;
  padding: number;
  fontFamily: CardFontFamily;
  fontSize: number;
  fontWeight: CardFontWeight;
  textAlign: CardTextAlign;
  lineHeight: number;
  imageFit: CardImageFit;
} {
  const meta = parseMetaObject(item.metaJson);
  const isTextBox = item.kind === "note" && meta.variant === "text";
  const isLabel = item.kind === "note" && meta.role === "label";

  if (item.kind === "frame") {
    return {
      opacity: 1,
      borderStyle: "dashed",
      borderWidth: 2,
      radius: 16, // visually closest preset ("Round") to frame's 14px default
      shadow: "none",
      padding: 12,
      fontFamily: "sans",
      fontSize: 14,
      fontWeight: 600,
      textAlign: "left",
      lineHeight: 1.45,
      imageFit: "cover",
    };
  }
  if (isTextBox) {
    return {
      opacity: 1,
      borderStyle: "none",
      borderWidth: 0,
      radius: 10,
      shadow: "none",
      padding: 6,
      fontFamily: "sans",
      fontSize: 14,
      fontWeight: 400,
      textAlign: "left",
      lineHeight: 1.45,
      imageFit: "cover",
    };
  }
  if (item.kind === "note") {
    return {
      opacity: 1,
      borderStyle: "none",
      borderWidth: 0,
      radius: 10,
      shadow: "soft",
      padding: 12,
      fontFamily: "sans",
      fontSize: 14,
      fontWeight: 400,
      textAlign: isLabel ? "center" : "left",
      lineHeight: 1.45,
      imageFit: "cover",
    };
  }
  if (item.kind === "image" || item.kind === "sketch") {
    return {
      opacity: 1,
      borderStyle: "none",
      borderWidth: 0,
      radius: 10,
      shadow: "soft",
      padding: 0,
      fontFamily: "sans",
      fontSize: 14,
      fontWeight: 400,
      textAlign: "left",
      lineHeight: 1.45,
      imageFit: "cover",
    };
  }
  return {
    opacity: 1,
    borderStyle: "solid",
    borderWidth: 1,
    radius: 10,
    shadow: "soft",
    padding: 12,
    fontFamily: "sans",
    fontSize: 14,
    fontWeight: 400,
    textAlign: "left",
    lineHeight: 1.45,
    imageFit: "cover",
  };
}

/** Computes a shared effective value (explicit override falling back to kind default), or MIXED. */
export function sharedEffectiveStyle<K extends keyof ReturnType<typeof defaultStyleForItem>>(
  items: readonly CanvasItem[],
  key: K,
): SharedValue<ReturnType<typeof defaultStyleForItem>[K]> {
  if (items.length === 0) return undefined;
  type Defaults = ReturnType<typeof defaultStyleForItem>;
  const resolveOne = (item: CanvasItem): Defaults[K] => {
    const parsed = parseItemStyle(item.metaJson);
    if (key === "borderStyle" && parsed.borderColor === "none") {
      return "none" as Defaults[K];
    }
    const explicit = parsed[key];
    if (key === "radius") {
      return (resolveRadiusPx(explicit as number | CardRadius | undefined) ?? defaultStyleForItem(item).radius) as Defaults[K];
    }
    return (explicit !== undefined ? explicit : defaultStyleForItem(item)[key]) as Defaults[K];
  };
  const first = resolveOne(items[0]);
  for (let i = 1; i < items.length; i++) {
    if (resolveOne(items[i]) !== first) return MIXED;
  }
  return first;
}

/** Computes a shared arbitrary value across items using a getter, or MIXED if values differ. */
export function sharedValue<T>(items: readonly CanvasItem[], getter: (item: CanvasItem) => T): SharedValue<T> {
  if (items.length === 0) return undefined;
  const first = getter(items[0]);
  for (let i = 1; i < items.length; i++) {
    if (getter(items[i]) !== first) return MIXED;
  }
  return first;
}

/** Returns true if an item has any custom `metaJson.style` overrides. */
export function hasCustomStyle(item: CanvasItem): boolean {
  return Object.keys(parseItemStyle(item.metaJson)).length > 0;
}

/** Clears `metaJson.style` while preserving all other meta keys. */
export function clearItemStyle(item: CanvasItem): CanvasItem {
  const meta = parseMetaObject(item.metaJson);
  delete meta.style;
  return {
    ...item,
    color: item.kind === "note" ? null : item.kind === "frame" ? null : item.color,
    metaJson: JSON.stringify(meta),
  };
}
