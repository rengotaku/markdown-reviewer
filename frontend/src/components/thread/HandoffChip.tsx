import { Chip, Tooltip } from "@mui/material";

/** Marks a reply that passes the comment on instead of answering it (#463). */
export function HandoffChip() {
  return (
    <Tooltip title="応えられずに引き継いだコメントです。「AI へ送信」で元のセッションが対応します">
      <Chip
        label="引き継ぎ"
        size="small"
        color="warning"
        variant="outlined"
        data-testid="comment-reply-handoff"
        sx={{
          height: 18,
          fontSize: "0.65rem",
          flexShrink: 0,
          "& .MuiChip-label": { px: 0.75 },
        }}
      />
    </Tooltip>
  );
}
