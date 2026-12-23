import "./calendar.css";

/** Lightweight, layout-matched loading placeholder for calendar blocks (6 DOM nodes, opacity-only pulse). */
export function CalendarSkeleton({ height = 560 }: { height?: number }) {
  return (
    <div
      className="calendar-block calendar-skeleton"
      role="status"
      aria-label="Loading calendar"
    >
      <div className="cal-skel-head" aria-hidden="true">
        <span className="cal-skel-bar cal-skel-title" />
        <span className="cal-skel-spacer" />
        <span className="cal-skel-bar cal-skel-btn" />
        <span className="cal-skel-bar cal-skel-cta" />
      </div>
      <div className="cal-skel-bar cal-skel-search" aria-hidden="true" />
      <div
        className="cal-skel-grid"
        style={{ height: Math.max(280, Math.min(height, 720)) }}
        aria-hidden="true"
      />
    </div>
  );
}
