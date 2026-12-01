import { useCallback, useEffect, useRef, useState } from "react";
import { useUIStore } from "./useUIStore";

/** Narrowest the editor / the comment pane may be dragged to (#421). */
export const FOCUS_EDITOR_MIN = 360;
export const FOCUS_PANE_MIN = 320;
/** The pane's width outside focus mode. */
export const NORMAL_PANE_WIDTH = 320;

/** Clamps the pane's share of `containerWidth` so the editor keeps
 *  FOCUS_EDITOR_MIN and the pane keeps FOCUS_PANE_MIN. When the container is
 *  too narrow for both, the pane minimum wins (as CSS min-width does). */
export function clampPaneRatio(ratio: number, containerWidth: number): number {
  if (!(containerWidth > 0) || !Number.isFinite(ratio)) return 0.5;
  const min = FOCUS_PANE_MIN / containerWidth;
  const max = Math.max(min, (containerWidth - FOCUS_EDITOR_MIN) / containerWidth);
  return Math.min(max, Math.max(min, ratio));
}

/** True when keyboard focus is somewhere Esc already means something else. */
function isEditableTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return (
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    el.isContentEditable ||
    el.closest?.('[contenteditable="true"]') != null
  );
}

const OVERLAY_SELECTOR =
  '[role="dialog"], [role="tooltip"], [role="menu"], [role="listbox"], [data-testid="comment-composer-popover"], [data-testid="editor-comment-menu"]';

interface Options {
  /** The thread the user selected, or null. */
  selectedId: string | null;
  /** Whether the comment pane is visible; focus makes no sense when hidden. */
  paneOpen: boolean;
  /** A new-comment draft is open (#425): focus holds without a selection. */
  draftOpen?: boolean;
}

/**
 * Conversation-focus layout (#421). Selecting a thread (`enterFocus`) collapses
 * the file tree temporarily and gives the pane `paneRatio` of the window; Esc
 * (outside inputs and overlays) or `exitFocus` returns to the normal layout.
 * Nothing here touches the persisted sidebar-pin preference.
 */
export function useThreadFocusLayout({
  selectedId,
  paneOpen,
  draftOpen = false,
}: Options) {
  const [entered, setEntered] = useState(false);
  const paneRatio = useUIStore((s) => s.focusPaneRatio);
  const setPaneRatio = useUIStore((s) => s.setFocusPaneRatio);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const focused = entered && (selectedId !== null || draftOpen) && paneOpen;

  const enterFocus = useCallback(() => setEntered(true), []);
  const exitFocus = useCallback(() => setEntered(false), []);

  useEffect(() => {
    if (!focused) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (isEditableTarget(e.target) || isEditableTarget(document.activeElement)) return;
      if (document.querySelector(OVERLAY_SELECTOR)) return;
      setEntered(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [focused]);

  /** pointerdown handler for the divider: drags update the persisted ratio. */
  const onDividerPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const container = containerRef.current;
      if (!container) return;
      e.preventDefault();
      const target = e.currentTarget;
      target.setPointerCapture?.(e.pointerId);
      const prevSelect = document.body.style.userSelect;
      document.body.style.userSelect = "none";
      const onMove = (ev: PointerEvent) => {
        const rect = container.getBoundingClientRect();
        if (rect.width <= 0) return;
        setPaneRatio(clampPaneRatio((rect.right - ev.clientX) / rect.width, rect.width));
      };
      const onUp = () => {
        document.body.style.userSelect = prevSelect;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [setPaneRatio]
  );

  return {
    focused,
    enterFocus,
    exitFocus,
    paneRatio,
    containerRef,
    onDividerPointerDown,
  };
}
