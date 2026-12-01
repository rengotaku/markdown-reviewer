const pad = (n: number) => String(n).padStart(2, "0");

/** The time label of one turn: "HH:mm" for today, "M/D HH:mm" otherwise, from
 *  the RFC3339 `ts`. Older data has only `date` (YYYY-MM-DD), which is shown
 *  as is. "" when neither is usable. */
export function formatTurnTime(
  ts: string | undefined,
  date: string | undefined,
  now: Date = new Date()
): string {
  if (ts) {
    const d = new Date(ts);
    if (!Number.isNaN(d.getTime())) {
      const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
      const sameDay =
        d.getFullYear() === now.getFullYear() &&
        d.getMonth() === now.getMonth() &&
        d.getDate() === now.getDate();
      return sameDay ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
    }
  }
  return date ?? "";
}
