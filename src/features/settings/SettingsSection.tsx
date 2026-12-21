import { useEffect, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../../components/Icon";

/**
 * A titled group of settings: a quiet heading with an optional scope badge and hint,
 * followed by flat rows separated by hairline dividers.
 */
export function SettingsSection({ title, hint, icon, badge, children }: { title: string; hint?: string; icon?: IconName; badge?: string; children: ReactNode }) {
  return (
    <section className="set-section">
      <header className="set-section-head">
        <div className="set-section-title-row">
          <h4 className="set-section-title">{icon && <Icon name={icon} size={15} />}<span>{title}</span></h4>
          {badge && <span className="set-scope-badge">{badge}</span>}
        </div>
        {hint && <p className="set-section-hint">{hint}</p>}
      </header>
      <div className="set-rows">{children}</div>
    </section>
  );
}

/** One sentence under a page title that says what the page is for. */
export function PageNote({ children }: { children: ReactNode }) {
  return <p className="set-page-note">{children}</p>;
}

/** Shared accessible toggle switch. */
export function Switch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={checked} disabled={disabled} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch-track" aria-hidden="true" />
    </label>
  );
}

/** Two-step inline confirmation button for destructive or reset actions. */
export function ConfirmButton({
  label,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  className = "btn ghost",
  disabled,
  title,
  onConfirm,
}: {
  label: string;
  confirmLabel?: string;
  cancelLabel?: string;
  className?: string;
  disabled?: boolean;
  title?: string;
  onConfirm: () => void;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (disabled) setArmed(false);
  }, [disabled]);

  if (!armed) {
    return (
      <button type="button" className={className} disabled={disabled} title={title} onClick={() => setArmed(true)}>
        {label}
      </button>
    );
  }
  return (
    <span
      className="set-confirm-inline"
      role="group"
      aria-label={confirmLabel}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setArmed(false);
        }
      }}
    >
      <button
        type="button"
        className="btn danger small"
        autoFocus
        disabled={disabled}
        onClick={() => {
          setArmed(false);
          onConfirm();
        }}
      >
        {confirmLabel}
      </button>
      <button type="button" className="btn ghost small" onClick={() => setArmed(false)}>
        {cancelLabel}
      </button>
    </span>
  );
}
