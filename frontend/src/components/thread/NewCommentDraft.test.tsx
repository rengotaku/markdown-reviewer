import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NewCommentDraft } from "./NewCommentDraft";

function setup(heading = "概要") {
  const props = {
    snippet: "対象の段落",
    heading,
    onDraftChange: vi.fn(),
    onSubmit: vi.fn(),
    onCancel: vi.fn(),
  };
  render(<NewCommentDraft {...props} />);
  return props;
}

describe("NewCommentDraft (#425)", () => {
  it("shows the heading and quoted target, and focuses the field", () => {
    setup();
    expect(screen.getByTestId("new-comment-heading")).toHaveTextContent("概要");
    expect(screen.getByTestId("new-comment-snippet")).toHaveTextContent("対象の段落");
    expect(screen.getByTestId("comment-reply-input")).toHaveFocus();
  });

  it("omits the heading line when the target has none", () => {
    setup("");
    expect(screen.queryByTestId("new-comment-heading")).toBeNull();
  });

  it("reports typing and submits the trimmed body with the button or Cmd+Enter", async () => {
    const user = userEvent.setup();
    const p = setup();
    await user.type(screen.getByTestId("comment-reply-input"), " ここ直して ");
    expect(p.onDraftChange).toHaveBeenLastCalledWith(" ここ直して ");
    await user.click(screen.getByTestId("comment-reply-submit"));
    expect(p.onSubmit).toHaveBeenLastCalledWith("ここ直して");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(p.onSubmit).toHaveBeenCalledTimes(2);
  });

  it("cancels with the button and with Esc, and the Esc is marked handled", async () => {
    const user = userEvent.setup();
    const p = setup();
    await user.click(screen.getByTestId("comment-draft-cancel"));
    expect(p.onCancel).toHaveBeenCalledTimes(1);
    const notPrevented = fireEvent.keyDown(screen.getByTestId("comment-reply-input"), {
      key: "Escape",
    });
    expect(p.onCancel).toHaveBeenCalledTimes(2);
    // defaultPrevented, so the focus layout's Esc handler leaves it alone.
    expect(notPrevented).toBe(false);
  });

  it("starts from the body the page hands back on a remount", () => {
    render(
      <NewCommentDraft
        snippet="s"
        heading=""
        getInitialBody={() => "残っていた本文"}
        onDraftChange={vi.fn()}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("残っていた本文");
  });

  it("does not submit while saving, and keeps the field editable", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <NewCommentDraft
        snippet="s"
        heading=""
        getInitialBody={() => "本文"}
        saving
        onDraftChange={vi.fn()}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />
    );
    expect(screen.getByTestId("comment-reply-submit")).toBeDisabled();
    await user.click(screen.getByTestId("comment-reply-input"));
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(onSubmit).not.toHaveBeenCalled();
    await user.type(screen.getByTestId("comment-reply-input"), "追記");
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("本文追記");
  });
});
