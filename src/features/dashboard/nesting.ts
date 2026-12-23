/** This many pages deep, a dashboard is a link, so nothing shows itself without end. */
const DEEPEST = 2;

/** The pages around a dashboard block in `host`, and whether the dashboard must be a link there. */
export function nesting(outer: readonly string[], host: string | null, pageId: string | null): { chain: readonly string[]; blocked: boolean } {
  const chain = !host || outer.includes(host) ? outer : [...outer, host];
  return { chain, blocked: !!pageId && (chain.includes(pageId) || chain.length >= DEEPEST) };
}
