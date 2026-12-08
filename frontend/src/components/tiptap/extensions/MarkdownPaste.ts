import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { DOMParser as PmDOMParser } from "@tiptap/pm/model";

// Matches a line starting with ``` — i.e. a markdown code fence
const CODE_FENCE_RE = /^```/m;

const PRESENTATIONAL_TAGS = new Set(["DIV", "SPAN", "BR"]);

/**
 * True when the HTML is a code editor's rendering of plain text rather than
 * a document: VS Code puts a single `white-space: pre` div holding one
 * div/span per line on the clipboard, with no headings, lists or tables. Pasting
 * that HTML would turn every Markdown line into a plain paragraph, so the plain
 * text (the Markdown source) is the better source.
 */
function isCodeEditorHtml(html: string): boolean {
  const body = new window.DOMParser().parseFromString(html, "text/html").body;
  if (body.children.length !== 1) return false;
  const root = body.firstElementChild as HTMLElement;
  if (root.tagName !== "DIV") return false;
  if (root.style.whiteSpace !== "pre") return false;
  return Array.from(root.querySelectorAll("*")).every((el) =>
    PRESENTATIONAL_TAGS.has(el.tagName)
  );
}

/**
 * True when VS Code says the copied text is in a language other than Markdown
 * (it puts `{"mode": "python", ...}` under `vscode-editor-data`). Browsers that
 * don't expose that type (Safari) return "" and this is false.
 */
function isNonMarkdownVscodeCopy(data: string | undefined): boolean {
  if (!data) return false;
  try {
    const mode = (JSON.parse(data) as { mode?: unknown }).mode;
    return typeof mode === "string" && mode !== "markdown";
  } catch {
    return false;
  }
}

/**
 * When the clipboard carries both text/html and text/plain and either the
 * plain-text content contains markdown code fences or the HTML is only a code
 * editor's rendering (see isCodeEditorHtml), ProseMirror would otherwise use the
 * HTML (bypassing clipboardTextParser). Rich-text HTML from sources such as
 * VS Code or terminal emulators does not map to <pre><code>, so the code block
 * ends up stored as ordinary paragraphs and getMarkdown() escapes the content.
 *
 * This extension intercepts such paste events and routes the plain text through
 * the markdown parser instead, ensuring code blocks are correctly preserved.
 */
export const MarkdownPaste = Extension.create({
  name: "markdownPaste",

  addProseMirrorPlugins() {
    const editor = this.editor;

    return [
      new Plugin({
        key: new PluginKey("markdownPaste"),
        props: {
          handlePaste(view, event) {
            const text = event.clipboardData?.getData("text/plain");
            const html = event.clipboardData?.getData("text/html");

            // Only intercept when both formats are present and either the plain
            // text contains a code fence line or the HTML carries no structure.
            if (!text || !html) return false;
            // Inside a code block ProseMirror already inserts the plain text
            // as is; re-parsing it as Markdown would drop `**`, `#` and the like.
            if (view.state.selection.$from.parent.type.spec.code) return false;
            // VS Code said the copy is code in another language: tiptap's
            // CodeBlock paste handler turns it into a code block of that language.
            if (
              isNonMarkdownVscodeCopy(event.clipboardData?.getData("vscode-editor-data"))
            ) {
              return false;
            }
            if (!CODE_FENCE_RE.test(text) && !isCodeEditorHtml(html)) {
              return false;
            }

            const parser = (
              editor.storage as {
                markdown?: {
                  parser: { parse: (s: string, opts?: { inline?: boolean }) => string };
                };
              }
            ).markdown?.parser;

            if (!parser) return false;

            const parsed = parser.parse(text, { inline: true });
            const body = new window.DOMParser().parseFromString(
              `<body>${parsed}</body>`,
              "text/html"
            ).body;

            const slice = PmDOMParser.fromSchema(view.state.schema).parseSlice(body, {
              preserveWhitespace: true,
              context: view.state.selection.$from,
            });

            // Nothing parsed (e.g. only spaces): let ProseMirror paste the text
            // rather than deleting the selection.
            if (slice.size === 0) return false;

            view.dispatch(view.state.tr.replaceSelection(slice));
            return true;
          },
        },
      }),
    ];
  },
});
