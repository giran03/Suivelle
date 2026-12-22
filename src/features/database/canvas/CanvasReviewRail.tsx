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
  onUpdateThread,
  onDeleteThread,
  onDeleteThreads,
  onDecide,
}: {
  bundle: CanvasReviewBundle;
  items: readonly CanvasItem[];
  readOnly: boolean;
  onClose: () => void;
  onFocusItem: (itemId: string) => void;
  onAddNote: (body: string, itemId?: string | null) => Promise<void>;
  onResolveThread: (threadId: string, status: "open" | "resolved") => Promise<void>;
  onUpdateThread: (threadId: string, body: string) => Promise<void>;
  onDeleteThread: (threadId: string) => Promise<void>;
  onDeleteThreads?: (threadIds: string[]) => Promise<void>;
  onDecide: (status: CanvasReviewStatus, note: string) => Promise<void>;
}) {
  const [filter, setFilter] = useState<RailFilter>("all");
  const [note, setNote] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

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

  const resolvedThreads = useMemo(
    () => bundle.threads.filter((t) => t.status !== "open"),
    [bundle.threads],
  );

  const saveEdit = async (threadId: string) => {
    const clean = editDraft.trim();
    if (!clean || busy || readOnly) return;
    setBusy(true);
    try {
      await onUpdateThread(threadId, clean);
      setEditingId(null);
      setEditDraft("");
    } finally {
      setBusy(false);
    }
  };

  const removeThread = async (threadId: string) => {
    if (busy || readOnly) return;
    setBusy(true);
    try {
      await onDeleteThread(threadId);
      setConfirmDeleteId(null);
      if (editingId === threadId) {
        setEditingId(null);
        setEditDraft("");
      }
    } finally {
      setBusy(false);
    }
  };

  const clearResolved = async () => {
    if (busy || readOnly || resolvedThreads.length === 0) return;
    setBusy(true);
    try {
      const ids = resolvedThreads.map((t) => t.id);
      if (onDeleteThreads) {
        await onDeleteThreads(ids);
      } else {
        for (const id of ids) await onDeleteThread(id);
      }
    } finally {
      setBusy(false);
    }
  };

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
        <div className="cv-rail-head-actions">
          {!readOnly && resolvedThreads.length > 0 && (
            <button
              type="button"
              className="cv-outline-clean"
              disabled={busy}
              title={`Delete ${resolvedThreads.length} resolved ${resolvedThreads.length === 1 ? "entry" : "entries"}`}
              onClick={() => void clearResolved()}
            >
              Clear resolved ({resolvedThreads.length})
            </button>
          )}
          <button type="button" className="icon-btn" aria-label="Close review panel" onClick={onClose}>
            <Icon name="close" size={14} />
          </button>
        </div>
      </div>

      {agentWaiting && (
        <div className="cv-rail-waiting" role="status">
          <span className="cv-pulse" aria-hidden="true" />
          Agent is waiting for your feedback
        </div>
      )}

      {st?.summary && <p className="cv-rail-summary">{st.summary}</p>}

      <div className="cv-rail-filters" role="tablist" aria-label="Filter feedback">
        <div className="cv-rail-tab-row">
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
        </div>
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
          const isEditing = editingId === t.id;
          const isConfirmingDelete = confirmDeleteId === t.id;
          return (
            <div key={t.id} className={`cv-thread-card${t.status !== "open" ? " resolved" : ""}`}>
              <div className="cv-thread-meta">
                <span className="cv-thread-author">{t.authorName || t.authorKind}</span>
                <span className="cv-thread-kind">{t.anchorX !== null ? "Pin" : t.kind}</span>
                {t.status !== "open" && <span className="cv-thread-state">Resolved</span>}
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
                    <>
                      <button
                        type="button"
                        className="icon-btn cv-thread-btn"
                        title="Edit comment"
                        aria-label="Edit comment"
                        disabled={busy}
                        onClick={() => {
                          setConfirmDeleteId(null);
                          setEditingId(t.id);
                          setEditDraft(t.body);
                        }}
                      >
                        <Icon name="edit" size={13} />
                      </button>
                      <button
                        type="button"
                        className={`icon-btn cv-thread-btn${t.status === "open" ? " is-resolve" : ""}`}
                        title={t.status === "open" ? "Resolve" : "Reopen"}
                        aria-label={t.status === "open" ? "Resolve" : "Reopen"}
                        disabled={busy}
                        onClick={() => void onResolveThread(t.id, t.status === "open" ? "resolved" : "open")}
                      >
                        <Icon name={t.status === "open" ? "check" : "undo"} size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn cv-thread-btn is-delete"
                        title="Delete entry"
                        aria-label="Delete entry"
                        disabled={busy}
                        onClick={() => setConfirmDeleteId(isConfirmingDelete ? null : t.id)}
                      >
                        <Icon name="trash" size={13} />
                      </button>
                    </>
                  )}
                </div>
              </div>
              {isEditing ? (
                <div className="cv-thread-edit">
                  <textarea
                    className="cv-thread-edit-input"
                    rows={2}
                    value={editDraft}
                    aria-label="Edit comment text"
                    autoFocus
                    onChange={(e) => setEditDraft(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Escape") {
                        setEditingId(null);
                        setEditDraft("");
                      } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey || !e.shiftKey)) {
                        e.preventDefault();
                        void saveEdit(t.id);
                      }
                    }}
                  />
                  <div className="cv-thread-edit-actions">
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => {
                        setEditingId(null);
                        setEditDraft("");
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn primary"
                      disabled={busy || !editDraft.trim()}
                      onClick={() => void saveEdit(t.id)}
                    >
                      Save
                    </button>
                  </div>
                </div>
              ) : (
                <p className="cv-thread-body">{t.body}</p>
              )}
              {isConfirmingDelete && (
                <div className="cv-thread-confirm" role="alert">
                  <span>Delete this entry?</span>
                  <div className="cv-thread-confirm-btns">
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn danger"
                      disabled={busy}
                      onClick={() => void removeThread(t.id)}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              )}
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
