export interface RectBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

export const TOAST_BASE_BOTTOM = 20;
export const TOAST_AVOID_GAP = 12;
export const TOAST_TOP_MARGIN = 16;

export const TOAST_OBSTACLE_SELECTOR = [
  ".cv-tools",
  ".cv-zoom-pill",
  ".cv-ink-bar",
  ".cv-paper-picker",
  ".cv-edge-editor",
  ".cv-minimap",
  ".cv-ink-popover",
  ".cv-ink-size-popover",
  ".update-notice",
  "[data-toast-avoid]",
].join(", ");

/**
 * Computes a safe CSS `bottom` offset (in px) for a horizontally centered toast
 * inside `container` so it clears any overlapping floating toolbars/bars/popovers.
 */
export function computeSafeToastBottom({
  container,
  toastWidth,
  toastHeight,
  obstacles,
  baseBottom = TOAST_BASE_BOTTOM,
  gap = TOAST_AVOID_GAP,
  topMargin = TOAST_TOP_MARGIN,
}: {
  container: RectBox;
  toastWidth: number;
  toastHeight: number;
  obstacles: readonly RectBox[];
  baseBottom?: number;
  gap?: number;
  topMargin?: number;
}): number {
  const maxBottom = Math.max(baseBottom, Math.floor(container.height - toastHeight - topMargin));
  const centerX = container.left + container.width / 2;
  const halfW = Math.max(0, toastWidth) / 2;
  const toastLeft = centerX - halfW;
  const toastRight = centerX + halfW;

  let bottom = baseBottom;

  for (let pass = 0; pass < 6; pass++) {
    const toastBottom = container.bottom - bottom;
    const toastTop = toastBottom - toastHeight;
    let nextBottom = bottom;

    for (const obs of obstacles) {
      if (obs.width <= 0 || obs.height <= 0) continue;
      const overlapsX = obs.right > toastLeft - gap && obs.left < toastRight + gap;
      if (!overlapsX) continue;
      const overlapsY = obs.bottom > toastTop - gap && obs.top < toastBottom + gap;
      if (!overlapsY) continue;
      const cleared = Math.ceil(container.bottom - obs.top + gap);
      if (cleared > nextBottom) nextBottom = cleared;
    }

    if (nextBottom === bottom) break;
    bottom = Math.min(maxBottom, nextBottom);
    if (bottom === maxBottom) break;
  }

  return bottom;
}

export function measureToastBottom(toastEl: HTMLElement): number {
  const host = (toastEl.offsetParent as HTMLElement | null) ?? toastEl.parentElement;
  if (!host) return TOAST_BASE_BOTTOM;
  const containerRect = host.getBoundingClientRect();
  if (containerRect.width <= 0 || containerRect.height <= 0) return TOAST_BASE_BOTTOM;

  const obstacles: RectBox[] = [];
  for (const node of host.querySelectorAll<HTMLElement>(TOAST_OBSTACLE_SELECTOR)) {
    if (node === toastEl || toastEl.contains(node)) continue;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue;
    const r = node.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    obstacles.push({
      left: r.left,
      right: r.right,
      top: r.top,
      bottom: r.bottom,
      width: r.width,
      height: r.height,
    });
  }

  return computeSafeToastBottom({
    container: {
      left: containerRect.left,
      right: containerRect.right,
      top: containerRect.top,
      bottom: containerRect.bottom,
      width: containerRect.width,
      height: containerRect.height,
    },
    toastWidth: toastEl.offsetWidth,
    toastHeight: toastEl.offsetHeight,
    obstacles,
  });
}
