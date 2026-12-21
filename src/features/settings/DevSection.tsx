import { useEffect, useState } from "react";
import { DiagnosticsButton } from "../../components/DiagnosticsButton";
import { copyText } from "../../components/editingMenu";
import { READ_ONLY } from "../../lib/access";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import { useAgentSessions } from "../agents/sessionStore";
import { useAgents } from "../agents/store";
import { useUpdates, type Release, type UpdateSnapshot } from "../updates/store";
import { PageNote, SettingsSection } from "./SettingsSection";

const DEV_FLAGS_KEY = "suivelle.devFlags";

interface DevFlags {
  verboseLogs: boolean;
  layoutOutlines: boolean;
}

const DEFAULT_FLAGS: DevFlags = { verboseLogs: false, layoutOutlines: false };

function readDevFlags(): DevFlags {
  try {
    const raw = localStorage.getItem(DEV_FLAGS_KEY);
    if (!raw) return DEFAULT_FLAGS;
    const parsed = JSON.parse(raw) as Partial<DevFlags>;
    return {
      verboseLogs: !!parsed.verboseLogs,
      layoutOutlines: !!parsed.layoutOutlines,
    };
  } catch {
    return DEFAULT_FLAGS;
  }
}

function applyDevFlags(flags: DevFlags) {
  if (typeof document !== "undefined") {
    if (flags.layoutOutlines) document.documentElement.dataset.devOutlines = "true";
    else delete document.documentElement.dataset.devOutlines;
  }
  if (typeof window !== "undefined") {
    (window as typeof window & { __SUIVELLE_DEV_VERBOSE__?: boolean }).__SUIVELLE_DEV_VERBOSE__ = flags.verboseLogs;
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function DevRow({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-text">
        <div className="set-title">{title}</div>
        {hint && <div className="set-hint">{hint}</div>}
      </div>
      <div className="set-control">{children}</div>
    </div>
  );
}

/** Dev-mode-only settings tab. Rendered exclusively when `import.meta.env.DEV` is true. */
export function DevSection({ version }: { version: string }) {
  const workspaceId = useWorkspace((s) => s.workspace?.id ?? null);
  const selectedPageId = useWorkspace((s) => s.selectedPageId);
  const grants = useAgentSessions((s) => s.grants);
  const updatePhase = useUpdates((s) => s.phase);
  const updateSnapshot = useUpdates((s) => s.snapshot);
  const [flags, setFlags] = useState<DevFlags>(readDevFlags);
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    applyDevFlags(flags);
    try {
      localStorage.setItem(DEV_FLAGS_KEY, JSON.stringify(flags));
    } catch {
      /* localStorage may be unavailable in restricted contexts */
    }
  }, [flags]);

  const runAction = async (key: string, fn: () => Promise<string>) => {
    setBusy(key);
    setError(null);
    setStatus(null);
    try {
      const msg = await fn();
      setStatus(msg);
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(null);
    }
  };

  const simulateRelease = (): Release => {
    const parts = (version || "0.2.1").split(".").map((n) => Number.parseInt(n, 10));
    const nextVersion = parts.length === 3 && parts.every(Number.isFinite) ? `${parts[0]}.${parts[1]}.${parts[2] + 1}` : "0.9.9";
    return {
      version: nextVersion,
      date: new Date().toISOString().slice(0, 10),
      notes: [
        "## Improvements",
        "",
        "- **Simulated release:** Used to preview update banners, download progress, and the What's New dialog in development.",
        "- **Faster syncing:** Sample bullet item showing Markdown rendering inside the changelog view.",
        "",
        "## Fixes",
        "",
        "- Resolved a simulated display issue for testing the update UI.",
      ].join("\n"),
    };
  };

  const baseSnapshot = (): UpdateSnapshot => {
    const existing = useUpdates.getState().snapshot;
    if (existing) return existing;
    return {
      installed: { version: version || "0.2.1", date: new Date().toISOString().slice(0, 10), notes: "" },
      preferences: { autoCheck: true, autoDownload: false },
      lastCheck: new Date().toISOString(),
      available: null,
      ready: false,
      pendingChangelog: false,
      unsupported: null,
      recoveryBackup: null,
      installationFailed: false,
    };
  };

  const simulateUpdate = (mode: "available" | "checking" | "downloading" | "ready" | "changelog" | "error" | "reset") => {
    const rel = simulateRelease();
    const base = baseSnapshot();
    switch (mode) {
      case "available":
        useUpdates.setState({
          snapshot: { ...base, available: rel, ready: false, unsupported: null, installationFailed: false, lastCheck: new Date().toISOString() },
          phase: "idle",
          error: null,
          notice: true,
          progress: { downloaded: 0, total: null },
        });
        setStatus(`Simulated update available: v${rel.version}.`);
        break;
      case "checking":
        useUpdates.setState({ snapshot: { ...base, unsupported: null }, phase: "checking", error: null });
        setStatus("Simulated checking for updates.");
        break;
      case "downloading":
        useUpdates.setState({
          snapshot: { ...base, available: rel, ready: false, unsupported: null, installationFailed: false },
          phase: "downloading",
          error: null,
          notice: true,
          progress: { downloaded: 14_889_779, total: 29_779_558 },
        });
        setStatus(`Simulated downloading v${rel.version} (50%).`);
        break;
      case "ready":
        useUpdates.setState({
          snapshot: { ...base, available: rel, ready: true, unsupported: null, installationFailed: false },
          phase: "idle",
          error: null,
          notice: true,
          progress: { downloaded: 29_779_558, total: 29_779_558 },
        });
        setStatus(`Simulated update ready to install: v${rel.version}.`);
        break;
      case "changelog":
        useUpdates.getState().showChangelog(rel);
        setStatus(`Opened simulated What's New for v${rel.version}.`);
        break;
      case "error":
        useUpdates.setState({
          snapshot: { ...base, unsupported: null },
          phase: "idle",
          error: "Simulated network error while checking for updates.",
        });
        setStatus("Simulated update error state.");
        break;
      case "reset":
        useUpdates.setState({
          snapshot: { ...base, available: null, ready: false, installationFailed: false },
          phase: "idle",
          error: null,
          notice: false,
          progress: { downloaded: 0, total: null },
        });
        setStatus("Reset simulated update state.");
        break;
    }
  };

  const resetUiState = () => {
    try {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith("suivelle.")) localStorage.removeItem(key);
      }
    } catch {
      /* ignore */
    }
    delete document.documentElement.dataset.devOutlines;
    window.location.reload();
  };

  return (
    <>
      <PageNote>Visible only in development builds. Tools here help inspect runtime state, storage, and agent integrations.</PageNote>

      <SettingsSection title="Runtime" icon="code" hint="Current build environment and active identifiers.">
        <DevRow
          title="Environment"
          hint={`${import.meta.env.MODE} build${version ? ` · v${version}` : ""} · Read-only: ${READ_ONLY ? "Yes" : "No"}`}
        >
          <button type="button" className="btn" onClick={() => window.location.reload()}>
            Reload window
          </button>
        </DevRow>
        <DevRow title="Workspace ID" hint={workspaceId ?? "No workspace loaded"}>
          <button
            type="button"
            className="btn"
            disabled={!workspaceId}
            onClick={() => workspaceId && void copyText(workspaceId).then(() => setStatus("Workspace ID copied."))}
          >
            Copy ID
          </button>
        </DevRow>
        <DevRow title="Active page ID" hint={selectedPageId ?? "No page selected"}>
          <button
            type="button"
            className="btn"
            disabled={!selectedPageId}
            onClick={() => selectedPageId && void copyText(selectedPageId).then(() => setStatus("Page ID copied."))}
          >
            Copy ID
          </button>
        </DevRow>
        <DevRow title="Reset UI state" hint="Clears local `suivelle.*` preferences in localStorage and reloads. Your database and notes are untouched.">
          {confirmReset ? (
            <span className="dev-inline-actions">
              <button type="button" className="btn danger" onClick={resetUiState}>
                Confirm reset
              </button>
              <button type="button" className="btn" onClick={() => setConfirmReset(false)}>
                Cancel
              </button>
            </span>
          ) : (
            <button type="button" className="btn" onClick={() => setConfirmReset(true)}>
              Clear UI state
            </button>
          )}
        </DevRow>
      </SettingsSection>

      <SettingsSection title="Database and search" icon="layers" hint="Run local indexing, integrity, and compaction checks.">
        <DevRow title="Search index" hint="Re-index all pages in the current workspace.">
          <button
            type="button"
            className="btn"
            disabled={!workspaceId || READ_ONLY || busy !== null}
            onClick={() =>
              workspaceId &&
              void runAction("search", async () => {
                const count = await ipc.searchRebuild(workspaceId);
                return `Rebuilt search index (${count} item${count === 1 ? "" : "s"}).`;
              })
            }
          >
            {busy === "search" ? "Rebuilding…" : "Rebuild index"}
          </button>
        </DevRow>
        <DevRow title="Integrity check" hint="Run SQLite integrity check on the open database.">
          <button
            type="button"
            className="btn"
            disabled={busy !== null}
            onClick={() => void runAction("check", async () => `Integrity check: ${await ipc.maintenanceCheck()}`)}
          >
            {busy === "check" ? "Checking…" : "Run check"}
          </button>
        </DevRow>
        <DevRow title="Compact database" hint="Run VACUUM to reclaim unused space in the database file.">
          <button
            type="button"
            className="btn"
            disabled={READ_ONLY || busy !== null}
            onClick={() =>
              void runAction("compact", async () => {
                const [before, after] = await ipc.maintenanceCompact();
                return `Compacted database: ${formatBytes(before)} → ${formatBytes(after)}.`;
              })
            }
          >
            {busy === "compact" ? "Compacting…" : "Compact"}
          </button>
        </DevRow>
        <DevRow title="Diagnostic report" hint="Generate the full runtime and storage report (never includes note content).">
          <DiagnosticsButton />
        </DevRow>
      </SettingsSection>

      <SettingsSection title="Agents and sessions" icon="agent" hint="Inspect and test local MCP state and session grants.">
        <DevRow title="Refresh agent state" hint="Reload agent overview and active session grants.">
          <button
            type="button"
            className="btn"
            disabled={busy !== null}
            onClick={() =>
              void runAction("agents", async () => {
                await Promise.all([useAgents.getState().refresh(), useAgentSessions.getState().refresh()]);
                return "Refreshed agent and session state.";
              })
            }
          >
            {busy === "agents" ? "Refreshing…" : "Refresh"}
          </button>
        </DevRow>
        <DevRow title="Session grants" hint={`${grants.length} active per-session grant${grants.length === 1 ? "" : "s"} in memory.`}>
          <button
            type="button"
            className="btn"
            disabled={grants.length === 0 || busy !== null}
            onClick={() =>
              void runAction("revoke", async () => {
                const n = await useAgentSessions.getState().revokeAll();
                return `Revoked ${n} session grant${n === 1 ? "" : "s"}.`;
              })
            }
          >
            Revoke all
          </button>
        </DevRow>
        <DevRow title="Test toast notification" hint="Trigger a sample notification toast to verify layout and dismissal.">
          <button
            type="button"
            className="btn"
            onClick={() => {
              useWorkspace.getState().notify("Sample dev notification from Developer settings.");
              setStatus("Triggered sample toast.");
            }}
          >
            Send toast
          </button>
        </DevRow>
      </SettingsSection>

      <SettingsSection title="Updates simulation" icon="download" hint="Preview update states across the sidebar badge, toast, Updates tab, and What's New dialog without contacting a server.">
        <DevRow
          title="Current update state"
          hint={`Phase: ${updatePhase}${updateSnapshot?.available ? ` · Available: v${updateSnapshot.available.version}${updateSnapshot.ready ? " (ready)" : ""}` : " · No update queued"}`}
        >
          <span className="dev-inline-actions">
            <button type="button" className="btn" onClick={() => simulateUpdate("available")}>
              Available
            </button>
            <button type="button" className="btn" onClick={() => simulateUpdate("downloading")}>
              Downloading
            </button>
            <button type="button" className="btn" onClick={() => simulateUpdate("ready")}>
              Ready
            </button>
          </span>
        </DevRow>
        <DevRow title="Other states" hint="Test checking spinner, simulated network error, What's New modal, or clear back to idle.">
          <span className="dev-inline-actions">
            <button type="button" className="btn" onClick={() => simulateUpdate("checking")}>
              Checking
            </button>
            <button type="button" className="btn" onClick={() => simulateUpdate("error")}>
              Error
            </button>
            <button type="button" className="btn" onClick={() => simulateUpdate("changelog")}>
              What’s new
            </button>
            <button type="button" className="btn" onClick={() => simulateUpdate("reset")}>
              Reset
            </button>
          </span>
        </DevRow>
      </SettingsSection>

      <SettingsSection title="Debug flags" icon="code" hint="Persisted locally for this browser/webview profile.">
        <DevRow title="Verbose console logging" hint="Expose `window.__SUIVELLE_DEV_VERBOSE__` for extra dev logs.">
          <label className="switch">
            <input
              type="checkbox"
              aria-label="Verbose console logging"
              checked={flags.verboseLogs}
              onChange={(e) => setFlags((f) => ({ ...f, verboseLogs: e.target.checked }))}
            />
            <span className="switch-track" aria-hidden="true" />
          </label>
        </DevRow>
        <DevRow title="Layout outlines" hint="Draw subtle dashed outlines around elements to inspect spacing and alignment.">
          <label className="switch">
            <input
              type="checkbox"
              aria-label="Layout outlines"
              checked={flags.layoutOutlines}
              onChange={(e) => setFlags((f) => ({ ...f, layoutOutlines: e.target.checked }))}
            />
            <span className="switch-track" aria-hidden="true" />
          </label>
        </DevRow>
      </SettingsSection>

      {status && (
        <p className="set-hint" role="status" style={{ marginTop: 10 }}>
          {status}
        </p>
      )}
      {error && (
        <p className="field-error" role="alert" style={{ marginTop: 10 }}>
          {error}
        </p>
      )}
    </>
  );
}
