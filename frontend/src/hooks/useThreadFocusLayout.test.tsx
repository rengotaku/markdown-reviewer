import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import {
  useThreadFocusLayout,
  clampPaneRatio,
} from "./useThreadFocusLayout";
import { useUIStore } from "./useUIStore";

function setup(selectedId: string | null = "c1", paneOpen = true) {
  return renderHook((p: { id: string | null; open: boolean }) =>
    useThreadFocusLayout({ selectedId: p.id, paneOpen: p.open }), {
    initialProps: { id: selectedId, open: paneOpen },
  });
}

function esc(target: EventTarget = document.body) {
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
}

describe("clampPaneRatio", () => {
  it("keeps editor >= 360 and pane >= 320 at 1440px", () => {
    expect(clampPaneRatio(0.5, 1440)).toBe(0.5);
    expect(clampPaneRatio(0.95, 1440)).toBeCloseTo((1440 - 360) / 1440);
    expect(clampPaneRatio(0.05, 1440)).toBeCloseTo(320 / 1440);
  });
  it("falls back on bad input and favours the pane minimum when cramped", () => {
    expect(clampPaneRatio(NaN, 1440)).toBe(0.5);
    expect(clampPaneRatio(0.5, 0)).toBe(0.5);
    expect(clampPaneRatio(0.1, 600)).toBeCloseTo(320 / 600);
  });
});

describe("useThreadFocusLayout", () => {
  beforeEach(() => {
    useUIStore.setState({ focusPaneRatio: 0.5, sidebarPinned: true });
    document.body.innerHTML = "";
  });

  it("is off until a thread is entered, then on", () => {
    const { result } = setup();
    expect(result.current.focused).toBe(false);
    act(() => result.current.enterFocus());
    expect(result.current.focused).toBe(true);
    expect(useUIStore.getState().sidebarPinned).toBe(true);
  });

  it("a new-comment draft holds focus without a selected thread (#425)", () => {
    const { result } = renderHook(() =>
      useThreadFocusLayout({ selectedId: null, paneOpen: true, draftOpen: true })
    );
    act(() => result.current.enterFocus());
    expect(result.current.focused).toBe(true);
  });

  it("Esc typed in a textarea, or one already handled, does not exit (#425)", () => {
    const { result } = setup();
    act(() => result.current.enterFocus());
    const ta = document.createElement("textarea");
    document.body.appendChild(ta);
    ta.focus();
    act(() => esc(ta));
    expect(result.current.focused).toBe(true);
    ta.blur();
    const ev = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    ev.preventDefault();
    act(() => {
      document.body.dispatchEvent(ev);
    });
    expect(result.current.focused).toBe(true);
  });

  it("Esc exits; selecting again re-enters", () => {
    const { result } = setup();
    act(() => result.current.enterFocus());
    act(() => esc());
    expect(result.current.focused).toBe(false);
    act(() => result.current.enterFocus());
    expect(result.current.focused).toBe(true);
  });

  it("Esc inside an input or with a dialog open does not exit", () => {
    const { result } = setup();
    act(() => result.current.enterFocus());
    const input = document.createElement("input");
    document.body.appendChild(input);
    act(() => esc(input));
    expect(result.current.focused).toBe(true);
    input.remove();

    const dlg = document.createElement("div");
    dlg.setAttribute("role", "dialog");
    document.body.appendChild(dlg);
    act(() => esc());
    expect(result.current.focused).toBe(true);
    dlg.remove();
    act(() => esc());
    expect(result.current.focused).toBe(false);
  });

  it("is off when nothing is selected or the pane is closed", () => {
    const { result, rerender } = setup();
    act(() => result.current.enterFocus());
    rerender({ id: null, open: true });
    expect(result.current.focused).toBe(false);
    rerender({ id: "c1", open: false });
    expect(result.current.focused).toBe(false);
  });

  it("dragging the divider persists a clamped ratio", () => {
    const { result } = setup();
    const container = document.createElement("div");
    container.getBoundingClientRect = () =>
      ({ left: 0, right: 1440, width: 1440 }) as DOMRect;
    result.current.containerRef.current = container;
    act(() =>
      result.current.onDividerPointerDown({
        preventDefault() {},
        pointerId: 1,
        currentTarget: document.createElement("div"),
      } as unknown as React.PointerEvent<HTMLElement>)
    );
    act(() => {
      window.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 720 }));
    });
    expect(useUIStore.getState().focusPaneRatio).toBeCloseTo(0.5);
    act(() => {
      window.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 1400 }));
    });
    expect(useUIStore.getState().focusPaneRatio).toBeCloseTo(320 / 1440);
    act(() => {
      window.dispatchEvent(new Event("pointerup"));
    });
    expect(document.body.style.userSelect).toBe("");
  });
});
