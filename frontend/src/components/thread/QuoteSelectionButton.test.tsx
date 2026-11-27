import { createRef } from "react";
import { describe, it, expect, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AI_TURN_ATTR, QuoteSelectionButton } from "./QuoteSelectionButton";

function setup() {
  const onQuote = vi.fn();
  const ref = createRef<HTMLDivElement>();
  render(
    <>
      <div ref={ref}>
        <p data-testid="ai" {...{ [AI_TURN_ATTR]: "" }}>
          AI の返答です
        </p>
        <p data-testid="human">人の発言です</p>
      </div>
      <QuoteSelectionButton containerRef={ref} onQuote={onQuote} />
    </>
  );
  return onQuote;
}

const select = (testid: string) =>
  act(() => {
    window.getSelection()?.selectAllChildren(screen.getByTestId(testid));
    document.dispatchEvent(new Event("selectionchange"));
  });

describe("QuoteSelectionButton (#424)", () => {
  it("offers a quote for text selected in an AI turn and hands it over", async () => {
    const onQuote = setup();
    expect(screen.queryByTestId("quote-reply-button")).toBeNull();
    select("ai");
    await userEvent.setup().click(screen.getByRole("button", { name: "引用して返信" }));
    expect(onQuote).toHaveBeenCalledWith("AI の返答です");
    expect(screen.queryByTestId("quote-reply-button")).toBeNull();
  });

  it("stays away from the reader's own turns", () => {
    setup();
    select("human");
    expect(screen.queryByTestId("quote-reply-button")).toBeNull();
  });
});
