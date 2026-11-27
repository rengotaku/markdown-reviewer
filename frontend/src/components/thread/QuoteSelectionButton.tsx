import { useCallback, useEffect, useState, type RefObject } from "react";
import Button from "@mui/material/Button";
import FormatQuoteIcon from "@mui/icons-material/FormatQuote";

/** Turns the selection can be quoted from carry this attribute. */
export const AI_TURN_ATTR = "data-ai-turn";

interface Pending {
  text: string;
  top: number;
  left: number;
}

/** The selection's text and a spot under it, when the whole selection lies
 *  inside one AI turn under `container`. */
function readSelection(container: HTMLElement): Pending | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const text = sel.toString();
  if (!text.trim()) return null;
  const turnOf = (node: Node | null) =>
    (node instanceof Element ? node : node?.parentElement)?.closest(`[${AI_TURN_ATTR}]`) ?? null;
  const turn = turnOf(sel.anchorNode);
  if (!turn || turn !== turnOf(sel.focusNode) || !container.contains(turn)) return null;
  const rect = sel.getRangeAt(0).getBoundingClientRect?.();
  return { text, top: (rect?.bottom ?? 0) + 4, left: rect?.left ?? 0 };
}

/** A small floating 「引用して返信」 under text selected in an AI turn (#424).
 *  Clicking hands the selected text to `onQuote`. */
export function QuoteSelectionButton({
  containerRef,
  onQuote,
}: {
  containerRef: RefObject<HTMLElement | null>;
  onQuote: (text: string) => void;
}) {
  const [pending, setPending] = useState<Pending | null>(null);

  const refresh = useCallback(() => {
    const el = containerRef.current;
    setPending(el ? readSelection(el) : null);
  }, [containerRef]);

  useEffect(() => {
    document.addEventListener("selectionchange", refresh);
    const el = containerRef.current;
    el?.addEventListener("scroll", refresh);
    return () => {
      document.removeEventListener("selectionchange", refresh);
      el?.removeEventListener("scroll", refresh);
    };
  }, [containerRef, refresh]);

  if (!pending) return null;
  return (
    <Button
      size="small"
      variant="contained"
      startIcon={<FormatQuoteIcon fontSize="small" />}
      data-testid="quote-reply-button"
      // Pressing a button would collapse the selection before the click.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        onQuote(pending.text);
        window.getSelection()?.removeAllRanges();
        setPending(null);
      }}
      sx={{ position: "fixed", top: pending.top, left: pending.left, zIndex: 1400, py: 0 }}
    >
      引用して返信
    </Button>
  );
}
