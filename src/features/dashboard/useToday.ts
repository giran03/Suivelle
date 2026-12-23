import { useEffect, useState } from "react";
import { isoDay } from "./widgetRules";

/** Today's date, moving on at midnight so a dashboard left open does not go stale. */
export function useToday(): string {
  const [today, setToday] = useState(() => isoDay(new Date()));
  useEffect(() => {
    const check = window.setInterval(() => setToday(isoDay(new Date())), 60_000);
    return () => window.clearInterval(check);
  }, []);
  return today;
}
