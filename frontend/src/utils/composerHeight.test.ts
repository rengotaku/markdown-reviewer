import { describe, it, expect } from "vitest";
import { COMPOSER_MIN_HEIGHT, clampComposerHeight } from "./composerHeight";

describe("clampComposerHeight", () => {
  it("holds the height between 3 rows and 70% of the pane", () => {
    expect(clampComposerHeight(10, 800)).toBe(COMPOSER_MIN_HEIGHT);
    expect(clampComposerHeight(300, 800)).toBe(300);
    expect(clampComposerHeight(700, 800)).toBe(560);
  });

  it("keeps the minimum in a tiny pane", () => {
    expect(clampComposerHeight(500, 50)).toBe(COMPOSER_MIN_HEIGHT);
  });
});
