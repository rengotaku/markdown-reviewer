import { useEffect, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { DiffView } from "../DiffView";
import { loadRevisionChange, type RevisionChange } from "@/utils/revisionChange";

interface Props {
  revId: string;
  filePath: string;
  root?: string;
}

const NO_PREV_HINT =
  "1 つ前の版が残っていないため比べられません（版は直近 20 件まで保存されます）";

/** Under an AI reply that edited the body (`rev_id`): how many places changed
 *  and a button for the diff against the previous revision. The revisions are
 *  fetched when this renders, so only the thread being read pays for it. */
export function AiEditSummary({ revId, filePath, root }: Props) {
  const [change, setChange] = useState<RevisionChange | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    void loadRevisionChange(filePath, revId, root).then((c) => {
      if (live) setChange(c);
    });
    return () => {
      live = false;
    };
  }, [filePath, revId, root]);

  const label = change?.kind === "ok" && change.hunks !== null ? `本文を ${change.hunks} か所変更` : "本文を変更";
  const disabledHint =
    change === null
      ? "読み込み中です"
      : change.kind === "no-prev"
        ? NO_PREV_HINT
        : change.kind === "error"
          ? "版を取得できませんでした"
          : null;

  return (
    <Box
      data-testid="ai-edit-summary"
      sx={{ display: "flex", alignItems: "center", gap: 1, mt: 0.5 }}
    >
      <Typography variant="caption" color="text.secondary" data-testid="ai-edit-label">
        {label}
      </Typography>
      <Tooltip title={disabledHint ?? ""} disableHoverListener={!disabledHint}>
        <span>
          <Button
            size="small"
            disabled={disabledHint !== null}
            onClick={() => setOpen(true)}
            data-testid="ai-edit-diff-button"
            sx={{ minWidth: "auto", py: 0 }}
          >
            差分を見る
          </Button>
        </span>
      </Tooltip>
      {change?.kind === "ok" && (
        <Dialog
          open={open}
          onClose={() => setOpen(false)}
          fullWidth
          maxWidth="md"
          data-testid="ai-edit-diff-dialog"
        >
          <DialogTitle>
            {label}（{change.prev.id} → {revId}）
          </DialogTitle>
          <DialogContent dividers sx={{ p: 0, height: "60vh" }}>
            <DiffView
              oldText={change.oldText}
              newText={change.newText}
              revisions={[change.prev]}
              selectedRevId={change.prev.id}
              onSelectRevision={() => {}}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setOpen(false)}>閉じる</Button>
          </DialogActions>
        </Dialog>
      )}
    </Box>
  );
}
