import {
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import TextField from "@mui/material/TextField";
import { COMPOSER_MAX_SHARE, clampComposerHeight } from "@/utils/composerHeight";
import { insertAsLog, undoLogInsertion, type LogInsertion } from "@/utils/logPaste";
import { PasteLogNotice } from "./PasteLogNotice";

interface Props {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  /** Resolved threads take no reply. */
  disabled?: boolean;
  /** Field height in px, and the setter the top grip drags. */
  height: number;
  onHeightChange: (height: number) => void;
  /** The pane the composer is docked in; its height bounds the grip. */
  paneRef: RefObject<HTMLElement | null>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  /** Overrides for a new-comment draft (#425); replies keep the defaults. */
  placeholder?: string;
  submitLabel?: string;
  /** Shows a cancel button and makes Esc inside the field call it. */
  onCancel?: () => void;
  /** A save is in flight: ⌘Enter and the button do nothing, the field stays
   *  editable. */
  submitDisabled?: boolean;
  /** #440: an action on the whole thread (resolve) at the left of the button
   *  row. Stays usable while `disabled`. */
  leadingAction?: ReactNode;
}

/** #424: the reply field docked under the thread. Always shown (no ↩ to
 *  open), resized by dragging the grip on its top edge, submitted with
 *  ⌘/Ctrl+Enter. A pasted terminal log is fenced as ```log, undoable. */
export function ThreadComposer({
  value,
  onChange,
  onSubmit,
  disabled = false,
  height,
  onHeightChange,
  paneRef,
  textareaRef,
  placeholder,
  submitLabel = "返信",
  onCancel,
  submitDisabled = false,
  leadingAction,
}: Props) {
  const drag = useRef<{ startY: number; startHeight: number } | null>(null);
  const [pasted, setPasted] = useState<LogInsertion | null>(null);

  const placeCaret = (pos: number) =>
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      el?.focus();
      el?.setSelectionRange(pos, pos);
    });

  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    // #440: the button row (resolve) sits in the same box; only the field's
    // own paste is a reply.
    const el = textareaRef.current;
    if (disabled || !el || e.target !== el) return;
    const text = e.clipboardData.getData("text/plain");
    const result = insertAsLog(value, el.selectionStart, el.selectionEnd, text);
    if (!result) return;
    e.preventDefault();
    onChange(result.value);
    setPasted(result);
    placeCaret(result.cursor);
  };

  const undoPaste = () => {
    if (!pasted) return;
    const undone = undoLogInsertion(value, pasted);
    setPasted(null);
    if (!undone) return;
    onChange(undone.value);
    placeCaret(undone.cursor);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && onCancel && !e.nativeEvent.isComposing) {
      // defaultPrevented keeps the focus layout from also treating this Esc
      // as "leave the conversation".
      e.preventDefault();
      onCancel();
      return;
    }
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.nativeEvent.isComposing)
      return;
    // #440: ⌘Enter on a focused button (resolve) is that button's, not a send.
    if (e.target !== textareaRef.current) return;
    e.preventDefault();
    if (!disabled && !submitDisabled && value.trim()) {
      setPasted(null);
      onSubmit();
    }
  };

  return (
    <Box
      data-testid="thread-composer"
      sx={{
        flexShrink: 0,
        display: "flex",
        flexDirection: "column",
        maxHeight: `${COMPOSER_MAX_SHARE * 100}%`,
        overflow: "auto",
        borderTop: "1px solid",
        borderColor: "divider",
      }}
    >
      <Box
        role="separator"
        aria-orientation="horizontal"
        aria-label="返信欄の高さ"
        aria-valuenow={height}
        data-testid="thread-composer-grip"
        onPointerDown={(e) => {
          drag.current = { startY: e.clientY, startHeight: height };
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          // Dragging up makes the composer taller.
          onHeightChange(
            clampComposerHeight(
              drag.current.startHeight + drag.current.startY - e.clientY,
              paneRef.current?.clientHeight || Infinity
            )
          );
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        sx={{
          height: 8,
          flexShrink: 0,
          cursor: "row-resize",
          touchAction: "none",
          bgcolor: "action.hover",
          "&:hover": { bgcolor: "action.selected" },
        }}
      />
      <Box
        sx={{ px: 1.5, pt: 0.75, pb: 0.5, minHeight: 0 }}
        onPaste={onPaste}
        onKeyDown={onKeyDown}
      >
        <TextField
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={
            placeholder ??
            (disabled ? "解決済みのため返信できません" : "返信を入力（⌘Enter で返信）")
          }
          disabled={disabled}
          multiline
          rows={1}
          fullWidth
          size="small"
          inputRef={textareaRef}
          inputProps={{ "data-testid": "comment-reply-input" }}
          sx={{
            "& .MuiInputBase-root": { height: `${height}px`, alignItems: "flex-start" },
            "& textarea": {
              typography: "body2",
              height: "100% !important",
              overflow: "auto !important",
            },
          }}
        />
        <Box
          sx={{ display: "flex", alignItems: "center", gap: 1, mt: 0.5, minHeight: 28 }}
        >
          {leadingAction}
          {pasted && <PasteLogNotice onUndo={undoPaste} />}
          <Box sx={{ flexGrow: 1 }} />
          {onCancel && (
            <Button
              size="small"
              color="inherit"
              onClick={onCancel}
              data-testid="comment-draft-cancel"
            >
              キャンセル
            </Button>
          )}
          <Button
            size="small"
            variant="contained"
            disabled={disabled || submitDisabled || !value.trim()}
            onClick={() => {
              setPasted(null);
              onSubmit();
            }}
            data-testid="comment-reply-submit"
          >
            {submitLabel}
          </Button>
        </Box>
      </Box>
    </Box>
  );
}
