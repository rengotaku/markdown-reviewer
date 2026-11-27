import { Box, Typography } from "@mui/material";
import type { CommentJSON } from "../../api/comments";
import {
  TURN_LABEL,
  firstSentence,
  threadHeading,
  turnCount,
  turnOf,
  type Turn,
} from "../../utils/threadTurn";

const TURN_COLOR: Record<Turn, string> = {
  mine: "warning.main",
  ai: "info.main",
  done: "success.main",
};

const ellipsis = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } as const;

/** #422: a thread row's two lines. Title: the nearest heading and the body's
 *  first sentence. Meta: turn count and whose turn it is. */
export function ThreadRowText({ comment: c }: { comment: CommentJSON }) {
  const heading = threadHeading(c);
  const turn = turnOf(c);
  return (
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Box sx={{ display: "flex", alignItems: "baseline", gap: 0.75, minWidth: 0 }}>
        {heading && (
          <Typography
            variant="caption"
            color="text.secondary"
            data-testid="comment-row-heading"
            sx={{ ...ellipsis, flexShrink: 1, maxWidth: "45%" }}
          >
            {heading}
          </Typography>
        )}
        <Typography
          variant="body2"
          data-testid="comment-row-body"
          sx={{ ...ellipsis, flex: 1, minWidth: 0 }}
        >
          {firstSentence(c.body)}
        </Typography>
      </Box>
      <Box
        sx={{ display: "flex", gap: 1, alignItems: "center" }}
        data-testid="comment-row-meta"
      >
        <Typography variant="caption" color="text.secondary" data-testid="comment-row-turns">
          {turnCount(c)} 往復
        </Typography>
        <Typography
          variant="caption"
          data-testid="comment-row-turn"
          data-turn={turn}
          sx={{ color: TURN_COLOR[turn], fontWeight: 600 }}
        >
          {TURN_LABEL[turn]}
        </Typography>
      </Box>
    </Box>
  );
}
