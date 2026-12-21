import { useMemo, useState } from "react";
import { Icon } from "../../../components/Icon";
import type { CanvasItem, CanvasReviewBundle, CanvasReviewStatus, CanvasThreadItem } from "../../../types";

type RailFilter = "all" | "questions" | "pins" | "open" | "resolved";

const STATUS_LABEL: Record<CanvasReviewStatus, string> = {
  none: "No review requested",
  requested: "Needs review",
  approved: "Approved",
  changes_requested: "Changes requested",
  rejected: "Rejected",
  blocked: "Blocked",
};

export function CanvasReviewRail({
  bundle,
  items,
  readOnly,
  onClose,
  onFocusItem,
  onAddNote,
  onResolveThread,
  onDecide,
}: {
  bundle: CanvasReviewBundle;
  items: readonly CanvasItem[];
  readOnly: boolean;
  onClose: () => void;
  onFocusItem: (itemId: string) => void;
  onAddNote: (body: string, itemId?: string | null) => Promise<void>;
  onResolveThread: (threadId: string, status: "open" | "resolved") => Promise<void>;
  onDecide: (status: CanvasReviewStatus, note: string) => Promise<void>;
}) {
  const [filter, setFilter] = useState<RailFilter>("all");
  const [note, setNote] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [busy, setBusy] = useState(false);

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const st = bundle.boardState;
  const status = st?.status ?? "none";
  const agentWaiting = !!st?.waitingUntil && st.waitingUntil > new Date().toISOString();

  const filtered = useMemo(
    () =>
      bundle.threads.filter((t) => {
        if (filter === "questions") return t.kind === "question";
        if (filter === "pins") return t.anchorX !== null && t.anchorY !== null;
        if (filter === "open") return t.status === "open";
        if (filter === "resolved") return t.status !== "open";
        return true;
      }),
    [bundle.threads, filter],
  );

  const nextUnresolved = useMemo(
    () => bundle.threads.find((t) => t.status === "open" && t.itemId && itemMap.has(t.itemId)) ?? null,
    [bundle.threads, itemMap],
  );

  const sendNote = async () => {
    if (!note.trim() || busy || readOnly) return;
    setBusy(true);
    try {
      await onAddNote(note.trim(), null);
      setNote("");
    } finally {
      setBusy(false);
    }
  };

  const decide = async (nextStatus: CanvasReviewStatus) => {
    if (busy || readOnly) return;
    setBusy(true);
    try {
      await onDecide(nextStatus, decisionNote.trim());
      setDecisionNote("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside
      className="cv-rail"
      aria-label="Canvas review and feedback"
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <div className="cv-rail-head">
        <div>
          <h3 className="cv-rail-title">Canvas review</h3>
          <span className={`cv-rail-status tone-${status}`}>{STATUS_LABEL[status]}</span>
        </div>
        <button type="button" className="icon-btn" aria-label="Close review panel" onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      </div>

      {agentWaiting && (
        <div className="cv-rail-waiting" role="status">
          <span className="cv-pulse" aria-hidden="true" />
          Agent is waiting for your feedback
        </div>
      )}

      {st?.summary && <p className="cv-rail-summary">{st.summary}</p>}

      <div className="cv-rail-filters" role="tablist" aria-label="Filter feedback">
        {(["all", "questions", "pins", "open", "resolved"] as RailFilter[]).map((f) => (
          <button
            key={f}
            type="button"
            role="tab"
            aria-selected={filter === f}
            className={`cv-rail-tab${filter === f ? " on" : ""}`}
            onClick={() => setFilter(f)}
          >
            {f === "all" ? "All" : f === "questions" ? "Questions" : f === "pins" ? "Pins" : f === "open" ? "Open" : "Resolved"}
          </button>
        ))}
        {nextUnresolved?.itemId && (
          <button
            type="button"
            className="icon-btn cv-rail-next"
            title="Jump to next open item"
            aria-label="Jump to next open item"
            onClick={() => onFocusItem(nextUnresolved.itemId!)}
          >
            <Icon name="arrowDown" size={13} />
          </button>
        )}
      </div>

      <div className="cv-rail-list">
        {filtered.length === 0 && <p className="cv-rail-empty">No feedback items match this filter.</p>}
        {filtered.map((t: CanvasThreadItem) => {
          const target = t.itemId ? itemMap.get(t.itemId) : undefined;
          return (
            <div key={t.id} className={`cv-thread-card${t.status !== "open" ? " resolved" : ""}`}>
              <div className="cv-thread-meta">
                <span className="cv-thread-author">{t.authorName || t.authorKind}</span>
                <span className="cv-thread-kind">{t.anchorX !== null ? "Pin" : t.kind}</span>
                <div className="cv-thread-actions">
                  {target && (
                    <button
                      type="button"
                      className="icon-btn cv-thread-btn"
                      title="Jump to item"
                      aria-label="Jump to item"
                      onClick={() => onFocusItem(target.id)}
                    >
                      <Icon name="focus" size={13} />
                    </button>
                  )}
                  {!readOnly && (
                    <button
                      type="button"
                      className={`icon-btn cv-thread-btn${t.status === "open" ? " is-resolve" : ""}`}
                      title={t.status === "open" ? "Resolve" : "Reopen"}
                      aria-label={t.status === "open" ? "Resolve" : "Reopen"}
                      onClick={() => void onResolveThread(t.id, t.status === "open" ? "resolved" : "open")}
                    >
                      <Icon name={t.status === "open" ? "check" : "undo"} size={14} />
                    </button>
                  )}
                </div>
              </div>
              <p className="cv-thread-body">{t.body}</p>
              {t.answer && <p className="cv-thread-answer">Answer: {t.answer}</p>}
            </div>
          );
        })}
      </div>

      {!readOnly && (
        <div className="cv-rail-foot">
          <div className="cv-rail-compose">
            <input
              type="text"
              value={note}
              placeholder="Add board feedback…"
              aria-label="Add board feedback"
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") void sendNote();
              }}
            />
            <button
              type="button"
              className="btn cv-rail-send"
              disabled={busy || !note.trim()}
              title="Post feedback"
              aria-label="Post feedback"
              onClick={() => void sendNote()}
            >
              <Icon name="arrowRight" size={14} />
            </button>
          </div>
          <div className="cv-rail-decide">
            <input
              type="text"
              value={decisionNote}
              placeholder="Decision note (optional)…"
              aria-label="Decision note"
              onChange={(e) => setDecisionNote(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
            />
            <div className="cv-rail-btns">
              {agentWaiting && (
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy}
                  onClick={() => void decide(status === "approved" ? "approved" : "changes_requested")}
                >
                  Submit &amp; notify agent
                </button>
              )}
              <button type="button" className={agentWaiting ? "btn" : "btn primary"} disabled={busy} onClick={() => void decide("approved")}>
                Approve
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => void decide("changes_requested")}>
                Request changes
              </button>
              <button type="button" className="btn danger" disabled={busy} onClick={() => void decide("rejected")}>
                Reject
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
