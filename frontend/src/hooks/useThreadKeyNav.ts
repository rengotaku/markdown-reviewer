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
  const latest = useRef({ ids, selectedId, onSelect });
  useEffect(() => {
    latest.current = { ids, selectedId, onSelect };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const dir = e.key === "j" ? 1 : e.key === "k" ? -1 : 0;
      if (dir === 0 || isEditableTarget(e.target)) return;
      const cur = latest.current;
      const next = neighbourId(cur.ids, cur.selectedId, dir);
      if (next === null || next === cur.selectedId) return;
      e.preventDefault();
      cur.onSelect(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
