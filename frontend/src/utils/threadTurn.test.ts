import { describe, it, expect } from "vitest";
import type { CommentJSON } from "@/api";
import {
  countByTurn,
  firstSentence,
  matchesTurn,
  threadAfterResolve,
  threadHeading,
  turnCount,
  turnOf,
} from "./threadTurn";

describe("threadAfterResolve (#432)", () => {
  it("picks the next row", () => {
    expect(threadAfterResolve(["a", "b", "c"], "b")).toBe("c");
  });
  it("falls back to the previous row at the end", () => {
    expect(threadAfterResolve(["a", "b", "c"], "c")).toBe("b");
  });
  it("is null when the resolved row was the only one", () => {
    expect(threadAfterResolve(["a"], "a")).toBeNull();
  });
  it("is undefined when the id is not listed", () => {
    expect(threadAfterResolve(["a", "b"], "g1")).toBeUndefined();
  });
});

const c = (overrides: Partial<CommentJSON> = {}): CommentJSON => ({
  id: "c1",
  scope: "inline",
  author: "alice",
  body: "本文です。次の文。",
  status: "open",
  anchor: { heading_path: ["## 概要", "### 詳細"], snippet: "x", occurrence: 0 },
  context: null,
  orphan: false,
  ...overrides,
});

describe("turnOf / turnCount / counts", () => {
  it("is AI's turn after the reviewer, yours after the AI, done when resolved", () => {
    expect(turnOf(c())).toBe("ai");
    expect(turnOf(c({ replies: [{ author: "ai", body: "r" }] }))).toBe("mine");
    expect(turnOf(c({ author: "ai" }))).toBe("mine");
    expect(
      turnOf(c({ replies: [{ author: "ai", body: "r" }, { author: "alice", body: "s" }] }))
    ).toBe("ai");
    expect(turnOf(c({ status: "resolved", author: "ai" }))).toBe("done");
  });

  it("counts the comment plus its replies", () => {
    expect(turnCount(c())).toBe(1);
    expect(turnCount(c({ replies: [{ body: "a" }, { body: "b" }, { body: "c" }] }))).toBe(4);
  });

  it("counts per turn and filters", () => {
    const list = [c({ id: "a", author: "ai" }), c({ id: "b" }), c({ id: "d", status: "resolved" })];
    expect(countByTurn(list)).toEqual({ mine: 1, ai: 1, done: 1, all: 3 });
    expect(list.filter((x) => matchesTurn(x, "mine")).map((x) => x.id)).toEqual(["a"]);
    expect(list.filter((x) => matchesTurn(x, "all"))).toHaveLength(3);
  });
});

describe("threadHeading", () => {
  it("uses the last heading without # marks; none for global or no path", () => {
    expect(threadHeading(c())).toBe("詳細");
    expect(threadHeading(c({ scope: "global" }))).toBe("");
    expect(threadHeading(c({ anchor: undefined }))).toBe("");
    expect(
      threadHeading(c({ anchor: { heading_path: null, snippet: "", occurrence: 0 } }))
    ).toBe("");
  });
});

describe("firstSentence", () => {
  it("cuts at the first sentence end", () => {
    expect(firstSentence("本文です。次の文。")).toBe("本文です。");
    expect(firstSentence("Hello world. Next")).toBe("Hello world.");
    expect(firstSentence("v1.2 is out")).toBe("v1.2 is out");
  });

  it("skips fenced blocks, prompt lines and blank lines", () => {
    const body = "\n```\nnpm test\n```\n➜ repo git:(main) make\n$ ls\nここが原因です。詳細は後で";
    expect(firstSentence(body)).toBe("ここが原因です。");
  });

  it("is empty when only code remains", () => {
    expect(firstSentence("```\nx\n```\n$ ls")).toBe("");
  });
});
