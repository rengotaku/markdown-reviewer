import { beforeEach, describe, expect, it, vi } from "vitest";
import { lineDiff } from "./lineDiff";

vi.mock("@/api", () => ({ listRevisions: vi.fn(), getRevision: vi.fn() }));
import { getRevision, listRevisions } from "@/api";
import { clearRevisionChangeCache, countHunks, loadRevisionChange } from "./revisionChange";

const contents: Record<string, string> = { r3: "a\nB\nc\nD\ne", r2: "a\nb\nc\nd\ne", r1: "a" };
const meta = (id: string) => ({ id, ts: "2026-11-27T10:00:00Z", author: "ai" });

beforeEach(() => {
  clearRevisionChangeCache();
  vi.mocked(listRevisions).mockReset().mockResolvedValue({
    path: "a.md",
    root: "r",
    revisions: [meta("r3"), meta("r2"), meta("r1")],
  });
  vi.mocked(getRevision).mockReset().mockImplementation(async (_p, id) => ({
    ...meta(id),
    content: contents[id],
  }));
});

describe("countHunks", () => {
  it("counts separated runs once each", () => {
    expect(countHunks(lineDiff("a\nb\nc\nd\ne", "a\nB\nc\nD\ne"))).toBe(2);
    expect(countHunks(lineDiff("a\nb\nc", "a\nx\ny\nc"))).toBe(1);
    expect(countHunks(lineDiff("a", "a"))).toBe(0);
  });
});

describe("loadRevisionChange", () => {
  it("diffs against the previous revision by list order, and caches", async () => {
    const r = await loadRevisionChange("a.md", "r3", "r");
    expect(r.kind === "ok" && r.hunks).toBe(2);
    expect(r.kind === "ok" && r.prev.id).toBe("r2");
    await loadRevisionChange("a.md", "r3", "r");
    expect(listRevisions).toHaveBeenCalledTimes(1);
  });
  it("reports no-prev for the oldest or an evicted revision", async () => {
    expect((await loadRevisionChange("a.md", "r1", "r")).kind).toBe("no-prev");
    expect((await loadRevisionChange("a.md", "gone", "r")).kind).toBe("no-prev");
  });
  it("reports error and retries next time", async () => {
    vi.mocked(listRevisions).mockRejectedValueOnce(new Error("x"));
    expect((await loadRevisionChange("a.md", "r3", "r")).kind).toBe("error");
    expect((await loadRevisionChange("a.md", "r3", "r")).kind).toBe("ok");
  });
});
