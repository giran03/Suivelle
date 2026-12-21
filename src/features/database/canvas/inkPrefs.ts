import { HIGHLIGHTER_DEFAULT_COLOR, type InkTool, type PressureCurve, type SmoothingLevel } from "../../ink/inkEngine";

export type CanvasInkMode = "pen" | "highlighter" | "eraser" | "lasso" | "laser" | "shape";
export type BrushKey = Exclude<InkTool, "eraser">;
export type DrawBrushKey = "pen" | "fountain" | "pencil";

export interface PinnedPreset {
  id: string;
  tool: BrushKey;
  color: string;
  width: number;
}

export interface InkPrefs {
  inkTool: DrawBrushKey;
  curve: PressureCurve;
  smoothing: SmoothingLevel;
  snapShapes: boolean;
  partialErase: boolean;
  eraserSize: number;
  styles: Record<BrushKey, { color: string; width: number }>;
  presets: PinnedPreset[];
}

export const INK_PREFS_KEY = "suivelle.canvas.inkPrefs";
export const PEN_ONLY_KEY = "suivelle.canvas.penOnly";

export const BRUSH_WIDTHS = [2, 4, 8] as const;
export const BRUSH_WIDTH_META: Record<number, { label: string; dot: number }> = {
  2: { label: "Fine", dot: 4 },
  4: { label: "Medium", dot: 7 },
  8: { label: "Bold", dot: 11 },
};

export const ERASER_SIZES = [8, 12, 20] as const;
export const ERASER_SIZE_META: Record<number, { label: string; dot: number }> = {
  8: { label: "Small eraser", dot: 6 },
  12: { label: "Medium eraser", dot: 9 },
  20: { label: "Large eraser", dot: 13 },
};

export const DEFAULT_PRESETS: PinnedPreset[] = [
  { id: "slot-1", tool: "pen", color: "ink", width: 2 },
  { id: "slot-2", tool: "fountain", color: "#3d63f0", width: 4 },
  { id: "slot-3", tool: "highlighter", color: HIGHLIGHTER_DEFAULT_COLOR, width: 4 },
];

export const DEFAULT_PREFS: InkPrefs = {
  inkTool: "pen",
  curve: "linear",
  smoothing: "medium",
  snapShapes: true,
  partialErase: false,
  eraserSize: 12,
  styles: {
    pen: { color: "ink", width: 4 },
    fountain: { color: "ink", width: 4 },
    pencil: { color: "ink", width: 2 },
    highlighter: { color: HIGHLIGHTER_DEFAULT_COLOR, width: 4 },
  },
  presets: DEFAULT_PRESETS,
};

const VALID_TOOLS = new Set<BrushKey>(["pen", "fountain", "pencil", "highlighter"]);

export function readInkPrefs(): InkPrefs {
  try {
    const raw = localStorage.getItem(INK_PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<InkPrefs>;
    const inkTool: DrawBrushKey =
      parsed.inkTool === "fountain" || parsed.inkTool === "pencil" ? parsed.inkTool : "pen";
    const curve: PressureCurve =
      parsed.curve === "soft" || parsed.curve === "firm" ? parsed.curve : "linear";
    const smoothing: SmoothingLevel =
      parsed.smoothing === "off" || parsed.smoothing === "low" || parsed.smoothing === "medium" || parsed.smoothing === "high"
        ? parsed.smoothing
        : "medium";
    const snapShapes = typeof parsed.snapShapes === "boolean" ? parsed.snapShapes : true;
    const partialErase = typeof parsed.partialErase === "boolean" ? parsed.partialErase : false;
    const eraserSize =
      typeof parsed.eraserSize === "number" && Number.isFinite(parsed.eraserSize) ? parsed.eraserSize : 12;

    const styles = { ...DEFAULT_PREFS.styles };
    if (parsed.styles && typeof parsed.styles === "object") {
      for (const k of ["pen", "fountain", "pencil", "highlighter"] as const) {
        const entry = parsed.styles[k];
        if (entry && typeof entry === "object") {
          const color = typeof entry.color === "string" && entry.color ? entry.color : DEFAULT_PREFS.styles[k].color;
          const width =
            typeof entry.width === "number" && Number.isFinite(entry.width) ? entry.width : DEFAULT_PREFS.styles[k].width;
          styles[k] = { color, width };
        }
      }
    }

    const presets = DEFAULT_PRESETS.map((fallback, idx) => {
      const candidate = Array.isArray(parsed.presets) ? parsed.presets[idx] : undefined;
      if (!candidate || typeof candidate !== "object") return fallback;
      const tool = VALID_TOOLS.has(candidate.tool as BrushKey) ? (candidate.tool as BrushKey) : fallback.tool;
      const color = typeof candidate.color === "string" && candidate.color ? candidate.color : fallback.color;
      const width =
        typeof candidate.width === "number" && Number.isFinite(candidate.width) ? candidate.width : fallback.width;
      return { id: fallback.id, tool, color, width };
    });

    return { inkTool, curve, smoothing, snapShapes, partialErase, eraserSize, styles, presets };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function writeInkPrefs(prefs: InkPrefs): void {
  try {
    localStorage.setItem(INK_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}
