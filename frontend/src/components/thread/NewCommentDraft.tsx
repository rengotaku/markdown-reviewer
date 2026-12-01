import { useEffect, useRef, useState } from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { useUIStore } from "@/hooks/useUIStore";
import { ThreadComposer } from "./ThreadComposer";

export interface NewCommentDraftProps {
  /** Quoted target text the comment will hang off. */
  snippet: string;
  /** The heading the target sits under, if any. */
  heading: string;
  /** Reports every change so the page can refuse to discard unsent text
   *  without re-rendering per keystroke (#357). */
  onDraftChange: (next: string) => void;
  /** The body to start from. Read once on mount, so a remount (the pane
   *  re-rendering the draft elsewhere in its tree) keeps what was typed. */
  getInitialBody?: () => string;
  /** A save is in flight: the submit button and ⌘Enter are off. */
  saving?: boolean;
  onSubmit: (body: string) => void;
  onCancel: () => void;
}

/** #425: a new comment written in the thread column — the reader area shows
 *  the quoted target and heading, and the same composer as a reply sits under
 *  it, so a long log can be pasted and fenced from the start. The text lives
 *  here; the page only learns it through `onDraftChange`. */
export function NewCommentDraft({
  snippet,
  heading,
  onDraftChange,
  getInitialBody,
  saving = false,
  onSubmit,
  onCancel,
}: NewCommentDraftProps) {
  const [body, setBody] = useState(() => getInitialBody?.() ?? "");
  const height = useUIStore((s) => s.composerHeight);
  const setHeight = useUIStore((s) => s.setComposerHeight);
  const paneRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  return (
    <Box
      ref={paneRef}
      data-testid="new-comment-draft"
      sx={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}
    >
      <Box
        sx={{
          px: 1.5,
          py: 0.5,
          flexShrink: 0,
          borderBottom: "1px solid",
          borderColor: "divider",
        }}
      >
        <Typography variant="caption" color="text.secondary">
          新しいコメント
        </Typography>
      </Box>
      <Box sx={{ flex: 1, minHeight: 0, overflow: "auto", px: 1.5, py: 1 }}>
        {heading && (
          <Typography
            variant="caption"
            color="text.secondary"
            data-testid="new-comment-heading"
            sx={{ display: "block", mb: 0.5, wordBreak: "break-word" }}
          >
            見出し: {heading}
          </Typography>
        )}
        <Typography
          variant="body2"
          data-testid="new-comment-snippet"
          sx={{
            px: 1,
            py: 0.5,
            bgcolor: "action.hover",
            borderRadius: 1,
            color: "text.secondary",
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
          }}
        >
          {snippet}
        </Typography>
      </Box>
      <ThreadComposer
        value={body}
        onChange={(v) => {
          setBody(v);
          onDraftChange(v);
        }}
        onSubmit={() => onSubmit(body.trim())}
        height={height}
        onHeightChange={setHeight}
        paneRef={paneRef}
        textareaRef={textareaRef}
        placeholder="コメントを入力（⌘Enter で保存）"
        submitLabel="コメント"
        onCancel={onCancel}
        submitDisabled={saving}
      />
    </Box>
  );
}
