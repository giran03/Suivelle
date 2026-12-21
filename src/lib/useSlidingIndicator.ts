import { type CSSProperties, type DependencyList, type RefObject, useLayoutEffect, useRef, useState } from "react";

interface IndicatorRect {
  x: number;
  y: number;
  w: number;
  h: number;
  visible: boolean;
  animate: boolean;
}

const HIDDEN: IndicatorRect = { x: 0, y: 0, w: 0, h: 0, visible: false, animate: false };

/** Measures the active item inside a container and returns position/size styles for a sliding highlight pill. */
export function useSlidingIndicator(
  containerRef: RefObject<HTMLElement | null>,
  selector: string,
  deps: DependencyList,
  resetKey?: unknown
): { visible: boolean; animate: boolean; style: CSSProperties } {
  const [rect, setRect] = useState<IndicatorRect>(HIDDEN);
  const prevTargetRef = useRef<HTMLElement | null>(null);
  const lastResetKeyRef = useRef(resetKey);

  useLayoutEffect(() => {
    if (lastResetKeyRef.current !== resetKey) {
      lastResetKeyRef.current = resetKey;
      prevTargetRef.current = null;
    }

    const container = containerRef.current;
    if (!container) {
      prevTargetRef.current = null;
      setRect(HIDDEN);
      return;
    }

    const measure = () => {
      container.querySelectorAll<HTMLElement>("[data-indicator-target]").forEach((el) => {
        delete el.dataset.indicatorTarget;
      });
      const target = container.querySelector<HTMLElement>(selector);
      if (!target) {
        prevTargetRef.current = null;
        setRect((prev) => (prev.visible ? HIDDEN : prev));
        return;
      }
      const cRect = container.getBoundingClientRect();
      const tRect = target.getBoundingClientRect();
      if (tRect.width <= 0 || tRect.height <= 0) {
        prevTargetRef.current = null;
        setRect((prev) => (prev.visible ? HIDDEN : prev));
        return;
      }
      target.dataset.indicatorTarget = "true";
      // Only animate when switching between different targets; layout shifts (like collapsing Recent) track 1:1.
      const animate = prevTargetRef.current !== null && prevTargetRef.current !== target;
      prevTargetRef.current = target;
      const next: IndicatorRect = {
        x: Math.round((tRect.left - cRect.left + container.scrollLeft) * 100) / 100,
        y: Math.round((tRect.top - cRect.top + container.scrollTop) * 100) / 100,
        w: Math.round(tRect.width * 100) / 100,
        h: Math.round(tRect.height * 100) / 100,
        visible: true,
        animate,
      };
      setRect((prev) =>
        prev.visible === next.visible &&
        prev.animate === next.animate &&
        prev.x === next.x &&
        prev.y === next.y &&
        prev.w === next.w &&
        prev.h === next.h
          ? prev
          : next
      );
    };

    let raf = 0;
    const scheduleMeasure = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        measure();
      });
    };

    measure();

    const cleanups: (() => void)[] = [];
    if (typeof ResizeObserver !== "undefined") {
      const resizeObserver = new ResizeObserver(scheduleMeasure);
      const observeSections = () => {
        resizeObserver.disconnect();
        resizeObserver.observe(container);
        for (const child of Array.from(container.children)) {
          if (child instanceof HTMLElement && !child.classList.contains("sidebar-nav-indicator")) {
            resizeObserver.observe(child);
          }
        }
        const target = container.querySelector<HTMLElement>(selector);
        if (target) resizeObserver.observe(target);
      };
      observeSections();
      cleanups.push(() => resizeObserver.disconnect());

      if (typeof MutationObserver !== "undefined") {
        const isIndicatorNode = (node: Node | null) =>
          node instanceof Element &&
          (node.classList.contains("sidebar-nav-indicator") || node.closest(".sidebar-nav-indicator") !== null);
        const mutationObserver = new MutationObserver((records) => {
          let relevant = false;
          let hasChildList = false;
          for (const rec of records) {
            if (isIndicatorNode(rec.target)) continue;
            relevant = true;
            if (rec.type === "childList") hasChildList = true;
          }
          if (!relevant) return;
          if (hasChildList) observeSections();
          scheduleMeasure();
        });
        mutationObserver.observe(container, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["class", "style", "aria-expanded", "aria-current", "hidden"],
        });
        cleanups.push(() => mutationObserver.disconnect());
      }
    }
    const onTransitionEnd = (e: TransitionEvent) => {
      if (e.target instanceof HTMLElement && !e.target.classList.contains("sidebar-nav-indicator")) {
        scheduleMeasure();
      }
    };
    container.addEventListener("transitionend", onTransitionEnd);
    cleanups.push(() => container.removeEventListener("transitionend", onTransitionEnd));

    return () => {
      if (raf) cancelAnimationFrame(raf);
      cleanups.forEach((fn) => fn());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, selector, resetKey, ...deps]);

  return {
    visible: rect.visible,
    animate: rect.animate,
    style: {
      transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
      width: `${rect.w}px`,
      height: `${rect.h}px`,
      opacity: rect.visible ? 1 : 0,
    },
  };
}
