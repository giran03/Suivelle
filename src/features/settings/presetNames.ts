// The built-in themes by name only. The command palette lists them from the moment the app opens,
// so their colours (octopolisThemes.ts, expanded by presets.ts) load only when one is used.
import type { ThemeFamily } from "./octopolisThemes";
import type { PaletteMode } from "./theme";

export const presetId = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** In the order of OCTO_THEMES; presets.test.ts checks that the two agree. */
export const PRESET_NAMES: readonly (readonly [name: string, mode: PaletteMode, family: ThemeFamily])[] = [
  ["Midnight", "dark", "dark"],
  ["Graphite", "dark", "dark"],
  ["OLED Black", "dark", "dark"],
  ["Dune", "dark", "dark"],
  ["Forest", "dark", "dark"],
  ["Paper", "light", "light"],
  ["Daylight", "light", "light"],
  ["Linen", "light", "light"],
  ["High contrast", "dark", "contrast"],
  ["High contrast light", "light", "contrast"],
  ["Mono Slate", "dark", "minimal"],
  ["Mono Paper", "light", "minimal"],
  ["Neon Nights", "dark", "vibrant"],
  ["Electric Lime", "dark", "vibrant"],
  ["Cotton", "light", "pastel"],
  ["Sage", "light", "pastel"],
  ["Dusk", "dark", "pastel"],
];

/** The families the built-in themes are grouped by, in display order. */
export const THEME_FAMILIES: readonly { id: ThemeFamily; title: string; hint: string }[] = [
  { id: "light", title: "Light", hint: "Bright backgrounds, dark text" },
  { id: "dark", title: "Dark", hint: "Low-luminance surfaces, easy on the eyes" },
  { id: "contrast", title: "High contrast", hint: "Maximum separation for accessibility" },
  { id: "minimal", title: "Minimal", hint: "Shades of a single hue" },
  { id: "vibrant", title: "Vibrant", hint: "Saturated, energetic accents" },
  { id: "pastel", title: "Pastel", hint: "Soft, calm, low saturation" },
];

export const familyHint = (family: ThemeFamily) => THEME_FAMILIES.find((f) => f.id === family)?.hint ?? "";
