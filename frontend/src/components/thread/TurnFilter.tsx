import type { ComponentType } from "react";
import FormatListBulletedIcon from "@mui/icons-material/FormatListBulleted";
import PersonOutlineIcon from "@mui/icons-material/PersonOutline";
import SmartToyOutlinedIcon from "@mui/icons-material/SmartToyOutlined";
import TaskAltIcon from "@mui/icons-material/TaskAlt";
import type { SvgIconProps } from "@mui/material/SvgIcon";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Tooltip from "@mui/material/Tooltip";
import { TURN_LABEL, type TurnFilterValue } from "../../utils/threadTurn";

/** #430: each button shows an icon and the count, so all four have the same
 *  width and fit the narrow pane. The label is in the tooltip and the
 *  accessible name; the list rows still spell out whose turn it is. */
const OPTIONS: ReadonlyArray<{
  value: TurnFilterValue;
  label: string;
  Icon: ComponentType<SvgIconProps>;
}> = [
  { value: "mine", label: TURN_LABEL.mine, Icon: PersonOutlineIcon },
  { value: "ai", label: TURN_LABEL.ai, Icon: SmartToyOutlinedIcon },
  { value: "done", label: TURN_LABEL.done, Icon: TaskAltIcon },
  { value: "all", label: "全部", Icon: FormatListBulletedIcon },
];

/** #422: the thread list's filter by whose turn it is, with counts. It
 *  replaces the status filter: 完了 is resolved, 全部 is everything. */
export function TurnFilter({
  value,
  onChange,
  counts,
}: {
  value: TurnFilterValue;
  onChange: (next: TurnFilterValue) => void;
  counts: Record<TurnFilterValue, number>;
}) {
  return (
    <ToggleButtonGroup
      exclusive
      size="small"
      value={value}
      // Pressing the selected toggle again reports null; keep the filter.
      onChange={(_, next: TurnFilterValue | null) => {
        if (next) onChange(next);
      }}
      aria-label="スレッドの表示フィルタ"
      data-testid="comment-status-filter"
      sx={{ height: 30, flexShrink: 0 }}
    >
      {OPTIONS.map(({ value: v, label, Icon }) => (
        // disableInteractive: the tooltip closes as the pointer leaves the
        // button, so it never covers the 一覧を畳む toggle right below.
        <Tooltip key={v} title={`${label}（${counts[v]} 件）`} disableInteractive>
          <ToggleButton
            value={v}
            aria-label={`${label}（${counts[v]} 件）を表示`}
            data-testid={`comment-filter-${v}`}
            sx={{
              // Same width for all four up to two-digit counts; a third digit widens.
              minWidth: 46,
              px: 0.5,
              py: 0,
              gap: 0.5,
              fontSize: "0.7rem",
              lineHeight: 1,
              whiteSpace: "nowrap",
            }}
          >
            <Icon sx={{ fontSize: 16 }} aria-hidden />
            <span style={{ fontVariantNumeric: "tabular-nums" }}>{counts[v]}</span>
          </ToggleButton>
        </Tooltip>
      ))}
    </ToggleButtonGroup>
  );
}
