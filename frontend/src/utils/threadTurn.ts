import type { CommentJSON } from "../api/comments";
import { awaitsAiReply } from "./agentActivity";

/** Whose move a thread is waiting on. */
export type Turn = "mine" | "ai" | "done";
export type TurnFilterValue = Turn | "all";

export const TURN_LABEL: Record<Turn, string> = {
  mine: "あなたの番",
  ai: "AI の番",
  done: "完了",
};

/** Resolved is done; otherwise the side that did not write last is up. */
export function turnOf(c: CommentJSON): Turn {
  if (c.status === "resolved") return "done";
  return awaitsAiReply(c) ? "ai" : "mine";
}

/** Turns taken so far: the comment itself plus its replies. */
export function turnCount(c: CommentJSON): number {
  return 1 + (c.replies?.length ?? 0);
}

export function matchesTurn(c: CommentJSON, filter: TurnFilterValue): boolean {
  return filter === "all" || turnOf(c) === filter;
}

export function countByTurn(
  comments: ReadonlyArray<CommentJSON>
): Record<TurnFilterValue, number> {
  const out: Record<TurnFilterValue, number> = { mine: 0, ai: 0, done: 0, all: comments.length };
  for (const c of comments) out[turnOf(c)] += 1;
  return out;
}

/** The thread to open once the listed thread `id` is resolved (#432): the row
 *  after it, else the row before it, else none. `undefined` when `id` is not
 *  one of the listed rows (a global / orphan comment), so the selection stays. */
export function threadAfterResolve(
  listedIds: ReadonlyArray<string>,
  id: string
): string | null | undefined {
  const i = listedIds.indexOf(id);
  if (i === -1) return undefined;
  return listedIds[i + 1] ?? listedIds[i - 1] ?? null;
}

/** The nearest heading's text, without its `#` marks; "" for none. */
export function threadHeading(c: CommentJSON): string {
  if (c.scope === "global") return "";
  const path = c.anchor?.heading_path ?? [];
  const last = path.length > 0 ? path[path.length - 1] : "";
  return last.replace(/^#+\s*/, "").trim();
}

const PROMPT_LINE = /^\s*(➜|\$)/;
const FENCE = /^\s*(```|~~~)/;

/** The first sentence of the first prose line: fenced blocks, terminal prompt
 *  lines and blank lines are skipped. "" when the body holds only those. */
export function firstSentence(body: string): string {
  let inFence = false;
  for (const line of body.split("\n")) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || line.trim() === "" || PROMPT_LINE.test(line)) continue;
    const text = line.trim();
    const m = /^(.*?[。！？])|^(.*?[.!?])(?=\s|$)/.exec(text);
    return (m?.[1] ?? m?.[2] ?? text).trim();
  }
  return "";
}
