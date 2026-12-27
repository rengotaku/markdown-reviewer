import { useEffect, useRef } from "react";

function isEditableTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return (
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    el.isContentEditable ||
    el.closest?.('[contenteditable="true"], [role="dialog"]') != null
  );
}

/** Runs `onKey` for plain letter keys: not in inputs, the editor or dialogs,
 *  and not with modifier keys. */
function usePlainKey(onKey: (e: KeyboardEvent) => void) {
  const latest = useRef(onKey);
  useEffect(() => {
    latest.current = onKey;
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (isEditableTarget(e.target)) return;
      latest.current(e);
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
}

/** The id J (next) or K (previous) moves to; null when the list is empty.
 *  With nothing selected (or the selection not in the list) J picks the first
 *  and K the last. Stops at the ends. */
export function neighbourId(
  ids: ReadonlyArray<string>,
  selectedId: string | null,
  dir: 1 | -1
): string | null {
  if (ids.length === 0) return null;
  const i = selectedId === null ? -1 : ids.indexOf(selectedId);
  if (i === -1) return dir === 1 ? ids[0] : ids[ids.length - 1];
  return ids[Math.min(ids.length - 1, Math.max(0, i + dir))];
}

/** J / K select the next / previous thread in `ids` order (#422). Ignored in
 *  inputs, the editor and dialogs, and with modifier keys. */
export function useThreadKeyNav(
  ids: ReadonlyArray<string>,
  selectedId: string | null,
  onSelect: (id: string) => void
) {
  usePlainKey((e) => {
    const dir = e.key === "j" ? 1 : e.key === "k" ? -1 : 0;
    if (dir === 0) return;
    const next = neighbourId(ids, selectedId, dir);
    if (next === null || next === selectedId) return;
    e.preventDefault();
    onSelect(next);
  });
}

/** E resolves the open thread, R moves to its reply field (#453). A held-down
 *  E must not go on to resolve the threads that open after it. */
export function useThreadActionKeys(
  enabled: boolean,
  { onResolve, onReply }: { onResolve: () => void; onReply: () => void }
) {
  usePlainKey((e) => {
    if (!enabled || e.repeat || (e.key !== "e" && e.key !== "r")) return;
    e.preventDefault();
    if (e.key === "e") onResolve();
    else onReply();
  });
}
