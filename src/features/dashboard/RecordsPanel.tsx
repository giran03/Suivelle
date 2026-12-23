// The records behind a number, beside whatever showed it. Borrows the side pane's shell.

import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import { Loading } from "../../components/Loading";
import { ipc, toAppError } from "../../lib/ipc";
import { useLiveData } from "../../lib/liveData";
import type { RecordRow } from "../../types";
import "../peek/peek.css";
import { usePeek } from "../peek/store";
import "./embed.css";
import { openFrom } from "./openFrom";
import { useRecordsPanel, type RecordsRequest } from "./recordsStore";

const PAGE = 50;
/** A refresh asks for what is on screen again, up to this many. */
const MOST = 200;

const records = (n: number) => `${n.toLocaleString()} ${n === 1 ? "record" : "records"}`;

interface Listed {
  rows: RecordRow[];
  total: number;
  next: string | null;
}

function Contents({ request, onClose }: { request: RecordsRequest; onClose: () => void }) {
  const [listed, setListed] = useState<Listed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const live = useLiveData();
  const shown = useRef(0);
  shown.current = listed?.rows.length ?? 0;
  const gen = useRef(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: live and attempt ask for the same records again
  useEffect(() => {
    const mine = ++gen.current;
    setBusy(false);
    ipc
      .chartRecords({ ...request.query, limit: Math.min(MOST, Math.max(PAGE, shown.current)) })
      .then((page) => {
        if (mine !== gen.current) return;
        setListed({ rows: page.rows, total: page.total ?? page.rows.length, next: page.nextCursor });
        setError(null);
      })
      .catch((e) => mine === gen.current && setError(toAppError(e).message));
    return () => void gen.current++;
  }, [request, live, attempt]);

  const more = () => {
    if (!listed?.next || busy) return;
    const mine = gen.current;
    setBusy(true);
    ipc
      .chartRecords({ ...request.query, cursor: listed.next, limit: PAGE })
      .then((page) => {
        if (mine !== gen.current) return;
        const known = new Set(listed.rows.map((r) => r.id));
        setListed({ rows: [...listed.rows, ...page.rows.filter((r) => !known.has(r.id))], total: listed.total, next: page.nextCursor });
        setError(null);
      })
      .catch((e) => mine === gen.current && setError(toAppError(e).message))
      .finally(() => mine === gen.current && setBusy(false));
  };

  const total = listed?.total ?? request.expected;
  const retry = (
    <button type="button" className="link" onClick={() => setAttempt((n) => n + 1)}>
      Try again
    </button>
  );

  return (
    <>
      <div className="peek-head">
        <h2 className="peek-title records-title">
          {request.title}
          {total !== undefined && ` · ${records(total)}`}
        </h2>
        <button type="button" className="icon-btn" aria-label="Close the records" title="Close (Esc)" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="records-actions">
        <button type="button" className="btn" onClick={(e) => openFrom(request.databasePageId, e)}>
          <Icon name="table" size={14} />
          Open database
        </button>
        {request.filter && request.applyFilter && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              request.applyFilter!(request.filter!);
              onClose();
            }}
          >
            <Icon name="filter" size={14} />
            Filter dashboard by this
          </button>
        )}
      </div>
      <div className="records-body">
        {!listed &&
          (error ? (
            <p className="error-text" role="alert">
              These records could not be read. {error} {retry}
            </p>
          ) : (
            <p className="chart-empty" aria-busy="true">
              <Loading />
            </p>
          ))}
        {listed && error && (
          <p className="records-stale" role="status" title={error}>
            Not updated. {retry}
          </p>
        )}
        {listed && listed.rows.length === 0 && <p className="chart-empty">No records match this any more.</p>}
        {listed && listed.rows.length > 0 && (
          <ul className="records-list">
            {listed.rows.map((r) => (
              <li key={r.id}>
                <button type="button" className="records-row" onClick={(e) => openFrom(r.pageId, e)}>
                  {r.title || "Untitled"}
                </button>
                <button type="button" className="icon-btn" aria-label={`Open ${r.title || "Untitled"} beside`} title="Open beside" onClick={() => usePeek.getState().show(r.pageId)}>
                  <Icon name="columns" size={14} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {listed?.next && (
          <button type="button" className="btn records-more" disabled={busy} onClick={more}>
            {busy ? "Loading…" : "Show more"}
          </button>
        )}
      </div>
    </>
  );
}

export function RecordsPanel() {
  const request = useRecordsPanel((s) => s.request);
  const close = useRecordsPanel((s) => s.close);
  const panel = useRef<HTMLElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    const el = panel.current;
    if (!request || !el) return;
    if (!el.contains(document.activeElement)) opener.current = document.activeElement;
    el.focus({ preventScroll: true });
  }, [request]);

  const open = !!request;
  useEffect(() => {
    if (!open) return;
    const keys = (e: KeyboardEvent) => {
      // Menus and dialogs above the panel take Escape first.
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open], [role='menu']")) return;
      e.preventDefault();
      close();
    };
    document.addEventListener("keydown", keys);
    return () => {
      document.removeEventListener("keydown", keys);
      // Only take focus back if it has nowhere else to be: the reader may already be working elsewhere.
      const now = document.activeElement;
      const from = opener.current;
      if ((!now || now === document.body || now.closest(".records-panel")) && from?.isConnected) (from as HTMLElement).focus({ preventScroll: true });
    };
  }, [open, close]);

  if (!request) return null;
  return (
    <aside ref={panel} className="peek-panel records-panel" tabIndex={-1} aria-label={`Records: ${request.title}`}>
      <Contents key={JSON.stringify(request.query)} request={request} onClose={close} />
    </aside>
  );
}
