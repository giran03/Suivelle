import { useEffect, useRef, useState } from "react";
import { Icon } from "../../../components/Icon";
import { syncDialog } from "../../../lib/dialog";
import { useWorkspace } from "../../../stores/workspace";
import type { DatabaseStarter } from "../../../types";
import { useTemplateGallery } from "../../templates/store";
import { StarterList } from "./StarterList";
import { useNewDatabase } from "./store";
import "../database.css";

function Body() {
  const parentId = useNewDatabase((s) => s.parentId);
  const hide = useNewDatabase((s) => s.hide);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState<DatabaseStarter | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const make = async (starter: DatabaseStarter) => {
    if (busy) return;
    setBusy(starter);
    const made = await useWorkspace.getState().createDatabase(parentId, { title: title.trim() || undefined, starter });
    setBusy(null);
    if (made) hide();
  };

  return (
    <form
      className="dbc-dialog-body"
      onSubmit={(e) => {
        e.preventDefault();
        void make("table");
      }}
    >
      <header className="dbc-head">
        <h2>New database</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={hide}>
          <Icon name="close" />
        </button>
      </header>
      <label className="field">
        <span>Name</span>
        <input ref={input} value={title} maxLength={200} placeholder="Untitled" autoComplete="off" onChange={(e) => setTitle(e.target.value)} />
      </label>
      <p className="dbc-label">Start with</p>
      <StarterList busy={busy} onPick={(s) => void make(s)} />
      <p className="dbc-hint">Press Enter for a table. You can add other views and properties at any time.{" "}
        <button
          type="button"
          className="link"
          disabled={!!busy}
          onClick={() => {
            hide();
            useTemplateGallery.getState().show();
          }}
        >
          See ready-made templates
        </button>
      </p>
    </form>
  );
}

export function NewDatabaseDialog() {
  const open = useNewDatabase((s) => s.open);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (ref.current) syncDialog(ref.current, open);
  }, [open]);
  const hide = () => useNewDatabase.getState().hide();
  return (
    <dialog
      ref={ref}
      className="palette dbc-dialog"
      aria-label="New database"
      onClose={hide}
      onCancel={(e) => {
        e.preventDefault();
        hide();
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) hide();
      }}
    >
      {open && <Body />}
    </dialog>
  );
}
