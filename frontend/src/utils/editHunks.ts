import type { EditLines } from "@/api/comments";
import { gutterUnits, lineOwners } from "./diffGutterMarks";
import { splitPreamble } from "./frontmatter";
import { lineDiff, type DiffRow } from "./lineDiff";

// Turns "the revision an AI reply made" into "what that reply changed, and
// where it is in the text on screen" (#453).
//
// One `mr apply` answers several comments with one revision, so the revision's
// diff is first cut down to the lines the reply recorded as its own
// (`edit_lines`), then carried to the current text, which may have been edited
// since. A change that cannot be carried over is left out, never guessed.

/** A deleted line, an added line, or a line rewritten into another. */
interface Entry {
  del: DiffRow | null;
  add: DiffRow | null;
  /** The new text's line at or after this entry (1-based). */
  at: number;
  /** The deleted line went on from a line above it that is still there, with
   *  no blank line between: the tail of a paragraph, not one of its own. */
  tail: boolean;
}

/** One changed place: consecutive lines changed together. */
export interface EditHunk {
  entries: Entry[];
  /** The text was only removed. */
  deletion: boolean;
}

const isBlank = (text: string) => text.trim() === "";

/** Character pairs shared by the two lines, 0-1 (Dice). */
function similarity(a: string, b: string): number {
  const pairs = (s: string) => {
    const t = s.trim();
    return new Set(Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2)));
  };
  const [x, y] = [pairs(a), pairs(b)];
  if (x.size + y.size === 0) return a.trim() !== "" && a.trim() === b.trim() ? 1 : 0;
  let common = 0;
  for (const p of x) if (y.has(p)) common += 1;
  return (2 * common) / (x.size + y.size);
}

/** Below this two lines are a deletion and an addition, not a rewrite. */
const SAME_LINE_MIN = 0.3;
/** Line pairs above which rewritten lines are matched by position instead. */
const MAX_PAIRS = 10_000;

/** For each deleted line, the added line it was rewritten into (or -1), in
 *  order and never crossing. */
function matchLines(dels: DiffRow[], adds: DiffRow[]): number[] {
  const n = dels.length;
  const m = adds.length;
  if (n * m > MAX_PAIRS) return dels.map((_, i) => (i < m ? i : -1));
  const score = dels.map((d) => adds.map((a) => similarity(d.text, a.text)));
  const best = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  const pairScore = (i: number, j: number) =>
    score[i][j] >= SAME_LINE_MIN ? score[i][j] + best[i + 1][j + 1] : -1;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], pairScore(i, j));
    }
  }
  const match = new Array<number>(n).fill(-1);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (pairScore(i, j) === best[i][j]) match[i++] = j++;
    else if (best[i + 1][j] === best[i][j]) i++;
    else j++;
  }
  return match;
}

function toEntries(rows: DiffRow[], lineAfter: number): Entry[] {
  const dels = rows.filter((r) => r.type === "del");
  const adds = rows.filter((r) => r.type === "add");
  const entries: Entry[] = [];
  let next = 0;
  const flushAdds = (until: number) => {
    while (next < until) entries.push({ del: null, add: adds[next++], at: 0, tail: false });
  };
  matchLines(dels, adds).forEach((j, i) => {
    if (j === -1) {
      entries.push({ del: dels[i], add: null, at: 0, tail: false });
      return;
    }
    flushAdds(j);
    entries.push({ del: dels[i], add: adds[j], at: 0, tail: false });
    next = j + 1;
  });
  flushAdds(adds.length);
  let at = lineAfter;
  for (let k = entries.length - 1; k >= 0; k--) {
    at = entries[k].add?.newLine ?? at;
    entries[k].at = at;
  }
  return entries;
}

/** The changed places between two texts. With `editLines`, only those the
 *  reply recorded as its own; without (older replies), all of them. */
export function editHunks(
  oldText: string,
  newText: string,
  editLines?: ReadonlyArray<EditLines>
): EditHunk[] {
  const within = (side: "old" | "new", line: number | null | undefined) =>
    line != null &&
    (editLines ?? []).some((e) => {
      const range = e[side];
      return range !== undefined && range[0] <= line && line <= range[1];
    });
  const isOwn = (e: Entry) =>
    !editLines?.length || within("old", e.del?.oldLine) || within("new", e.add?.newLine);

  const rows = lineDiff(oldText, newText);
  const tails = new Set<number>();
  let continues = false;
  for (const row of rows) {
    if (row.type === "add") continue;
    if (isBlank(row.text)) continues = false;
    else if (row.type === "equal") continues = true;
    else if (continues) tails.add(row.oldLine as number);
  }
  const lastLine = rows.reduce((max, r) => Math.max(max, r.newLine ?? 0), 0);
  const hunks: EditHunk[] = [];
  const push = (entries: Entry[]) => {
    const shown = entries.filter((e) => !isBlank(e.del?.text ?? "") || !isBlank(e.add?.text ?? ""));
    if (shown.length === 0) return;
    hunks.push({ entries, deletion: shown.every((e) => isBlank(e.add?.text ?? "")) });
  };
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].type === "equal") continue;
    let end = i;
    while (end < rows.length && rows[end].type !== "equal") end++;
    let own: Entry[] = [];
    for (const entry of toEntries(rows.slice(i, end), rows[end]?.newLine ?? lastLine + 1)) {
      entry.tail = entry.del?.oldLine != null && tails.has(entry.del.oldLine);
      if (isOwn(entry)) {
        own.push(entry);
      } else {
        push(own);
        own = [];
      }
    }
    push(own);
    i = end;
  }
  return hunks;
}

/** Where a hunk goes on screen, in gutterUnits() indices of the body. */
export interface EditPlace {
  /** Units holding the new text. `oldText` is the unit's markdown before the
   *  change, for marking the characters that differ; null when unknown. */
  units: { index: number; oldText: string | null }[];
  /** The removed lines, as written in the markdown, grouped by the unit they
   *  are drawn next to. */
  removed: { lines: string[]; anchor: Anchor }[];
}

export interface Anchor {
  unit: number;
  side: "before" | "after";
}

export interface PlacedEdits {
  /** One per hunk that could be placed, in document order. */
  places: EditPlace[];
  unitCount: number;
  groupSizes: number[];
}

/** version line (1-based) -> line of `current`, for the lines still there. */
function lineMap(version: string, current: string): (line: number) => number | null {
  if (version === current) return (line) => line;
  const map = new Map<number, number>();
  for (const r of lineDiff(version, current)) {
    if (r.type === "equal") map.set(r.oldLine as number, r.newLine as number);
  }
  return (line) => map.get(line) ?? null;
}

const LIST_LINE = /^\s*([-*+]|\d+[.)])\s/;
const TABLE_LINE = /^\s*\|/;

/** The unit type a removed line would have been, when that decides whether it
 *  belongs at the end of the list / table above it. */
function rowType(line: string): string | null {
  if (TABLE_LINE.test(line)) return "tr_open";
  return LIST_LINE.test(line) ? "list_item_open" : null;
}

/**
 * Finds each hunk in `current` (the file as saved, AI hint removed).
 * `version` is the revision the hunks were computed against.
 */
export function placeHunks(
  hunks: ReadonlyArray<EditHunk>,
  version: string,
  current: string
): PlacedEdits {
  const { preamble, body } = splitPreamble(current);
  const offset = preamble.split("\n").length - 1;
  const { ranges, groupSizes } = gutterUnits(body);
  const owners = lineOwners(ranges);
  const toCurrent = lineMap(version, current);
  const versionLines = version.split("\n");
  const unitAt = (versionLine: number): number | null => {
    const line = toCurrent(versionLine);
    const owner = line === null ? -1 : (owners[line - 1 - offset] ?? -1);
    return owner === -1 ? null : owner;
  };
  /** The nearest unit from `line` on, walking by `step`. */
  const nearestUnit = (line: number, step: 1 | -1): number | null => {
    for (let l = line; l >= 1 && l <= versionLines.length; l += step) {
      const unit = unitAt(l);
      if (unit !== null) return unit;
    }
    return null;
  };

  /** Where a line that was not rewritten into another goes. `inside` when the
   *  block it was part of is still there. */
  const deletedAt = (entry: Entry): { anchor: Anchor; inside: boolean } | null => {
    const next = nearestUnit(entry.at, 1);
    const prev = nearestUnit(entry.at - 1, -1);
    const type = rowType(entry.del?.text ?? "");
    const lastLineOfParagraph =
      type === null && entry.tail && prev !== null && ranges[prev].type === "paragraph_open";
    if (prev !== null && (next === prev || lastLineOfParagraph)) {
      return { anchor: { unit: prev, side: "before" }, inside: true };
    }
    // The last row / item stays with the table / list above it.
    const endsRowsAbove =
      type !== null &&
      prev !== null &&
      ranges[prev].type === type &&
      (next === null || ranges[next].type !== type);
    if (prev !== null && (next === null || endsRowsAbove)) {
      return { anchor: { unit: prev, side: "after" }, inside: false };
    }
    return next === null ? null : { anchor: { unit: next, side: "before" }, inside: false };
  };

  const places: EditPlace[] = [];
  for (const hunk of hunks) {
    const units = new Set<number>();
    const removed: EditPlace["removed"] = [];
    const remove = (line: string, anchor: Anchor) => {
      const last = removed[removed.length - 1];
      if (last?.anchor.unit === anchor.unit && last.anchor.side === anchor.side) {
        last.lines.push(line);
      } else {
        removed.push({ lines: [line], anchor });
      }
    };
    let lost = false;
    for (const entry of hunk.entries) {
      const del = entry.del && !isBlank(entry.del.text) ? entry.del.text : null;
      if (entry.add && !isBlank(entry.add.text)) {
        const unit = unitAt(entry.add.newLine as number);
        // Edited again since: the text this reply wrote is no longer there.
        if (unit === null) {
          lost = true;
          break;
        }
        units.add(unit);
        if (del !== null) remove(del, { unit, side: "before" });
      } else if (del !== null) {
        const place = deletedAt(entry);
        if (!place) continue;
        if (place.inside) units.add(place.anchor.unit);
        remove(del, place.anchor);
      }
    }
    if (lost || (units.size === 0 && removed.length === 0)) continue;
    places.push({
      units: [...units].map((index) => ({
        index,
        oldText: oldUnitText(hunk, index, versionLines, unitAt),
      })),
      removed,
    });
  }
  return { places, unitCount: ranges.length, groupSizes };
}

/** The unit's markdown before the hunk rewrote it. */
function oldUnitText(
  hunk: EditHunk,
  unit: number,
  versionLines: string[],
  unitAt: (line: number) => number | null
): string | null {
  const byNewLine = new Map(hunk.entries.flatMap((e) => (e.add ? [[e.add.newLine, e] as const] : [])));
  const lines: string[] = [];
  let rewritten = false;
  versionLines.forEach((text, i) => {
    if (unitAt(i + 1) !== unit) return;
    const entry = byNewLine.get(i + 1);
    if (!entry) lines.push(text);
    else if (entry.del) {
      lines.push(entry.del.text);
      rewritten = true;
    }
  });
  return rewritten ? lines.join("\n") : null;
}
