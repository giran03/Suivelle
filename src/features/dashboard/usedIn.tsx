// Which dashboards rely on something about to be deleted, said in the confirmation or notice that already exists.

import { useEffect, useState } from "react";
import { ipc } from "../../lib/ipc";

export function usedInText(list: { title: string }[]): string {
  if (!list.length) return "";
  const names = list.slice(0, 3).map((d) => d.title || "Untitled");
  const more = list.length - names.length;
  return `Used in ${list.length} ${list.length === 1 ? "dashboard" : "dashboards"}: ${names.join(", ")}${more ? ` and ${more} more` : ""}.`;
}

/** Empty when nothing uses it, or when that cannot be found out: this warns, it never blocks. */
export async function usedIn(ids: string[]): Promise<string> {
  try {
    return usedInText(await ipc.dashboardUsage(ids));
  } catch {
    return "";
  }
}

export function UsedIn({ ids, className }: { ids: string[]; className?: string }) {
  const [text, setText] = useState("");
  const key = ids.join();
  useEffect(() => {
    let alive = true;
    setText("");
    if (key) void usedIn(key.split(",")).then((t) => alive && setText(t));
    return () => {
      alive = false;
    };
  }, [key]);
  return text ? <p className={className}>{text}</p> : null;
}
