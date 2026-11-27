import { afterEach, describe, expect, it, vi } from "vitest";
import {
  collapsedTurnCount,
  threadSeenKey,
  firstUnreadAiTurn,
  readSeenTurns,
  writeSeenTurns,
} from "./threadReadState";

const K = threadSeenKey("r", "a.md", "c1");

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("firstUnreadAiTurn", () => {
  it("finds the first AI turn not yet seen", () => {
    expect(firstUnreadAiTurn(["me", "ai", "me", "ai", "ai"], 3)).toBe(3);
  });
  it("ignores the reader's own new turns", () => {
    expect(firstUnreadAiTurn(["me", "ai", "me", "me"], 2)).toBeNull();
  });
  it("is null when everything was seen", () => {
    expect(firstUnreadAiTurn(["me", "ai"], 2)).toBeNull();
    expect(firstUnreadAiTurn(["me", "ai"], 5)).toBeNull();
  });
});

describe("collapsedTurnCount", () => {
  it("keeps the latest 2 when all are read", () => {
    expect(collapsedTurnCount(5, null)).toBe(3);
    expect(collapsedTurnCount(2, null)).toBe(0);
    expect(collapsedTurnCount(1, null)).toBe(0);
  });
  it("never folds unread turns", () => {
    expect(collapsedTurnCount(6, 2)).toBe(2);
    expect(collapsedTurnCount(6, 5)).toBe(4);
    expect(collapsedTurnCount(4, 0)).toBe(0);
  });
});

describe("seen storage", () => {
  it("round-trips and returns null for unknown ids", () => {
    expect(readSeenTurns(K)).toBeNull();
    writeSeenTurns(K, 4);
    expect(readSeenTurns(K)).toBe(4);
  });
  it("survives a throwing localStorage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readSeenTurns(K)).toBeNull();
    expect(() => writeSeenTurns(K, 1)).not.toThrow();
  });
});
