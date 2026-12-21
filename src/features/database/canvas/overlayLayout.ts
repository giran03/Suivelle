export interface OverlayLayoutInput {
  viewW: number;
  zoomW: number;
  zoomH: number;
  toolsW: number;
  toolsH: number;
  subbarH: number;
  minimapW: number;
  minimapH: number;
  fabW: number;
  fabH: number;
}

export interface OverlayLayout {
  toolsAnchoredLeft: boolean;
  toolsBottom: number;
  subbarBottom: number;
  minimapBottom: number;
  fabBottom: number;
}

const EDGE = 14;
const GAP = 8;
const HGAP = 12;

/**
 * Computes non-overlapping bottom-pill positions for `.cv-tools`, `.cv-ink-bar`/`.cv-paper-picker`,
 * `.cv-minimap`, and `.editor-canvas-fab` ("Open as page") from real rendered element dimensions.
 */
export function computeCanvasOverlayLayout(input: OverlayLayoutInput): OverlayLayout {
  const { viewW, zoomW, zoomH, toolsW, toolsH, subbarH, minimapW, minimapH, fabW, fabH } = input;
  const leftColW = Math.max(minimapH > 0 ? minimapW : 0, fabH > 0 ? fabW : 0);
  const centerAvail = viewW - (Math.max(leftColW, zoomW) + EDGE + HGAP) * 2;

  if (toolsW <= 0 || toolsW <= centerAvail) {
    const toolsBottom = EDGE;
    const subbarBottom = toolsBottom + toolsH + GAP;
    const minimapBottom = EDGE;
    const fabBottom = minimapH > 0 ? minimapBottom + minimapH + GAP : EDGE;
    return {
      toolsAnchoredLeft: false,
      toolsBottom,
      subbarBottom,
      minimapBottom,
      fabBottom,
    };
  }

  const fitsBesideZoom = EDGE + toolsW + HGAP + zoomW + EDGE <= viewW;
  const toolsBottom = fitsBesideZoom ? EDGE : EDGE + (zoomH || 38) + GAP;
  const subbarBottom = toolsBottom + toolsH + GAP;
  const leftStackBase = toolsH > 0 ? toolsBottom + toolsH + GAP + (subbarH > 0 ? subbarH + GAP : 0) : EDGE;
  const minimapBottom = leftStackBase;
  const fabBottom = minimapH > 0 ? minimapBottom + minimapH + GAP : leftStackBase;

  return {
    toolsAnchoredLeft: true,
    toolsBottom,
    subbarBottom,
    minimapBottom,
    fabBottom,
  };
}
