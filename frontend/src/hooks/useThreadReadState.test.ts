import { afterEach, describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { useThreadReadState } from "./useThreadReadState";
import { readSeenTurns, threadSeenKey, writeSeenTurns } from "@/utils/threadReadState";

const K = threadSeenKey("r", "a.md", "c1");

/** Turns written by the reader ("me") or the AI ("ai", the legacy author). */
const turns = (...authors: string[]) => authors.map((author) => ({ author }));

afterEach(() => window.localStorage.clear());

describe("useThreadReadState", () => {
  it("treats a first-ever open as all read and stores the count", () => {
    const { result } = renderHook(() => useThreadReadState("c1", turns("me", "ai", "me", "ai"), "r", "a.md"));
    expect(result.current.unreadFrom).toBeNull();
    expect(result.current.collapsed).toBe(2);
    expect(readSeenTurns(K)).toBe(4);
  });

  it("draws the line before the first unseen AI turn and folds only read ones", () => {
    writeSeenTurns(K, 2);
    const { result } = renderHook(() =>
      useThreadReadState("c1", turns("me", "ai", "me", "ai", "ai", "ai"), "r", "a.md")
    );
    expect(result.current.unreadFrom).toBe(3);
    expect(result.current.collapsed).toBe(3);
    expect(readSeenTurns(K)).toBe(6);
  });

  it("does not count the reader's own new replies", () => {
    writeSeenTurns(K, 2);
    const { result } = renderHook(() => useThreadReadState("c1", turns("me", "ai", "me", "me"), "r", "a.md"));
    expect(result.current.unreadFrom).toBeNull();
  });

  it("marks an AI turn arriving while open as unread", () => {
    const authors = { v: turns("me", "ai", "me") };
    const { result, rerender } = renderHook(() => useThreadReadState("c1", authors.v, "r", "a.md"));
    expect(result.current.unreadFrom).toBeNull();
    authors.v = turns("me", "ai", "me", "ai");
    rerender();
    expect(result.current.unreadFrom).toBe(3);
  });

  it("keeps separate state for the same id in two files", () => {
    writeSeenTurns(threadSeenKey("r", "b.md", "c1"), 1);
    const a = renderHook(() => useThreadReadState("c1", turns("me", "ai"), "r", "a.md"));
    const b = renderHook(() => useThreadReadState("c1", turns("me", "ai"), "r", "b.md"));
    expect(a.result.current.unreadFrom).toBeNull();
    expect(b.result.current.unreadFrom).toBe(1);
  });
});
