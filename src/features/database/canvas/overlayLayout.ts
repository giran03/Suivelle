export interface OverlayLayoutInput {
  viewW: number;
  zoomW: number;
  zoomH: number;
  toolsW: number;
  toolsH: number;
  subbarW?: number;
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
  subbarMaxW: number;
  minimapBottom: number;
  fabBottom: number;
}

const EDGE = 14;
const GAP = 8;
const HGAP = 12;

/**
 * Computes non-overlapping bottom-pill positions with the minimap permanently anchored bottom-left
 * and `.cv-tools` + subbars (`.cv-ink-bar` / `.cv-paper-picker`) permanently centered between the
 * left column (minimap / FAB) and the right column (zoom pill). Subbars wrap within `subbarMaxW`
 * instead of pushing the minimap upward.
 */
export function computeCanvasOverlayLayout(input: OverlayLayoutInput): OverlayLayout {
  const { viewW, zoomW, toolsH, minimapW, minimapH, fabW, fabH } = input;
  const leftColW = Math.max(minimapH > 0 ? minimapW : 0, fabH > 0 ? fabW : 0);
  const sideReserve = Math.max(leftColW, zoomW) + EDGE + HGAP;
  const centerAvail = Math.max(220, viewW - sideReserve * 2);

  const toolsBottom = EDGE;
  const subbarBottom = toolsBottom + toolsH + GAP;
  const minimapBottom = EDGE;
  const fabBottom = minimapH > 0 ? minimapBottom + minimapH + GAP : EDGE;

  return {
    toolsAnchoredLeft: false,
    toolsBottom,
    subbarBottom,
    subbarMaxW: centerAvail,
    minimapBottom,
    fabBottom,
  };
}
