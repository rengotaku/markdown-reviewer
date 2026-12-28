import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableCell } from "@tiptap/extension-table-cell";
import { TableHeader } from "@tiptap/extension-table-header";
import { AiEditMarks, NO_AI_EDITS } from "./AiEditMarks";
import { editHunks, placeHunks } from "@/utils/editHunks";

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

/** An editor holding `html`, showing the change from `before` to `after`
 *  (the markdown of the same document). */
function show(html: string, before: string, after: string) {
  editor = new Editor({
    extensions: [
      StarterKit.configure({ link: false, trailingNode: false }),
      Table,
      TableRow,
      TableHeader,
      TableCell,
      AiEditMarks,
    ],
    content: html,
  });
  const docBefore = editor.getJSON();
  let updates = 0;
  editor.on("update", () => (updates += 1));
  editor.commands.setAiEditMarks({
    ...placeHunks(editHunks(before, after), after, after),
    current: 0,
  });
  expect(editor.getJSON()).toEqual(docBefore);
  expect(updates).toBe(0);
  return editor.view.dom;
}

const texts = (root: Element, selector: string) =>
  Array.from(root.querySelectorAll(selector)).map((el) => el.textContent?.trim());

describe("AiEditMarks", () => {
  it("shows the old text before the new one and marks the changed characters", () => {
    const dom = show("<p>wait 30 minutes</p>", "wait 10 minutes\n", "wait 30 minutes\n");
    const [del, add] = Array.from(dom.children);
    expect(del).toHaveClass("ai-edit-del", "is-current");
    expect(del).toHaveTextContent("wait 10 minutes");
    expect(add).toHaveClass("ai-edit-add", "is-current");
    expect(texts(dom, ".ai-edit-char")).toEqual(["3"]);
  });

  it("compares with the rendered text, not the markdown marks", () => {
    const dom = show(
      "<h2>Wait <strong>30</strong> minutes</h2>",
      "## Wait **10** minutes\n",
      "## Wait **30** minutes\n"
    );
    expect(texts(dom, ".ai-edit-char")).toEqual(["3"]);
    expect(texts(dom, ".ai-edit-del")).toEqual(["Wait 10 minutes"]);
  });

  it("shows removed text where it was, with nothing marked as new", () => {
    const dom = show("<h1>T</h1><p>Stays</p>", "# T\n\nGone\n\nStays\n", "# T\n\nStays\n");
    expect(Array.from(dom.children).map((el) => el.textContent?.trim())).toEqual([
      "T",
      "Gone",
      "Stays",
    ]);
    expect(texts(dom, ".ai-edit-add")).toEqual([]);
  });

  it("shows a removed table row as a row of the table", () => {
    const dom = show(
      "<table><tbody><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></tbody></table>",
      "| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n",
      "| a | b |\n| --- | --- |\n| 1 | 2 |\n"
    );
    expect(texts(dom, "tr")).toHaveLength(3);
    expect(texts(dom, "tr.ai-edit-del td")).toEqual(["3", "4"]);
  });

  it("shows a rewritten list item inside the list, without marking its neighbours", () => {
    const dom = show(
      "<ul><li><p>first item</p></li><li><p>second thing</p></li></ul>",
      "- first item\n- second item\n",
      "- first item\n- second thing\n"
    );
    expect(texts(dom, "ul > li")).toEqual(["first item", "second item", "second thing"]);
    expect(texts(dom, ".ai-edit-add")).toEqual(["second thing"]);
  });

  it("puts a paragraph removed above a list above the whole list", () => {
    const dom = show("<ul><li><p>x</p></li></ul>", "Gone\n\n- x\n", "- x\n");
    expect(dom.children[0]).toHaveClass("ai-edit-del");
    expect(dom.children[0]).toHaveTextContent("Gone");
  });

  it("does not run HTML written in the removed text", () => {
    const dom = show("<p>Stays</p>", '<img src=x onerror="x()">Gone\n\nStays\n', "Stays\n");
    expect(dom.querySelector(".ai-edit-del img")).toBeNull();
  });

  it("clears the marks", () => {
    const dom = show("<p>wait 30</p>", "wait 10\n", "wait 30\n");
    editor?.commands.setAiEditMarks(NO_AI_EDITS);
    expect(dom.querySelector(".ai-edit-del, .ai-edit-add, .ai-edit-char")).toBeNull();
  });

  it("keeps the marks when the same document is loaded again", () => {
    const dom = show("<p>wait 30</p>", "wait 10\n", "wait 30\n");
    editor?.commands.setContent("<p>wait 30</p>");
    expect(texts(dom, ".ai-edit-del")).toEqual(["wait 10"]);
  });
});
