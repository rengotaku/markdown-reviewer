import { isAiAuthored, type TurnAuthor } from "./commentPresentation";

const KEY_PREFIX = "mr.threadSeen.";

/** Comment ids are per file, so the key carries the root and path too. */
export function threadSeenKey(
  root: string | undefined,
  filePath: string | undefined,
  commentId: string
): string {
  return `${KEY_PREFIX}${root ?? ""}/${filePath ?? ""}#${commentId}`;
}

/** How many turns of the thread the reader had seen, or null when never
 *  stored (or storage is unavailable). */
export function readSeenTurns(key: string): number | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return null;
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

export function writeSeenTurns(key: string, count: number): void {
  try {
    window.localStorage.setItem(key, String(count));
  } catch {
    // Storage may be blocked or full; read state is a convenience only.
  }
}

/** Index of the first AI turn at or after `seen` (turns before it were read),
 *  or null. The reader's own turns never count as unread. */
export function firstUnreadAiTurn(
  turns: ReadonlyArray<TurnAuthor>,
  seen: number
): number | null {
  for (let i = Math.max(0, seen); i < turns.length; i++) {
    if (isAiAuthored(turns[i])) return i;
  }
  return null;
}

/** How many leading turns fold into one row: read turns older than the latest
 *  `keep`. Turns from the unread divider on are never folded. */
export function collapsedTurnCount(
  total: number,
  unreadFrom: number | null,
  keep = 2
): number {
  return Math.max(0, Math.min(unreadFrom ?? total, total - keep));
}
