import { Icon } from "../../../components/Icon";
import type { DatabaseStarter } from "../../../types";
import { STARTERS } from "./starters";
import "./create.css";

/** The layouts a database can start with. Choosing one makes it at once. */
export function StarterList({ busy, onPick }: { busy: DatabaseStarter | null; onPick: (starter: DatabaseStarter) => void }) {
  return (
    <ul className="dbc-starters" aria-label="Start with">
      {STARTERS.map((s) => (
        <li key={s.id}>
          <button type="button" className="view-type" disabled={busy !== null} aria-busy={busy === s.id} onClick={() => onPick(s.id)}>
            <Icon name={s.icon} />
            <span>
              <b>{s.label}</b>
              <small>{s.blurb}</small>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
