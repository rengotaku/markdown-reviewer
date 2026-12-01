import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommentSidePane } from "./CommentSidePane";
import type { CommentJSON } from "@/api";
import { clearRevisionChangeCache } from "@/utils/revisionChange";
import { readSeenTurns, threadSeenKey, writeSeenTurns } from "@/utils/threadReadState";

vi.mock("@/api/files", async (orig) => ({
  ...(await orig<typeof import("@/api/files")>()),
  listRevisions: vi.fn(),
  getRevision: vi.fn(),
}));
import { getRevision, listRevisions } from "@/api";

const K = threadSeenKey("works", "doc.md", "c1");

beforeEach(() => {
  window.localStorage.clear();
  clearRevisionChangeCache();
});
afterEach(() => vi.restoreAllMocks());

const reply = (author: string, body: string, extra = {}) => ({
  author,
  date: "2026-05-21",
  body,
  ...extra,
});

const thread = (replies: CommentJSON["replies"]): CommentJSON => ({
  id: "c1",
  scope: "inline",
  author: "kishira",
  date: "2026-05-20",
  body: "first question",
  status: "open",
  replies,
  anchor: { heading_path: ["## Sec"], snippet: "text", occurrence: 0 },
  context: { heading_path: ["## Sec"], line_range: [3, 3] },
  orphan: false,
});

function renderThread(c: CommentJSON) {
  render(
    <CommentSidePane
      root="works"
      filePath="doc.md"
      comments={[c]}
      reviewActive
      canAddComment
      selectedId={c.id}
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
    />
  );
  return screen.getByTestId("comment-reader");
}

const FOUR = [
  reply("ai", "a1"),
  reply("kishira", "k2"),
  reply("ai", "a2"),
  reply("kishira", "k3"),
];

describe("thread reading (#423)", () => {
  it("opens a first-ever thread as all read: no divider, old turns folded, state stored", async () => {
    const user = userEvent.setup();
    const reader = renderThread(thread(FOUR));
    expect(within(reader).queryByTestId("thread-unread-divider")).toBeNull();
    const row = within(reader).getByTestId("thread-collapsed-turns");
    expect(row).toHaveTextContent("以前の発言 3 件を表示");
    expect(within(reader).queryByText("first question")).toBeNull();
    expect(within(reader).getByText("k3")).toBeInTheDocument();
    expect(readSeenTurns(K)).toBe(5);
    await user.click(row);
    expect(within(reader).getByText("first question")).toBeInTheDocument();
    expect(within(reader).queryByTestId("thread-collapsed-turns")).toBeNull();
  });

  it("draws the divider before the first unseen AI turn and never folds unread turns", () => {
    writeSeenTurns(K, 3);
    const reader = renderThread(thread(FOUR));
    const divider = within(reader).getByTestId("thread-unread-divider");
    expect(divider).toHaveTextContent("ここから未読");
    // Turn 4 (a2) is the first unseen AI turn; the divider precedes it.
    expect(divider.nextElementSibling).toHaveTextContent("a2");
    expect(within(reader).getByText("a2")).toBeInTheDocument();
    expect(within(reader).getByTestId("thread-collapsed-turns")).toHaveTextContent(
      "以前の発言 3 件を表示"
    );
    expect(readSeenTurns(K)).toBe(5);
  });

  it("does not count the reader's own new reply as unread", () => {
    writeSeenTurns(K, 3);
    const reader = renderThread(
      thread([reply("ai", "a1"), reply("kishira", "k2"), reply("kishira", "k3")])
    );
    expect(within(reader).queryByTestId("thread-unread-divider")).toBeNull();
  });

  it("numbers every turn and shows HH:mm from ts", () => {
    const ts = new Date().toISOString();
    const reader = renderThread(thread([reply("ai", "a1", { ts })]));
    expect(
      within(reader)
        .getAllByTestId("turn-number")
        .map((n) => n.textContent)
    ).toEqual(["#1", "#2"]);
    expect(
      within(within(reader).getByTestId("comment-reply-header")).getByTestId("turn-time")
        .textContent
    ).toMatch(/^\d{2}:\d{2}$/);
  });

  it("shows the changed-place count and the diff for an AI reply with rev_id", async () => {
    const user = userEvent.setup();
    const meta = (id: string) => ({ id, ts: "2026-11-27T10:00:00Z", author: "ai" });
    const contents: Record<string, string> = { r2: "a\nB\nc", r1: "a\nb\nc" };
    vi.mocked(listRevisions).mockResolvedValue({
      path: "doc.md",
      root: "works",
      revisions: [meta("r2"), meta("r1")],
    });
    vi.mocked(getRevision).mockImplementation(async (_p, id) => ({
      ...meta(id),
      content: contents[id],
    }));
    const reader = renderThread(thread([reply("ai", "fixed", { rev_id: "r2" })]));
    await waitFor(() =>
      expect(within(reader).getByTestId("ai-edit-label")).toHaveTextContent(
        "本文を 1 か所変更"
      )
    );
    await user.click(within(reader).getByTestId("ai-edit-diff-button"));
    expect(await screen.findByTestId("diff-view")).toBeInTheDocument();
  });
});
