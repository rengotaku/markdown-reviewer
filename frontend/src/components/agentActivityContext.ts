import { createContext } from "react";

/** What the comment cards need to know about the AI session (#360). Passed
 *  through context so every rail mode (aligned / list / icons) gets it
 *  without threading props through each layout. */
export interface AgentCardActivity {
  /** New AI replies per comment id since that work began. */
  newReplies: ReadonlyMap<string, number>;
  /** Turn count per open comment id the last send handed over (#366, #424).
   *  A thread outside it, or with more turns, has something the AI has not
   *  been sent. */
  sentIds: ReadonlyMap<string, string> | null;
  /** When that send happened (ms epoch). */
  sentAt: number | null;
}

export const AgentActivityContext = createContext<AgentCardActivity>({
  newReplies: new Map(),
  sentIds: null,
  sentAt: null,
});
