import { useContext, useEffect, useMemo, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { DiffView } from "../DiffView";
import type { EditLines } from "@/api/comments";
import { ThreadEditContext, type ThreadEdit } from "@/hooks/useThreadEdit";
import { editHunks, type EditHunk } from "@/utils/editHunks";
import { loadRevisionChange, type RevisionChange } from "@/utils/revisionChange";

interface Props {
  revId: string;
  filePath: string;
  root?: string;
  /** The comment this reply answers; with the open thread's own edit, the
   *  changes can be stepped through in the text (#453). */
  commentId?: string;
  /** The lines of the edit made for this comment; absent on older replies. */
  editLines?: EditLines[];
}

const NO_PREV_HINT =
  "1 つ前の版が残っていないため比べられません（版は直近 20 件まで保存されます）";

/** Under an AI reply that edited the body (`rev_id`): how many places changed
 *  for this comment, the buttons that step through them in the text, and one for the diff against the previous revision. The revisions are
 *  fetched when this renders, so only the thread being read pays for it. */
export function AiEditSummary({ revId, filePath, root, commentId, editLines }: Props) {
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

  const { own, hasOthers } = useMemo(() => {
    if (change?.kind !== "ok" || change.hunks === null) return { own: [], hasOthers: false };
    const lines = (hunks: EditHunk[]) => hunks.reduce((n, h) => n + h.entries.length, 0);
    const mine = editHunks(change.oldText, change.newText, editLines);
    const all = editLines?.length ? editHunks(change.oldText, change.newText) : mine;
    return { own: mine, hasOthers: lines(mine) < lines(all) };
  }, [change, editLines]);
  const threadEdit = useContext(ThreadEditContext);
  const shown =
    threadEdit !== null && threadEdit.commentId === commentId && threadEdit.revId === revId
      ? threadEdit
      : null;

  const verb = own.length > 0 && own.every((h) => h.deletion) ? "削除" : "変更";
  const label = own.length > 0 ? `本文を ${own.length} か所${verb}` : "本文を変更";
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
      sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", columnGap: 1, mt: 0.5 }}
    >
      <Typography variant="caption" color="text.secondary" data-testid="ai-edit-label">
        {label}
      </Typography>
      {shown && shown.placed > 0 && <EditPager edit={shown} />}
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
      {shown && own.length > 0 && (
        <EditNote edit={shown} total={own.length} />
      )}
      {change?.kind === "ok" && (
        <Dialog
          open={open}
          onClose={() => setOpen(false)}
          fullWidth
          maxWidth="md"
          data-testid="ai-edit-diff-dialog"
        >
          <DialogTitle>
            {hasOthers ? "この回の変更すべて（ほかのコメントの分も含む）" : label}
            （{change.prev.id} → {revId}）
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

/** ‹ 1 / 2 ›: steps through the changes marked in the text. */
function EditPager({ edit }: { edit: ThreadEdit }) {
  return (
    <Box data-testid="ai-edit-pager" sx={{ display: "flex", alignItems: "center" }}>
      <IconButton
        size="small"
        aria-label="前の変更箇所"
        disabled={edit.current === 0}
        onClick={() => edit.move(-1)}
        sx={{ p: 0.25 }}
      >
        <ChevronLeftIcon fontSize="small" />
      </IconButton>
      <Typography variant="caption" aria-live="polite" sx={{ fontVariantNumeric: "tabular-nums" }}>
        {edit.current + 1} / {edit.placed}
      </Typography>
      <IconButton
        size="small"
        aria-label="次の変更箇所"
        disabled={edit.current >= edit.placed - 1}
        onClick={() => edit.move(1)}
        sx={{ p: 0.25 }}
      >
        <ChevronRightIcon fontSize="small" />
      </IconButton>
    </Box>
  );
}

/** Says so when the marks in the text are not exactly this comment's changes. */
function EditNote({ edit, total }: { edit: ThreadEdit; total: number }) {
  const notes = [
    edit.mixed && "同じ回に直したほかのコメントの分も含みます",
    edit.placed < total &&
      (edit.placed === 0
        ? "その後さらに変わったため、本文には表示できません"
        : `${total - edit.placed} か所は、その後さらに変わったため本文に表示できません`),
  ].filter(Boolean);
  if (notes.length === 0) return null;
  return (
    <Typography
      variant="caption"
      color="text.secondary"
      data-testid="ai-edit-note"
      sx={{ flexBasis: "100%" }}
    >
      {notes.join("。")}
    </Typography>
  );
}
