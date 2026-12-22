/** Smallest label size before trimming metadata or collapsing to a dot. */
const SIZES = [12, 11, 10];
const MIN_TEXT_WIDTH = 44;

const clipped = (el: HTMLElement) =>
  [...el.querySelectorAll<HTMLElement>("*")].filter(
    (n) => n.scrollWidth > n.clientWidth + 1,
  );

/**
 * Makes an event's label fit its bar:
 * 1. Shrink font size down to a readable minimum.
 * 2. Hide the secondary time prefix before sacrificing the title.
 * 3. Ellipsize at the smallest size.
 * 4. Collapse to a colored dot once too little room is left to read.
 * Full details stay available through the tooltip and day agenda below.
 */
export function fitLabel(el: HTMLElement) {
  el.removeAttribute("data-label");
  el.removeAttribute("data-time");
  el.style.removeProperty("font-size");
  let over = clipped(el);
  if (!over.length) return;
  for (const size of SIZES) {
    el.style.fontSize = `${size}px`;
    over = clipped(el);
    if (!over.length) return;
  }
  el.dataset.time = "hidden";
  over = clipped(el);
  if (!over.length) return;
  const room = Math.min(el.clientWidth, ...over.map((n) => n.clientWidth));
  if (room < MIN_TEXT_WIDTH) {
    el.style.removeProperty("font-size");
    el.dataset.label = "hidden";
  }
}

const watchers = new WeakMap<HTMLElement, () => void>();

/** Keeps the label fitted while the bar resizes or its text changes, batched per frame. */
export function watchLabel(el: HTMLElement, tooltip: string) {
  unwatchLabel(el);
  el.setAttribute("data-tooltip", tooltip);
  el.removeAttribute("title");
  let width = -1;
  let raf = 0;
  let fitting = false;
  const schedule = () => {
    if (raf || fitting) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      fitting = true;
      try {
        fitLabel(el);
      } finally {
        fitting = false;
      }
    });
  };
  const resize = new ResizeObserver(([entry]) => {
    const next = Math.round(entry.contentRect.width);
    if (next === width) return;
    width = next;
    schedule();
  });
  const text = new MutationObserver(schedule);
  resize.observe(el);
  text.observe(el, { childList: true, subtree: true, characterData: true });
  watchers.set(el, () => {
    if (raf) cancelAnimationFrame(raf);
    resize.disconnect();
    text.disconnect();
  });
  schedule();
}

export function unwatchLabel(el: HTMLElement) {
  watchers.get(el)?.();
  watchers.delete(el);
}
