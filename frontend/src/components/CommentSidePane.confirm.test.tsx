import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CommentSidePane } from "./CommentSidePane";
import type { CommentJSON, CommentReply } from "@/api";

vi.mock("@/api/files", async (orig) => ({
  ...(await orig<typeof import("@/api/files")>()),
  listRevisions: vi.fn(async () => ({ path: "doc.md", root: "works", revisions: [] })),
}));

beforeEach(() => window.localStorage.clear());

const comment = (
  id: string,
  line: number | null,
  replies: CommentReply[] = [{ author: "ai", ai: true, body: "done" }]
): CommentJSON => ({
  id,
  scope: "inline",
  author: "kishira",
  body: `body of ${id}`,
  status: "open",
  anchor: { heading_path: ["## Sec"], snippet: "the removed text", occurrence: 0 },
  context: line === null ? null : { heading_path: ["## Sec"], line_range: [line, line] },
  orphan: line === null,
  replies,
});

const removedBy = (old: [number, number]): CommentReply[] => [
  { author: "ai", ai: true, body: "removed", rev_id: "r2", edit_lines: [{ old }] },
];

function renderPane(props: Partial<React.ComponentProps<typeof CommentSidePane>>) {
  const handlers = {
    onRefresh: vi.fn(),
    onAddComment: vi.fn(),
    onAddGlobal: vi.fn(),
    onDelete: vi.fn(),
    onResolveToggle: vi.fn(),
    onReply: vi.fn(),
    onEdit: vi.fn(),
    onEditReply: vi.fn(),
    onDeleteReply: vi.fn(),
    onJump: vi.fn(),
    onSelect: vi.fn(),
  };
  const base = { root: "works", filePath: "doc.md", comments: [], reviewActive: true, canAddComment: true };
  const view = render(<CommentSidePane {...base} {...handlers} {...props} />);
  return { ...handlers, view };
}

const listed = () =>
  screen.getAllByTestId("comment-item").map((el) => el.getAttribute("data-comment-id"));

describe("a comment whose text the AI removed (#426)", () => {
  it("is listed where the text was, not counted as 位置不明", () => {
    renderPane({
      comments: [comment("c-1", 20), comment("c-2", null, removedBy([8, 8])), comment("c-3", 5)],
      hintLines: 4,
    });
    expect(listed()).toEqual(["c-3", "c-2", "c-1"]);
    expect(screen.queryByTestId("orphan-comment-badge")).toBeNull();
  });

  it("opens in the reader, not in the 位置不明 dialog, and says the text was removed", () => {
    renderPane({ comments: [comment("c-2", null, removedBy([8, 8]))], selectedId: "c-2" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("comment-reader-context")).toHaveTextContent(
      "the removed text（削除済み）"
    );
  });

  it("stays 位置不明 when no edit of the AI explains it", () => {
    renderPane({ comments: [comment("c-1", 3), comment("c-2", null)] });
    expect(listed()).toEqual(["c-1"]);
    expect(screen.getByTestId("orphan-comment-badge")).toHaveTextContent("1");
  });
});

describe("E / R (#453)", () => {
  const comments = [comment("c-1", 3), comment("c-2", 9)];

  it("E resolves the open thread and moves on to the next", async () => {
    const { onResolveToggle } = renderPane({ comments, selectedId: "c-1" });
    fireEvent.keyDown(document.body, { key: "e" });
    await waitFor(() => expect(onResolveToggle).toHaveBeenCalledWith("c-1", "resolved", "c-2"));
  });

  it("E does nothing while held down or while the last one is being saved", () => {
    const onResolveToggle = vi.fn(() => new Promise<void>(() => {}));
    renderPane({ comments, selectedId: "c-1", onResolveToggle });
    fireEvent.keyDown(document.body, { key: "e", repeat: true });
    expect(onResolveToggle).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "e" });
    fireEvent.keyDown(document.body, { key: "e" });
    expect(onResolveToggle).toHaveBeenCalledTimes(1);
  });

  it("R moves to the reply field, where E and R are typed as letters", () => {
    const { onResolveToggle } = renderPane({ comments, selectedId: "c-1" });
    fireEvent.keyDown(document.body, { key: "r" });
    const field = screen.getByTestId("comment-reply-input");
    expect(field).toHaveFocus();
    expect(fireEvent.keyDown(field, { key: "e" })).toBe(true);
    expect(fireEvent.keyDown(field, { key: "r" })).toBe(true);
    expect(onResolveToggle).not.toHaveBeenCalled();
  });

  it.each([
    ["with a modifier key", { selectedId: "c-1" }, { key: "e", metaKey: true }],
    ["with no thread open", { selectedId: null }, { key: "e" }],
    ["while the pane is closed", { selectedId: "c-1", active: false }, { key: "e" }],
    ["on a resolved thread", { selectedId: "c-9" }, { key: "e" }],
    [
      "while a new comment is being written",
      {
        selectedId: "c-1",
        newComment: {
          id: 1,
          snippet: "x",
          heading: "",
          getInitialBody: () => "",
          onDraftChange: vi.fn(),
          onSubmit: vi.fn(),
          onCancel: vi.fn(),
          saving: false,
        },
      },
      { key: "e" },
    ],
  ])("E does nothing %s", (_name, props, key) => {
    const resolved: CommentJSON = { ...comment("c-9", 12), status: "resolved" };
    const { onResolveToggle } = renderPane({
      comments: [...comments, resolved],
      ...(props as object),
    });
    fireEvent.keyDown(document.body, key);
    expect(onResolveToggle).not.toHaveBeenCalled();
  });
});
