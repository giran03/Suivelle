import { copyText } from "../../components/editingMenu";
import { toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import { useAgentSessions } from "./sessionStore";
import type { SessionGrantTargetKind } from "./types";

/** Mints a default session link for a board, view, or page and copies it to the clipboard. */
export async function copyAgentSessionLink(
  targetKind: SessionGrantTargetKind,
  targetId: string,
  label?: string,
): Promise<boolean> {
  try {
    const result = await useAgentSessions.getState().create({
      targetKind,
      targetId,
      includeEmbeddedPages: false,
      access: "collaborate_direct",
      idleSecs: 7200,
    });
    await copyText(result.link);
    useWorkspace.getState().notify(
      label ? `Session link copied for ${label}. Paste it to an agent.` : "Session link copied. Paste it to an agent.",
    );
    return true;
  } catch (e) {
    useWorkspace.getState().setError(toAppError(e).message);
    return false;
  }
}
