import { afterEach, describe, it, expect, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { AI_WAITING_MAX_MS, AiWaitingIndicator } from "./AiWaitingIndicator";

afterEach(() => vi.useRealTimers());

describe("AiWaitingIndicator (#424)", () => {
  it("counts seconds from the send time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    render(<AiWaitingIndicator since={100_000 - 4_000} />);
    expect(screen.getByTestId("comment-awaiting-ai")).toHaveTextContent(
      "AI が返信を書いています · 4 秒"
    );
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(screen.getByTestId("comment-awaiting-ai")).toHaveTextContent("· 7 秒");
  });

  it("gives up on a send nobody answered for too long", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000_000);
    render(<AiWaitingIndicator since={10_000_000 - AI_WAITING_MAX_MS - 1000} />);
    expect(screen.queryByTestId("comment-awaiting-ai")).toBeNull();
  });
});
