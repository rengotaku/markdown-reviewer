import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { CommentAuthor } from "../CommentAuthor";

/** The lead of one turn's bar: its number, who wrote it, and when. */
export function TurnHeader({
  turn,
  author,
  ai,
  time,
}: {
  turn: number;
  author?: string;
  ai?: boolean;
  time: string;
}) {
  return (
    <Box
      data-testid="turn-header"
      sx={{ display: "flex", alignItems: "center", gap: 0.75, minWidth: 0 }}
    >
      <Typography
        variant="caption"
        color="text.secondary"
        data-testid="turn-number"
        sx={{ fontWeight: 700, flexShrink: 0 }}
      >
        #{turn}
      </Typography>
      <CommentAuthor author={author} ai={ai} />
      {time && (
        <Typography
          variant="caption"
          color="text.secondary"
          data-testid="turn-time"
          sx={{ flexShrink: 0 }}
        >
          {time}
        </Typography>
      )}
    </Box>
  );
}
