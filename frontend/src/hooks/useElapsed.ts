import { useEffect, useState } from "react";

/** "m:ss" for a duration in ms. */
export function formatElapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

/** Milliseconds since `since` (ms epoch), ticking once a second; null while
 *  `since` is null. Re-renders only the caller, not the editor. */
export function useElapsedMs(since: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === null) return;
    const handle = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(handle);
  }, [since]);
  return since === null ? null : Math.max(0, now - since);
}

export function useElapsed(since: number | null): string {
  const ms = useElapsedMs(since);
  return ms === null ? "" : formatElapsed(ms);
}
