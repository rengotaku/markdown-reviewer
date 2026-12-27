import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import type { CommentJSON, CommentReply } from "@/api";
import { AiEditMarks } from "@/components/tiptap/extensions/AiEditMarks";
import { AiEditSummary } from "@/components/thread/AiEditSummary";
import { clearRevisionChangeCache } from "@/utils/revisionChange";
import { ThreadEditContext, useThreadEdit } from "./useThreadEdit";

vi.mock("@/api", () => ({ listRevisions: vi.fn(), getRevision: vi.fn() }));
import { getRevision, listRevisions } from "@/api";

const BEFORE = "# T\n\nwait 10 minutes\n\nask Alice first\n\nstays\n\nold note\n";
const AFTER = "# T\n\nwait 30 minutes\n\nask Bob first\n\nstays\n";
const HTML = "<h1>T</h1><p>wait 30 minutes</p><p>ask Bob first</p><p>stays</p>";

let editor: Editor;

beforeEach(() => {
  clearRevisionChangeCache();
  Element.prototype.scrollIntoView = vi.fn();
  const meta = (id: string) => ({ id, ts: "2026-11-27T10:00:00Z", author: "ai" });
  vi.mocked(listRevisions).mockResolvedValue({
    path: "a.md",
    root: "r",
    revisions: [meta("r2"), meta("r1")],
  });
  vi.mocked(getRevision).mockImplementation(async (_p, id) => ({
    ...meta(id),
    content: id === "r2" ? AFTER : BEFORE,
  }));
  editor = new Editor({
    extensions: [StarterKit.configure({ link: false, trailingNode: false }), AiEditMarks],
    content: HTML,
  });
  document.body.append(editor.view.dom);
});
afterEach(() => editor.destroy());

const comment = (id: string, reply: Partial<CommentReply>): CommentJSON => ({
  id,
  scope: "inline",
  body: "?",
  status: "open",
  context: null,
  orphan: false,
  replies: [{ author: "ai", ai: true, body: "done", ...reply }],
});

const WAIT = comment("c-001", { rev_id: "r2", edit_lines: [{ old: [3, 3], new: [3, 3] }] });
const ASK_AND_NOTE = comment("c-002", {
  rev_id: "r2",
  edit_lines: [{ old: [5, 5], new: [5, 5] }, { old: [8, 9] }],
});
const LEGACY = comment("c-003", { rev_id: "r2" });
const ALL = [WAIT, ASK_AND_NOTE, LEGACY];

function Probe({ selected, text = AFTER }: { selected: CommentJSON | null; text?: string }) {
  const { threadEdit } = useThreadEdit({
    editor,
    comment: selected,
    comments: ALL,
    path: "a.md",
    root: "r",
    text,
  });
  const reply = selected?.replies?.[0];
  return (
    <ThreadEditContext.Provider value={threadEdit}>
      {reply?.rev_id && (
        <AiEditSummary
          revId={reply.rev_id}
          filePath="a.md"
          root="r"
          commentId={selected?.id}
          editLines={reply.edit_lines}
        />
      )}
    </ThreadEditContext.Provider>
  );
}

const marked = (selector: string) =>
  Array.from(editor.view.dom.querySelectorAll(selector)).map((el) => el.textContent?.trim());

describe("useThreadEdit", () => {
  it("marks only the open comment's change, and follows the selection", async () => {
    const { rerender } = render(<Probe selected={WAIT} />);
    await waitFor(() => expect(marked(".ai-edit-add")).toEqual(["wait 30 minutes"]));
    expect(marked(".ai-edit-del")).toEqual(["wait 10 minutes"]);
    expect(screen.getByTestId("ai-edit-label")).toHaveTextContent("本文を 1 か所変更");

    rerender(<Probe selected={null} />);
    await waitFor(() => expect(marked(".ai-edit-add, .ai-edit-del")).toEqual([]));
  });

  it("steps through the changes and scrolls to each", async () => {
    render(<Probe selected={ASK_AND_NOTE} />);
    const pager = await screen.findByTestId("ai-edit-pager");
    expect(pager).toHaveTextContent("1 / 2");
    expect(marked(".is-current")).toContain("ask Bob first");

    fireEvent.click(screen.getByLabelText("次の変更箇所"));
    expect(pager).toHaveTextContent("2 / 2");
    await waitFor(() => expect(marked(".is-current")).toEqual(["old note"]));
    expect(screen.getByLabelText("次の変更箇所")).toBeDisabled();
  });

  it("shows every change of an older reply and says they are not all its own", async () => {
    render(<Probe selected={LEGACY} />);
    await waitFor(() => expect(marked(".ai-edit-del")).toHaveLength(3));
    expect(screen.getByTestId("ai-edit-note")).toHaveTextContent("ほかのコメントの分も含みます");
  });

  it("follows the paragraph when unsaved edits move it", async () => {
    const moved = "# T\n\nask Bob first\n\nwait 30 minutes\n\nstays\n";
    const { rerender } = render(<Probe selected={null} />);
    editor.commands.setContent(
      "<h1>T</h1><p>ask Bob first</p><p>wait 30 minutes</p><p>stays</p>"
    );
    rerender(<Probe selected={WAIT} text={moved} />);
    await waitFor(() => expect(marked(".ai-edit-add")).toEqual(["wait 30 minutes"]));
  });

  it("shows nothing, and says why, once the text was edited again", async () => {
    render(<Probe selected={WAIT} text={AFTER.replace("30 minutes", "one hour")} />);
    expect(await screen.findByTestId("ai-edit-note")).toHaveTextContent(
      "その後さらに変わったため、本文には表示できません"
    );
    expect(marked(".ai-edit-add, .ai-edit-del")).toEqual([]);
  });
});
