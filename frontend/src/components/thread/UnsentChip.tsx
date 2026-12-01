import Chip from "@mui/material/Chip";

/** Marks a thread or reply the AI has not been sent yet (#424); the header's
 *  「AI へ送信」 hands it over. */
export function UnsentChip({ testid = "unsent-chip" }: { testid?: string }) {
  return (
    <Chip
      label="未送信"
      size="small"
      variant="outlined"
      data-testid={testid}
      sx={{
        height: 18,
        fontSize: "0.65rem",
        flexShrink: 0,
        "& .MuiChip-label": { px: 0.75 },
      }}
    />
  );
}
