import { createContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import type { CommentJSON } from "@/api";
import { NO_AI_EDITS } from "@/components/tiptap/extensions/AiEditMarks";
import { editHunks, placeHunks } from "@/utils/editHunks";
import { editReplyOf, sharesRevision } from "@/utils/editReply";
import { loadRevisionChange, tooLargeToDiff, type RevisionChange } from "@/utils/revisionChange";
import { scrollTableIntoView } from "@/utils/scrollTableIntoView";

/** The open thread's edit as shown in the text. */
export interface ThreadEdit {
  commentId: string;
  revId: string;
  /** Changes marked in the text, and the one being looked at (0-based). */
  placed: number;
  current: number;
  /** The reply does not say which changes are its own, and the revision
   *  answered other comments too. */
  mixed: boolean;
  move: (dir: 1 | -1) => void;
}

export const ThreadEditContext = createContext<ThreadEdit | null>(null);

interface Options {
  editor: Editor | null;
  /** The open thread, or null when none is being read. */
  comment: CommentJSON | null;
  comments: ReadonlyArray<CommentJSON>;
  path: string | undefined;
  root: string | undefined;
  /** The text as it is being edited, AI hint removed: positions worked out
   *  from the saved file would be off once a block was moved. */
  text: string;
}

/** Marks what the open thread's AI reply changed in the text (#453) and keeps
 *  track of which change is being looked at. */
export function useThreadEdit({ editor, comment, comments, path, root, text }: Options) {
  const reply = editReplyOf(comment);
  const commentId = comment?.id ?? null;
  const revId = reply?.rev_id ?? null;
  const editLines = reply?.edit_lines;
  const key = commentId && revId && path ? JSON.stringify([root ?? "", path, commentId, revId]) : null;

  const [loaded, setLoaded] = useState<{ key: string; change: RevisionChange } | null>(null);
  useEffect(() => {
    if (!key || !path || !revId) return;
    let live = true;
    void loadRevisionChange(path, revId, root).then((change) => {
      if (live) setLoaded({ key, change });
    });
    return () => {
      live = false;
    };
  }, [key, path, revId, root]);
  const change = loaded !== null && loaded.key === key ? loaded.change : null;

  // Compared by value: a refetch of the comments hands over new arrays.
  const editLinesKey = JSON.stringify(editLines ?? null);
  const edits = useMemo(() => {
    if (change?.kind !== "ok" || change.hunks === null) return null;
    if (tooLargeToDiff(change.newText, text)) return null;
    const hunks = editHunks(
      change.oldText,
      change.newText,
      JSON.parse(editLinesKey) ?? undefined
    );
    return placeHunks(hunks, change.newText, text);
  }, [change, editLinesKey, text]);
  const placed = edits?.places.length ?? 0;

  const [position, setPosition] = useState<{ key: string | null; index: number }>({
    key: null,
    index: 0,
  });
  const current = position.key === key ? Math.min(position.index, Math.max(0, placed - 1)) : 0;
  const move = useCallback(
    (dir: 1 | -1) =>
      setPosition({ key, index: Math.min(placed - 1, Math.max(0, current + dir)) }),
    [key, placed, current]
  );

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.commands.setAiEditMarks(edits ? { ...edits, current } : NO_AI_EDITS);
  }, [editor, edits, current]);

  const reveal = useCallback(() => {
    if (!editor || editor.isDestroyed) return;
    const el = editor.view.dom.querySelector<HTMLElement>(
      ".ai-edit-del.is-current, .ai-edit-add.is-current"
    );
    if (!el) return;
    if (!isInView(el)) el.scrollIntoView({ behavior: "smooth", block: "center" });
    scrollTableIntoView(el);
  }, [editor]);

  // Opening a thread and stepping through its changes bring the change into
  // view, once each: a reload of the file must not pull the reader back.
  const viewKey = key && placed > 0 ? `${key}#${current}` : null;
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    if (viewKey === revealed.current) return;
    revealed.current = viewKey;
    if (viewKey === null) return;
    // After the layout the selection itself changes (the pane widens).
    const raf = requestAnimationFrame(reveal);
    return () => cancelAnimationFrame(raf);
  }, [viewKey, reveal]);

  const mixed =
    commentId !== null &&
    revId !== null &&
    !editLines?.length &&
    sharesRevision(comments, commentId, revId);
  const threadEdit = useMemo<ThreadEdit | null>(
    () => (commentId && revId ? { commentId, revId, placed, current, mixed, move } : null),
    [commentId, revId, placed, current, mixed, move]
  );
  return { threadEdit, reveal };
}

function isInView(el: HTMLElement): boolean {
  let box = el.parentElement;
  while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
  const view = box?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
  const rect = el.getBoundingClientRect();
  return rect.top >= view.top && rect.bottom <= view.bottom;
}
