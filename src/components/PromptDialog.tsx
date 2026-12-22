import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { syncDialog } from "../lib/dialog";
import { Icon } from "./Icon";
import "./prompt-dialog.css";

export function PromptDialog({
  open,
  title,
  description,
  placeholder,
  initialValue = "",
  confirmLabel = "Save",
  cancelLabel = "Cancel",
  multiline = false,
  onSubmit,
  onCancel,
}: {
  open: boolean;
  title: string;
  description?: string;
  placeholder?: string;
  initialValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  multiline?: boolean;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    syncDialog(el, open);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setValue(initialValue);
    const frame = requestAnimationFrame(() => {
      const target = inputRef.current;
      if (target) {
        target.focus();
        target.select();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [open, initialValue]);

  const submit = () => {
    const clean = value.trim();
    if (!clean) return;
    onSubmit(clean);
  };

  return createPortal(
    <dialog
      ref={dialogRef}
      className="prompt-dialog"
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onClose={onCancel}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === dialogRef.current) onCancel();
      }}
    >
      <form
        className="prompt-dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="prompt-dialog-head">
          <h3 id={titleId} className="prompt-dialog-title">
            {title}
          </h3>
          <button
            type="button"
            className="icon-btn prompt-dialog-close"
            aria-label="Close"
            onClick={onCancel}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
        {description && (
          <p id={descId} className="prompt-dialog-desc">
            {description}
          </p>
        )}
        {multiline ? (
          <textarea
            ref={inputRef as React.RefObject<HTMLTextAreaElement>}
            className="prompt-dialog-input prompt-dialog-textarea"
            rows={3}
            value={value}
            placeholder={placeholder}
            aria-label={title}
            onChange={(e) => setValue(e.currentTarget.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey || !e.shiftKey)) {
                e.preventDefault();
                submit();
              }
            }}
          />
        ) : (
          <input
            ref={inputRef as React.RefObject<HTMLInputElement>}
            type="text"
            className="prompt-dialog-input"
            value={value}
            placeholder={placeholder}
            aria-label={title}
            onChange={(e) => setValue(e.currentTarget.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
        )}
        <div className="prompt-dialog-actions">
          <button type="button" className="btn" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="submit" className="btn primary" disabled={!value.trim()}>
            {confirmLabel}
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
