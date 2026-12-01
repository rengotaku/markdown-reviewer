import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { useElapsedMs } from "@/hooks/useElapsed";
import { pulseSx } from "../pulseSx";

/** A send nobody answered for this long stops claiming the AI is writing
 *  (the session may be gone; the reload-proof send time would count on). */
export const AI_WAITING_MAX_MS = 30 * 60_000;

/** 「AI が返信を書いています · N 秒」 from the send time until the AI's turn
 *  arrives (#424). The composer stays open meanwhile. */
export function AiWaitingIndicator({ since }: { since: number }) {
  const ms = useElapsedMs(since);
  if (ms === null || ms > AI_WAITING_MAX_MS) return null;
  const sec = Math.floor(ms / 1000);
  return (
    <Typography
      variant="caption"
      data-testid="comment-awaiting-ai"
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 0.75,
        mt: 0.75,
        pl: 1,
        borderLeft: "2px solid",
        borderColor: "warning.main",
        color: "warning.main",
      }}
    >
      <Box
        component="span"
        sx={[{ width: 6, height: 6, borderRadius: "50%", bgcolor: "warning.main" }, pulseSx]}
      />
      AI が返信を書いています · {sec} 秒
    </Typography>
  );
}
