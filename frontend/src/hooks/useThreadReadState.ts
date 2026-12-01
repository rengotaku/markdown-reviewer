import { useEffect, useRef, useState } from "react";
import {
  collapsedTurnCount,
  firstUnreadAiTurn,
  readSeenTurns,
  threadSeenKey,
  writeSeenTurns,
} from "@/utils/threadReadState";

export interface ThreadReadState {
  /** Turn index (0 = the comment itself) the "ここから未読" line goes before. */
  unreadFrom: number | null;
  /** Leading turns folded into the 「以前の発言」 row. */
  collapsed: number;
}

/** Read state of one open thread. `authors` lists the turns in order (the
 *  comment, then each reply). Mount one per comment (key it by id): the line is
 *  decided from what the browser stored at open, then everything is marked seen.
 *  No stored value (first open, or an upgrade) counts as all read. */
export function useThreadReadState(
  commentId: string,
  authors: ReadonlyArray<string | undefined>,
  root?: string,
  filePath?: string
): ThreadReadState {
  const total = authors.length;
  const key = threadSeenKey(root, filePath, commentId);
  const [initial] = useState(() => {
    const seen = readSeenTurns(key) ?? total;
    return { seen, unreadFrom: firstUnreadAiTurn(authors, seen) };
  });
  const [unreadFrom, setUnreadFrom] = useState<number | null>(initial.unreadFrom);
  const seenRef = useRef(initial.seen);
  const authorsRef = useRef(authors);
  useEffect(() => {
    authorsRef.current = authors;
  });

  useEffect(() => {
    // A turn that arrives while the thread is open (SSE) is unread when it is
    // the AI's; the line stays where it first appeared.
    const idx = firstUnreadAiTurn(authorsRef.current, seenRef.current);
    if (idx !== null) setUnreadFrom((cur) => cur ?? idx);
    seenRef.current = total;
    writeSeenTurns(key, total);
  }, [key, total]);

  return { unreadFrom, collapsed: collapsedTurnCount(total, unreadFrom) };
}
