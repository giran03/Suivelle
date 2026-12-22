import { useEffect, useLayoutEffect, useRef } from "react";
import { usePresence } from "../lib/presence";
import { measureToastBottom, TOAST_BASE_BOTTOM, TOAST_OBSTACLE_SELECTOR } from "../lib/toastOffset";
import { useWorkspace } from "../stores/workspace";

/** One transient notice with an optional undo; conveys the result of a reversible action. */
export function Toast() {
  const live = useWorkspace((s) => s.toast);
  const { item: toast, leaving } = usePresence(live, 250);
  const dismiss = useWorkspace((s) => s.dismissToast);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!live) return;
    const t = window.setTimeout(dismiss, 7000);
    return () => window.clearTimeout(t);
  }, [live, dismiss]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!toast || !el) return;

    let raf = 0;
    let lastBottom = -1;
    const sync = () => {
      raf = 0;
      const next = measureToastBottom(el);
      if (next !== lastBottom) {
        lastBottom = next;
        el.style.setProperty("--toast-bottom", `${next}px`);
      }
    };
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(sync);
    };

    sync();
    window.addEventListener("resize", schedule);

    const host = (el.offsetParent as HTMLElement | null) ?? el.parentElement;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    if (host) ro?.observe(host);
    ro?.observe(el);

    const mo =
      typeof MutationObserver !== "undefined" && host
        ? new MutationObserver((records) => {
            const relevant = records.some((r) => {
              if (r.target === el || el.contains(r.target)) return false;
              if (r.type === "childList") return true;
              return (
                r.target instanceof Element &&
                (r.target.matches(TOAST_OBSTACLE_SELECTOR) || r.target.classList.contains("canvas-view"))
              );
            });
            if (relevant) schedule();
          })
        : null;
    if (host) {
      mo?.observe(host, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["style", "class"],
      });
    }

    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener("resize", schedule);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [toast]);

  if (!toast) return null;
  return (
    <div
      ref={ref}
      className={`toast${leaving ? " is-closing" : ""}`}
      role="status"
      style={{ ["--toast-bottom" as string]: `${TOAST_BASE_BOTTOM}px` }}
    >
      <span>{toast.message}</span>
      {toast.undo && (
        <button
          onClick={() => {
            const undo = toast.undo;
            dismiss();
            void undo?.();
          }}
        >
          {toast.action ?? "Undo"}
        </button>
      )}
    </div>
  );
}
