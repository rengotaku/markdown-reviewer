import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import { TURN_LABEL, type TurnFilterValue } from "../../utils/threadTurn";

/** `short` is what the button shows; the pane is narrow, and the full
 *  `label` with a count overflows it (#428). The full label stays in the
 *  tooltip and the accessible name. */
const OPTIONS: ReadonlyArray<{ value: TurnFilterValue; label: string; short: string }> = [
  { value: "mine", label: TURN_LABEL.mine, short: "あなた" },
  { value: "ai", label: TURN_LABEL.ai, short: "AI" },
  { value: "done", label: TURN_LABEL.done, short: "完了" },
  { value: "all", label: "全部", short: "全部" },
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
      {OPTIONS.map(({ value: v, label, short }) => (
        <ToggleButton
          key={v}
          value={v}
          aria-label={`${label}（${counts[v]} 件）を表示`}
          title={`${label}（${counts[v]} 件）`}
          data-testid={`comment-filter-${v}`}
          sx={{ px: 0.75, py: 0, fontSize: "0.7rem", lineHeight: 1, whiteSpace: "nowrap" }}
        >
          {short}
          <span style={{ marginLeft: 4, fontVariantNumeric: "tabular-nums" }}>{counts[v]}</span>
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}
