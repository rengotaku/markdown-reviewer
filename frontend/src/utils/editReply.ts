import type { CommentJSON, CommentReply } from "@/api";

/** The latest reply that came with an edit of the text (#453), or null. */
export function editReplyOf(c: CommentJSON | null | undefined): CommentReply | null {
  return c?.replies?.findLast((r) => Boolean(r.rev_id)) ?? null;
}

/** Whether the edit's revision also answered other comments. Older replies do
 *  not say which of its changes are theirs, so theirs show all of them. */
export function sharesRevision(
  comments: ReadonlyArray<CommentJSON>,
  commentId: string,
  revId: string
): boolean {
  return comments.some(
    (c) => c.id !== commentId && (c.replies ?? []).some((r) => r.rev_id === revId)
  );
}

/** The line to sort a comment by in document order. One whose text the AI's
 *  edit removed or rewrote has no position of its own any more; it goes where
 *  that edit was. `hintLines` is the AI hint's height: `context` counts lines
 *  of the file, `edit_lines` those below the hint. */
export function documentLine(c: CommentJSON, hintLines: number): number {
  if (!c.orphan && c.context) return c.context.line_range[0];
  const lines = editReplyOf(c)?.edit_lines?.[0];
  const line = lines?.new?.[0] ?? lines?.old?.[0];
  return line === undefined ? (c.context?.line_range[0] ?? Infinity) : line + hintLines;
}
