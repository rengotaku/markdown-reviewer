import { describe, expect, it } from "vitest";
import { formatTurnTime } from "./turnTime";

const now = new Date(2026, 10, 27, 12, 0, 0);
const local = (y: number, mo: number, d: number, h: number, mi: number) =>
  new Date(y, mo - 1, d, h, mi, 5).toISOString();

describe("formatTurnTime", () => {
  it("shows only HH:mm for today", () => {
    expect(formatTurnTime(local(2026, 11, 27, 9, 5), "2026-11-27", now)).toBe("09:05");
  });
  it("adds the date for another day", () => {
    expect(formatTurnTime(local(2026, 11, 26, 23, 41), undefined, now)).toBe("11/26 23:41");
  });
  it("falls back to date without ts, or with an unparseable ts", () => {
    expect(formatTurnTime(undefined, "2026-11-20", now)).toBe("2026-11-20");
    expect(formatTurnTime("garbage", "2026-11-20", now)).toBe("2026-11-20");
  });
  it("is empty with neither", () => {
    expect(formatTurnTime(undefined, undefined, now)).toBe("");
  });
});
