import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { EditLines } from "@/api/comments";
import { clearRevisionChangeCache } from "@/utils/revisionChange";

vi.mock("@/api", () => ({ listRevisions: vi.fn(), getRevision: vi.fn() }));
import { getRevision, listRevisions } from "@/api";
import { AiEditSummary } from "./AiEditSummary";

const meta = (id: string) => ({ id, ts: "2026-11-27T10:00:00Z", author: "ai" });
const contents: Record<string, string> = { r2: "a\nB\nc\nD", r1: "a\nb\nc\nd" };

beforeEach(() => {
  clearRevisionChangeCache();
  vi.mocked(getRevision)
    .mockReset()
    .mockImplementation(async (_p, id) => ({ ...meta(id), content: contents[id] }));
});

describe("AiEditSummary", () => {
  it("shows the hunk count and opens the diff of previous -> rev", async () => {
    vi.mocked(listRevisions)
      .mockReset()
      .mockResolvedValue({
        path: "a.md",
        root: "r",
        revisions: [meta("r2"), meta("r1")],
      });
    render(<AiEditSummary revId="r2" filePath="a.md" root="r" />);
    expect(screen.getByTestId("ai-edit-label")).toHaveTextContent("本文を変更");
    await waitFor(() =>
      expect(screen.getByTestId("ai-edit-label")).toHaveTextContent("本文を 2 か所変更")
    );
    fireEvent.click(screen.getByTestId("ai-edit-diff-button"));
    expect(await screen.findByTestId("diff-view")).toBeInTheDocument();
    expect(document.querySelectorAll('[data-diff-type="add"]').length).toBe(2);
  });

  it("counts only the reply's own changes, and says the diff holds more", async () => {
    vi.mocked(listRevisions)
      .mockReset()
      .mockResolvedValue({ path: "a.md", root: "r", revisions: [meta("r2"), meta("r1")] });
    const editLines = [{ old: [2, 2], new: [2, 2] }] satisfies EditLines[];
    render(<AiEditSummary revId="r2" filePath="a.md" root="r" editLines={editLines} />);
    await waitFor(() =>
      expect(screen.getByTestId("ai-edit-label")).toHaveTextContent("本文を 1 か所変更")
    );
    fireEvent.click(screen.getByTestId("ai-edit-diff-button"));
    expect(await screen.findByTestId("ai-edit-diff-dialog")).toHaveTextContent(
      "ほかのコメントの分も含む"
    );
  });

  it("disables the button when the previous revision is gone", async () => {
    vi.mocked(listRevisions)
      .mockReset()
      .mockResolvedValue({ path: "a.md", root: "r", revisions: [meta("r2")] });
    render(<AiEditSummary revId="r2" filePath="a.md" root="r" />);
    await waitFor(() => expect(listRevisions).toHaveBeenCalled());
    expect(screen.getByTestId("ai-edit-diff-button")).toBeDisabled();
    expect(screen.getByTestId("ai-edit-label")).toHaveTextContent("本文を変更");
  });
});
