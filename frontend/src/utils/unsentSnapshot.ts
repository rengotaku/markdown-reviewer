/** What the last "AI へ送信" handed over for one file (#424): when, and how
 *  many turns each open thread had. Kept in the browser so a reload still
 *  knows which replies the AI has not been sent. */
export interface SentSnapshot {
  /** ms epoch of the send. */
  at: number;
  /** Turn count (the comment plus its replies) per thread id at that moment. */
  turns: ReadonlyMap<string, number>;
}

const KEY_PREFIX = "mr.sentSnapshot.";

/** `trackingKey` is `${root}:${filePath}`; empty (no file) has nothing to keep. */
export function sentSnapshotKey(trackingKey: string): string {
  return `${KEY_PREFIX}${trackingKey}`;
}

export function readSentSnapshot(trackingKey: string): SentSnapshot | null {
  if (!trackingKey) return null;
  try {
    const raw = window.localStorage.getItem(sentSnapshotKey(trackingKey));
    if (raw === null) return null;
    const data: unknown = JSON.parse(raw);
    if (typeof data !== "object" || data === null) return null;
    const { at, turns } = data as { at?: unknown; turns?: unknown };
    if (typeof at !== "number" || typeof turns !== "object" || turns === null) return null;
    const map = new Map<string, number>();
    for (const [id, n] of Object.entries(turns)) {
      if (typeof n === "number" && Number.isFinite(n)) map.set(id, n);
    }
    return { at, turns: map };
  } catch {
    return null;
  }
}

export function writeSentSnapshot(trackingKey: string, snapshot: SentSnapshot): void {
  if (!trackingKey) return;
  try {
    window.localStorage.setItem(
      sentSnapshotKey(trackingKey),
      JSON.stringify({ at: snapshot.at, turns: Object.fromEntries(snapshot.turns) })
    );
  } catch {
    // Storage may be blocked or full; the counts then restart after a reload.
  }
}
