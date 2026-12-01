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
});
