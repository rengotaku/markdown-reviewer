import { describe, it, expect } from "vitest";
import { hasPromptLine, insertAsLog, undoLogInsertion } from "./logPaste";

describe("hasPromptLine", () => {
  it.each([
    ["➜ app git:(main) make test", true],
    ["$ ls -la", true],
    ["(venv) ➜  repo go test", true],
    ["output\n$ make\nok", true],
    ["$", true],
    ["just a sentence", false],
    ["costs $5 today", false],
    ["$HOME is set", false],
    ["  ➜ indented", false],
  ])("%j -> %s", (text, expected) => {
    expect(hasPromptLine(text)).toBe(expected);
  });
});

describe("insertAsLog", () => {
  it("returns null for ordinary text", () => {
    expect(insertAsLog("", 0, 0, "hello")).toBeNull();
  });

  it("fences the paste in an empty field", () => {
    const r = insertAsLog("", 0, 0, "$ make\nok\n");
    expect(r?.value).toBe("```log\n$ make\nok\n```\n");
    expect(r?.cursor).toBe(r?.value.length);
  });

  it("starts the fence on its own line and breaks after it mid-text", () => {
    const r = insertAsLog("abcdef", 3, 3, "$ ls");
    expect(r?.value).toBe("abc\n```log\n$ ls\n```\ndef");
  });

  it("replaces a selection and normalizes CRLF", () => {
    const r = insertAsLog("xxSELyy", 2, 5, "$ a\r\nb");
    expect(r?.value).toBe("xx\n```log\n$ a\nb\n```\nyy");
  });
});

describe("undoLogInsertion", () => {
  it("puts the raw text back", () => {
    const r = insertAsLog("abcdef", 3, 3, "$ ls\n")!;
    const undone = undoLogInsertion(r.value, r);
    expect(undone?.value).toBe("abc$ ls\ndef");
    expect(undone?.cursor).toBe(3 + "$ ls\n".length);
  });

  it("refuses when the fenced text was edited meanwhile", () => {
    const r = insertAsLog("", 0, 0, "$ ls")!;
    expect(undoLogInsertion(r.value.replace("ls", "ll"), r)).toBeNull();
  });
});
