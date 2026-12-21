import { useCallback, useEffect, useRef, useState } from "react";
import { clampZoom, easeOutCubic, lerpViewport, toWorld, type Viewport } from "./viewport";

const TWEEN_MS = 260;
/** Share of the remaining zoom distance covered per 60 Hz frame while a wheel zoom settles. */
const SETTLE = 0.22;
/** React state sync cadence during active pan/zoom so DOM transforms stay 60/120 Hz. */
const SYNC_MS = 90;

const reducedMotion = () =>
  typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * The canvas viewport with motion.
 * `onFrame` is called immediately on every camera change (including 60/120 Hz wheel/pan frames) so
 * the caller can update DOM `transform` directly without waiting for a React render. React state
 * (`vp`) is throttled during motion and flushed as soon as motion settles.
 */
export function useViewportMotion(initial: Viewport, onFrame?: (vp: Viewport) => void) {
  const [vp, setVp] = useState(initial);
  const ref = useRef(initial);
  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;
  const raf = useRef(0);
  const syncTimer = useRef(0);
  const lastSync = useRef(0);
  const goal = useRef<{ k: number; sx: number; sy: number; wx: number; wy: number } | null>(null);

  const flushState = useCallback((v: Viewport) => {
    window.clearTimeout(syncTimer.current);
    syncTimer.current = 0;
    lastSync.current = performance.now();
    setVp(v);
  }, []);

  const setLive = useCallback(
    (v: Viewport, forceState = false) => {
      ref.current = v;
      onFrameRef.current?.(v);
      const now = performance.now();
      if (forceState || !onFrameRef.current || now - lastSync.current >= SYNC_MS) {
        flushState(v);
      } else if (!syncTimer.current) {
        syncTimer.current = window.setTimeout(() => {
          syncTimer.current = 0;
          lastSync.current = performance.now();
          setVp(ref.current);
        }, SYNC_MS);
      }
    },
    [flushState],
  );

  const cancel = useCallback(() => {
    cancelAnimationFrame(raf.current);
    raf.current = 0;
    goal.current = null;
  }, []);

  const jump = useCallback(
    (v: Viewport, live = false) => {
      cancel();
      setLive(v, !live);
    },
    [cancel, setLive],
  );

  const animateTo = useCallback(
    (target: Viewport, ms = TWEEN_MS) => {
      cancel();
      if (ms <= 0 || reducedMotion()) return setLive(target, true);
      const from = ref.current;
      const t0 = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - t0) / ms);
        const done = t >= 1;
        setLive(done ? target : lerpViewport(from, target, easeOutCubic(t)), done);
        raf.current = done ? 0 : requestAnimationFrame(step);
      };
      raf.current = requestAnimationFrame(step);
    },
    [cancel, setLive],
  );

  /** Zooms by `factor` around the screen point (sx, sy), easing toward the new zoom. */
  const zoomBy = useCallback(
    (sx: number, sy: number, factor: number) => {
      if (reducedMotion()) {
        const v = ref.current;
        const k = clampZoom(v.k * factor);
        const w = toWorld(v, sx, sy);
        return jump({ k, x: sx - w.x * k, y: sy - w.y * k });
      }
      const g = goal.current;
      const moved = !g || Math.abs(g.sx - sx) > 1 || Math.abs(g.sy - sy) > 1;
      const w = moved ? toWorld(ref.current, sx, sy) : { x: g!.wx, y: g!.wy };
      goal.current = { k: clampZoom((g?.k ?? ref.current.k) * factor), sx, sy, wx: w.x, wy: w.y };
      if (raf.current) return;
      let last = performance.now();
      const step = (now: number) => {
        const g2 = goal.current;
        if (!g2) {
          raf.current = 0;
          return;
        }
        const frames = Math.min(4, (now - last) / 16.67);
        last = now;
        const v = ref.current;
        const ratio = g2.k / v.k;
        const done = Math.abs(Math.log(ratio)) < 0.0015;
        const k = done ? g2.k : v.k * ratio ** (1 - (1 - SETTLE) ** frames);
        setLive({ k, x: g2.sx - g2.wx * k, y: g2.sy - g2.wy * k }, done);
        if (done) {
          goal.current = null;
          raf.current = 0;
        } else {
          raf.current = requestAnimationFrame(step);
        }
      };
      raf.current = requestAnimationFrame(step);
    },
    [jump, setLive],
  );

  useEffect(
    () => () => {
      cancel();
      window.clearTimeout(syncTimer.current);
    },
    [cancel],
  );

  return { vp, vpRef: ref, jump, animateTo, zoomBy, cancel };
}
