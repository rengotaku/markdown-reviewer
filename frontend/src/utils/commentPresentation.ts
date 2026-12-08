/** Presentation helpers shared by the comment list and the editor popovers. */

/** The author value the mr CLI wrote for the AI before the `ai` flag existed
 *  (#441). Data stored that way still counts as the AI's. */
export const AI_AUTHOR = "ai";

/** Who wrote one turn (a comment or a reply): the display name, and whether an
 *  AI wrote it. #441: the flag decides, so an AI may post under any name. */
export interface TurnAuthor {
  author?: string;
  ai?: boolean;
}

/** Comments are written by an AI and by people, alternating. */
export const isAiAuthored = (turn?: TurnAuthor): boolean =>
  turn?.ai === true || turn?.author === AI_AUTHOR;

/** The text standing in for an avatar: "AI" for the AI and "R" (reviewer)
 *  for anyone else. #364: mr is used by one person, so telling reviewers apart
 *  by name isn't worth the width; the name is on the badge's hover instead. */
export function authorInitials(turn?: TurnAuthor): string {
  if (isAiAuthored(turn)) return "AI";
  return (turn?.author ?? "").trim() ? "R" : "?";
}

/** #364: the one colour that stands for an author, shared by the avatar badge
 *  and the stripe on that author's thread entries: red for the AI, blue for
 *  the reviewer (MUI palette keys). */
export function authorColor(turn?: TurnAuthor): "error.main" | "primary.main" {
  return isAiAuthored(turn) ? "error.main" : "primary.main";
}

/**
 * "3 日前" for a comment's date. Comments carry a date, not a timestamp
 * (`todayISO()` on write), so the resolution stops at days — anything from
 * today reads as 今日 rather than being invented into hours.
 */
export function relativeDate(date: string | undefined, now = new Date()): string {
  if (!date) return "";
  const then = new Date(`${date}T00:00:00`);
  if (Number.isNaN(then.getTime())) return date;
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const days = Math.round((startOfToday - then.getTime()) / 86_400_000);
  if (days <= 0) return "今日";
  if (days === 1) return "昨日";
  if (days < 7) return `${days} 日前`;
  if (days < 30) return `${Math.floor(days / 7)} 週間前`;
  if (days < 365) return `${Math.floor(days / 30)} か月前`;
  return `${Math.floor(days / 365)} 年前`;
}
