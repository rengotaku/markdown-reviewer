import { describe, it, expect } from "vitest";
import { insertQuote, quoteLines } from "./quoteReply";

describe("quoteLines", () => {
  it("prefixes every line, keeping blank lines as a bare >", () => {
    expect(quoteLines("a\n\nb\n")).toBe("> a\n>\n> b");
  });
});

describe("insertQuote", () => {
  it("quotes into an empty field and leaves a blank line to write in", () => {
    const r = insertQuote("", 0, "line1\nline2");
    expect(r.value).toBe("> line1\n> line2\n\n");
    expect(r.cursor).toBe(r.value.length);
  });

  it("starts on a new line after existing text and keeps the text after the cursor", () => {
    const r = insertQuote("前置き後ろ", 3, "引用");
    expect(r.value).toBe("前置き\n> 引用\n\n後ろ");
    expect(r.cursor).toBe("前置き\n> 引用\n\n".length);
  });
});
