import { getRevision, listRevisions, type RevisionMeta } from "@/api";
import { lineDiff, type DiffRow } from "./lineDiff";

/** Contiguous runs of added / deleted lines: one run is one changed place. */
export function countHunks(rows: ReadonlyArray<DiffRow>): number {
  let hunks = 0;
  let inHunk = false;
  for (const row of rows) {
    const changed = row.type !== "equal";
    if (changed && !inHunk) hunks++;
    inHunk = changed;
  }
  return hunks;
}

export type RevisionChange =
  /** `hunks` is null when the texts are too large to diff while opening a thread. */
  | { kind: "ok"; prev: RevisionMeta; oldText: string; newText: string; hunks: number | null }
  /** The revision before it is gone (revisions are capped) or it is the first. */
  | { kind: "no-prev" }
  | { kind: "error" };

/** Above this many line pairs (old lines x new lines) the line diff is skipped
 *  when a thread opens: it is O(n*m) and would freeze the page. */
export const MAX_DIFF_CELLS = 4_000_000;
/** Revision changes kept; the oldest is dropped past this. */
export const MAX_CACHE_ENTRIES = 20;

const lineCount = (text: string) => text.split("\n").length;

/** Whether a line diff of the two would take too long while a thread opens. */
export const tooLargeToDiff = (a: string, b: string) =>
  lineCount(a) * lineCount(b) > MAX_DIFF_CELLS;

const cache = new Map<string, Promise<RevisionChange>>();

async function load(path: string, revId: string, root?: string): Promise<RevisionChange> {
  const { revisions } = await listRevisions(path, root);
  const idx = revisions.findIndex((r) => r.id === revId);
  // Newest first, so the previous revision is the next entry.
  if (idx < 0 || idx + 1 >= revisions.length) return { kind: "no-prev" };
  const prev = revisions[idx + 1];
  const [oldRev, newRev] = await Promise.all([
    getRevision(path, prev.id, root),
    getRevision(path, revId, root),
  ]);
  return {
    kind: "ok",
    prev,
    oldText: oldRev.content,
    newText: newRev.content,
    hunks: tooLargeToDiff(oldRev.content, newRev.content)
      ? null
      : countHunks(lineDiff(oldRev.content, newRev.content)),
  };
}

/** What revision `revId` changed against the one before it. Cached per
 *  revision (a revision never changes); a failure is not cached. */
export function loadRevisionChange(
  path: string,
  revId: string,
  root?: string
): Promise<RevisionChange> {
  const key = `${root ?? ""}\u0000${path}\u0000${revId}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const p = load(path, revId, root).catch((): RevisionChange => {
    cache.delete(key);
    return { kind: "error" };
  });
  cache.set(key, p);
  if (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return p;
}

/** Test seam. */
export function clearRevisionChangeCache(): void {
  cache.clear();
}
