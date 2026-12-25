import { useEffect, useState } from "react";
import { ipc, toAppError } from "../../lib/ipc";
import { READ_ONLY } from "../../lib/access";

/** Stored paths carry Windows' long-path prefix, which means nothing to the user. */
const shown = (path: string) => path.replace(/^\\\\\?\\UNC\\/, "\\\\").replace(/^\\\\\?\\/, "");

/** Settings > Agents: the folders agents may attach local files from. */
export function AssetFolders({ active }: { active: boolean }) {
  const [folders, setFolders] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<string[] | null>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await fn();
      if (next) setFolders(next);
    } catch (e) { setError(toAppError(e).message); } finally { setBusy(false); }
  };
  useEffect(() => {
    if (active) void run(() => ipc.agentAssetRootsGet());
  }, [active]);
  return (
    <div className="set-row agx-asset-folders">
      <div className="set-text">
        <div className="set-title">Approved asset folders</div>
        <div className="set-hint">Agents can attach files from these folders and their subfolders by path. Enabled mirror folders are always included.</div>
        {folders && (folders.length === 0
          ? <p className="picker-muted">No folders added yet.</p>
          : (
            <ul className="agx-folder-list">
              {folders.map((f) => (
                <li key={f}>
                  <code>{shown(f)}</code>
                  {!READ_ONLY && <button type="button" className="btn ghost small" aria-label={`Remove ${shown(f)}`} disabled={busy} onClick={() => void run(() => ipc.agentAssetRootRemove(f))}>Remove</button>}
                </li>
              ))}
            </ul>
          ))}
        {error && <p className="field-error" role="alert">{error}</p>}
      </div>
      {!READ_ONLY && <div className="set-control"><button type="button" className="btn" disabled={busy} onClick={() => void run(() => ipc.agentAssetRootAdd())}>Add folder…</button></div>}
    </div>
  );
}
