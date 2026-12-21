import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import { READ_ONLY } from "../../lib/access";
import { syncDialog } from "../../lib/dialog";
import { ipc, toAppError } from "../../lib/ipc";
import { MODE_LABELS, type AgentMode, type AgentsOverview } from "./types";
import { useAgentsWizard } from "./agentsWizardStore";
import "../onboarding/wizard.css";

const STEPS = [
  { id: "intro", label: "Overview" },
  { id: "access", label: "Access" },
  { id: "share", label: "Share" },
] as const;

const MODE_OPTIONS: readonly AgentMode[] = ["propose", "auto", "write"];

/** Host wrapper mounted in App.tsx so Settings can close before the wizard opens (avoiding modal-over-modal). */
export function AgentsStartupWizardHost() {
  const open = useAgentsWizard((s) => s.open);
  const [overview, setOverview] = useState<AgentsOverview | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void ipc
      .agentsOverview()
      .then((next) => { if (alive) setOverview(next); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [open]);

  if (!overview) return null;
  return (
    <AgentsStartupWizard
      overview={overview}
      onChanged={() => { void import("./store").then((m) => m.useAgents.getState().refresh()); }}
      onOpenAgentsTab={() => { void import("../settings/store").then((m) => m.useSettingsDialog.getState().show("agents")); }}
    />
  );
}

/** Separate first-run setup wizard for Settings > Agents. Re-runnable from Agents > General. */
export function AgentsStartupWizard({
  overview,
  onChanged,
  onOpenAgentsTab,
}: {
  overview: AgentsOverview;
  onChanged: () => void;
  onOpenAgentsTab: () => void;
}) {
  const open = useAgentsWizard((s) => s.open);
  const complete = useAgentsWizard((s) => s.complete);
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    syncDialog(d, open);
  }, [open]);

  useEffect(() => {
    if (open) {
      setStep(0);
      setError(null);
      setSaving(false);
    }
  }, [open]);

  const s = overview.settings;
  const modeIdx = Math.max(0, MODE_OPTIONS.indexOf(s.defaultMode));

  const save = async (next: typeof s) => {
    if (READ_ONLY) return;
    setSaving(true);
    setError(null);
    try {
      await ipc.agentsSaveSettings(next);
      onChanged();
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setSaving(false);
    }
  };

  const finish = (openAgents: boolean) => {
    complete();
    if (openAgents) onOpenAgentsTab();
  };

  return (
    <dialog
      ref={dialogRef}
      className="palette wiz-dialog"
      aria-labelledby="ag-wiz-title"
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        complete();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) complete();
      }}
    >
      <div className="wiz">
        <header className="wiz-head">
          <div className="wiz-steps" role="tablist" aria-label="Agent setup steps">
            {STEPS.map((st, i) => (
              <button
                key={st.id}
                type="button"
                role="tab"
                aria-selected={i === step}
                className={`wiz-step-dot${i === step ? " on" : ""}${i < step ? " done" : ""}`}
                onClick={() => setStep(i)}
              >
                <span className="wiz-dot" aria-hidden="true" />
                <span>{st.label}</span>
              </button>
            ))}
          </div>
          <button type="button" className="icon-btn" aria-label="Skip agent setup" onClick={complete}>
            <Icon name="close" size={14} />
          </button>
        </header>

        <div className="wiz-body" key={step}>
          {step === 0 && (
            <section className="wiz-panel">
              <h2 id="ag-wiz-title">Set up local AI agents</h2>
              <p className="wiz-lead">
                Connect Claude Code, Codex, Cursor, and other MCP tools to Suivelle as a shared local knowledge base.
              </p>
              <div className="wiz-pillars">
                <div className="wiz-pillar">
                  <Icon name="agent" size={16} />
                  <div>
                    <strong>Pull-only</strong>
                    <span>Suivelle never runs a model or starts an agent. Connected apps ask for what they need.</span>
                  </div>
                </div>
                <div className="wiz-pillar">
                  <Icon name="lock" size={16} />
                  <div>
                    <strong>Local-only</strong>
                    <span>Listens on 127.0.0.1 only when enabled, requiring a per-agent token.</span>
                  </div>
                </div>
                <div className="wiz-pillar">
                  <Icon name="restore" size={16} />
                  <div>
                    <strong>Reviewable &amp; revertable</strong>
                    <span>Every agent edit is recorded as a changeset you can inspect and undo in Activity.</span>
                  </div>
                </div>
              </div>
            </section>
          )}

          {step === 1 && (
            <section className="wiz-panel">
              <h2 id="ag-wiz-title">Enable local agent access</h2>
              <p className="wiz-lead">
                Turn on the local loopback server and choose how new agents apply changes by default.
              </p>

              <label className="wiz-check">
                <input
                  type="checkbox"
                  checked={s.apiEnabled}
                  disabled={READ_ONLY || saving}
                  onChange={(e) => void save({ ...s, apiEnabled: e.target.checked })}
                />
                <span>
                  <strong>Let local agents connect</strong>
                  <small>
                    {overview.port
                      ? `Listening locally on port ${overview.port}.`
                      : s.apiEnabled
                        ? "Starts with the next connection or restart."
                        : "Off by default. Enable to let connected MCP apps reach Suivelle."}
                  </small>
                </span>
              </label>

              <div className="wiz-control-group">
                <span className="wiz-kicker" id="ag-wiz-mode-lbl">Default mode for new agents</span>
                <div
                  className="wiz-seg"
                  role="radiogroup"
                  aria-labelledby="ag-wiz-mode-lbl"
                  style={{ "--seg-idx": modeIdx, "--seg-count": MODE_OPTIONS.length } as React.CSSProperties}
                >
                  <span className="wiz-seg-thumb" aria-hidden="true" />
                  {MODE_OPTIONS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      role="radio"
                      aria-checked={s.defaultMode === m}
                      disabled={READ_ONLY || saving}
                      className={`wiz-seg-btn${s.defaultMode === m ? " on" : ""}`}
                      onClick={() => void save({ ...s, defaultMode: m })}
                    >
                      <span>{MODE_LABELS[m].title}</span>
                    </button>
                  ))}
                </div>
                <p className="wiz-lead" style={{ fontSize: "0.78125rem" }}>
                  {MODE_LABELS[s.defaultMode].hint} Memories and task updates are always saved directly.
                </p>
              </div>

              {error && <p className="field-error" role="alert">{error}</p>}
            </section>
          )}

          {step === 2 && (
            <section className="wiz-panel">
              <h2 id="ag-wiz-title">Share per session &amp; collaborate</h2>
              <p className="wiz-lead">
                You stay in control of what an agent sees — even for a single chat session.
              </p>
              <div className="wiz-pillars">
                <div className="wiz-pillar">
                  <Icon name="link" size={16} />
                  <div>
                    <strong>Per-session links</strong>
                    <span>Click Share on any canvas or page to mint a single-use link scoped to that chat only.</span>
                  </div>
                </div>
                <div className="wiz-pillar">
                  <Icon name="canvas" size={16} />
                  <div>
                    <strong>Interactive canvases</strong>
                    <span>Agents can create boards with notes, visuals, and question cards to collaborate with you live.</span>
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>

        <footer className="wiz-foot">
          {step === 0 ? (
            <button type="button" className="btn" onClick={() => finish(false)}>
              Skip
            </button>
          ) : (
            <button type="button" className="btn" onClick={() => setStep((v) => Math.max(0, v - 1))}>
              Back
            </button>
          )}
          <div className="wiz-foot-right">
            {step < STEPS.length - 1 ? (
              <button type="button" className="btn primary" onClick={() => setStep((v) => v + 1)}>
                Next
              </button>
            ) : (
              <>
                <button type="button" className="btn" onClick={() => finish(false)}>
                  Done
                </button>
                <button type="button" className="btn primary" onClick={() => finish(true)}>
                  Connect apps
                </button>
              </>
            )}
          </div>
        </footer>
      </div>
    </dialog>
  );
}
