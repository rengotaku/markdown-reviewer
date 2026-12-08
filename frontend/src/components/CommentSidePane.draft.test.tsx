import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommentSidePane } from "./CommentSidePane";
import type { CommentJSON } from "@/api";

const one: CommentJSON = {
  id: "c1",
  scope: "inline",
  author: "kishira",
  date: "2026-05-20",
  body: "first",
  status: "open",
  replies: [],
  anchor: { heading_path: ["## Sec"], snippet: "text", occurrence: 0 },
  context: { heading_path: ["## Sec"], line_range: [3, 3] },
  orphan: false,
};

describe("new-comment draft across list refetches", () => {
  it("keeps the typed body when the comment list goes from empty to one", async () => {
    const user = userEvent.setup();
    // What the page does: remember the body, hand it back on a remount.
    let body = "";
    const newComment = {
      snippet: "対象",
      heading: "",
      onDraftChange: (v: string) => {
        body = v;
      },
      getInitialBody: () => body,
      onSubmit: vi.fn(),
      onCancel: vi.fn(),
    };
    const ui = (comments: CommentJSON[]) => (
      <CommentSidePane
        root="works"
        filePath="doc.md"
        comments={comments}
        reviewActive
        canAddComment
        selectedId={null}
        onRefresh={vi.fn()}
        onAddComment={vi.fn()}
        onAddGlobal={vi.fn()}
        onDelete={vi.fn()}
        onResolveToggle={vi.fn()}
        onReply={vi.fn()}
        onEdit={vi.fn()}
        onEditReply={vi.fn()}
        onDeleteReply={vi.fn()}
        onJump={vi.fn()}
        onSelect={vi.fn()}
        newComment={newComment}
      />
    );
    const { rerender } = render(ui([]));
    await user.type(screen.getByTestId("comment-reply-input"), "書きかけ");

    rerender(ui([one]));

    expect(screen.getByTestId("new-comment-draft")).toBeInTheDocument();
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("書きかけ");
  });

  // #444: a draft for another range replaces this one in the same render when
  // the reader chose to discard; its text must not carry over.
  it("starts empty when the draft is replaced by one with another id", async () => {
    const user = userEvent.setup();
    let body = "";
    const draft = (id: number, snippet: string) => ({
      id,
      snippet,
      heading: "",
      onDraftChange: (v: string) => {
        body = v;
      },
      getInitialBody: () => body,
      onSubmit: vi.fn(),
      onCancel: vi.fn(),
    });
    const ui = (newComment: ReturnType<typeof draft>) => (
      <CommentSidePane
        root="works"
        filePath="doc.md"
        comments={[]}
        reviewActive
        canAddComment
        selectedId={null}
        onRefresh={vi.fn()}
        onAddComment={vi.fn()}
        onAddGlobal={vi.fn()}
        onDelete={vi.fn()}
        onResolveToggle={vi.fn()}
        onReply={vi.fn()}
        onEdit={vi.fn()}
        onEditReply={vi.fn()}
        onDeleteReply={vi.fn()}
        onJump={vi.fn()}
        onSelect={vi.fn()}
        newComment={newComment}
      />
    );
    const { rerender } = render(ui(draft(1, "前の範囲")));
    await user.type(screen.getByTestId("comment-reply-input"), "破棄する本文");

    // What the page does on discard: clear the body, then open the new draft.
    body = "";
    rerender(ui(draft(2, "別の範囲")));

    expect(screen.getByTestId("new-comment-snippet")).toHaveTextContent("別の範囲");
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("");
  });
});
