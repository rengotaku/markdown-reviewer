import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CodeLogBlock } from "./CodeLogBlock";
import { CommentBodyContent } from "./CommentBodyContent";
import { splitCommentBody } from "@/utils/commentMarkdown";

const log = (n: number) =>
  Array.from({ length: n }, (_, i) => (i === 0 ? "➜ app make" : `out ${i}`)).join("\n") + "\n";

describe("CodeLogBlock", () => {
  it("folds a 50-line log and expands on click", () => {
    render(<CodeLogBlock content={log(50)} />);
    expect(screen.getAllByTestId("code-log-line")).toHaveLength(7);
    fireEvent.click(screen.getByTestId("code-log-fold"));
    expect(screen.getAllByTestId("code-log-line")).toHaveLength(50);
    expect(screen.queryByTestId("code-log-fold")).toBeNull();
  });

  it("marks prompt and error lines", () => {
    render(<CodeLogBlock content={"➜ a\n✗ bad\nplain\n"} />);
    const kinds = screen.getAllByTestId("code-log-line").map((e) => e.dataset.kind);
    expect(kinds).toEqual(["prompt", "error", "plain"]);
  });

  it("toggles wrapping", () => {
    render(<CodeLogBlock content={"a\n"} />);
    expect(screen.getByTestId("code-log-body")).toHaveStyle({ whiteSpace: "pre" });
    fireEvent.click(screen.getByTestId("code-log-wrap"));
    expect(screen.getByTestId("code-log-body")).toHaveStyle({ whiteSpace: "pre-wrap" });
  });

  it("copies the full text and reports failure", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<CodeLogBlock content={log(50)} />);
    fireEvent.click(screen.getByTestId("code-log-copy"));
    await waitFor(() => expect(screen.getByText("コピーしました")).toBeInTheDocument());
    expect(writeText.mock.calls[0][0].split("\n")).toHaveLength(50);

    writeText.mockRejectedValue(new Error("denied"));
    fireEvent.click(screen.getByTestId("code-log-copy"));
    await waitFor(() => expect(screen.getByText("コピーできませんでした")).toBeInTheDocument());
  });

  it("escapes HTML in code and prose", () => {
    const { container } = render(
      <CommentBodyContent text={"<img src=x onerror=alert(1)> hi\n\n```\n<script>x</script>\n```\n"} />
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByTestId("code-log-line").textContent).toBe("<script>x</script>");
  });
});

describe("splitCommentBody", () => {
  it("splits prose and fences, keeping nested fences as html", () => {
    const segs = splitCommentBody("before\n\n```sh\n$ ls\n```\n\nafter\n\n- item\n  ```\n  x\n  ```\n");
    expect(segs.map((s) => s.type)).toEqual(["html", "code", "html"]);
    expect(segs[1]).toMatchObject({ type: "code", lang: "sh", content: "$ ls\n" });
  });
  it("returns [] for empty", () => {
    expect(splitCommentBody("")).toEqual([]);
  });
});
