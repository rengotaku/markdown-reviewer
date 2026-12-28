import { describe, it, expect, vi, afterEach, onTestFinished } from "vitest";
import { render, screen, within, waitFor, act, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommentSidePane } from "./CommentSidePane";
import type { CommentJSON } from "@/api";
import { threadFingerprint } from "@/utils/agentActivity";

afterEach(() => {
  vi.restoreAllMocks();
});

const comment = (id: string, overrides: Partial<CommentJSON> = {}): CommentJSON => ({
  id,
  scope: "inline",
  author: "ai",
  date: "2026-05-20",
  body: `body of ${id}`,
  status: "open",
  anchor: { heading_path: ["## Sec"], snippet: "text", occurrence: 0 },
  context: { heading_path: ["## Sec"], line_range: [3, 3] },
  orphan: false,
  ...overrides,
});

/** A comment with no live anchor (#309: rendered at the top of the document
 *  body, not in this pane — used here only to assert it stays out of the
 *  rail). */
const pinned = (id: string, overrides: Partial<CommentJSON> = {}): CommentJSON =>
  comment(id, { scope: "global", context: null, anchor: undefined, ...overrides });

function renderPane(props: Partial<React.ComponentProps<typeof CommentSidePane>> = {}) {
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
  // The reader shows the selected comment, so most tests (which look at one
  // comment's body, replies and actions) start with the first anchored one
  // selected; pass `selectedId: null` for an empty reader.
  const firstAnchored = (props.comments ?? []).find(
    (c) => c.scope !== "global" && !c.orphan
  );
  render(
    <CommentSidePane
      root="works"
      filePath="doc.md"
      comments={[]}
      reviewActive
      canAddComment
      selectedId={firstAnchored?.id ?? null}
      {...handlers}
      {...props}
    />
  );
  return handlers;
}

/** #394: the status filter is three icon toggles; press one. */
async function chooseStatus(
  user: ReturnType<typeof userEvent.setup>,
  value: "all" | "mine" | "ai" | "done"
) {
  await user.click(screen.getByTestId(`comment-filter-${value}`));
}

describe("CommentSidePane", () => {
  it("shows each comment's id so a person can match it to what the AI reported (#286)", async () => {
    renderPane({ comments: [comment("c-001"), comment("c-002")] });
    const rows = screen.getAllByTestId("comment-item");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByTestId("comment-id")).toHaveTextContent("c-001");
    expect(within(rows[1]).getByTestId("comment-id")).toHaveTextContent("c-002");
  });

  it("shows a not-under-review message but keeps the add toolbar clickable to prompt ingest", async () => {
    const user = userEvent.setup();
    const handlers = renderPane({ reviewActive: false });
    expect(screen.getByText(/まだレビュー対象ではありません/)).toBeInTheDocument();
    // The buttons stay enabled so the click reaches the parent, which shows the
    // "取り込む" prompt instead of silently doing nothing.
    expect(screen.getByTestId("editor-add-comment")).not.toBeDisabled();
    expect(screen.getByTestId("global-comment-badge")).not.toBeDisabled();
    await user.click(screen.getByTestId("editor-add-comment"));
    expect(handlers.onAddComment).toHaveBeenCalledTimes(1);
    // #394: with no global comments the globe goes straight to the composer.
    await user.click(screen.getByTestId("global-comment-badge"));
    expect(handlers.onAddGlobal).toHaveBeenCalledTimes(1);
  });

  it("shows the empty state when under review with no comments", () => {
    renderPane();
    expect(screen.getByText(/コメントはまだありません/)).toBeInTheDocument();
    expect(screen.getByText("Comments")).toBeInTheDocument();
  });

  it("renders each comment with body, context, scope badge", async () => {
    renderPane({
      comments: [
        comment("c1", { body: "first" }),
        comment("c2", { scope: "block", body: "second" }),
      ],
    });
    // #390: the title carries no open/total count.
    expect(screen.getByText("Comments")).toBeInTheDocument();
    expect(screen.queryByText(/Comments \(/)).toBeNull();
    expect(screen.getAllByTestId("comment-item")).toHaveLength(2);
    const [first, second] = screen.getAllByTestId("comment-item");
    expect(within(first).getByTestId("comment-row-body")).toHaveTextContent("first");
    expect(within(second).getByTestId("comment-row-body")).toHaveTextContent("second");
    // The selected one (c1) is in the reader, with its scope badge.
    expect(screen.getByTestId("comment-scope-inline")).toBeInTheDocument();
  });

  it("shows short bodies in full with no toggle", () => {
    renderPane({ comments: [comment("c1", { body: "short" })] });
    expect(screen.getByTestId("comment-body")).toHaveTextContent("short");
    expect(screen.queryByTestId("comment-body-toggle")).toBeNull();
  });

  // #147: CollapsibleText switched from character-slicing the plain-text
  // preview to always rendering the full Markdown source and CSS-clamping
  // the container's height instead (truncating the raw source would break
  // mid-syntax, e.g. a table or fence). These two tests were updated in
  // place to match that intentional behavior change — the toggle's
  // data-testid/label contract (comment-body-toggle, 続きを表示/折りたたむ)
  // is unchanged, only the "is the text sliced" assertion is gone. The
  // `data-collapsed` attribute is a test hook for the CSS-clamp state.
  it("calls onRefresh when the refresh button is clicked", async () => {
    const user = userEvent.setup();
    const h = renderPane();
    await user.click(screen.getByTestId("comment-pane-refresh"));
    expect(h.onRefresh).toHaveBeenCalledTimes(1);
  });

  it("filters the list by whose turn it is, with counts, opening on あなたの番 (#422)", async () => {
    const user = userEvent.setup();
    renderPane({
      selectedId: null,
      comments: [
        comment("c1"), // last turn by ai: your turn
        comment("c2", { author: "alice" }), // last turn by the reviewer: AI's turn
        comment("c3", { status: "resolved" }),
      ],
    });
    expect(screen.getAllByTestId("comment-item")).toHaveLength(1);
    expect(screen.getByTestId("comment-filter-mine")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByTestId("comment-filter-mine")).toHaveAccessibleName(
      "あなたの番（1 件）を表示"
    );
    expect(screen.getByTestId("comment-filter-ai")).toHaveAccessibleName(
      "AI の番（1 件）を表示"
    );
    expect(screen.getByTestId("comment-filter-done")).toHaveAccessibleName(
      "完了（1 件）を表示"
    );
    expect(screen.getByTestId("comment-filter-all")).toHaveAccessibleName(
      "全部（3 件）を表示"
    );
    // #430: the buttons show an icon and the count; the label is in the
    // tooltip and the accessible name.
    expect(screen.getByTestId("comment-filter-mine")).toHaveTextContent(/^1$/);
    expect(screen.getByTestId("comment-filter-all")).toHaveTextContent(/^3$/);
    await user.hover(screen.getByTestId("comment-filter-mine"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("あなたの番（1 件）");
    await user.unhover(screen.getByTestId("comment-filter-mine"));
    const ids = () =>
      screen
        .getAllByTestId("comment-item")
        .map((el) => el.getAttribute("data-comment-id"));
    expect(ids()).toEqual(["c1"]);
    await chooseStatus(user, "ai");
    expect(ids()).toEqual(["c2"]);
    await chooseStatus(user, "done");
    expect(ids()).toEqual(["c3"]);
    await chooseStatus(user, "all");
    expect(ids()).toEqual(["c1", "c2", "c3"]);
  });

  it("shows turn count and whose turn on each row (#422)", () => {
    renderPane({
      selectedId: null,
      comments: [
        comment("c1", {
          replies: [
            { author: "alice", body: "r" },
            { author: "ai", body: "r2" },
          ],
        }),
      ],
    });
    const row = screen.getByTestId("comment-item");
    expect(within(row).getByTestId("comment-row-turns")).toHaveTextContent("3 往復");
    expect(within(row).getByTestId("comment-row-turn")).toHaveTextContent("あなたの番");
    expect(within(row).getByTestId("comment-row-heading")).toHaveTextContent("Sec");
  });

  it("keeps the selected thread listed when the filter would hide it (#422)", () => {
    renderPane({
      selectedId: "c2",
      comments: [comment("c1"), comment("c2", { author: "alice" })],
    });
    expect(
      screen
        .getAllByTestId("comment-item")
        .map((el) => el.getAttribute("data-comment-id"))
    ).toEqual(["c1", "c2"]);
  });

  it("J / K select the next / previous listed thread (#422)", async () => {
    const user = userEvent.setup();
    const h = renderPane({
      selectedId: "c1",
      comments: [comment("c1"), comment("c2"), comment("c3")],
    });
    await user.keyboard("j");
    expect(h.onSelect).toHaveBeenLastCalledWith("c2");
  });

  it("selects an anchored comment when its row is clicked", async () => {
    // The row is the whole target now: the editor scrolls to the comment and
    // opens its thread beside the text (#253).
    const user = userEvent.setup();
    const h = renderPane({ comments: [comment("c1")] });
    await user.click(screen.getByTestId("comment-item"));
    expect(h.onSelect).toHaveBeenCalledWith("c1");
  });

  it("marks the row whose thread is open", async () => {
    renderPane({ comments: [comment("c1"), comment("c2")], selectedId: "c2" });
    const [first, second] = await waitFor(() => {
      const items = screen.getAllByTestId("comment-item");
      expect(items).toHaveLength(2);
      return items;
    });
    expect(first).toHaveAttribute("data-selected", "false");
    expect(second).toHaveAttribute("data-selected", "true");
  });

  // #316: global-scope and orphan comments no longer get a card in this
  // pane's rail — they surface only via the badge row above it.
  it("never renders global or orphan comments as rail cards; only the anchored one appears", () => {
    renderPane({
      comments: [
        comment("c1"),
        pinned("g1"),
        comment("o1", { orphan: true, context: null }),
      ],
    });
    expect(screen.queryByTestId("comment-pinned-section")).toBeNull();
    const items = screen.getAllByTestId("comment-item");
    expect(items).toHaveLength(1);
    expect(within(items[0]).getByTestId("comment-id")).toHaveTextContent("c1");
  });

  describe("global/orphan badges (#316)", () => {
    it("shows only the global badge when there are global comments and no orphans", () => {
      renderPane({ comments: [pinned("g1"), pinned("g2")] });
      expect(screen.getByTestId("global-comment-badge")).toHaveTextContent(/^2$/);
      expect(screen.queryByTestId("orphan-comment-badge")).toBeNull();
    });

    // #328: the server resolves anchors against the raw markdown lines and the
    // editor against the rendered document, so the server can report
    // `orphan: false` for a comment the editor cannot place. Before the fix
    // such a comment stayed in the anchored set with no measurement — no
    // card, no badge, no above/below count — while the header kept counting
    // it, so it simply disappeared.
    it("counts a caller-unresolvable comment as 位置不明 even though the server says it is anchored", async () => {
      const user = userEvent.setup();
      renderPane({
        unresolvedIds: new Set(["u1"]),
        comments: [
          comment("c1"),
          comment("u1", { orphan: false, body: "表の行にアンカーしたコメント" }),
        ],
      });
      expect(screen.getByTestId("orphan-comment-badge")).toHaveTextContent(/^1$/);
      // and it stays out of the rail — it has no position to be placed at
      const rail = screen.getByTestId("comment-list");
      expect(within(rail).getAllByTestId("comment-item")).toHaveLength(1);
      expect(within(rail).getByTestId("comment-id")).toHaveTextContent("c1");
      // the thread is reachable from the badge, so the comment is readable
      await user.click(screen.getByTestId("orphan-comment-badge"));
      expect(screen.getByText("表の行にアンカーしたコメント")).toBeInTheDocument();
    });

    it("adds up: rail + 全体 + 位置不明 covers every comment the header counts", async () => {
      const user = userEvent.setup();
      renderPane({
        unresolvedIds: new Set(["u1"]),
        comments: [
          comment("c1"),
          comment("u1"),
          pinned("g1"),
          comment("o1", { orphan: true, context: null }),
        ],
      });
      await chooseStatus(user, "all");
      expect(screen.getByTestId("comment-filter-all")).toHaveTextContent(/4$/);
      const rail = screen.getByTestId("comment-list");
      expect(within(rail).getAllByTestId("comment-item")).toHaveLength(1);
      expect(screen.getByTestId("global-comment-badge")).toHaveTextContent(/^1$/);
      // o1 (server orphan) + u1 (caller could not resolve it)
      expect(screen.getByTestId("orphan-comment-badge")).toHaveTextContent(/^2$/);
    });

    it("puts the badges in the status row; the orphan badge has no 位置不明 text, only a tooltip and accessible name (#390)", async () => {
      const user = userEvent.setup();
      renderPane({
        comments: [pinned("g1"), comment("o1", { orphan: true, context: null })],
      });
      const row = screen.getByTestId("comment-add-toolbar");
      expect(within(row).getByTestId("comment-status-filter")).toBeInTheDocument();
      expect(within(row).getByTestId("global-comment-badge")).toHaveTextContent(/^1$/);
      const orphan = within(row).getByTestId("orphan-comment-badge");
      expect(orphan).not.toHaveTextContent("位置不明");
      expect(orphan).toHaveAccessibleName(/位置不明/);
      await user.hover(orphan);
      expect(await screen.findByRole("tooltip")).toHaveTextContent("位置不明");
      // Still opens the same dialog.
      await user.click(orphan);
      expect(screen.getByTestId("global-comments-dialog")).toBeInTheDocument();
    });

    it("keeps only the countless globe when there are no global or orphan comments (#394)", () => {
      renderPane({ comments: [comment("c1")] });
      expect(screen.getByTestId("global-comment-badge")).toHaveTextContent(/^$/);
      expect(screen.queryByTestId("orphan-comment-badge")).toBeNull();
    });

    it("opens the dialog with the comment body when a badge is pressed", async () => {
      const user = userEvent.setup();
      renderPane({ comments: [pinned("g1", { body: "global body" })] });
      await user.click(screen.getByTestId("global-comment-badge"));
      expect(screen.getByTestId("global-comments-dialog")).toBeInTheDocument();
      expect(screen.getByText("global body")).toBeInTheDocument();
    });

    describe("a comment_id link to a comment with no live anchor (#226)", () => {
      const noop = () => {};
      const paneWith = (
        comments: CommentJSON[],
        selectedId: string | null,
        unresolvedIds: ReadonlySet<string> = new Set()
      ) => (
        <CommentSidePane
          root="works"
          filePath="doc.md"
          comments={comments}
          reviewActive
          canAddComment
          onRefresh={noop}
          onAddComment={noop}
          onAddGlobal={noop}
          onDelete={noop}
          onResolveToggle={noop}
          onReply={noop}
          onEdit={noop}
          onEditReply={noop}
          onDeleteReply={noop}
          onJump={noop}
          onSelect={noop}
          selectedId={selectedId}
          unresolvedIds={unresolvedIds}
        />
      );
      const selectedRow = () =>
        within(screen.getByTestId("global-comments-dialog"))
          .getAllByTestId("comment-item")
          .find((el) => el.dataset.selected === "true");

      it("opens the dialog on the global tab with the row marked", () => {
        const comments = [
          pinned("g1"),
          pinned("g2"),
          comment("o1", { orphan: true, context: null }),
        ];
        const { rerender } = render(paneWith(comments, null));
        expect(screen.queryByTestId("global-comments-dialog")).toBeNull();
        rerender(paneWith(comments, "g2"));
        expect(screen.getByTestId("global-comments-tab-global")).toHaveAttribute(
          "aria-selected",
          "true"
        );
        expect(selectedRow()?.dataset.commentId).toBe("g2");
        // Marked in words too, not by the background colour alone.
        expect(
          within(selectedRow()!).getByTestId("comment-linked-badge")
        ).toHaveTextContent("リンク先");
        expect(screen.getAllByTestId("comment-linked-badge")).toHaveLength(1);
      });

      it("opens once the caller finds an anchored comment unresolvable after the selection", () => {
        // The server says anchored (orphan: false); the editor can't place it,
        // and says so a frame after the link selected it.
        const comments = [comment("u1")];
        const { rerender } = render(paneWith(comments, null));
        rerender(paneWith(comments, "u1"));
        expect(screen.queryByTestId("global-comments-dialog")).toBeNull();
        rerender(paneWith(comments, "u1", new Set(["u1"])));
        expect(selectedRow()?.dataset.commentId).toBe("u1");
      });

      it("stays closed when only another comment's verdict changes after the reader closed it (#413)", async () => {
        const user = userEvent.setup();
        const comments = [comment("u1"), comment("u2")];
        const { rerender } = render(paneWith(comments, null));
        rerender(paneWith(comments, "u1"));
        rerender(paneWith(comments, "u1", new Set(["u1"])));
        expect(screen.getByTestId("global-comments-dialog")).toBeInTheDocument();
        await user.keyboard("{Escape}");
        await waitFor(() =>
          expect(screen.queryByTestId("global-comments-dialog")).toBeNull()
        );

        rerender(paneWith(comments, "u1", new Set(["u1", "u2"])));
        expect(screen.queryByTestId("global-comments-dialog")).toBeNull();
      });

      it("opens the orphan tab for an orphan comment", () => {
        const comments = [pinned("g1"), comment("o1", { orphan: true, context: null })];
        const { rerender } = render(paneWith(comments, null));
        rerender(paneWith(comments, "o1"));
        expect(screen.getByTestId("global-comments-tab-orphan")).toHaveAttribute(
          "aria-selected",
          "true"
        );
        expect(selectedRow()?.dataset.commentId).toBe("o1");
      });

      it("widens the status filter so a resolved global comment is there to mark", () => {
        const comments = [pinned("g1", { status: "resolved" })];
        const { rerender } = render(paneWith(comments, null));
        rerender(paneWith(comments, "g1"));
        expect(selectedRow()?.dataset.commentId).toBe("g1");
      });

      it("leaves the dialog closed for an anchored comment", () => {
        const comments = [comment("c1"), pinned("g1")];
        const { rerender } = render(paneWith(comments, null));
        rerender(paneWith(comments, "c1"));
        expect(screen.queryByTestId("global-comments-dialog")).toBeNull();
      });
    });

    it("shows tabs only when both global and orphan comments exist", async () => {
      const user = userEvent.setup();
      renderPane({
        comments: [pinned("g1"), comment("o1", { orphan: true, context: null })],
      });
      await user.click(screen.getByTestId("global-comment-badge"));
      expect(screen.getByTestId("global-comments-tab-global")).toBeInTheDocument();
      expect(screen.getByTestId("global-comments-tab-orphan")).toBeInTheDocument();
    });

    it("replying inside the dialog calls onReply with the id and body", async () => {
      const user = userEvent.setup();
      const h = renderPane({ comments: [pinned("g1")] });
      await user.click(screen.getByTestId("global-comment-badge"));
      await user.click(screen.getByTestId("comment-reply-toggle"));
      await user.type(screen.getByTestId("comment-reply-input"), "hello");
      await user.click(screen.getByTestId("comment-reply-submit"));
      expect(h.onReply).toHaveBeenCalledWith("g1", "hello");
    });

    it("follows the status filter: switching to resolved only counts resolved global/orphan comments", async () => {
      const user = userEvent.setup();
      renderPane({
        comments: [
          pinned("g1", { status: "open" }),
          pinned("g2", { status: "resolved" }),
        ],
      });
      // Default filter is 未解決 (open).
      expect(screen.getByTestId("global-comment-badge")).toHaveTextContent(/^1$/);
      await chooseStatus(user, "done");
      expect(screen.getByTestId("global-comment-badge")).toHaveTextContent(/^1$/);
      await chooseStatus(user, "all");
      expect(screen.getByTestId("global-comment-badge")).toHaveTextContent(/^2$/);
    });
  });

  it("invokes the add-comment callbacks from the toolbar", async () => {
    const user = userEvent.setup();
    const h = renderPane();
    await user.click(screen.getByTestId("editor-add-comment"));
    await user.click(screen.getByTestId("global-comment-badge"));
    expect(h.onAddComment).toHaveBeenCalled();
    expect(h.onAddGlobal).toHaveBeenCalled();
  });

  it("labels a multi-anchor (cross-section) comment with its heading names", () => {
    renderPane({
      comments: [
        comment("c1", {
          scope: "cross_section",
          anchor: undefined,
          // #162 made buildCommentJSON resolve a context from `anchors` too,
          // so a real cross_section response now carries one. The heading
          // list must still win — that is what the scope is about.
          context: { heading_path: ["# 認証", "## トークン"], line_range: [3, 20] },
          anchors: [
            { heading_path: ["# 認証", "## トークン"], snippet: "s1", occurrence: 0 },
            { heading_path: ["# 認証", "## エラー"], snippet: "s2", occurrence: 0 },
          ],
        }),
      ],
    });
    expect(screen.getByTestId("comment-reader-context")).toHaveTextContent(
      "対象: ## トークン ・ ## エラー"
    );
  });

  it("keeps the heading + line range for a multi-line inline comment that also carries anchors", () => {
    // #162: an inline comment spanning several blocks stores the trailing
    // blocks in `anchors`, but its resolved `context.line_range` already
    // covers all of them — so the label must stay "見出し (L74–L80)" rather
    // than degrading to a list of repeated heading names.
    renderPane({
      comments: [
        comment("c1", {
          scope: "inline",
          anchor: { heading_path: ["## 実績"], snippet: "s1", occurrence: 0 },
          anchors: [{ heading_path: ["## 実績"], snippet: "s2", occurrence: 0 }],
          context: { heading_path: ["## 実績"], line_range: [74, 80] },
        }),
      ],
    });
    expect(screen.getByTestId("comment-reader-context")).toHaveTextContent(
      "対象: ## 実績 (L74–80)"
    );
  });

  it("falls back to the anchor snippet when no live context is resolved", () => {
    renderPane({
      comments: [
        comment("c1", {
          context: null,
          anchor: { heading_path: [], snippet: "生スニペット", occurrence: 0 },
        }),
      ],
    });
    expect(screen.getByTestId("comment-reader-context")).toHaveTextContent(
      "対象: 生スニペット"
    );
  });

  // --- #147: Markdown rendering + header redesign (pre-designed spec A/B,
  // see issue brief). Do not delete/rename/loosen these assertions. ---

  it("B1: renders a bold comment body as <strong>, with no literal ** left", () => {
    renderPane({ comments: [comment("c1", { body: "**強調**" })] });
    const body = screen.getByTestId("comment-body");
    expect(body.querySelector("strong")).not.toBeNull();
    expect(body.textContent).not.toContain("**");
  });

  it("B2: renders a GFM table inside the comment body", () => {
    const tableBody = "| a | b |\n| --- | --- |\n| 1 | 2 |";
    renderPane({ comments: [comment("c1", { body: tableBody })] });
    const body = screen.getByTestId("comment-body");
    expect(body.querySelector("table")).not.toBeNull();
  });

  it("B5: shows no toggle for a body at/under the preview limit (regression guard)", () => {
    renderPane({ comments: [comment("c1", { body: "x".repeat(200) })] });
    expect(screen.queryByTestId("comment-body-toggle")).toBeNull();
  });

  // #330: a source under BODY_PREVIEW_LIMIT that still wraps taller than the
  // rail card's clamp must collapse too. jsdom lays nothing out, so stub the
  // two measurements useClampOverflow reads: the body's scrollHeight and the
  // px height of the probe it sizes to the clamp (`3em`).
  function stubRenderedHeight(bodyScrollHeight: number) {
    const clampPx = 42;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement
    ) {
      const h = this.style.height === "3em" ? clampPx : 4000;
      return {
        top: 0,
        left: 0,
        right: 300,
        bottom: h,
        width: 300,
        height: h,
        x: 0,
        y: 0,
        toJSON() {},
      } as DOMRect;
    });
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (
      this: HTMLElement
    ) {
      return this.dataset.testid === "comment-body" ? bodyScrollHeight : 0;
    });
    // setup.ts's no-op observer never calls back; a real one fires once on
    // observe(), which is when the hook takes its first measurement.
    class ImmediateResizeObserver {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe() {
        this.cb([], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    }
    // setup.ts defines the global writable but not configurable, so assign
    // (vi.stubGlobal would redefine it) and put the original back after.
    const original = globalThis.ResizeObserver;
    globalThis.ResizeObserver =
      ImmediateResizeObserver as unknown as typeof ResizeObserver;
    onTestFinished(() => {
      globalThis.ResizeObserver = original;
    });
  }

  it("#330: leaves a short source that fits within the clamp uncollapsed, with no toggle", async () => {
    stubRenderedHeight(40);
    renderPane({ comments: [comment("c1", { body: "あ".repeat(20) })] });
    // Let the ResizeObserver/effect measurement run before asserting absence.
    await act(async () => {});
    expect(screen.getByTestId("comment-body")).toHaveAttribute("data-collapsed", "false");
    expect(screen.queryByTestId("comment-body-toggle")).toBeNull();
  });

  it("#148: a long source that renders within the clamp gets no toggle", async () => {
    stubRenderedHeight(40);
    const body = `[短い表示名](https://example.com/${"a".repeat(300)})`;
    renderPane({ comments: [comment("c1", { body })] });
    await act(async () => {});
    expect(screen.getByTestId("comment-body")).toHaveAttribute("data-collapsed", "false");
    expect(screen.queryByTestId("comment-body-toggle")).toBeNull();
  });

  it("ケース 1: リンクコピー: 一覧行", async () => {
    const user = userEvent.setup();
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", {
      ...navigator,
      clipboard: {
        writeText: writeTextMock,
      },
    });

    renderPane({
      root: "code",
      filePath: "foo.md",
      comments: [comment("c-001")],
    });

    const copyBtn = screen.getByTestId("comment-copy-link");
    await user.click(copyBtn);

    expect(writeTextMock).toHaveBeenCalledTimes(1);
    const copiedUrl = writeTextMock.mock.calls[0][0];
    expect(copiedUrl).toContain("/code/foo.md");
    expect(copiedUrl).toContain("comment_id=c-001");

    vi.unstubAllGlobals();
  });
});

describe("CommentSidePane list (#298)", () => {
  it("12. keeps global/orphan comments out of the list entirely — they render at the top of the document body, not in this pane (#309)", () => {
    renderPane({
      comments: [
        comment("c1"),
        pinned("g1"),
        comment("o1", { orphan: true, context: null }),
      ],
    });
    expect(screen.queryByTestId("comment-pinned-section")).toBeNull();
    const list = screen.getByTestId("comment-list");
    expect(within(list).getAllByTestId("comment-item")).toHaveLength(1);
    expect(within(list).getByTestId("comment-id")).toHaveTextContent("c1");
  });

  it("renders anchored comments inside the list container", () => {
    renderPane({ comments: [comment("c1"), comment("c2")] });
    expect(screen.getByTestId("comment-list")).toBeInTheDocument();
  });
});

describe("CommentSidePane resolved comments in the list (#326)", () => {
  it("a resolved comment is listed under the resolved filter", async () => {
    const user = userEvent.setup();
    renderPane({ comments: [comment("r1", { status: "resolved" })] });
    await chooseStatus(user, "done");
    const list = screen.getByTestId("comment-list");
    expect(within(list).getAllByTestId("comment-item")).toHaveLength(1);
    expect(within(list).getByTestId("comment-id")).toHaveTextContent("r1");
  });
});

describe("CommentSidePane list rows (#411)", () => {
  it("1. a row is one line: state dot, id, the body's first line; no reply / resolve / edit / delete / copy buttons", () => {
    renderPane({
      comments: [comment("c1", { body: "一行目\n二行目" })],
      selectedId: null,
    });
    const row = screen.getByTestId("comment-item");
    expect(within(row).getByTestId("comment-state-dot")).toBeInTheDocument();
    expect(within(row).getByTestId("comment-id")).toHaveTextContent("c1");
    expect(within(row).getByTestId("comment-row-body")).toHaveTextContent(/^一行目$/);
    for (const id of [
      "comment-reply-toggle",
      "comment-resolve-toggle",
      "comment-edit",
      "comment-delete",
      "comment-copy-link",
      "comment-open-detail",
    ]) {
      expect(within(row).queryByTestId(id)).toBeNull();
    }
  });

  it("2. a row shows a badge for new AI replies, and none otherwise", () => {
    renderPane({
      comments: [comment("c1"), comment("c2")],
      selectedId: null,
      agentNewReplies: new Map([["c1", 2]]),
    });
    const [first, second] = screen.getAllByTestId("comment-item");
    expect(within(first).getByTestId("comment-new-ai-replies")).toHaveTextContent(
      "新着 2"
    );
    expect(within(second).queryByTestId("comment-new-ai-replies")).toBeNull();
  });
});

describe("CommentSidePane reader (#411)", () => {
  it("1. with nothing selected the reader says to pick a comment", () => {
    renderPane({ comments: [comment("c1")], selectedId: null });
    expect(screen.getByTestId("comment-reader")).toHaveTextContent(
      "一覧からコメントを選ぶと、ここに全文が出ます"
    );
    expect(screen.queryByTestId("comment-body")).toBeNull();
  });

  it("2. the selected comment's id, scope, target, body and every reply are shown in full", async () => {
    const user = userEvent.setup();
    renderPane({
      comments: [
        comment("c1", {
          body: "あ".repeat(250),
          replies: [
            { author: "ai", date: "2026-05-21", body: "first reply" },
            { author: "reviewer", date: "2026-05-22", body: "second reply" },
            { author: "ai", date: "2026-05-23", body: "third reply" },
          ],
        }),
        comment("c2"),
      ],
      selectedId: "c1",
    });
    const reader = screen.getByTestId("comment-reader");
    // #423: read turns older than the latest 2 are folded until clicked.
    await user.click(within(reader).getByTestId("thread-collapsed-turns"));
    expect(within(reader).getByTestId("comment-id")).toHaveTextContent("c1");
    expect(within(reader).getByTestId("comment-scope-inline")).toBeInTheDocument();
    expect(within(reader).getByTestId("comment-reader-context")).toHaveTextContent(
      "対象:"
    );
    expect(within(reader).getByTestId("comment-body").textContent).toContain(
      "あ".repeat(250)
    );
    expect(within(reader).queryByTestId("comment-body-toggle")).toBeNull();
    expect(within(reader).getByText("third reply")).toBeInTheDocument();
    expect(within(reader).getByText("first reply")).toBeInTheDocument();
  });

  it("3. only the reader scrolls: it has its own overflow box", () => {
    renderPane({ comments: [comment("c1")], selectedId: "c1" });
    expect(getComputedStyle(screen.getByTestId("comment-reader-scroll")).overflow).toBe(
      "auto"
    );
  });

  it("4. the reader carries reply / resolve / edit / delete / copy-link, and the comment's author bar", async () => {
    const user = userEvent.setup();
    const h = renderPane({
      comments: [
        comment("c1", {
          author: "kishira",
          replies: [{ author: "ai", date: "2026-05-21", body: "reply body" }],
        }),
      ],
      selectedId: "c1",
    });
    const reader = screen.getByTestId("comment-reader");
    const main = within(reader).getByTestId("comment-main-header");
    expect(within(main).getByTestId("turn-number")).toHaveTextContent("#1");
    expect(within(main).getByText("kishira")).toBeInTheDocument();
    expect(within(main).getByTestId("comment-edit")).toBeInTheDocument();
    expect(within(main).getByTestId("comment-delete")).toBeInTheDocument();
    expect(
      within(within(reader).getByTestId("comment-reply-header")).getByTestId(
        "turn-number"
      )
    ).toHaveTextContent("#2");
    // No `ts` on this reply: its time falls back to `date`.
    expect(within(reader).getByTestId("comment-reply-header")).toHaveTextContent(
      "2026-05-21"
    );
    expect(within(reader).getByTestId("comment-copy-link")).toBeInTheDocument();

    await user.type(within(reader).getByTestId("comment-reply-input"), "返信本文");
    await user.click(within(reader).getByTestId("comment-reply-submit"));
    expect(h.onReply).toHaveBeenCalledWith("c1", "返信本文");

    await user.click(within(reader).getByTestId("comment-resolve-toggle"));
    // #432: the only listed thread was resolved, so the reader closes.
    expect(h.onResolveToggle).toHaveBeenCalledWith("c1", "resolved", null);
  });

  it("shows a turn as the AI's by the ai flag, whatever the author name (#441)", () => {
    renderPane({
      comments: [
        comment("c1", {
          author: "claude",
          ai: true,
          // One reply: with more, older turns fold away (collapsedTurnCount).
          replies: [{ author: "claude", body: "フラグの無い返信" }],
        }),
      ],
      selectedId: "c1",
    });
    const reader = screen.getByTestId("comment-reader");
    const main = within(reader).getByTestId("comment-main-header");
    expect(within(main).getByTestId("comment-author-badge")).toHaveTextContent("AI");
    expect(within(main).getByText("claude")).toBeInTheDocument();
    // The AI's comment is read-only to the reviewer.
    expect(within(main).getByTestId("comment-delete")).toBeDisabled();
    // Without the flag a reply named claude is a person's.
    expect(
      within(within(reader).getByTestId("comment-reply-header")).getByTestId(
        "comment-author-badge"
      )
    ).toHaveTextContent("R");
  });

  describe("thread actions sit at the foot (#440)", () => {
    // The row holding the reply button: resolve shares it, left of the button.
    const footerOf = (reader: HTMLElement) =>
      within(reader).getByTestId("comment-reply-submit").parentElement as HTMLElement;

    it("resolve is a labelled button in the reply button's row, not on the card", () => {
      renderPane({ comments: [comment("c1")], selectedId: "c1" });
      const reader = screen.getByTestId("comment-reader");
      const footer = footerOf(reader);
      const resolve = within(footer).getByTestId("comment-resolve-toggle");
      expect(resolve).toHaveTextContent("解決");
      expect(
        resolve.compareDocumentPosition(within(footer).getByTestId("comment-reply-submit")) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(
        within(within(reader).getByTestId("comment-reader-card")).queryByTestId(
          "comment-resolve-toggle"
        )
      ).toBeNull();
    });

    it("copy link moves to the reader's header beside the jump", () => {
      renderPane({ comments: [comment("c1")], selectedId: "c1" });
      const reader = screen.getByTestId("comment-reader");
      const header = within(reader).getByTestId("comment-reader-jump")
        .parentElement as HTMLElement;
      expect(within(header).getByTestId("comment-copy-link")).toBeInTheDocument();
      expect(
        within(within(reader).getByTestId("comment-reader-card")).queryByTestId(
          "comment-copy-link"
        )
      ).toBeNull();
    });

    it("a resolved thread takes no reply, but its reopen button still works", async () => {
      const user = userEvent.setup();
      const h = renderPane({
        comments: [comment("c1", { status: "resolved" })],
        selectedId: "c1",
      });
      const reader = screen.getByTestId("comment-reader");
      expect(within(reader).getByTestId("comment-reply-input")).toBeDisabled();
      const reopen = within(footerOf(reader)).getByTestId("comment-resolve-toggle");
      expect(reopen).toHaveTextContent("未解決に戻す");
      await user.click(reopen);
      expect(h.onResolveToggle).toHaveBeenCalledWith("c1", "open");
    });
  });

  describe("resolve moves on (#432)", () => {
    const listed = () => [
      comment("c1", { context: { heading_path: ["## Sec"], line_range: [1, 1] } }),
      comment("c2", { context: { heading_path: ["## Sec"], line_range: [2, 2] } }),
      comment("c3", { context: { heading_path: ["## Sec"], line_range: [3, 3] } }),
    ];
    const clickResolve = (user: ReturnType<typeof userEvent.setup>) =>
      user.click(
        within(screen.getByTestId("comment-reader")).getByTestId("comment-resolve-toggle")
      );

    it("resolving the open thread asks for the next listed one", async () => {
      const user = userEvent.setup();
      const h = renderPane({ comments: listed(), selectedId: "c2" });
      await clickResolve(user);
      expect(h.onResolveToggle).toHaveBeenCalledWith("c2", "resolved", "c3");
    });

    it("the last row falls back to the previous one", async () => {
      const user = userEvent.setup();
      const h = renderPane({ comments: listed(), selectedId: "c3" });
      await clickResolve(user);
      expect(h.onResolveToggle).toHaveBeenCalledWith("c3", "resolved", "c2");
    });

    it("reopening leaves the selection alone", async () => {
      const user = userEvent.setup();
      const comments = listed().map((c) =>
        c.id === "c2" ? { ...c, status: "resolved" as const } : c
      );
      const h = renderPane({ comments, selectedId: "c2" });
      await clickResolve(user);
      expect(h.onResolveToggle).toHaveBeenCalledWith("c2", "open");
    });
  });

  it("5. an ai-authored comment's edit/delete stay disabled (comment and reply)", () => {
    renderPane({
      comments: [
        comment("c1", {
          author: "ai",
          replies: [{ author: "ai", date: "2026-05-20", body: "ai reply" }],
        }),
      ],
      selectedId: "c1",
    });
    const reader = screen.getByTestId("comment-reader");
    expect(within(reader).getByTestId("comment-edit")).toBeDisabled();
    expect(within(reader).getByTestId("comment-delete")).toBeDisabled();
    expect(within(reader).getByTestId("comment-reply-edit")).toBeDisabled();
    expect(within(reader).getByTestId("comment-reply-delete")).toBeDisabled();
  });

  it("6. each turn shows its number and the author's name (#423)", () => {
    renderPane({
      comments: [
        comment("c1", {
          author: "kishira",
          replies: [{ author: "ai", date: "2026-05-21", body: "only reply" }],
        }),
      ],
    });
    const reader = screen.getByTestId("comment-reader");
    expect(within(reader).getByText("kishira")).toBeInTheDocument();
    expect(within(reader).getByText("ai")).toBeInTheDocument();
    expect(
      within(reader)
        .getAllByTestId("turn-number")
        .map((n) => n.textContent)
    ).toEqual(["#1", "#2"]);
  });

  it("7. moving the selection shows the other comment in the reader", () => {
    const comments = [comment("c1", { body: "one" }), comment("c2", { body: "two" })];
    const common = {
      root: "works",
      filePath: "doc.md",
      comments,
      reviewActive: true,
      canAddComment: true,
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
    const { rerender } = render(<CommentSidePane {...common} selectedId="c1" />);
    expect(screen.getByTestId("comment-body")).toHaveTextContent("one");
    rerender(<CommentSidePane {...common} selectedId="c2" />);
    expect(screen.getByTestId("comment-body")).toHaveTextContent("two");
    expect(screen.getByTestId("comment-reader")).toHaveAttribute("data-comment-id", "c2");
  });

  it("8. 本文へ移動 calls onJump with the comment id", async () => {
    const user = userEvent.setup();
    const h = renderPane({ comments: [comment("c1")], selectedId: "c1" });
    const jump = screen.getByTestId("comment-reader-jump");
    expect(jump).toBeEnabled();
    await user.click(jump);
    expect(h.onJump).toHaveBeenCalledWith("c1");
  });

  it("9. 本文へ移動 is disabled for a comment the editor cannot place", () => {
    renderPane({
      comments: [comment("u1"), comment("c1")],
      selectedId: "u1",
      unresolvedIds: new Set(["u1"]),
    });
    expect(screen.getByTestId("comment-reader-jump")).toBeDisabled();
  });

  it("10. a comment with no list row can still be read: the status filter hiding it does not empty the reader", async () => {
    const user = userEvent.setup();
    renderPane({
      comments: [comment("c1"), comment("r1", { status: "resolved" })],
      selectedId: "r1",
    });
    expect(screen.getByTestId("comment-reader")).toHaveAttribute("data-comment-id", "r1");
    await chooseStatus(user, "all");
    expect(screen.getByTestId("comment-reader")).toHaveAttribute("data-comment-id", "r1");
  });
});

describe("CommentSidePane reader stays when the list is empty (#411)", () => {
  it("(a) a resolved-only file opened on a resolved comment shows it despite the empty 未解決 list", () => {
    renderPane({
      comments: [comment("r1", { status: "resolved", body: "解決済みの本文" })],
      selectedId: "r1",
    });
    // The open thread stays listed even though 完了 is not the open filter.
    expect(screen.getAllByTestId("comment-item")).toHaveLength(1);
    expect(screen.getByTestId("comment-reader")).toHaveAttribute("data-comment-id", "r1");
    expect(screen.getByTestId("comment-body")).toHaveTextContent("解決済みの本文");
    expect(screen.getByTestId("comment-pane-splitter")).toBeInTheDocument();
  });

  it("(b) resolving the last open comment keeps it in the reader", () => {
    const common = {
      root: "works",
      filePath: "doc.md",
      reviewActive: true,
      canAddComment: true,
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
      selectedId: "c1",
    };
    const { rerender } = render(
      <CommentSidePane {...common} comments={[comment("c1")]} />
    );
    expect(screen.getAllByTestId("comment-item")).toHaveLength(1);
    rerender(
      <CommentSidePane {...common} comments={[comment("c1", { status: "resolved" })]} />
    );
    expect(screen.getAllByTestId("comment-item")).toHaveLength(1);
    expect(screen.getByTestId("comment-reader")).toHaveAttribute("data-comment-id", "c1");
  });
});

describe("CommentSidePane reader scroll (#411)", () => {
  const common = {
    root: "works",
    filePath: "doc.md",
    reviewActive: true,
    canAddComment: true,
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

  it("returns to the top when another comment is selected", () => {
    const comments = [comment("c1"), comment("c2")];
    const { rerender } = render(
      <CommentSidePane {...common} comments={comments} selectedId="c1" />
    );
    screen.getByTestId("comment-reader-scroll").scrollTop = 300;
    rerender(<CommentSidePane {...common} comments={comments} selectedId="c2" />);
    expect(screen.getByTestId("comment-reader-scroll").scrollTop).toBe(0);
  });

  it("keeps the reading position when the same comment is refetched", () => {
    const { rerender } = render(
      <CommentSidePane {...common} comments={[comment("c1")]} selectedId="c1" />
    );
    screen.getByTestId("comment-reader-scroll").scrollTop = 300;
    rerender(
      <CommentSidePane
        {...common}
        comments={[comment("c1", { body: "更新された本文" })]}
        selectedId="c1"
      />
    );
    expect(screen.getByTestId("comment-reader-scroll").scrollTop).toBe(300);
  });
});

describe("CommentSidePane splitter (#411)", () => {
  it("is a horizontal separator that resizes the list by dragging, within a minimum", () => {
    renderPane({ comments: [comment("c1")], selectedId: null });
    const splitter = screen.getByTestId("comment-pane-splitter");
    expect(splitter).toHaveAttribute("role", "separator");
    expect(splitter).toHaveAttribute("aria-orientation", "horizontal");
    const listBox = screen.getByTestId("comment-list").parentElement as HTMLElement;
    const before = parseInt(getComputedStyle(listBox).height, 10);

    fireEvent.pointerDown(splitter, { clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(splitter, { clientY: 360, pointerId: 1 });
    fireEvent.pointerUp(splitter, { clientY: 360, pointerId: 1 });
    expect(parseInt(getComputedStyle(listBox).height, 10)).toBe(before + 60);

    // Dragged far up: the list stops at its minimum instead of collapsing.
    fireEvent.pointerDown(splitter, { clientY: 300, pointerId: 1 });
    fireEvent.pointerMove(splitter, { clientY: -5000, pointerId: 1 });
    fireEvent.pointerUp(splitter, { clientY: -5000, pointerId: 1 });
    expect(parseInt(getComputedStyle(listBox).height, 10)).toBeGreaterThan(0);
  });

  it("holds the list inside the pane when the pane shrinks, and restores the dragged height when it grows", () => {
    let notify: ((height: number) => void) | null = null;
    const original = globalThis.ResizeObserver;
    class CapturingResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        notify = (height) =>
          cb(
            [{ contentRect: { height } } as ResizeObserverEntry],
            this as unknown as ResizeObserver
          );
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver =
      CapturingResizeObserver as unknown as typeof ResizeObserver;
    onTestFinished(() => {
      globalThis.ResizeObserver = original;
    });
    renderPane({ comments: [comment("c1")], selectedId: null });
    const splitter = screen.getByTestId("comment-pane-splitter");
    const listBox = screen.getByTestId("comment-list").parentElement as HTMLElement;
    const listPx = () => parseInt(getComputedStyle(listBox).height, 10);

    // Dragged tall in a roomy pane.
    act(() => notify!(1000));
    fireEvent.pointerDown(splitter, { clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(splitter, { clientY: 500, pointerId: 1 });
    fireEvent.pointerUp(splitter, { clientY: 500, pointerId: 1 });
    expect(listPx()).toBeGreaterThan(400);

    // The pane shrinks: splitter and the reader's minimum (120) stay inside.
    act(() => notify!(300));
    expect(listPx()).toBeLessThanOrEqual(300 - 6 - 120);

    // A pane too short for both minimums: the list gives way entirely.
    act(() => notify!(100));
    expect(listPx()).toBeLessThanOrEqual(Math.max(0, 100 - 6 - 120));

    // Roomy again: back to the dragged height.
    act(() => notify!(1000));
    expect(listPx()).toBeGreaterThan(400);
  });
});

describe("CommentSidePane list (#333)", () => {
  it("lists every anchored card in document order", () => {
    renderPane({
      comments: [comment("c1"), comment("c2"), comment("c3"), pinned("g1")],
    });
    const list = screen.getByTestId("comment-list");
    expect(
      within(list)
        .getAllByTestId("comment-id")
        .map((el) => el.textContent)
    ).toEqual(["c1", "c2", "c3"]);
  });

  it("orders the list by position in the document, not by when each comment was added", () => {
    // Added bottom-first: the API returns c-late (line 40) before c-early (line 2).
    renderPane({
      comments: [
        comment("c-late", {
          context: { heading_path: ["## Sec"], line_range: [40, 40] },
        }),
        comment("c-early", { context: { heading_path: ["## Sec"], line_range: [2, 5] } }),
        comment("c-mid", { context: { heading_path: ["## Sec"], line_range: [20, 20] } }),
      ],
    });
    const list = screen.getByTestId("comment-list");
    expect(
      within(list)
        .getAllByTestId("comment-id")
        .map((el) => el.textContent)
    ).toEqual(["c-early", "c-mid", "c-late"]);
  });

  it("clicking a listed card selects it", async () => {
    const user = userEvent.setup();
    const h = renderPane({
      comments: [comment("c1"), comment("c2")],
    });
    const items = within(screen.getByTestId("comment-list")).getAllByTestId(
      "comment-item"
    );
    await user.click(items[1]);
    expect(h.onSelect).toHaveBeenCalledWith("c2");
  });

  // jsdom lays nothing out: the list box is 0-300 and each row's box is set per
  // test, so what the list does about it is read off its scrollTop.
  function stubBoxes(rows: Record<string, { top: number; bottom: number }>) {
    const box = (top: number, bottom: number) =>
      ({
        top,
        bottom,
        left: 0,
        right: 300,
        width: 300,
        height: bottom - top,
        x: 0,
        y: top,
        toJSON() {},
      }) as DOMRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement
    ) {
      if (this.dataset.testid === "comment-list") return box(0, 300);
      const row = this.dataset.commentId ? rows[this.dataset.commentId] : undefined;
      return row ? box(row.top, row.bottom) : box(0, 0);
    });
  }

  const revealProps = {
    root: "works",
    filePath: "doc.md",
    comments: [comment("c1"), comment("c2")],
    reviewActive: true,
    canAddComment: true,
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

  function stubScrollIntoView() {
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    onTestFinished(() => {
      // jsdom has no scrollIntoView of its own; don't leave the stub behind.
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
    });
    return scrollIntoView;
  }

  it("(a) a row below the list's visible range scrolls the list down by the overhang", () => {
    const scrollIntoView = stubScrollIntoView();
    stubBoxes({ c2: { top: 280, bottom: 340 } });
    const { rerender } = render(<CommentSidePane {...revealProps} selectedId="c2" />);
    const list = screen.getByTestId("comment-list");
    expect(list.scrollTop).toBe(0);
    rerender(
      <CommentSidePane
        {...revealProps}
        selectedId="c2"
        revealRequest={{ id: "c2", seq: 1 }}
      />
    );
    expect(list.scrollTop).toBe(40);
    // (d) Never scrollIntoView: it would move the ancestors as well.
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("(b) a row above the list's visible range scrolls the list up by the overhang", () => {
    stubScrollIntoView();
    stubBoxes({ c2: { top: -50, bottom: 10 } });
    const { rerender } = render(<CommentSidePane {...revealProps} selectedId="c2" />);
    const list = screen.getByTestId("comment-list");
    list.scrollTop = 200;
    rerender(
      <CommentSidePane
        {...revealProps}
        selectedId="c2"
        revealRequest={{ id: "c2", seq: 1 }}
      />
    );
    expect(list.scrollTop).toBe(150);
  });

  it("(c) a row already visible leaves the list where it is; asking again for the same comment is handled too", () => {
    stubScrollIntoView();
    stubBoxes({ c2: { top: 100, bottom: 160 } });
    const { rerender } = render(<CommentSidePane {...revealProps} selectedId="c2" />);
    const list = screen.getByTestId("comment-list");
    list.scrollTop = 20;
    rerender(
      <CommentSidePane
        {...revealProps}
        selectedId="c2"
        revealRequest={{ id: "c2", seq: 1 }}
      />
    );
    expect(list.scrollTop).toBe(20);

    // The row has moved out of view; the same comment is asked for again.
    stubBoxes({ c2: { top: 320, bottom: 380 } });
    rerender(
      <CommentSidePane
        {...revealProps}
        selectedId="c2"
        revealRequest={{ id: "c2", seq: 2 }}
      />
    );
    expect(list.scrollTop).toBe(100);
  });

  it("a selection change with no request (a click on a row) leaves the list alone", () => {
    stubScrollIntoView();
    stubBoxes({ c2: { top: 320, bottom: 380 } });
    const { rerender } = render(<CommentSidePane {...revealProps} selectedId="c1" />);
    rerender(<CommentSidePane {...revealProps} selectedId="c2" />);
    expect(screen.getByTestId("comment-list").scrollTop).toBe(0);
  });

  it("ignores a request for a comment that is not the selected one", () => {
    stubScrollIntoView();
    stubBoxes({ c1: { top: 320, bottom: 380 }, c2: { top: 320, bottom: 380 } });
    render(
      <CommentSidePane
        {...revealProps}
        selectedId="c2"
        revealRequest={{ id: "c1", seq: 1 }}
      />
    );
    expect(screen.getByTestId("comment-list").scrollTop).toBe(0);
  });

  it("does not act on a request again when the list is rebuilt (an empty filter and back)", async () => {
    const user = userEvent.setup();
    stubScrollIntoView();
    stubBoxes({ c1: { top: 320, bottom: 380 }, c2: { top: 320, bottom: 380 } });
    const { rerender } = render(<CommentSidePane {...revealProps} selectedId="c1" />);
    rerender(
      <CommentSidePane
        {...revealProps}
        selectedId="c1"
        revealRequest={{ id: "c1", seq: 1 }}
      />
    );
    expect(screen.getByTestId("comment-list").scrollTop).toBe(80);

    // The list is rebuilt after the request was handled: it must not run again.
    rerender(<CommentSidePane {...revealProps} selectedId={null} />);
    await chooseStatus(user, "done");
    expect(screen.queryByTestId("comment-list")).toBeNull();
    rerender(<CommentSidePane {...revealProps} selectedId="c1" />);
    expect(screen.getByTestId("comment-list").scrollTop).toBe(0);
  });
});

describe("CommentSidePane drafts survive the reader switching comments (#334)", () => {
  const baseProps = () => ({
    root: "works",
    filePath: "doc.md",
    reviewActive: true,
    canAddComment: true,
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
  });

  async function startReply(user: ReturnType<typeof userEvent.setup>, text: string) {
    await user.type(screen.getByTestId("comment-reply-input"), text);
  }

  it("keeps a half-written reply in the reader while the status filter changes", async () => {
    const user = userEvent.setup();
    const props = { ...baseProps(), comments: [comment("c1")], selectedId: "c1" };
    render(<CommentSidePane {...props} />);
    await startReply(user, "書きかけ");

    await chooseStatus(user, "done");
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("書きかけ");
    await chooseStatus(user, "mine");
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("書きかけ");
  });

  it("keeps a half-written reply when another comment is selected and the first is selected again (#411)", async () => {
    const user = userEvent.setup();
    const props = { ...baseProps(), comments: [comment("c1"), comment("c2")] };
    const { rerender } = render(<CommentSidePane {...props} selectedId="c1" />);
    await startReply(user, "書きかけ");

    rerender(<CommentSidePane {...props} selectedId="c2" />);
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("");
    rerender(<CommentSidePane {...props} selectedId="c1" />);
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("書きかけ");
  });

  it("keeps a half-written edit when another comment is selected and the first is selected again (#411)", async () => {
    const user = userEvent.setup();
    const props = {
      ...baseProps(),
      comments: [comment("c1", { author: "alice" }), comment("c2", { author: "alice" })],
    };
    const { rerender } = render(<CommentSidePane {...props} selectedId="c1" />);
    await user.click(screen.getByTestId("comment-edit"));
    await user.type(screen.getByTestId("comment-edit-input"), " 追記");

    rerender(<CommentSidePane {...props} selectedId="c2" />);
    rerender(<CommentSidePane {...props} selectedId="c1" />);
    expect(screen.getByTestId("comment-edit-input")).toHaveValue("body of c1 追記");
  });

  it("clears the draft once the reply is sent", async () => {
    const user = userEvent.setup();
    const props = {
      ...baseProps(),
      comments: [comment("c1", { author: "alice" })],
      selectedId: "c1",
    };
    render(<CommentSidePane {...props} />);
    await startReply(user, "送信する");
    await user.click(screen.getByTestId("comment-reply-submit"));
    expect(props.onReply).toHaveBeenCalledWith("c1", "送信する");

    expect(screen.getByTestId("comment-reply-input")).toHaveValue("");
  });

  it("drops a deleted comment's draft so a new comment reusing its id starts clean", async () => {
    // reviewstore numbers a new comment max+1, so deleting the highest id and
    // adding again hands the same id to a different comment.
    const user = userEvent.setup();
    const props = { ...baseProps(), selectedId: "c1" };
    const { rerender } = render(
      <CommentSidePane {...props} comments={[comment("c1", { author: "alice" })]} />
    );
    await user.click(screen.getByTestId("comment-edit"));
    await user.type(screen.getByTestId("comment-edit-input"), " 旧");
    await user.type(screen.getByTestId("comment-reply-input"), "旧い返信");

    rerender(<CommentSidePane {...props} comments={[]} />);
    rerender(
      <CommentSidePane
        {...props}
        comments={[comment("c1", { body: "新しいコメント" })]}
      />
    );
    expect(screen.queryByTestId("comment-edit-input")).toBeNull();
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("");
  });

  it("drops the draft as soon as the comment is deleted from this pane", async () => {
    const user = userEvent.setup();
    const props = { ...baseProps(), selectedId: "c1" };
    const { rerender } = render(
      <CommentSidePane {...props} comments={[comment("c1", { author: "alice" })]} />
    );
    await startReply(user, "旧い返信");
    await user.click(screen.getByTestId("comment-delete"));
    expect(props.onDelete).toHaveBeenCalledWith("c1");

    // The refetch skipped the moment c1 was missing: delete + add landed in one.
    rerender(
      <CommentSidePane
        {...props}
        comments={[comment("c1", { body: "新しいコメント" })]}
      />
    );
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("");
  });

  it("does not carry a draft over to a same-id comment in another file", async () => {
    const user = userEvent.setup();
    const props = {
      ...baseProps(),
      comments: [comment("c1", { author: "alice" })],
      selectedId: "c1",
    };
    const { rerender } = render(<CommentSidePane {...props} />);
    await startReply(user, "doc.md 向け");

    rerender(<CommentSidePane {...props} filePath="other.md" />);
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("");
  });
});

describe("CommentSidePane sent to AI (#366, #424)", () => {
  // The reader shows the selected comment, so the state is read there.
  const SENT_AT = Date.now() - 5000;

  it("shows the waiting line on a thread sent as it stands", () => {
    renderPane({
      comments: [comment("c1", { author: "alice" }), comment("c2")],
      selectedId: "c1",
      agentSentIds: new Map([
        ["c1", threadFingerprint(comment("c1", { author: "alice" }))],
      ]),
      agentSentAt: SENT_AT,
    });
    const reader = screen.getByTestId("comment-reader");
    expect(within(reader).getByTestId("comment-awaiting-ai")).toHaveTextContent(
      /AI が返信を書いています · \d+ 秒/
    );
    expect(within(reader).queryByTestId("comment-unsent-to-ai")).toBeNull();
  });

  it("marks a comment written after the send as unsent, in the list and the thread", () => {
    renderPane({
      comments: [comment("c1", { author: "alice" }), comment("c2", { author: "alice" })],
      selectedId: "c2",
      agentSentIds: new Map([
        ["c1", threadFingerprint(comment("c1", { author: "alice" }))],
      ]),
      agentSentAt: SENT_AT,
    });
    const reader = screen.getByTestId("comment-reader");
    expect(within(reader).getByTestId("comment-unsent-to-ai")).toBeInTheDocument();
    expect(within(reader).queryByTestId("comment-awaiting-ai")).toBeNull();
    const row = (id: string) =>
      screen
        .getAllByTestId("comment-item")
        .find((el) => el.getAttribute("data-comment-id") === id)!;
    expect(within(row("c2")).getByTestId("comment-row-unsent")).toHaveTextContent(
      "未送信"
    );
  });

  it("marks a handoff and keeps the thread on the AI's turn (#463)", () => {
    renderPane({
      comments: [
        comment("c1", {
          replies: [
            { author: "ai", ai: true, body: "直しました" },
            { author: "alice", body: "チケットにも書いて" },
            { author: "ai", ai: true, handoff: true, body: "チケットに書く" },
          ],
        }),
      ],
      selectedId: "c1",
    });
    const reader = screen.getByTestId("comment-reader");
    const replies = within(reader).getAllByTestId("comment-reply");
    expect(within(replies[2]).getByTestId("comment-reply-handoff")).toHaveTextContent("引き継ぎ");
    expect(within(replies[0]).queryByTestId("comment-reply-handoff")).toBeNull();
    expect(within(replies[1]).queryByTestId("comment-reply-handoff")).toBeNull();
    expect(screen.getByTestId("comment-row-turn")).toHaveAttribute("data-turn", "ai");
  });

  it("marks a reply added after the send as unsent on the reply itself", () => {
    renderPane({
      comments: [
        comment("c1", {
          replies: [
            { author: "ai", body: "反映しました" },
            { author: "alice", body: "まだ違う" },
          ],
        }),
      ],
      selectedId: "c1",
      agentSentIds: new Map([
        [
          "c1",
          threadFingerprint(
            comment("c1", { replies: [{ author: "ai", body: "反映しました" }] })
          ),
        ],
      ]),
      agentSentAt: SENT_AT,
    });
    const reader = screen.getByTestId("comment-reader");
    const replies = within(reader).getAllByTestId("comment-reply");
    expect(within(replies[1]).getByTestId("comment-reply-unsent")).toBeInTheDocument();
    expect(within(replies[0]).queryByTestId("comment-reply-unsent")).toBeNull();
    expect(within(reader).queryByTestId("comment-awaiting-ai")).toBeNull();
    // The composer stays open.
    expect(within(reader).getByTestId("comment-reply-input")).toBeInTheDocument();
  });

  it("shows neither on a thread whose last word is the AI's (#372)", () => {
    renderPane({
      comments: [comment("c1", { replies: [{ author: "ai", body: "反映しました" }] })],
      selectedId: "c1",
      agentSentIds: new Map([["c1", "stale"]]),
      agentSentAt: SENT_AT,
    });
    expect(screen.queryByTestId("comment-awaiting-ai")).toBeNull();
    expect(screen.queryByTestId("comment-unsent-to-ai")).toBeNull();
    expect(screen.queryByTestId("comment-row-unsent")).toBeNull();
  });

  it("shows nothing before the first send", () => {
    renderPane({ comments: [comment("c1"), comment("c2")] });
    expect(screen.queryByTestId("comment-awaiting-ai")).toBeNull();
    expect(screen.queryByTestId("comment-unsent-to-ai")).toBeNull();
  });
});

describe("CommentSidePane opening a thread (#376)", () => {
  it("unfolds the last reply and leaves earlier ones folded", () => {
    const long = "あ".repeat(250);
    renderPane({
      comments: [
        comment("c1", {
          replies: [
            { author: "alice", body: long },
            { author: "ai", body: long },
          ],
        }),
      ],
      selectedId: "c1",
    });
    const bodies = screen.getAllByTestId("comment-reply-body");
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toHaveAttribute("data-collapsed", "true");
    expect(bodies[1]).toHaveAttribute("data-collapsed", "false");
  });
});
