import { Box, ButtonBase, Typography } from "@mui/material";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";

/** One-line bar above the thread list that folds the list away so the open
 *  thread gets the whole pane (#421). */
export function ListCollapseToggle({
  collapsed,
  count,
  onToggle,
}: {
  collapsed: boolean;
  count: number;
  onToggle: () => void;
}) {
  return (
    <ButtonBase
      onClick={onToggle}
      aria-expanded={!collapsed}
      aria-label={collapsed ? "スレッド一覧を開く" : "スレッド一覧を畳む"}
      data-testid="comment-list-collapse-toggle"
      sx={{
        width: "100%",
        flexShrink: 0,
        justifyContent: "flex-start",
        px: 1,
        py: 0.25,
        gap: 0.5,
        borderBottom: "1px solid",
        borderColor: "divider",
      }}
    >
      {collapsed ? <ExpandMoreIcon fontSize="small" /> : <ExpandLessIcon fontSize="small" />}
      <Box component="span" sx={{ display: "inline-flex" }}>
        <Typography variant="caption" color="text.secondary">
          {collapsed ? `一覧を開く（${count}）` : "一覧を畳む"}
        </Typography>
      </Box>
    </ButtonBase>
  );
}
