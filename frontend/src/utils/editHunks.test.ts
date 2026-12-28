import { describe, expect, it } from "vitest";
import { editHunks, placeHunks } from "./editHunks";

const md = (...lines: string[]) => lines.join("\n") + "\n";

describe("editHunks", () => {
  it("counts every change of the revision when the reply recorded no lines", () => {
    expect(editHunks("a\nb\nc\nd", "a\nB\nc\nD")).toHaveLength(2);
  });

  it("keeps only the reply's own lines", () => {
    const before = md("# T", "", "Alpha line one", "", "Bravo line two");
    const after = md("# T", "", "Alpha line 1", "", "Bravo line 2");
    const own = editHunks(before, after, [{ old: [5, 5], new: [5, 5] }]);
    expect(own).toHaveLength(1);
    expect(own[0].entries.map((e) => e.add?.text)).toEqual(["Bravo line 2"]);
  });

  // The two changes touch, so the line diff sees one run of changed lines.
  it("tells a removed paragraph from the rewritten one right below it", () => {
    const before = md("# T", "", "Remove this sentence", "", "Bravo line two");
    const after = md("# T", "", "Bravo line 2");
    const removal = editHunks(before, after, [{ old: [3, 4] }]);
    const rewrite = editHunks(before, after, [{ old: [5, 5], new: [3, 3] }]);
    expect(removal).toHaveLength(1);
    expect(removal[0].deletion).toBe(true);
    expect(rewrite).toHaveLength(1);
    expect(rewrite[0].deletion).toBe(false);
    expect(rewrite[0].entries.map((e) => e.del?.text)).toEqual(["Bravo line two"]);
  });

  it("does not pair a removed line with another comment's new line", () => {
    const before = md("- Alpha one", "- Bravo");
    const after = md("- Alpha two");
    const texts = (h: ReturnType<typeof editHunks>) =>
      h.map((x) => x.entries.map((e) => [e.del?.text, e.add?.text]));
    expect(texts(editHunks(before, after, [{ old: [1, 1] }]))).toEqual([
      [["- Alpha one", undefined]],
    ]);
    const other = texts(editHunks(before, after, [{ old: [2, 2], new: [1, 1] }]));
    expect(other.flat(2)).toContain("- Bravo");
    expect(other.flat(2)).not.toContain("- Alpha one");
  });

  it("counts two items apart when another comment's item is between them", () => {
    const before = md("- item one", "- item two", "- item three");
    const after = md("- item ONE", "- item TWO", "- item THREE");
    const lines: [number, number][] = [[1, 1], [3, 3]];
    expect(editHunks(before, after, lines.map((l) => ({ old: l, new: l })))).toHaveLength(2);
  });

  it("tells adjacent list items apart", () => {
    const before = md("- first item text", "- second item text");
    const after = md("- first item TEXT", "- second item TEXT");
    const own = editHunks(before, after, [{ old: [2, 2], new: [2, 2] }]);
    expect(own).toHaveLength(1);
    expect(own[0].entries.map((e) => e.add?.text)).toEqual(["- second item TEXT"]);
  });

  it("ignores changes of blank lines only", () => {
    expect(editHunks("a\nb", "a\n\nb")).toHaveLength(0);
  });
});

function place(before: string, version: string, current = version) {
  return placeHunks(editHunks(before, version), version, current).places;
}

describe("placeHunks", () => {
  it("puts the old line before the rewritten unit", () => {
    const [p] = place(md("# T", "", "Alpha one"), md("# T", "", "Alpha two"));
    expect(p).toEqual({
      units: [{ index: 1, oldText: "Alpha one" }],
      removed: [{ lines: ["Alpha one"], anchor: { unit: 1, side: "before" } }],
    });
  });

  it("puts a removed paragraph before the block that took its place", () => {
    const [p] = place(md("# T", "", "Gone", "", "Stays"), md("# T", "", "Stays"));
    expect(p).toEqual({
      units: [],
      removed: [{ lines: ["Gone"], anchor: { unit: 1, side: "before" } }],
    });
  });

  it("puts text removed from the end after the last block", () => {
    const [p] = place(md("# T", "", "Stays", "", "Gone"), md("# T", "", "Stays"));
    expect(p.removed[0].anchor).toEqual({ unit: 1, side: "after" });
  });

  it("keeps a removed last row with its table and a removed last item with its list", () => {
    const table = place(
      md("| a |", "| --- |", "| x |", "| y |", "", "Next"),
      md("| a |", "| --- |", "| x |", "", "Next")
    );
    expect(table[0].removed[0].anchor).toEqual({ unit: 1, side: "after" });
    const list = place(md("- x", "- y", "", "Next"), md("- x", "", "Next"));
    expect(list[0].removed[0].anchor).toEqual({ unit: 0, side: "after" });
  });

  it("marks the block itself when a line inside it was removed", () => {
    const [p] = place(md("```", "a", "b", "c", "```"), md("```", "a", "c", "```"));
    expect(p.units).toEqual([{ index: 0, oldText: null }]);
    expect(p.removed[0].lines).toEqual(["b"]);
  });

  it("puts each old row above the row it became, and a removed one in its place", () => {
    const head = ["| a |", "| --- |"];
    const [p] = place(
      md(...head, "| first row |", "| second row |", "| gone |"),
      md(...head, "| first ROW |", "| second ROW |")
    );
    expect(p.removed).toEqual([
      { lines: ["| first row |"], anchor: { unit: 1, side: "before" } },
      { lines: ["| second row |"], anchor: { unit: 2, side: "before" } },
      { lines: ["| gone |"], anchor: { unit: 2, side: "after" } },
    ]);
  });

  it("keeps the removed last line of a paragraph with the paragraph", () => {
    const [p] = place(md("one", "two", "", "Next"), md("one", "", "Next"));
    expect(p).toEqual({
      units: [{ index: 0, oldText: null }],
      removed: [{ lines: ["two"], anchor: { unit: 0, side: "before" } }],
    });
  });

  it("does not count frontmatter lines", () => {
    const fm = ["---", "title: x", "---", ""];
    const [p] = place(md(...fm, "# T", "", "Alpha one"), md(...fm, "# T", "", "Alpha two"));
    expect(p.removed[0].anchor.unit).toBe(1);
  });

  it("follows the text when the file changed above it later", () => {
    const [p] = place(
      md("# T", "", "Alpha one"),
      md("# T", "", "Alpha two"),
      md("# T", "", "Inserted later", "", "Alpha two")
    );
    expect(p.removed[0].anchor.unit).toBe(2);
  });

  it("leaves out a change whose text was edited again", () => {
    expect(
      place(md("# T", "", "Alpha one"), md("# T", "", "Alpha two"), md("# T", "", "Alpha three"))
    ).toEqual([]);
  });

  it("leaves out a change that could be either of two identical lines", () => {
    expect(place(md("- y", "- x"), md("- x", "- x"), md("- x"))).toEqual([]);
  });

  it("still finds one of several identical lines by the lines around it", () => {
    const [p] = place(
      md("a", "", "- was", "", "b", "", "- x"),
      md("a", "", "- x", "", "b", "", "- x"),
      md("new", "", "a", "", "- x", "", "b", "", "- x")
    );
    expect(p.units.map((u) => u.index)).toEqual([2]);
  });

  it("leaves out a removal once the text on both sides is gone", () => {
    expect(
      place(
        md("# A", "", "before", "", "Gone", "", "after", "", "# B"),
        md("# A", "", "before", "", "after", "", "# B"),
        md("# A", "", "other", "", "text", "", "# B")
      )
    ).toEqual([]);
  });

  it("does not show removed frontmatter in the body", () => {
    expect(
      place(md("---", "title: x", "tags: y", "---", "# T"), md("---", "tags: y", "---", "# T"))
    ).toEqual([]);
  });
});
