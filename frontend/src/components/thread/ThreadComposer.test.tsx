import { useRef, useState } from "react";
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThreadComposer } from "./ThreadComposer";

function Harness({
  onSubmit = vi.fn(),
  onHeight = vi.fn(),
  initial = "",
  disabled = false,
  onLeading = vi.fn(),
}) {
  const [value, setValue] = useState(initial);
  const paneRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  return (
    <div ref={paneRef}>
      <ThreadComposer
        value={value}
        onChange={setValue}
        onSubmit={() => {
          onSubmit(value);
          setValue("");
        }}
        height={100}
        onHeightChange={onHeight}
        paneRef={paneRef}
        textareaRef={textareaRef}
        disabled={disabled}
        leadingAction={
          <button type="button" data-testid="leading" onClick={onLeading}>
            解決
          </button>
        }
      />
    </div>
  );
}

const paste = (text: string) =>
  fireEvent.paste(screen.getByTestId("comment-reply-input"), {
    clipboardData: { getData: () => text },
  });

describe("ThreadComposer (#424)", () => {
  it("is open without any toggle and submits with Ctrl+Enter and Cmd+Enter", async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<Harness onSubmit={onSubmit} />);
    const input = screen.getByTestId("comment-reply-input");
    await user.type(input, "one");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(onSubmit).toHaveBeenLastCalledWith("one");
    await user.type(input, "two");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(onSubmit).toHaveBeenLastCalledWith("two");
  });

  it("a plain Enter only adds a line, and an empty reply is not submitted", async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<Harness onSubmit={onSubmit} />);
    await user.keyboard("{Control>}{Enter}{/Control}");
    await user.type(screen.getByTestId("comment-reply-input"), "a{Enter}b");
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("a\nb");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("wraps a pasted terminal log in a log fence and can undo it", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    paste("$ make test\nok\n");
    expect(screen.getByTestId("comment-reply-input")).toHaveValue(
      "```log\n$ make test\nok\n```\n"
    );
    expect(screen.getByTestId("paste-log-notice")).toHaveTextContent("ログとして囲みました");
    await user.click(screen.getByTestId("paste-log-undo"));
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("$ make test\nok\n");
    expect(screen.queryByTestId("paste-log-notice")).toBeNull();
  });

  it("leaves an ordinary paste to the browser", () => {
    render(<Harness />);
    const notPrevented = paste("plain text");
    expect(notPrevented).toBe(true);
    expect(screen.queryByTestId("paste-log-notice")).toBeNull();
  });

  // #440: the resolve button shares the field's box.
  it("Ctrl+Enter on the leading button does not send the reply", async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<Harness onSubmit={onSubmit} initial="書きかけ" />);
    screen.getByTestId("leading").focus();
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("書きかけ");
  });

  it("a log pasted on the leading button leaves the reply alone", () => {
    render(<Harness initial="書きかけ" disabled />);
    fireEvent.paste(screen.getByTestId("leading"), {
      clipboardData: { getData: () => "$ make test\nok\n" },
    });
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("書きかけ");
    expect(screen.queryByTestId("paste-log-notice")).toBeNull();
  });

  it("dragging the grip up makes the field taller", () => {
    const onHeight = vi.fn();
    render(<Harness onHeight={onHeight} />);
    const grip = screen.getByTestId("thread-composer-grip");
    fireEvent.pointerDown(grip, { clientY: 500, pointerId: 1 });
    fireEvent.pointerMove(grip, { clientY: 450, pointerId: 1 });
    expect(onHeight).toHaveBeenLastCalledWith(150);
    fireEvent.pointerUp(grip, { pointerId: 1 });
    fireEvent.pointerMove(grip, { clientY: 300, pointerId: 1 });
    expect(onHeight).toHaveBeenCalledTimes(1);
  });
});
