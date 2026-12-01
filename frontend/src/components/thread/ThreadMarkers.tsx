import { useEffect, useRef } from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Typography from "@mui/material/Typography";

/** 「ここから未読」: scrolls itself to the top of the thread's scroll box when
 *  it appears. The scroll is deferred a tick so it lands after the reader
 *  resets the box to its top for a newly opened thread. */
export function UnreadDivider() {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const t = setTimeout(() => ref.current?.scrollIntoView?.({ block: "start" }), 0);
    return () => clearTimeout(t);
  }, []);
  return (
    <Box
      ref={ref}
      role="separator"
      data-testid="thread-unread-divider"
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1,
        my: 0.75,
        color: "error.main",
        "&::before, &::after": {
          content: '""',
          flex: 1,
          borderTop: "1px solid",
          borderColor: "error.main",
        },
      }}
    >
      <Typography variant="caption" sx={{ fontWeight: 700 }}>
        ここから未読
      </Typography>
    </Box>
  );
}

/** 「以前の発言 N 件を表示」: the folded read turns, opened by a click. */
export function CollapsedTurnsRow({
  count,
  onExpand,
}: {
  count: number;
  onExpand: () => void;
}) {
  return (
    <ButtonBase
      onClick={onExpand}
      data-testid="thread-collapsed-turns"
      sx={{
        display: "block",
        width: "100%",
        textAlign: "center",
        py: 0.5,
        mb: 0.5,
        borderRadius: 1,
        bgcolor: "action.hover",
        color: "text.secondary",
        "&:hover": { bgcolor: "action.selected" },
      }}
    >
      <Typography variant="caption">以前の発言 {count} 件を表示</Typography>
    </ButtonBase>
  );
}
