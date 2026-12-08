import { useEffect, useRef, useState } from "react";
import type { TurnAuthor } from "@/utils/commentPresentation";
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

/** Read state of one open thread. `turns` lists who wrote each turn in order (the
 *  comment, then each reply). Mount one per comment (key it by id): the line is
 *  decided from what the browser stored at open, then everything is marked seen.
 *  No stored value (first open, or an upgrade) counts as all read. */
export function useThreadReadState(
  commentId: string,
  turns: ReadonlyArray<TurnAuthor>,
  root?: string,
  filePath?: string
): ThreadReadState {
  const total = turns.length;
  const key = threadSeenKey(root, filePath, commentId);
  const [initial] = useState(() => {
    const seen = readSeenTurns(key) ?? total;
    return { seen, unreadFrom: firstUnreadAiTurn(turns, seen) };
  });
  const [unreadFrom, setUnreadFrom] = useState<number | null>(initial.unreadFrom);
  const seenRef = useRef(initial.seen);
  const turnsRef = useRef(turns);
  useEffect(() => {
    turnsRef.current = turns;
  });

  useEffect(() => {
    // A turn that arrives while the thread is open (SSE) is unread when it is
    // the AI's; the line stays where it first appeared.
    const idx = firstUnreadAiTurn(turnsRef.current, seenRef.current);
    if (idx !== null) setUnreadFrom((cur) => cur ?? idx);
    seenRef.current = total;
    writeSeenTurns(key, total);
  }, [key, total]);

  return { unreadFrom, collapsed: collapsedTurnCount(total, unreadFrom) };
}
