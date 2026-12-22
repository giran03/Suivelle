const REGIONAL_FLAG_RE = /^[\u{1F1E6}-\u{1F1FF}]{2}$/u;
const SUBDIVISION_FLAG_RE = /^\u{1F3F4}\u{E0067}[\u{E0061}-\u{E007A}\u{E0030}-\u{E0039}]{2,6}\u{E007F}$/u;

/** Local offline SVG URL for regional-indicator and subdivision flags (missing in Windows Segoe UI Emoji). */
export function flagSvgUrl(emoji: string): string | null {
  if (!REGIONAL_FLAG_RE.test(emoji) && !SUBDIVISION_FLAG_RE.test(emoji)) return null;
  const code = [...emoji].map((c) => c.codePointAt(0)!.toString(16)).join("-");
  return `/flags/${code}.svg`;
}
