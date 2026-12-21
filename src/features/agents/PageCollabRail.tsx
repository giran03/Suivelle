import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import { READ_ONLY } from "../../lib/access";
import { ipc, toAppError } from "../../lib/ipc";
import type { CardReviewBundle, CardThreadItem } from "../../types";
import { useAgentSessions } from "./sessionStore";
import { useAgents } from "./store";
import "./agents.css";

/** Lightweight collapsible collaboration strip/panel for regular pages with active agent threads. */
export function PageCollabRail({ pageId }: { pageId: string }) {
  const epoch = useAgents((s) => s.epoch);
  const hasGrant = useAgentSessions((s) => s.grants.some((g) => g.targetId === pageId));
  const [bundle, setBundle] = useState<CardReviewBundle | null>(null);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const aliveRef = useRef(true);

  const load = useCallback(async () => {
    try {
      const next = await ipc.cardReviewGet(pageId);
      if (aliveRef.current) setBundle(next);
    } catch {
      // Quietly omit when review storage is unavailable for this page.
    }
  }, [pageId]);

  useEffect(() => {
    aliveRef.current = true;
    void load();
    return () => {
      aliveRef.current = false;
    };
  }, [load, epoch]);

  const items = bundle?.items ?? [];
  const openCount = items.filter((i) => i.status === "open").length;
  const agentWaiting = Boolean(bundle?.state.agentWaiting);

  useEffect(() => {
    if (agentWaiting) setOpen(true);
  }, [agentWaiting]);

  if (!bundle || (items.length === 0 && !agentWaiting && !hasGrant && bundle.state.status === "none")) {
    return null;
  }

  const sendNote = async () => {
    if (!note.trim() || busy || READ_ONLY) return;
    setBusy(true);
    setError(null);
    try {
      await ipc.cardThreadAdd({ pageId, kind: "feedback", body: note.trim() });
      setNote("");
      await load();
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const answerItem = async (item: CardThreadItem, value?: string) => {
    const text = (value ?? answers[item.id] ?? "").trim();
    if (!text || busy || READ_ONLY) return;
    setBusy(true);
    setError(null);
    try {
      await ipc.cardThreadResolve({ itemId: item.id, status: "resolved", answer: text });
      setAnswers((prev) => ({ ...prev, [item.id]: "" }));
      await load();
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleResolve = async (item: CardThreadItem) => {
    if (busy || READ_ONLY) return;
    setBusy(true);
    setError(null);
    try {
      await ipc.cardThreadResolve({
        itemId: item.id,
        status: item.status === "open" ? "resolved" : "open",
        answer: item.answer,
      });
      await load();
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const decideReview = async (status: "approved" | "changes_requested") => {
    if (busy || READ_ONLY) return;
    setBusy(true);
    setError(null);
    try {
      await ipc.cardReviewDecide({ pageId, status, note: note.trim() || null });
      if (note.trim()) setNote("");
      await load();
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`agx-page-collab${open ? " open" : ""}${agentWaiting ? " waiting" : ""}`} aria-label="Agent collaboration">
      <div className="agx-page-collab-bar">
        <button type="button" className="agx-page-collab-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <Icon name="comment" size={14} />
          <span>{agentWaiting ? "Agent waiting for input" : "Agent notes"}</span>
          {openCount > 0 && <span className="agx-badge">{openCount}</span>}
          <Icon name={open ? "chevronDown" : "chevron"} size={12} />
        </button>
        {agentWaiting && !READ_ONLY && (
          <div className="agx-page-collab-actions">
            <button type="button" className="btn agx-page-collab-submit" disabled={busy} onClick={() => void decideReview("changes_requested")}>
              Request changes
            </button>
            <button type="button" className="btn primary agx-page-collab-submit" disabled={busy} onClick={() => void decideReview("approved")}>
              Approve
            </button>
          </div>
        )}
      </div>

      {open && (
        <div className="agx-page-collab-body">
          {bundle.state.summary && <p className="agx-meta">{bundle.state.summary}</p>}
          {items.length === 0 ? (
            <p className="picker-muted">No agent questions or notes on this page yet.</p>
          ) : (
            <ul className="agx-page-collab-list">
              {items.map((item) => (
                <li key={item.id} className={`agx-page-thread${item.status !== "open" ? " resolved" : ""}`}>
                  <div className="agx-page-thread-meta">
                    <strong>{item.authorName || item.authorKind}</strong>
                    <span>{item.kind}</span>
                    {!READ_ONLY && (
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ marginLeft: "auto", width: 24, height: 24 }}
                        title={item.status === "open" ? "Resolve" : "Reopen"}
                        aria-label={item.status === "open" ? "Resolve" : "Reopen"}
                        onClick={() => void toggleResolve(item)}
                      >
                        <Icon name={item.status === "open" ? "check" : "undo"} size={14} />
                      </button>
                    )}
                  </div>
                  <p>{item.body}</p>
                  {item.answer && <p className="agx-page-thread-answer">Answer: {item.answer}</p>}
                  {!READ_ONLY && item.status === "open" && item.kind === "question" && (
                    <div className="agx-page-thread-reply">
                      {item.options && item.options.length > 0 && (
                        <div className="agx-page-thread-options">
                          {item.options.map((opt) => (
                            <button key={opt} type="button" className="btn" disabled={busy} onClick={() => void answerItem(item, opt)}>
                              {opt}
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="agx-page-collab-compose">
                        <input
                          type="text"
                          value={answers[item.id] ?? ""}
                          placeholder="Reply to agent…"
                          aria-label={`Reply to ${item.body}`}
                          onChange={(e) => setAnswers((prev) => ({ ...prev, [item.id]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void answerItem(item);
                          }}
                        />
                        <button type="button" className="btn" disabled={busy || !(answers[item.id] ?? "").trim()} onClick={() => void answerItem(item)}>
                          Reply
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}

          {error && <p className="field-error" role="alert">{error}</p>}

          {!READ_ONLY && (
            <div className="agx-page-collab-compose">
              <input
                type="text"
                value={note}
                placeholder="Add a note for the agent…"
                aria-label="Add a note for the agent"
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void sendNote();
                }}
              />
              <button type="button" className="btn" disabled={busy || !note.trim()} onClick={() => void sendNote()}>
                Post
              </button>
              {!agentWaiting && (
                <>
                  <button type="button" className="btn" disabled={busy} onClick={() => void decideReview("changes_requested")}>
                    Request changes
                  </button>
                  <button type="button" className="btn primary" disabled={busy} onClick={() => void decideReview("approved")}>
                    Approve
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
