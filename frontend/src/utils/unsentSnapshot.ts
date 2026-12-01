/** What the last "AI へ送信" handed over for one file (#424): when, and how
 *  what each open thread held. Kept in the browser so a reload still
 *  knows which replies the AI has not been sent. */
export interface SentSnapshot {
  /** ms epoch of the send. */
  at: number;
  /** Thread fingerprint (see `threadFingerprint`) per thread id at that moment. */
  turns: ReadonlyMap<string, string>;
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
    const map = new Map<string, string>();
    for (const [id, v] of Object.entries(turns)) {
      if (typeof v === "string") map.set(id, v);
      // Older snapshots kept a turn count only: it never matches a fingerprint,
      // so those threads read as unsent.
      else if (typeof v === "number" && Number.isFinite(v)) map.set(id, `count:${v}`);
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
