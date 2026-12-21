import { useEffect, useState } from "react";
import { thumbUrl } from "../../../lib/attachments";
import type { CanvasItem } from "../../../types";
import { mediaKindFromAsset } from "./CanvasAssetNode";
import { parseItemStyle } from "./itemStyle";

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const SAMPLE_SIZE = 16;
const MAX_CACHE_ENTRIES = 256;

const sampleCache = new Map<string, Rgb | null>();
const inflight = new Map<string, Promise<Rgb | null>>();
const listeners = new Map<string, Set<() => void>>();

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

export function rgbToHex({ r, g, b }: Rgb): string {
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function rgbToHsl({ r, g, b }: Rgb): { h: number; s: number; l: number } {
  const rn = clampByte(r) / 255;
  const gn = clampByte(g) / 255;
  const bn = clampByte(b) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }
  return { h, s, l };
}

export function hslToRgb(h: number, s: number, l: number): Rgb {
  const hn = ((h % 1) + 1) % 1;
  const sn = Math.max(0, Math.min(1, s));
  const ln = Math.max(0, Math.min(1, l));
  if (sn === 0) {
    const v = ln * 255;
    return { r: v, g: v, b: v };
  }
  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return {
    r: clampByte(hue2rgb(hn + 1 / 3) * 255),
    g: clampByte(hue2rgb(hn) * 255),
    b: clampByte(hue2rgb(hn - 1 / 3) * 255),
  };
}

/**
 * Computes a perceptually balanced average RGB from raw RGBA pixels.
 * Transparent, near-white, and near-black pixels are down-weighted so photo subjects
 * drive the frame accent instead of white borders or black letterboxing.
 */
export function averageRgbFromPixels(data: ArrayLike<number>): Rgb | null {
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumW = 0;

  // Fallback unweighted average for grayscale/very pale/very dark images.
  let fallR = 0;
  let fallG = 0;
  let fallB = 0;
  let fallW = 0;

  for (let i = 0; i + 3 < data.length; i += 4) {
    const a = data[i + 3] / 255;
    if (a < 0.2) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];

    fallR += r * a;
    fallG += g * a;
    fallB += b * a;
    fallW += a;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lum = (max + min) / 510;
    if (lum < 0.06 || lum > 0.94) continue;

    const sat = max === min ? 0 : (max - min) / (255 - Math.abs(max + min - 255));
    const weight = a * (0.25 + sat * 1.75);
    sumR += r * weight;
    sumG += g * weight;
    sumB += b * weight;
    sumW += weight;
  }

  if (sumW > 0) {
    return {
      r: Math.round(sumR / sumW),
      g: Math.round(sumG / sumW),
      b: Math.round(sumB / sumW),
    };
  }
  if (fallW > 0) {
    return {
      r: Math.round(fallR / fallW),
      g: Math.round(fallG / fallW),
      b: Math.round(fallB / fallW),
    };
  }
  return null;
}

/** Averages a list of RGB colors into a single RGB color. */
export function blendRgbColors(colors: readonly Rgb[]): Rgb | null {
  if (colors.length === 0) return null;
  let r = 0;
  let g = 0;
  let b = 0;
  for (const c of colors) {
    r += c.r;
    g += c.g;
    b += c.b;
  }
  return {
    r: Math.round(r / colors.length),
    g: Math.round(g / colors.length),
    b: Math.round(b / colors.length),
  };
}

/** Clamps saturation and lightness so extracted colors stay crisp and readable as frame accents. */
export function harmonizeAccentHex(rgb: Rgb): string {
  const { h, s, l } = rgbToHsl(rgb);
  const clampedS = s < 0.08 ? s : Math.max(0.28, Math.min(0.68, s));
  const clampedL = Math.max(0.42, Math.min(0.58, l));
  return rgbToHex(hslToRgb(h, clampedS, clampedL));
}

function setCachedSample(hash: string, value: Rgb | null): void {
  if (sampleCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = sampleCache.keys().next().value;
    if (oldestKey !== undefined) sampleCache.delete(oldestKey);
  }
  sampleCache.set(hash, value);
}

function notifyHash(hash: string): void {
  const set = listeners.get(hash);
  if (!set) return;
  for (const fn of set) fn();
}

function sampleHashAsync(hash: string): Promise<Rgb | null> {
  if (sampleCache.has(hash)) return Promise.resolve(sampleCache.get(hash) ?? null);
  const existing = inflight.get(hash);
  if (existing) return existing;

  const task = new Promise<Rgb | null>((resolve) => {
    if (typeof Image === "undefined" || typeof document === "undefined") {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = SAMPLE_SIZE;
        canvas.height = SAMPLE_SIZE;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
        const pixels = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
        resolve(averageRgbFromPixels(pixels));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = thumbUrl(hash, 320);
  }).then((result) => {
    inflight.delete(hash);
    setCachedSample(hash, result);
    notifyHash(hash);
    return result;
  });

  inflight.set(hash, task);
  return task;
}

/** Returns true if a frame has no explicit color override (so `auto` should apply by default). */
export function isFrameAutoColor(item: CanvasItem): boolean {
  if (item.kind !== "frame") return false;
  const style = parseItemStyle(item.metaJson);
  if (style.borderColor === "auto") return true;
  if (style.borderColor) return false;
  if (style.bgColor && style.bgColor !== "auto") return false;
  return !item.color || item.color === "auto";
}

/** Collects unique image attachment hashes belonging to media inside a frame (capped for performance). */
export function getFrameMediaHashes(frame: CanvasItem, allItems: readonly CanvasItem[], maxSamples = 6): string[] {
  if (frame.kind !== "frame") return [];
  const seen = new Set<string>();
  const parented: string[] = [];
  const contained: string[] = [];

  for (const item of allItems) {
    if (item.id === frame.id || !item.attachmentHash) continue;
    if (item.kind !== "image" && item.kind !== "sketch" && item.kind !== "asset") continue;
    if (item.kind === "asset" && mediaKindFromAsset(item) !== "image") continue;
    if (seen.has(item.attachmentHash)) continue;

    if (item.parentId === frame.id) {
      seen.add(item.attachmentHash);
      parented.push(item.attachmentHash);
      if (parented.length >= maxSamples) break;
    } else {
      const cx = item.x + item.w / 2;
      const cy = item.y + item.h / 2;
      if (cx >= frame.x && cx <= frame.x + frame.w && cy >= frame.y && cy <= frame.y + frame.h) {
        seen.add(item.attachmentHash);
        contained.push(item.attachmentHash);
      }
    }
  }

  return (parented.length > 0 ? parented : contained).slice(0, maxSamples);
}

/** Synchronously resolves the harmonized auto accent hex from already-cached image samples. */
export function getCachedAutoColorHex(hashes: readonly string[]): string | null {
  if (hashes.length === 0) return null;
  const samples: Rgb[] = [];
  for (const h of hashes) {
    const rgb = sampleCache.get(h);
    if (rgb) samples.push(rgb);
  }
  const avg = blendRgbColors(samples);
  return avg ? harmonizeAccentHex(avg) : null;
}

/**
 * React hook that asynchronously samples thumbnails for a frame's media items and returns
 * a cached, harmonized `#rrggbb` accent color. Completely inert when `hashes` is empty.
 */
export function useAutoColorFromHashes(hashes: readonly string[]): string | null {
  return useAutoColorForKey(hashes.join("|"));
}

/**
 * Zero-allocation variant accepting a pre-joined `hash1|hash2` key (or `""` when inert).
 * Keeps React.memo shallow comparisons O(1) on CanvasNode.
 */
export function useAutoColorForKey(key: string): string | null {
  const [hex, setHex] = useState<string | null>(() => (key ? getCachedAutoColorHex(key.split("|")) : null));

  useEffect(() => {
    if (!key) {
      setHex((prev) => (prev === null ? prev : null));
      return;
    }
    const list = key.split("|");
    let active = true;
    const sync = () => {
      if (!active) return;
      const next = getCachedAutoColorHex(list);
      setHex((prev) => (prev === next ? prev : next));
    };
    sync();

    const unsubs: (() => void)[] = [];
    for (const hash of list) {
      let set = listeners.get(hash);
      if (!set) {
        set = new Set();
        listeners.set(hash, set);
      }
      set.add(sync);
      unsubs.push(() => {
        set?.delete(sync);
        if (set && set.size === 0) listeners.delete(hash);
      });
      if (!sampleCache.has(hash)) {
        void sampleHashAsync(hash);
      }
    }

    return () => {
      active = false;
      for (const u of unsubs) u();
    };
  }, [key]);

  return hex;
}

/** Test-only helper to clear the in-memory sample cache. */
export function __clearAutoColorCacheForTests(): void {
  sampleCache.clear();
  inflight.clear();
  listeners.clear();
}
