import { useEffect, useRef, useState } from "react";
import { BrandMark } from "../../components/BrandMark";
import { Icon, type IconName } from "../../components/Icon";
import { READ_ONLY } from "../../lib/access";
import { syncDialog } from "../../lib/dialog";
import { toAppError } from "../../lib/ipc";
import { CHOICES, usePreferences } from "../../stores/preferences";
import { useWorkspace } from "../../stores/workspace";
import type { ThemeSetting } from "../../types";
import { useSettingsDialog } from "../settings/store";
import { seedGettingStarted } from "./gettingStarted";
import { useStartupWizard } from "./wizardStore";
import "./wizard.css";

const STEPS = [
  { id: "welcome", label: "Welcome" },
  { id: "appearance", label: "Look & feel" },
  { id: "shortcuts", label: "Shortcuts" },
  { id: "ready", label: "Ready" },
] as const;

const THEME_OPTIONS: readonly { value: ThemeSetting; label: string; icon: IconName }[] = [
  { value: "dark", label: "Dark", icon: "moon" },
  { value: "light", label: "Light", icon: "sun" },
  { value: "system", label: "System", icon: "monitor" },
];

const TEXT_OPTIONS = CHOICES.textSize.options;

const SHORTCUTS: readonly { keys: string[]; title: string; desc: string }[] = [
  { keys: ["Ctrl", "P"], title: "Command palette", desc: "Find any page or run any command." },
  { keys: ["/"], title: "Slash menu", desc: "Insert headings, tables, callouts, and embeds." },
  { keys: ["@"], title: "Link & mention", desc: "Mention pages or add #tags inline." },
  { keys: ["Ctrl", "Alt", "D"], title: "Daily journal", desc: "Jump straight to today's note." },
  { keys: ["Ctrl", "F"], title: "Find in page", desc: "Highlight and jump between matches." },
];

/** Interactive 4-step startup wizard for new users. Can be re-run anytime from Settings → Updates & About. */
export function StartupWizard() {
  const open = useStartupWizard((s) => s.open);
  const firstRun = useStartupWizard((s) => s.firstRun);
  const complete = useStartupWizard((s) => s.complete);
  const workspaceId = useWorkspace((s) => s.workspace?.id ?? null);
  const theme = usePreferences((s) => s.theme) ?? "dark";
  const textSize = usePreferences((s) => s.textSize);
  const setTheme = usePreferences((s) => s.setTheme);
  const setPref = usePreferences((s) => s.set);

  const [step, setStep] = useState(0);
  const [addChecklist, setAddChecklist] = useState(false);
  const [busy, setBusy] = useState(false);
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
      setAddChecklist(false);
      setError(null);
      setBusy(false);
    }
  }, [open]);

  const themeIdx = Math.max(0, THEME_OPTIONS.findIndex((o) => o.value === theme));
  const textIdx = Math.max(0, TEXT_OPTIONS.findIndex((o) => o.id === textSize));

  const finish = async (openAgents = false) => {
    setBusy(true);
    setError(null);
    try {
      if (addChecklist && workspaceId && !READ_ONLY) {
        const created = await seedGettingStarted(workspaceId);
        if (useWorkspace.getState().workspace?.id === workspaceId) {
          await useWorkspace.getState().reloadTree();
          if (!openAgents) void useWorkspace.getState().selectPage(created.id);
        }
      }
      complete();
      if (openAgents) {
        useSettingsDialog.getState().show("agents");
      }
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const skip = () => {
    complete();
  };

  return (
    <dialog
      ref={dialogRef}
      className="palette wiz-dialog"
      aria-labelledby="wiz-title"
      onCancel={(e) => {
        e.preventDefault();
        skip();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !firstRun) skip();
      }}
    >
      <div className="wiz" onKeyDown={(e) => {
        if (e.key === "ArrowRight" && e.altKey && step < STEPS.length - 1) setStep((s) => s + 1);
        if (e.key === "ArrowLeft" && e.altKey && step > 0) setStep((s) => s - 1);
      }}>
        <header className="wiz-head">
          <div className="wiz-steps" role="tablist" aria-label="Setup steps">
            {STEPS.map((s, i) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={i === step}
                className={`wiz-step-dot${i === step ? " on" : ""}${i < step ? " done" : ""}`}
                onClick={() => setStep(i)}
              >
                <span className="wiz-dot" aria-hidden="true" />
                <span>{s.label}</span>
              </button>
            ))}
          </div>
          <button type="button" className="icon-btn" aria-label="Skip setup wizard" onClick={skip}>
            <Icon name="close" size={14} />
          </button>
        </header>

        <div className="wiz-body" key={step}>
          {step === 0 && (
            <section className="wiz-panel wiz-welcome">
              <div className="wiz-mark">
                <BrandMark size={56} />
              </div>
              <h2 id="wiz-title">Welcome to Suivelle</h2>
              <p className="wiz-lead">
                A quiet, offline-first workspace for notes, databases, and interactive canvases. Everything stays on your computer.
              </p>
              <div className="wiz-pillars">
                <div className="wiz-pillar">
                  <Icon name="page" size={16} />
                  <div>
                    <strong>Local-first</strong>
                    <span>Fast SQLite storage with no account required.</span>
                  </div>
                </div>
                <div className="wiz-pillar">
                  <Icon name="canvas" size={16} />
                  <div>
                    <strong>Visual &amp; structured</strong>
                    <span>Switch between pages, boards, tables, and canvases.</span>
                  </div>
                </div>
                <div className="wiz-pillar">
                  <Icon name="agent" size={16} />
                  <div>
                    <strong>Agent-ready</strong>
                    <span>Optional local MCP access with full undo history.</span>
                  </div>
                </div>
              </div>
            </section>
          )}

          {step === 1 && (
            <section className="wiz-panel">
              <h2 id="wiz-title">Make it comfortable</h2>
              <p className="wiz-lead">Changes preview live behind this window. You can fine-tune colors anytime in Settings.</p>

              <div className="wiz-control-group">
                <span className="wiz-kicker" id="wiz-theme-lbl">Theme</span>
                <div
                  className="wiz-seg"
                  role="radiogroup"
                  aria-labelledby="wiz-theme-lbl"
                  style={{ "--seg-idx": themeIdx } as React.CSSProperties}
                >
                  <span className="wiz-seg-thumb" aria-hidden="true" />
                  {THEME_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={theme === opt.value}
                      className={`wiz-seg-btn${theme === opt.value ? " on" : ""}`}
                      onClick={() => setTheme(opt.value)}
                    >
                      <Icon name={opt.icon} size={14} />
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="wiz-control-group">
                <span className="wiz-kicker" id="wiz-text-lbl">Reading text size</span>
                <div
                  className="wiz-seg"
                  role="radiogroup"
                  aria-labelledby="wiz-text-lbl"
                  style={{ "--seg-idx": textIdx, "--seg-count": TEXT_OPTIONS.length } as React.CSSProperties}
                >
                  <span className="wiz-seg-thumb" aria-hidden="true" />
                  {TEXT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={textSize === opt.id}
                      className={`wiz-seg-btn${textSize === opt.id ? " on" : ""}`}
                      onClick={() => setPref("textSize", opt.id)}
                    >
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
                <div className="wiz-text-preview" aria-label="Reading text size preview">
                  <strong>Field notes</strong>
                  <p>Keep ideas close, link pages naturally, and read at a comfortable pace.</p>
                </div>
              </div>
            </section>
          )}

          {step === 2 && (
            <section className="wiz-panel">
              <h2 id="wiz-title">Five shortcuts to know</h2>
              <p className="wiz-lead">Everything in Suivelle is reachable from the keyboard.</p>
              <ul className="wiz-shortcuts">
                {SHORTCUTS.map((s) => (
                  <li key={s.title} className="wiz-shortcut-row">
                    <div>
                      <strong>{s.title}</strong>
                      <span>{s.desc}</span>
                    </div>
                    <span className="wiz-keys" aria-label={s.keys.join(" plus ")}>
                      {s.keys.map((k) => (
                        <kbd key={k}>{k}</kbd>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {step === 3 && (
            <section className="wiz-panel">
              <h2 id="wiz-title">You’re ready to go</h2>
              <p className="wiz-lead">
                {firstRun
                  ? "Your workspace is set up and ready. You can re-run this wizard anytime in Settings → Updates & About."
                  : "All set. Your current preferences are saved automatically."}
              </p>

              {!READ_ONLY && workspaceId && (
                <label className="wiz-check">
                  <input
                    type="checkbox"
                    checked={addChecklist}
                    onChange={(e) => setAddChecklist(e.target.checked)}
                  />
                  <span>
                    <strong>Add a fresh Getting started checklist</strong>
                    <small>Creates an introductory page with tips and screenshots in this workspace.</small>
                  </span>
                </label>
              )}

              <div className="wiz-agent-note">
                <Icon name="agent" size={16} />
                <div>
                  <strong>Connect local AI agents (optional)</strong>
                  <p>Share any canvas or page per chat session, or connect Claude Code, Codex, Cursor, and more under Settings → Agents.</p>
                </div>
              </div>

              {error && <p className="field-error" role="alert">{error}</p>}
            </section>
          )}
        </div>

        <footer className="wiz-foot">
          {step === 0 ? (
            <button type="button" className="btn" onClick={skip}>
              Skip
            </button>
          ) : (
            <button type="button" className="btn" onClick={() => setStep((s) => Math.max(0, s - 1))}>
              Back
            </button>
          )}
          <div className="wiz-foot-right">
            {step < STEPS.length - 1 ? (
              <button type="button" className="btn primary" onClick={() => setStep((s) => s + 1)}>
                Next
              </button>
            ) : (
              <>
                <button type="button" className="btn" disabled={busy} onClick={() => void finish(true)}>
                  Open Agents setup
                </button>
                <button type="button" className="btn primary" disabled={busy} onClick={() => void finish(false)}>
                  {busy ? "Starting…" : "Start using Suivelle"}
                </button>
              </>
            )}
          </div>
        </footer>
      </div>
    </dialog>
  );
}
