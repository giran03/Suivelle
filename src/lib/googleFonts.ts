export type GoogleFontCategory = "sans" | "serif" | "mono" | "display" | "handwriting";

export interface GoogleFontEntry {
  family: string;
  category: GoogleFontCategory;
}

export const GOOGLE_FONT_PREFIX = "gfont:";
export type GoogleFontValue = `${typeof GOOGLE_FONT_PREFIX}${string}`;

export const GOOGLE_FONT_CATEGORIES: { id: GoogleFontCategory; label: string; fallback: string }[] = [
  { id: "sans", label: "Sans-serif", fallback: "var(--font-ui, system-ui, sans-serif)" },
  { id: "serif", label: "Serif", fallback: 'Cambria, Georgia, "Times New Roman", serif' },
  { id: "mono", label: "Monospace", fallback: '"Cascadia Mono", Consolas, ui-monospace, monospace' },
  { id: "display", label: "Display", fallback: "var(--font-display, var(--font-ui, system-ui, sans-serif))" },
  { id: "handwriting", label: "Handwriting", fallback: "cursive, var(--font-ui, system-ui, sans-serif)" },
];

export const GOOGLE_FONTS: readonly GoogleFontEntry[] = [
  // Sans-serif
  { family: "Inter", category: "sans" },
  { family: "Roboto", category: "sans" },
  { family: "Open Sans", category: "sans" },
  { family: "Lato", category: "sans" },
  { family: "Montserrat", category: "sans" },
  { family: "Poppins", category: "sans" },
  { family: "Source Sans 3", category: "sans" },
  { family: "Nunito", category: "sans" },
  { family: "Work Sans", category: "sans" },
  { family: "DM Sans", category: "sans" },
  { family: "Plus Jakarta Sans", category: "sans" },
  { family: "Outfit", category: "sans" },
  { family: "Manrope", category: "sans" },
  { family: "Figtree", category: "sans" },
  { family: "Rubik", category: "sans" },
  { family: "Karla", category: "sans" },
  { family: "IBM Plex Sans", category: "sans" },
  { family: "Noto Sans", category: "sans" },
  { family: "Space Grotesk", category: "sans" },
  { family: "Geist", category: "sans" },

  // Serif
  { family: "Lora", category: "serif" },
  { family: "Merriweather", category: "serif" },
  { family: "Playfair Display", category: "serif" },
  { family: "Source Serif 4", category: "serif" },
  { family: "Libre Baskerville", category: "serif" },
  { family: "Crimson Pro", category: "serif" },
  { family: "Spectral", category: "serif" },
  { family: "Newsreader", category: "serif" },
  { family: "Fraunces", category: "serif" },
  { family: "Cormorant Garamond", category: "serif" },
  { family: "PT Serif", category: "serif" },
  { family: "EB Garamond", category: "serif" },
  { family: "Noto Serif", category: "serif" },
  { family: "Instrument Serif", category: "serif" },

  // Monospace
  { family: "JetBrains Mono", category: "mono" },
  { family: "Fira Code", category: "mono" },
  { family: "Source Code Pro", category: "mono" },
  { family: "IBM Plex Mono", category: "mono" },
  { family: "Space Mono", category: "mono" },
  { family: "Geist Mono", category: "mono" },
  { family: "Inconsolata", category: "mono" },
  { family: "Roboto Mono", category: "mono" },

  // Display
  { family: "Bricolage Grotesque", category: "display" },
  { family: "Syne", category: "display" },
  { family: "Oswald", category: "display" },
  { family: "Bebas Neue", category: "display" },
  { family: "Archivo Black", category: "display" },

  // Handwriting
  { family: "Caveat", category: "handwriting" },
  { family: "Kalam", category: "handwriting" },
  { family: "Patrick Hand", category: "handwriting" },
  { family: "Shadows Into Light", category: "handwriting" },
];

const BY_FAMILY = new Map<string, GoogleFontEntry>(GOOGLE_FONTS.map((f) => [f.family.toLowerCase(), f]));
const FAMILY_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ]{0,62}[A-Za-z0-9]?$/;
const loadedFamilies = new Set<string>();

export function isValidGoogleFontName(family: unknown): family is string {
  if (typeof family !== "string") return false;
  const trimmed = family.trim();
  return trimmed.length >= 1 && trimmed.length <= 64 && FAMILY_NAME_RE.test(trimmed);
}

export function normalizeGoogleFontName(family: string): string {
  const trimmed = family.trim().replace(/\s+/g, " ");
  return BY_FAMILY.get(trimmed.toLowerCase())?.family ?? trimmed;
}

export function toGoogleFontValue(family: string): GoogleFontValue {
  return `${GOOGLE_FONT_PREFIX}${normalizeGoogleFontName(family)}`;
}

export function isGoogleFontValue(value: unknown): value is GoogleFontValue {
  return (
    typeof value === "string" &&
    value.startsWith(GOOGLE_FONT_PREFIX) &&
    isValidGoogleFontName(value.slice(GOOGLE_FONT_PREFIX.length))
  );
}

export function parseGoogleFontValue(value: unknown): string | null {
  if (!isGoogleFontValue(value)) return null;
  return normalizeGoogleFontName(value.slice(GOOGLE_FONT_PREFIX.length));
}

export function categoryOfGoogleFont(family: string): GoogleFontCategory {
  return BY_FAMILY.get(family.trim().toLowerCase())?.category ?? "sans";
}

export function formatGoogleFontCss(family: string): string {
  const clean = normalizeGoogleFontName(family);
  const category = categoryOfGoogleFont(clean);
  const fallback =
    GOOGLE_FONT_CATEGORIES.find((c) => c.id === category)?.fallback ??
    "var(--font-ui, system-ui, sans-serif)";
  return `"${clean}", ${fallback}`;
}

export function buildGoogleFontUrl(family: string): string | null {
  if (!isValidGoogleFontName(family)) return null;
  const clean = normalizeGoogleFontName(family);
  const encoded = encodeURIComponent(clean).replace(/%20/g, "+");
  return `https://fonts.googleapis.com/css2?family=${encoded}:wght@400;500;600;700&display=swap`;
}

/**
 * Idempotently injects a Google Fonts stylesheet `<link>` into `document.head`.
 * Safe to call repeatedly; no-ops in non-browser/test environments or for invalid names.
 */
export function loadGoogleFont(family: string | null | undefined): void {
  if (!family || typeof document === "undefined") return;
  if (!isValidGoogleFontName(family)) return;
  const clean = normalizeGoogleFontName(family);
  const key = clean.toLowerCase();
  if (loadedFamilies.has(key)) return;
  const url = buildGoogleFontUrl(clean);
  if (!url) return;
  if (document.head.querySelector(`link[data-google-font="${CSS.escape(key)}"]`)) {
    loadedFamilies.add(key);
    return;
  }
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = url;
  link.dataset.googleFont = key;
  link.crossOrigin = "anonymous";
  document.head.appendChild(link);
  loadedFamilies.add(key);
}

let allPreviewsLoaded = false;

/**
 * Lazily injects one combined Google Fonts stylesheet for the curated catalog
 * so dropdown option labels render in their actual typeface.
 * Called only when a user opens/focuses a font picker — zero startup cost.
 */
export function loadAllGoogleFontPreviews(): void {
  if (allPreviewsLoaded || typeof document === "undefined") return;
  allPreviewsLoaded = true;
  if (document.head.querySelector('link[data-google-font="__all_previews__"]')) return;
  const families = GOOGLE_FONTS.map(
    (f) => `family=${encodeURIComponent(f.family).replace(/%20/g, "+")}`,
  ).join("&");
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = `https://fonts.googleapis.com/css2?${families}&display=swap`;
  link.dataset.googleFont = "__all_previews__";
  link.crossOrigin = "anonymous";
  document.head.appendChild(link);
}
