import { describe, it, expect } from "vitest";
import {
  authorColor,
  authorInitials,
  isAiAuthored,
  relativeDate,
} from "./commentPresentation";

describe("commentPresentation", () => {
  it("marks the ai flag, and the legacy ai author", () => {
    expect(isAiAuthored({ author: "claude", ai: true })).toBe(true);
    expect(isAiAuthored({ author: "ai" })).toBe(true);
    expect(isAiAuthored({ author: "claude" })).toBe(false);
    expect(isAiAuthored({ author: "aiko" })).toBe(false);
    expect(isAiAuthored(undefined)).toBe(false);
  });

  it("uses AI for the AI and R for any reviewer", () => {
    expect(authorInitials({ author: "ai" })).toBe("AI");
    expect(authorInitials({ author: "claude", ai: true })).toBe("AI");
    expect(authorInitials({ author: "claude" })).toBe("R");
    expect(authorInitials({ author: "alice" })).toBe("R");
    expect(authorInitials({ author: "岸良" })).toBe("R");
    expect(authorInitials({ author: "" })).toBe("?");
    expect(authorInitials(undefined)).toBe("?");
  });

  it("colours the AI red and any reviewer blue", () => {
    expect(authorColor({ author: "ai" })).toBe("error.main");
    expect(authorColor({ author: "claude", ai: true })).toBe("error.main");
    expect(authorColor({ author: "alice" })).toBe("primary.main");
    expect(authorColor(undefined)).toBe("primary.main");
  });


  it("reads a date as time elapsed, stopping at days", () => {
    const now = new Date(2026, 8, 2); // 2026-09-02
    expect(relativeDate("2026-09-02", now)).toBe("今日");
    // Later today is still 今日, never a negative count.
    expect(relativeDate("2026-09-03", now)).toBe("今日");
    expect(relativeDate("2026-09-01", now)).toBe("昨日");
    expect(relativeDate("2026-08-30", now)).toBe("3 日前");
    expect(relativeDate("2026-08-20", now)).toBe("1 週間前");
    expect(relativeDate("2026-07-02", now)).toBe("2 か月前");
    expect(relativeDate("2025-01-02", now)).toBe("1 年前");
  });

  it("passes through what it cannot read", () => {
    expect(relativeDate(undefined)).toBe("");
    expect(relativeDate("いつか")).toBe("いつか");
  });
});
