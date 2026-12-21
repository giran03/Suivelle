import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../../../components/Icon";
import { READ_ONLY } from "../../../lib/access";
import { attachmentUrl, thumbUrl } from "../../../lib/attachments";
import { ipc, toAppError } from "../../../lib/ipc";
import { useLiveData } from "../../../lib/liveData";
import { useWorkspace } from "../../../stores/workspace";
import type { Block, CardReviewBundle, CardReviewStatus, CardThreadItem, CardThreadKind, RecordRow } from "../../../types";
import type { InkDocument } from "../../ink/inkEngine";
import type { InkSaveResult } from "../../ink/InkStudio";
import { RecordProperties } from "../RecordProperties";
import type { MediaAsset } from "./MediaLightbox";
import { REVIEW_STATUS_LABEL } from "./useBoard";
import "./review-drawer.css";

const MediaLightbox = lazy(() => import("./MediaLightbox").then((m) => ({ default: m.MediaLightbox })));
const InkStudio = lazy(() => import("../../ink/InkStudio").then((m) => ({ default: m.InkStudio })));

type ThreadFilter = "all" | "questions" | "notes" | "decisions";

interface DrawerAsset extends MediaAsset {
  isSketch?: boolean;
  strokesHash?: string | null;
}

function parseAssets(blocks: Block[]): DrawerAsset[] {
  const out: DrawerAsset[] = [];
  for (const b of blocks) {
    if (!["image", "audio", "video", "pdf", "file", "sketch"].includes(b.type)) continue;
    try {
      const parsed = JSON.parse(b.dataJson) as {
        title?: string;
        strokesHash?: string;
        previewHash?: string;
        attachment?: { id?: string; hash?: string; name?: string; mime?: string };
      };
      const hash = parsed.attachment?.hash ?? parsed.previewHash;
      if (!hash) continue;
      out.push({
        blockId: b.id,
        kind: b.type === "sketch" ? "image" : (b.type as MediaAsset["kind"]),
        attachmentId: parsed.attachment?.id ?? null,
        hash,
        name: parsed.title || parsed.attachment?.name || b.type,
        mime: parsed.attachment?.mime,
        isSketch: b.type === "sketch",
        strokesHash: parsed.strokesHash ?? null,
      });
    } catch {
      // Ignore malformed block JSON
    }
  }
  return out;
}

export function CardReviewDrawer({
  row,
  onClose,
  onChanged,
  onAttachFiles,
}: {
  row: RecordRow;
  onClose: () => void;
  onChanged: (recordId: string) => void;
  onAttachFiles: (row: RecordRow, files: File[]) => Promise<void>;
}) {
  const liveVersion = useLiveData();
  const openPage = useWorkspace((s) => s.openPage);
  const setError = useWorkspace((s) => s.setError);
  const notify = useWorkspace((s) => s.notify);

  const [bundle, setBundle] = useState<CardReviewBundle | null>(null);
  const [assets, setAssets] = useState<DrawerAsset[]>([]);
  const [filter, setFilter] = useState<ThreadFilter>("all");
  const [composerKind, setComposerKind] = useState<CardThreadKind>("note");
  const [composerBody, setComposerBody] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [memoryMenuId, setMemoryMenuId] = useState<string | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [inkTarget, setInkTarget] = useState<{
    doc?: InkDocument | null;
    backdropHash?: string | null;
    title?: string;
  } | null>(null);
  const [title, setTitle] = useState(row.title);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    drawerRef.current?.focus({ preventScroll: true });
    return () => {
      if (openerRef.current?.isConnected) openerRef.current.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    setTitle(row.title);
  }, [row.id, row.title]);

  const load = useCallback(async () => {
    try {
      const [b, blks] = await Promise.all([ipc.cardReviewGet(row.pageId), ipc.blockList(row.pageId)]);
      setBundle(b);
      setAssets(parseAssets(blks));
    } catch (e) {
      setError(toAppError(e).message);
    }
  }, [row.pageId, setError]);

  useEffect(() => {
    void load();
  }, [load, liveVersion]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && lightboxIndex === null && inkTarget === null) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, lightboxIndex, inkTarget]);

  const openQuestionsCount = useMemo(
    () => (bundle?.items ?? []).filter((i) => i.kind === "question" && i.status === "open").length,
    [bundle],
  );

  const filteredItems = useMemo(() => {
    const items = bundle?.items ?? [];
    if (filter === "questions") return items.filter((i) => i.kind === "question");
    if (filter === "notes") return items.filter((i) => i.kind === "note" || i.kind === "feedback" || i.kind === "asset");
    if (filter === "decisions") return items.filter((i) => i.kind === "decision");
    return items;
  }, [bundle, filter]);

  const saveTitle = async () => {
    const trimmed = title.trim();
    if (trimmed === row.title || READ_ONLY) return;
    try {
      await ipc.pageUpdate({ id: row.pageId, title: trimmed || "Untitled" });
      onChanged(row.id);
    } catch (e) {
      setError(toAppError(e).message);
    }
  };

  const sendItem = async () => {
    const body = composerBody.trim();
    if (!body || READ_ONLY) return;
    setBusy(true);
    try {
      await ipc.cardThreadAdd({ pageId: row.pageId, kind: composerKind, body });
      setComposerBody("");
      await load();
      onChanged(row.id);
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const resolveItem = async (item: CardThreadItem, status: "open" | "resolved", answer?: string) => {
    if (READ_ONLY) return;
    try {
      await ipc.cardThreadResolve({ itemId: item.id, status, answer: answer ?? null });
      await load();
      onChanged(row.id);
    } catch (e) {
      setError(toAppError(e).message);
    }
  };

  const decide = async (status: CardReviewStatus) => {
    if (READ_ONLY) return;
    setBusy(true);
    try {
      await ipc.cardReviewDecide({ pageId: row.pageId, status, note: decisionNote.trim() || null });
      setDecisionNote("");
      await load();
      onChanged(row.id);
      notify(`Card marked ${REVIEW_STATUS_LABEL[status].toLowerCase()}`);
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const promote = async (itemId: string, kind: "Feedback" | "Preference" | "Decision") => {
    setMemoryMenuId(null);
    try {
      await ipc.cardThreadPromoteMemory(row.pageId, itemId, kind);
      notify(`Saved to Memory (${kind})`);
    } catch (e) {
      setError(toAppError(e).message);
    }
  };

  const openAsset = async (asset: DrawerAsset, idx: number) => {
    if (asset.isSketch && asset.strokesHash) {
      try {
        const res = await fetch(attachmentUrl(asset.strokesHash));
        if (res.ok) {
          const doc = (await res.json()) as InkDocument;
          setInkTarget({ doc });
          return;
        }
      } catch {
        // Fallback to lightbox if stroke JSON cannot be loaded
      }
    }
    setLightboxIndex(idx);
  };

  const saveSketch = async (res: InkSaveResult) => {
    await ipc.blockCreate({
      pageId: row.pageId,
      type: "sketch",
      dataJson: JSON.stringify({
        version: 1,
        title: res.title,
        strokesHash: res.strokesHash,
        previewHash: res.previewHash,
        pageSize: res.pageSize,
        pageCount: res.pageCount,
        transcript: res.transcript,
        attachment: {
          id: res.previewAttachmentId,
          hash: res.previewHash,
          name: res.previewName,
          mime: "image/png",
          size: res.previewSize,
        },
      }),
    });
    if (res.postToThread) {
      await ipc.cardThreadAdd({
        pageId: row.pageId,
        kind: "asset",
        body: res.transcript ? `${res.title}\n${res.transcript}` : `Added sketch: ${res.title}`,
        attachmentHashes: [res.previewHash],
      });
    }
    await load();
    onChanged(row.id);
    notify(`Saved sketch “${res.title}”`);
  };

  const state = bundle?.state;

  return (
    <aside ref={drawerRef} tabIndex={-1} className="review-drawer" role="dialog" aria-label={`Review: ${row.title || "Untitled"}`}>
      <header className="drawer-head">
        <div className="drawer-head-top">
          <div className="drawer-badges">
            {state && state.status !== "none" && (
              <span className={`drawer-status status-${state.status}`}>{REVIEW_STATUS_LABEL[state.status]}</span>
            )}
            {state?.agentWaiting && (
              <span className="drawer-waiting">
                <span className="waiting-dot" aria-hidden="true" />
                Agent waiting
              </span>
            )}
          </div>
          <div className="drawer-head-actions">
            <button type="button" className="btn" onClick={() => void openPage(row.pageId)}>
              <Icon name="expand" size={14} />
              Open page
            </button>
            <button type="button" className="icon-btn" aria-label="Close review drawer" onClick={onClose}>
              <Icon name="close" size={16} />
            </button>
          </div>
        </div>
        <input
          className="drawer-title-input"
          aria-label="Card title"
          value={title}
          readOnly={READ_ONLY}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => void saveTitle()}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
      </header>

      <div className="drawer-scroll">
        {state?.summary && (
          <section className="drawer-summary" aria-label="Review request summary">
            <div className="drawer-summary-meta">
              <Icon name="agent" size={14} />
              <span>{state.requestedByAgentName || "Agent"} requested review</span>
            </div>
            <p>{state.summary}</p>
          </section>
        )}

        <details className="drawer-section" open>
          <summary className="drawer-section-title">Properties</summary>
          <div className="drawer-props-wrap">
            <RecordProperties pageId={row.pageId} />
          </div>
        </details>

        <section className="drawer-section" aria-label="Card assets">
          <div className="drawer-section-head">
            <h3 className="drawer-section-title">Assets ({assets.length})</h3>
            {!READ_ONLY && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  hidden
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = "";
                    if (files.length) {
                      void onAttachFiles(row, files).then(() => load());
                    }
                  }}
                />
                <div className="drawer-head-actions">
                  <button type="button" className="btn" onClick={() => setInkTarget({ title: `${row.title || "Card"} sketch` })}>
                    <Icon name="edit" size={14} />
                    New sketch
                  </button>
                  <button type="button" className="btn" onClick={() => fileInputRef.current?.click()}>
                    <Icon name="plus" size={14} />
                    Attach
                  </button>
                </div>
              </>
            )}
          </div>
          {assets.length > 0 ? (
            <div className="drawer-assets">
              {assets.map((a, idx) => (
                <button
                  key={a.blockId}
                  type="button"
                  className="asset-thumb"
                  title={a.name}
                  onClick={() => void openAsset(a, idx)}
                >
                  {a.kind === "image" ? (
                    <img src={thumbUrl(a.hash, 320)} alt={a.name} loading="lazy" />
                  ) : (
                    <span className="asset-icon-tile">
                      <Icon name="page" size={20} />
                      <span className="asset-tile-label">{a.name}</span>
                    </span>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <p className="drawer-empty">Drop files on this card or click Attach to share media with the agent.</p>
          )}
        </section>

        <section className="drawer-section" aria-label="Notes and questions">
          <div className="drawer-section-head">
            <h3 className="drawer-section-title">Notes &amp; Questions</h3>
            <div className="drawer-filters" role="tablist" aria-label="Filter thread">
              {(
                [
                  ["all", "All"],
                  ["questions", `Questions (${openQuestionsCount})`],
                  ["notes", "Notes"],
                  ["decisions", "Decisions"],
                ] as [ThreadFilter, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={filter === id}
                  className={`drawer-filter-btn${filter === id ? " on" : ""}`}
                  onClick={() => setFilter(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="drawer-thread">
            {filteredItems.length === 0 ? (
              <p className="drawer-empty">No thread items yet.</p>
            ) : (
              filteredItems.map((item) => (
                <article key={item.id} className={`thread-item kind-${item.kind} status-${item.status}`}>
                  <div className="thread-item-head">
                    <span className="thread-author">
                      <Icon name={item.authorKind === "agent" ? "agent" : "edit"} size={12} />
                      {item.authorName || (item.authorKind === "agent" ? "Agent" : "You")}
                    </span>
                    <span className="thread-kind">{item.kind}</span>
                    <span className="thread-spacer" />
                    {!READ_ONLY && (
                      <div className="thread-item-actions">
                        <button
                          type="button"
                          className="link"
                          onClick={() => void resolveItem(item, item.status === "open" ? "resolved" : "open")}
                        >
                          {item.status === "open" ? "Resolve" : "Reopen"}
                        </button>
                        <button
                          type="button"
                          className="link"
                          onClick={() => setMemoryMenuId(memoryMenuId === item.id ? null : item.id)}
                        >
                          Save to memory
                        </button>
                      </div>
                    )}
                  </div>

                  {memoryMenuId === item.id && (
                    <div className="memory-picker">
                      <span>Save as:</span>
                      {(["Feedback", "Preference", "Decision"] as const).map((k) => (
                        <button key={k} type="button" className="btn" onClick={() => void promote(item.id, k)}>
                          {k}
                        </button>
                      ))}
                    </div>
                  )}

                  <p className="thread-body">{item.body}</p>

                  {item.attachmentHashes.length > 0 && (
                    <div className="thread-hashes">
                      {item.attachmentHashes.map((h) => (
                        <img key={h} src={thumbUrl(h, 320)} alt="" className="thread-hash-thumb" />
                      ))}
                    </div>
                  )}

                  {item.kind === "question" && item.status === "open" && !READ_ONLY && (
                    <div className="question-reply">
                      {item.options && item.options.length > 0 && (
                        <div className="question-options">
                          {item.options.map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              className="btn"
                              onClick={() => void resolveItem(item, "resolved", opt)}
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="question-input-row">
                        <input
                          type="text"
                          placeholder="Write an answer…"
                          aria-label="Answer question"
                          value={answers[item.id] ?? ""}
                          onChange={(e) => setAnswers((a) => ({ ...a, [item.id]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && (answers[item.id] ?? "").trim()) {
                              void resolveItem(item, "resolved", answers[item.id]);
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="btn primary"
                          disabled={!(answers[item.id] ?? "").trim()}
                          onClick={() => void resolveItem(item, "resolved", answers[item.id])}
                        >
                          Answer
                        </button>
                      </div>
                    </div>
                  )}

                  {item.answer && (
                    <p className="thread-answer">
                      <strong>Answer:</strong> {item.answer}
                    </p>
                  )}
                </article>
              ))
            )}
          </div>

          {!READ_ONLY && (
            <div className="thread-composer">
              <div className="thread-composer-bar">
                <select
                  aria-label="Item type"
                  value={composerKind}
                  onChange={(e) => setComposerKind(e.target.value as CardThreadKind)}
                >
                  <option value="note">Note</option>
                  <option value="feedback">Feedback</option>
                  <option value="decision">Decision</option>
                </select>
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || !composerBody.trim()}
                  onClick={() => void sendItem()}
                >
                  Send
                </button>
              </div>
              <textarea
                rows={2}
                placeholder="Add a note or feedback for the agent… (Ctrl+Enter to send)"
                aria-label="Add note or feedback"
                value={composerBody}
                onChange={(e) => setComposerBody(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    void sendItem();
                  }
                }}
              />
            </div>
          )}
        </section>
      </div>

      {!READ_ONLY && (
        <footer className="drawer-footer">
          <input
            type="text"
            className="drawer-decision-note"
            placeholder="Optional review note for the agent…"
            aria-label="Review decision note"
            value={decisionNote}
            onChange={(e) => setDecisionNote(e.target.value)}
          />
          <div className="drawer-decision-btns">
            <button type="button" className="btn primary" disabled={busy} onClick={() => void decide("approved")}>
              <Icon name="check" size={14} />
              Approve
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void decide("changes_requested")}>
              Request changes
            </button>
            <button type="button" className="btn danger" disabled={busy} onClick={() => void decide("rejected")}>
              Reject
            </button>
          </div>
        </footer>
      )}

      {lightboxIndex !== null && (
        <Suspense fallback={null}>
          <MediaLightbox
            assets={assets}
            initialIndex={lightboxIndex}
            onClose={() => setLightboxIndex(null)}
            onAnnotate={(asset) => {
              setLightboxIndex(null);
              setInkTarget({ backdropHash: asset.hash, title: `${asset.name} markup` });
            }}
          />
        </Suspense>
      )}

      {inkTarget && useWorkspace.getState().workspace && (
        <Suspense fallback={null}>
          <InkStudio
            workspaceId={useWorkspace.getState().workspace!.id}
            initialDoc={inkTarget.doc}
            initialBackdropHash={inkTarget.backdropHash}
            initialTitle={inkTarget.title}
            onClose={() => setInkTarget(null)}
            onSave={saveSketch}
          />
        </Suspense>
      )}
    </aside>
  );
}
