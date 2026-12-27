import { describe, it, expect, afterEach } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "tiptap-markdown";
import { MarkdownPaste } from "./MarkdownPaste";

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

function createEditor() {
  editor = new Editor({
    extensions: [
      StarterKit.configure({ link: false }),
      Markdown.configure({ transformPastedText: true, transformCopiedText: false }),
      MarkdownPaste,
    ],
    content: "",
  });
  return editor;
}

/** Runs the editor's handlePaste props with a clipboard holding html and plain text. */
function paste(
  ed: Editor,
  html: string,
  plain: string,
  extra: Record<string, string> = {}
): boolean {
  const data: Record<string, string> = {
    "text/html": html,
    "text/plain": plain,
    ...extra,
  };
  const event = {
    clipboardData: { getData: (type: string) => data[type] ?? "" },
  } as unknown as ClipboardEvent;
  return (
    ed.view.someProp("handlePaste", (f) =>
      f(ed.view, event, ed.state.doc.slice(0, 0), false)
    ) ?? false
  );
}

/** The HTML VS Code puts on the clipboard: one styled div per line, no structure. */
function vscodeHtml(markdown: string): string {
  const lines = markdown
    .split("\n")
    .map((l) =>
      l
        ? `<div><span>${l.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</span></div>`
        : "<br>"
    )
    .join("");
  return `<meta charset='utf-8'><div style="color: #cccccc;background-color: #1f1f1f;font-family: Menlo, Monaco, 'Courier New', monospace;font-weight: normal;font-size: 12px;line-height: 18px;white-space: pre;">${lines}</div>`;
}

const MARKDOWN = ["# 見出し", "", "本文に **太字**。", "", "- 箇条1", "- 箇条2"].join(
  "\n"
);

describe("MarkdownPaste", () => {
  it("parses the plain text as markdown when VS Code html has no code fence", () => {
    const ed = createEditor();
    expect(paste(ed, vscodeHtml(MARKDOWN), MARKDOWN)).toBe(true);
    const html = ed.getHTML();
    expect(html).toContain("<h1>見出し</h1>");
    expect(html).toContain("<strong>太字</strong>");
    expect(html).toContain("<li><p>箇条1</p></li>");
    expect(html).not.toContain("# 見出し");
  });

  it("parses the plain text as markdown when it has a code fence", () => {
    const ed = createEditor();
    const md = ["# 見出し", "", "```", "const x = 1;", "```"].join("\n");
    expect(paste(ed, "<p>rich</p>", md)).toBe(true);
    expect(ed.getHTML()).toContain("<pre><code>const x = 1;</code></pre>");
  });

  it("leaves structured html (e.g. copied from a web page) to ProseMirror", () => {
    const ed = createEditor();
    const html = "<h1>見出し</h1><ul><li><p>箇条1</p></li></ul>";
    expect(paste(ed, html, "見出し\n\n箇条1")).toBe(false);
  });

  it("leaves a white-space: pre div holding structured elements to ProseMirror", () => {
    const ed = createEditor();
    const html = '<div style="white-space: pre;"><h1>見出し</h1></div>';
    expect(paste(ed, html, "見出し")).toBe(false);
  });

  it("leaves a white-space: pre-wrap div to ProseMirror", () => {
    const ed = createEditor();
    const html = '<div style="white-space: pre-wrap;"><span>**x**</span></div>';
    expect(paste(ed, html, "**x**")).toBe(false);
  });

  it("leaves pastes inside a code block to ProseMirror", () => {
    const ed = createEditor();
    ed.commands.setContent("```\nbefore\n```");
    ed.commands.setTextSelection(2);
    expect(ed.state.selection.$from.parent.type.name).toBe("codeBlock");
    expect(paste(ed, vscodeHtml("**literal**"), "**literal**")).toBe(false);
  });

  it("leaves a paste that parses to nothing to ProseMirror", () => {
    const ed = createEditor();
    expect(paste(ed, vscodeHtml("   "), "   ")).toBe(false);
  });

  it("parses VS Code html as markdown when VS Code marks the copy as markdown", () => {
    const ed = createEditor();
    const extra = {
      "vscode-editor-data": JSON.stringify({ version: 1, mode: "markdown" }),
    };
    expect(paste(ed, vscodeHtml(MARKDOWN), MARKDOWN, extra)).toBe(true);
    expect(ed.getHTML()).toContain("<h1>見出し</h1>");
  });

  it("pastes VS Code code of another language as a code block, unchanged", () => {
    const ed = createEditor();
    const code = "# comment\nx = a * b * c";
    const extra = {
      "vscode-editor-data": JSON.stringify({ version: 1, mode: "python" }),
    };
    expect(paste(ed, vscodeHtml(code), code, extra)).toBe(true);
    const html = ed.getHTML();
    expect(html).toContain('<pre><code class="language-python">');
    expect(html).toContain("# comment");
    expect(html).toContain("x = a * b * c");
  });

  it("pastes VS Code code of another language holding a fence line as one code block", () => {
    const ed = createEditor();
    const code = ['doc = """', "```", "x", "```", '"""'].join("\n");
    const extra = {
      "vscode-editor-data": JSON.stringify({ version: 1, mode: "python" }),
    };
    expect(paste(ed, vscodeHtml(code), code, extra)).toBe(true);
    const blocks = (ed.getJSON().content ?? []).filter((b) => b.type === "codeBlock");
    expect(blocks).toHaveLength(1);
    expect(blocks[0].attrs?.language).toBe("python");
    expect(
      ed.state.doc.firstChild?.type.name === "codeBlock"
        ? ed.state.doc.firstChild.textContent
        : null
    ).toBe(code);
  });
});
