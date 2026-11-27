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
  | { kind: "ok"; prev: RevisionMeta; oldText: string; newText: string; hunks: number }
  /** The revision before it is gone (revisions are capped) or it is the first. */
  | { kind: "no-prev" }
  | { kind: "error" };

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
    hunks: countHunks(lineDiff(oldRev.content, newRev.content)),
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
  return p;
}

/** Test seam. */
export function clearRevisionChangeCache(): void {
  cache.clear();
}
