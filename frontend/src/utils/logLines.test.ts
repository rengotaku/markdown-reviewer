import { describe, expect, it } from "vitest";
import { buildLogRows, classifyLogLine, splitLogLines } from "./logLines";

const numbered = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`);

describe("classifyLogLine", () => {
  it.each([
    ["➜ repo git:(main) ls", "prompt"],
    ["$ make test", "prompt"],
    ["(.venv) ➜ app pytest", "prompt"],
    ["costs $5 today", "plain"],
    ["✗ failed", "error"],
    ["TypeError: x", "error"],
    ["fatal error: nope", "error"],
    ["$ echo Error", "error"],
    ["ok", "plain"],
  ])("%s -> %s", (line, kind) => {
    expect(classifyLogLine(line)).toBe(kind);
  });
});

describe("buildLogRows", () => {
  it("splitLogLines drops one trailing newline", () => {
    expect(splitLogLines("a\nb\n")).toEqual(["a", "b"]);
  });

  it("shows everything at 12 lines or fewer", () => {
    expect(buildLogRows(numbered(12), false)).toHaveLength(12);
  });

  it("folds the middle of a long block", () => {
    const rows = buildLogRows(numbered(50), false);
    expect(rows.filter((r) => r.kind === "line")).toHaveLength(7);
    expect(rows.find((r) => r.kind === "fold")).toEqual({ kind: "fold", from: 4, count: 43 });
  });

  it("keeps ✗ lines in place and splits the fold", () => {
    const lines = numbered(50);
    lines[20] = "✗ boom";
    const rows = buildLogRows(lines, false);
    const folds = rows.filter((r) => r.kind === "fold");
    expect(folds).toEqual([
      { kind: "fold", from: 4, count: 16 },
      { kind: "fold", from: 21, count: 26 },
    ]);
    expect(rows.some((r) => r.kind === "line" && r.text === "✗ boom")).toBe(true);
  });

  it("shows all lines once expanded", () => {
    expect(buildLogRows(numbered(50), true)).toHaveLength(50);
  });
});
