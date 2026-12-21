import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import { copyText } from "../../components/editingMenu";
import { READ_ONLY } from "../../lib/access";
import { toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import { useAgentSessions } from "./sessionStore";
import type { SessionGrantAccess, SessionGrantTargetKind } from "./types";
import "./agents.css";

export { copyAgentSessionLink } from "./shareLink";

const ACCESS_OPTIONS: readonly { value: SessionGrantAccess; short: string; label: string; hint: string }[] = [
  { value: "collaborate_direct", short: "Direct", label: "Collaborate (direct edits)", hint: "Edits apply directly and can be reverted." },
  { value: "collaborate_propose", short: "Propose", label: "Propose edits", hint: "Changes wait in Review for your approval." },
  { value: "read_only", short: "Read-only", label: "Read-only", hint: "Inspect content without editing." },
];

const EXPIRY_OPTIONS: readonly { value: number; label: string; hint: string }[] = [
  { value: 1800, label: "30m", hint: "Closes after 30 minutes of inactivity." },
  { value: 7200, label: "2h", hint: "Closes after 2 hours of inactivity." },
  { value: 14400, label: "4h", hint: "Closes after 4 hours of inactivity." },
  { value: 0, label: "Never", hint: "Stays open until you revoke it or close the app." },
];

/** Compact pill showing an active or ready per-session agent share grant for the current target. */
export function ActiveSessionPill({ targetId }: { targetId: string }) {
  const active = useAgentSessions(
    (s) => s.grants.find((g) => g.targetId === targetId && g.claimed)
      ?? s.grants.find((g) => g.targetId === targetId),
  );
  const revoke = useAgentSessions((s) => s.revoke);
  const [busy, setBusy] = useState(false);

  if (!active) return null;

  const text = active.claimed
    ? `Shared with ${active.agentName || "agent"} (this session)`
    : "Session link ready";

  return (
    <span className={`agx-session-pill${active.claimed ? " live" : ""}`} role="status">
      <span className="agx-session-dot" aria-hidden="true" />
      <span className="agx-session-label">{text}</span>
      {!READ_ONLY && (
        <button
          type="button"
          className="agx-session-revoke"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void revoke(active.id).finally(() => setBusy(false));
          }}
        >
          Revoke
        </button>
      )}
    </span>
  );
}

/** Compact trigger button + popover for minting a per-session agent link for a board, view, or page. */
export function ShareWithAgentPopover({
  targetKind,
  targetId,
  compact = false,
}: {
  targetKind: SessionGrantTargetKind;
  targetId: string;
  compact?: boolean;
}) {
  const activeGrant = useAgentSessions(
    (s) => s.grants.find((g) => g.targetId === targetId && g.claimed)
      ?? s.grants.find((g) => g.targetId === targetId),
  );
  const [open, setOpen] = useState(false);
  const [access, setAccess] = useState<SessionGrantAccess>("collaborate_direct");
  const [includeEmbeddedPages, setIncludeEmbeddedPages] = useState(false);
  const [idleSecs, setIdleSecs] = useState(7200);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const copiedTimerRef = useRef<number | undefined>(undefined);
  const expiryId = useId();
  const groupName = useId();

  useEffect(() => () => {
    window.clearTimeout(copiedTimerRef.current);
  }, []);

  const close = useCallback((restoreFocus = false) => {
    setOpen(false);
    setError(null);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: Event) => {
      const target = e.target as Node | null;
      if (target && !rootRef.current?.contains(target)) close(false);
    };
    const onWindowBlur = () => {
      // Native <select> popups can briefly shift focus; only close if focus isn't on a select inside the popover.
      if (document.activeElement?.tagName === "SELECT" && rootRef.current?.contains(document.activeElement)) return;
      close(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close(true);
      }
    };
    const onResize = () => close(false);
    window.addEventListener("mousedown", onOutside, true);
    window.addEventListener("wheel", onOutside, true);
    window.addEventListener("scroll", onOutside, true);
    window.addEventListener("focusin", onOutside, true);
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onOutside, true);
      window.removeEventListener("wheel", onOutside, true);
      window.removeEventListener("scroll", onOutside, true);
      window.removeEventListener("focusin", onOutside, true);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, close]);

  if (READ_ONLY) return null;

  const mint = async () => {
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const result = await useAgentSessions.getState().create({
        targetKind,
        targetId,
        includeEmbeddedPages: targetKind === "board" ? includeEmbeddedPages : false,
        access,
        ...(idleSecs === 0 ? { ttlSecs: 0, idleSecs: 0 } : { idleSecs }),
      });
      await copyText(result.link);
      setCopied(true);
      useWorkspace.getState().notify("Agent session link copied.");
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => setCopied(false), 2200);
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const triggerTitle = activeGrant
    ? activeGrant.claimed
      ? `Shared with ${activeGrant.agentName || "agent"} (this session)`
      : "Session link ready"
    : "Share with agent (this session)";

  return (
    <div ref={rootRef} className="agx-share">
      <button
        ref={triggerRef}
        type="button"
        className={`agx-share-trigger${open ? " on" : ""}${compact ? " compact" : ""}${activeGrant ? (activeGrant.claimed ? " shared live" : " shared ready") : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={triggerTitle}
        onClick={() => {
          setError(null);
          setOpen((v) => !v);
        }}
      >
        <Icon name="agent" size={14} />
        {!compact && <span>Share</span>}
        {activeGrant && <span className="agx-session-dot" aria-hidden="true" />}
      </button>

      {open && (
        <div
          className="agx-share-popover"
          role="dialog"
          data-popover=""
          aria-label="Share with agent"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="agx-share-head">
            <span className="agx-share-title">Share with agent</span>
            <button type="button" className="icon-btn" aria-label="Close share menu" onClick={() => close(true)}>
              <Icon name="close" size={14} />
            </button>
          </div>

          <ActiveSessionPill targetId={targetId} />

          <div className="agx-share-section">
            <span className="agx-share-kicker" id={`${groupName}-label`}>Access for this session</span>
            <div
              className="agx-share-seg"
              role="radiogroup"
              aria-labelledby={`${groupName}-label`}
              style={{ "--seg-idx": Math.max(0, ACCESS_OPTIONS.findIndex((o) => o.value === access)) } as React.CSSProperties}
            >
              <span className="agx-share-seg-thumb" aria-hidden="true" />
              {ACCESS_OPTIONS.map((opt) => {
                const active = access === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={opt.label}
                    className={`agx-share-seg-btn${active ? " on" : ""}`}
                    onClick={() => setAccess(opt.value)}
                  >
                    {opt.short}
                  </button>
                );
              })}
            </div>
            <p key={access} className="agx-share-hint">
              {ACCESS_OPTIONS.find((o) => o.value === access)?.hint}
            </p>
          </div>

          <div className="agx-share-meta">
            {targetKind === "board" && (
              <label
                className="agx-share-check"
                title="Also grants the same session access to pages placed on this board so the agent can read or edit their contents."
              >
                <input
                  type="checkbox"
                  checked={includeEmbeddedPages}
                  onChange={(e) => setIncludeEmbeddedPages(e.target.checked)}
                />
                <span>Include embedded pages</span>
              </label>
            )}

            <div className="agx-share-section">
              <span className="agx-share-kicker" id={expiryId}>Expires after</span>
              <div
                className="agx-share-seg"
                role="radiogroup"
                aria-labelledby={expiryId}
                style={{
                  "--seg-cols": EXPIRY_OPTIONS.length,
                  "--seg-idx": Math.max(0, EXPIRY_OPTIONS.findIndex((o) => o.value === idleSecs)),
                } as React.CSSProperties}
              >
                <span className="agx-share-seg-thumb" aria-hidden="true" />
                {EXPIRY_OPTIONS.map((opt) => {
                  const active = idleSecs === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`agx-share-seg-btn${active ? " on" : ""}`}
                      onClick={() => setIdleSecs(opt.value)}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <p key={idleSecs} className="agx-share-hint">
                {EXPIRY_OPTIONS.find((o) => o.value === idleSecs)?.hint}
              </p>
            </div>
          </div>

          {error && <p className="field-error" role="alert">{error}</p>}

          <button type="button" className="btn primary agx-share-copy" disabled={busy} onClick={() => void mint()}>
            <Icon name={copied ? "check" : "link"} size={14} />
            <span>{busy ? "Creating…" : copied ? "Link copied" : "Copy session link"}</span>
          </button>
        </div>
      )}
    </div>
  );
}
