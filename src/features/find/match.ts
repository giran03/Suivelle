export interface SearchOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  fuzzy: boolean;
}

export interface TextMatch {
  start: number;
  end: number;
}

const WORD = /[\p{L}\p{N}_]/u;

function isWholeWord(text: string, start: number, end: number): boolean {
  return !WORD.test(text[start - 1] ?? "") && !WORD.test(text[end] ?? "");
}

/** Exact substring matches within `text`, respecting `caseSensitive` and `wholeWord`. */
export function findExactMatches(
  text: string,
  query: string,
  opts: Pick<SearchOptions, "caseSensitive" | "wholeWord">,
): TextMatch[] {
  if (!query) return [];
  const needle = opts.caseSensitive ? query : query.toLowerCase();
  const hay = opts.caseSensitive ? text : text.toLowerCase();
  const out: TextMatch[] = [];
  let at = hay.indexOf(needle);
  while (at !== -1) {
    const end = at + needle.length;
    const whole = !opts.wholeWord || isWholeWord(text, at, end);
    if (whole) out.push({ start: at, end });
    at = hay.indexOf(needle, whole ? end : at + 1);
  }
  return out;
}

let dlRow0 = new Int32Array(64);
let dlRow1 = new Int32Array(64);
let dlRow2 = new Int32Array(64);

function ensureDlRows(size: number) {
  if (dlRow0.length < size) {
    const nextSize = Math.max(size, dlRow0.length * 2);
    dlRow0 = new Int32Array(nextSize);
    dlRow1 = new Int32Array(nextSize);
    dlRow2 = new Int32Array(nextSize);
  }
}

function damerauLevenshtein(a: string, b: string, maxDist: number): number {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  ensureDlRows(lb + 1);
  let prev2 = dlRow0;
  let prev1 = dlRow1;
  let curr = dlRow2;
  for (let j = 0; j <= lb; j++) prev1[j] = j;
  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = maxDist + 1;
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(prev1[j] + 1, curr[j - 1] + 1, prev1[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, prev2[j - 2] + cost);
      }
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev2;
    prev2 = prev1;
    prev1 = curr;
    curr = tmp;
  }
  return prev1[lb];
}

/**
 * Fuzzy matches within `text`:
 * 1. Exact substring matches (always included).
 * 2. Ordered subsequence matches within a tight window (for queries >= 2 chars).
 * 3. Typo-tolerant word matches via Damerau-Levenshtein distance (for single-token queries >= 3 chars).
 */
export function findFuzzyMatches(
  text: string,
  query: string,
  opts: Pick<SearchOptions, "caseSensitive" | "wholeWord">,
): TextMatch[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const exact = findExactMatches(text, query, opts);
  const out: TextMatch[] = [...exact];

  const hay = opts.caseSensitive ? text : text.toLowerCase();
  const needle = opts.caseSensitive ? trimmed : trimmed.toLowerCase();
  const compactNeedle = needle.replace(/\s+/g, "");

  // Subsequence matching across a tight character window.
  if (compactNeedle.length >= 2) {
    const maxSpan = compactNeedle.length * 2 + 2;
    let searchFrom = 0;
    let exactIdx = 0;
    while (searchFrom < hay.length) {
      const first = hay.indexOf(compactNeedle[0], searchFrom);
      if (first === -1) break;
      const windowEnd = Math.min(hay.length, first + maxSpan);
      let cursor = first + 1;
      let last = first;
      let matched = true;
      for (let i = 1; i < compactNeedle.length; i++) {
        const rel = hay.slice(cursor, windowEnd).indexOf(compactNeedle[i]);
        if (rel === -1) {
          matched = false;
          break;
        }
        const next = cursor + rel;
        last = next;
        cursor = next + 1;
      }
      if (matched) {
        const end = last + 1;
        const whole = !opts.wholeWord || isWholeWord(text, first, end);
        if (whole) {
          while (exactIdx < exact.length && exact[exactIdx].end <= first) exactIdx++;
          const overlapsExact = exactIdx < exact.length && exact[exactIdx].start < end;
          if (!overlapsExact) {
            out.push({ start: first, end });
            searchFrom = end;
            continue;
          }
        }
      }
      searchFrom = first + 1;
    }
  }

  // Typo-tolerant word matching for single-word queries >= 3 chars.
  if (!/\s/.test(needle) && needle.length >= 3) {
    out.sort((a, b) => a.start - b.start);
    const maxEdits = needle.length >= 6 ? 2 : 1;
    const wordRe = /[\p{L}\p{N}_]+/gu;
    let overlapIdx = 0;
    const baseLen = out.length;
    let m: RegExpExecArray | null;
    while ((m = wordRe.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      while (overlapIdx < baseLen && out[overlapIdx].end <= start) overlapIdx++;
      if (overlapIdx < baseLen && out[overlapIdx].start < end) continue;
      const word = opts.caseSensitive ? m[0] : m[0].toLowerCase();
      if (damerauLevenshtein(word, needle, maxEdits) <= maxEdits) {
        out.push({ start, end });
      }
    }
  }

  out.sort((a, b) => a.start - b.start);
  return out;
}

export function findTextMatches(text: string, query: string, opts: SearchOptions): TextMatch[] {
  return opts.fuzzy ? findFuzzyMatches(text, query, opts) : findExactMatches(text, query, opts);
}
