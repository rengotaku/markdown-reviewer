import { useId, useRef, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import CircularProgress from "@mui/material/CircularProgress";
import Tooltip from "@mui/material/Tooltip";
import SendIcon from "@mui/icons-material/Send";
import type { AgentStatusResponse } from "@/api";
import { useElapsed } from "@/hooks/useElapsed";
import { agentLabel } from "@/utils/agentActivity";
import { CountBadge } from "./CountBadge";

/** Same as MUI's visuallyHidden: read by screen readers, never drawn. */
const VISUALLY_HIDDEN_SX = {
  border: 0,
  clip: "rect(0 0 0 0)",
  height: "1px",
  margin: "-1px",
  overflow: "hidden",
  padding: 0,
  position: "absolute",
  whiteSpace: "nowrap",
  width: "1px",
} as const;

interface Props {
  status: AgentStatusResponse | null;
  busySince: number | null;
  newReplyCount: number;
  /** Open comments this editor's send handed over, while the AI works on
   *  them (#366). Omitted when the busy period came from elsewhere. */
  sentCount?: number | null;
  /** Comments not yet sent to the AI; drawn as an outlined badge. */
  unsentCount?: number | null;
  disabled?: boolean;
  /** A click is being handled: saving, recording a revision and sending
   *  (#402). Shown as a spinner and blocks another click until it ends. */
  sending?: boolean;
  onSend: () => void;
  onShowReplies: () => void;
}

/** The header's "AI へ送信" button (#390). Icon only: the AI recipient's state
 *  (#360, formerly a dot beside the button) shows in the button's look and
 *  tooltip, and new replies are a green count badge that is its own button. */
export function AiSendButton({
  status,
  busySince,
  newReplyCount,
  sentCount = null,
  unsentCount = null,
  disabled = false,
  sending = false,
  onSend,
  onShowReplies,
}: Props) {
  const elapsed = useElapsed(busySince);
  // #434: closed on click, or it would cover the result toast shown below
  // the header while the pointer is still on the button. It stays closed
  // until the pointer leaves (or focus moves): swapping the icon for the
  // spinner fires a fresh mouseover that would otherwise reopen it.
  const [tipOpen, setTipOpen] = useState(false);
  const tipSuppressed = useRef(false);
  const releaseTip = () => {
    tipSuppressed.current = false;
  };
  const descId = useId();
  const name = status?.agent_id ? agentLabel(status.agent_id) : "";
  const state = status?.state ?? null;
  const isBusy = state === "busy";
  const isNone = state === "none";

  // `live` is what the screen-reader region speaks: no ticking timer, so it
  // announces once per state change rather than every second.
  let detail = "";
  let live = "";
  if (isBusy) {
    const sent = sentCount === null ? "" : ` · 送信 ${sentCount} 件`;
    detail = `${name} 返信中 ${elapsed}${sent}。いま押すとコマンドのコピー`;
    live = `${name} 返信中`;
  } else if (isNone) {
    detail = "";
    live = `${name || "AI"} 未接続`;
  } else if (state === "background") {
    detail = `${name} 裏で処理中。送信できます`;
    live = `${name} 裏で処理中`;
  } else if (state === "idle") {
    detail = `${name} 待機中`;
    live = `${name} 待機中`;
  }
  const title = sending
    ? "AI へ送信中…"
    : isNone
      ? "コマンドをコピー（送信先のセッションが見つかりません）"
      : detail
        ? `AI へ送信（${detail}）`
        : "AI へ送信";

  return (
    <Box
      component="span"
      sx={{ position: "relative", display: "inline-flex", flexShrink: 0 }}
    >
      <Tooltip
        title={title}
        open={tipOpen}
        onOpen={() => {
          if (!tipSuppressed.current) setTipOpen(true);
        }}
        onClose={() => setTipOpen(false)}
      >
        <Box
          component="span"
          sx={{ display: "inline-flex" }}
          onMouseLeave={releaseTip}
          onBlur={releaseTip}
        >
          <Button
            size="small"
            variant={isNone ? "outlined" : "contained"}
            color={isNone ? "inherit" : "primary"}
            disableElevation
            onClick={() => {
              tipSuppressed.current = true;
              setTipOpen(false);
              onSend();
            }}
            disabled={disabled || sending}
            aria-busy={sending || undefined}
            aria-label="AI へ送信"
            // The Tooltip labels its span wrapper, not this button, so the
            // state and the copy-instead-of-send cases are tied on here.
            aria-describedby={descId}
            data-testid="editor-copy-review-command"
            sx={[
              // #394: a 22px disc, so it reads the same size as the header's
              // 20px icons, inside the same 30×30 hit area — the ::before
              // ring extends the click target 4px past the disc.
              {
                minWidth: 0,
                width: 22,
                height: 22,
                p: 0,
                m: "4px",
                borderRadius: "50%",
                lineHeight: 0,
                "&::before": {
                  content: '""',
                  position: "absolute",
                  inset: -4,
                  borderRadius: "50%",
                },
              },
              isNone
                ? {
                    borderStyle: "dashed",
                    borderColor: "divider",
                    color: "text.secondary",
                    "&:hover": { borderStyle: "dashed" },
                  }
                : {},
            ]}
          >
            {sending || isBusy ? (
              <CircularProgress
                size={14}
                color="inherit"
                thickness={5}
                data-testid={sending ? "editor-sending-spinner" : "editor-send-spinner"}
              />
            ) : (
              <SendIcon sx={{ fontSize: 14, ml: "2px" }} data-testid="editor-send-icon" />
            )}
            {unsentCount !== null && unsentCount > 0 && (
              <CountBadge
                count={unsentCount}
                label="未送信"
                variant="outlined"
                placement="bottom"
                testId="editor-unsent-count"
              />
            )}
          </Button>
        </Box>
      </Tooltip>
      <Box component="span" id={descId} sx={VISUALLY_HIDDEN_SX}>
        {title}
      </Box>
      {state && (
        <Box
          component="span"
          role="status"
          aria-live="polite"
          data-testid="editor-agent-status"
          data-state={state}
          sx={VISUALLY_HIDDEN_SX}
        >
          {live}
          {isBusy && sentCount !== null && (
            <span data-testid="editor-agent-sent-count"> · 送信 {sentCount} 件</span>
          )}
        </Box>
      )}
      {/* Hidden while the state is unknown too (a failed poll keeps the busy
          baseline): acknowledging then would drop replies still arriving. */}
      {state !== null && !isBusy && newReplyCount > 0 && (
        <Tooltip title={`新しい返信 ${newReplyCount} 件（押すと最初の返信へ移動）`}>
          <ButtonBase
            onClick={onShowReplies}
            data-testid="editor-agent-new-replies"
            aria-label={`新しい返信 ${newReplyCount} 件（押すと最初の返信へ移動）`}
            sx={{
              position: "absolute",
              top: -4,
              right: -6,
              minWidth: 16,
              height: 16,
              px: 0.5,
              boxSizing: "border-box",
              borderRadius: 8,
              fontSize: 10,
              fontWeight: 700,
              lineHeight: 1,
              bgcolor: "success.main",
              color: "success.contrastText",
              "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main" },
            }}
          >
            {newReplyCount}
          </ButtonBase>
        </Tooltip>
      )}
    </Box>
  );
}
