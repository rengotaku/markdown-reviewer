import { afterEach, describe, it, expect, vi } from "vitest";
import { readSentSnapshot, sentSnapshotKey, writeSentSnapshot } from "./unsentSnapshot";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("sent snapshot storage", () => {
  it("round-trips the send time and turn counts", () => {
    writeSentSnapshot("r:a.md", { at: 42, turns: new Map([["c1", "2:abc"]]) });
    const back = readSentSnapshot("r:a.md");
    expect(back?.at).toBe(42);
    expect([...(back?.turns ?? [])]).toEqual([["c1", "2:abc"]]);
  });

  it("keeps files apart", () => {
    writeSentSnapshot("r:a.md", { at: 1, turns: new Map() });
    expect(readSentSnapshot("r:b.md")).toBeNull();
  });

  it("ignores garbage and an empty key", () => {
    window.localStorage.setItem(sentSnapshotKey("r:a.md"), "{oops");
    expect(readSentSnapshot("r:a.md")).toBeNull();
    window.localStorage.setItem(sentSnapshotKey("r:a.md"), '{"at":"x","turns":{}}');
    expect(readSentSnapshot("r:a.md")).toBeNull();
    expect(readSentSnapshot("")).toBeNull();
  });

  it("survives blocked storage", () => {
    vi.spyOn(window.localStorage, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => writeSentSnapshot("r:a.md", { at: 1, turns: new Map() })).not.toThrow();
    expect(readSentSnapshot("r:a.md")).toBeNull();
  });
});
