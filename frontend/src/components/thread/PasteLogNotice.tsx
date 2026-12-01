import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";

/** Shown under the composer after a paste was wrapped in a log block (#424). */
export function PasteLogNotice({ onUndo }: { onUndo: () => void }) {
  return (
    <Box
      role="status"
      data-testid="paste-log-notice"
      sx={{ display: "flex", alignItems: "center", gap: 0.5, px: 0.5 }}
    >
      <Typography variant="caption" color="text.secondary">
        ログとして囲みました
      </Typography>
      <Button
        size="small"
        onClick={onUndo}
        data-testid="paste-log-undo"
        sx={{ minWidth: 0, py: 0, fontSize: "0.7rem" }}
      >
        元に戻す
      </Button>
    </Box>
  );
}
