import type { IconName } from "../../../components/Icon";
import type { DatabaseStarter } from "../../../types";

export interface StarterInfo {
  id: DatabaseStarter;
  label: string;
  icon: IconName;
  blurb: string;
  /** How tall the block starts in a page, in pixels; layouts that need room to be readable get more. */
  height: number | null;
}

/** What a new database can start as. The properties each one comes with are made by the backend. */
export const STARTERS: StarterInfo[] = [
  { id: "table", label: "Table", icon: "table", blurb: "Rows and columns, with tags", height: null },
  { id: "tasks", label: "Task list", icon: "todo", blurb: "Status, due date and priority", height: 420 },
  { id: "board", label: "Board", icon: "columns", blurb: "Cards in columns by status", height: 480 },
  { id: "calendar", label: "Calendar", icon: "calendar", blurb: "Records on a month, by date", height: 600 },
  { id: "timeline", label: "Timeline", icon: "timeline", blurb: "Date ranges as bars", height: 420 },
  { id: "gallery", label: "Gallery", icon: "image", blurb: "Cards with a picture", height: 480 },
  { id: "list", label: "List", icon: "bullet", blurb: "Compact rows, for notes", height: null },
];

export const starterOf = (id: DatabaseStarter): StarterInfo => STARTERS.find((s) => s.id === id) ?? STARTERS[0];
