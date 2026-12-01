import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import { neighbourId, useThreadKeyNav } from "./useThreadKeyNav";

function Probe({
  ids,
  selectedId,
  onSelect,
}: {
  ids: string[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  useThreadKeyNav(ids, selectedId, onSelect);
  return (
    <div>
      <input data-testid="in" />
      <div data-testid="ce" contentEditable suppressContentEditableWarning />
    </div>
  );
}

describe("neighbourId", () => {
  it("moves and stops at the ends", () => {
    const ids = ["a", "b", "c"];
    expect(neighbourId(ids, "b", 1)).toBe("c");
    expect(neighbourId(ids, "b", -1)).toBe("a");
    expect(neighbourId(ids, "c", 1)).toBe("c");
    expect(neighbourId(ids, null, 1)).toBe("a");
    expect(neighbourId(ids, null, -1)).toBe("c");
    expect(neighbourId(ids, "zz", 1)).toBe("a");
    expect(neighbourId([], "a", 1)).toBeNull();
  });
});

describe("useThreadKeyNav", () => {
  it("J / K select next / previous", () => {
    const onSelect = vi.fn();
    render(<Probe ids={["a", "b", "c"]} selectedId="b" onSelect={onSelect} />);
    fireEvent.keyDown(window, { key: "j" });
    expect(onSelect).toHaveBeenLastCalledWith("c");
    fireEvent.keyDown(window, { key: "k" });
    expect(onSelect).toHaveBeenLastCalledWith("a");
  });

  it("ignores inputs, contenteditable and modifier keys", () => {
    const onSelect = vi.fn();
    const { getByTestId } = render(
      <Probe ids={["a", "b", "c"]} selectedId="b" onSelect={onSelect} />
    );
    fireEvent.keyDown(getByTestId("in"), { key: "j" });
    fireEvent.keyDown(getByTestId("ce"), { key: "j" });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("does nothing at the end of the list", () => {
    const onSelect = vi.fn();
    render(<Probe ids={["a", "b"]} selectedId="b" onSelect={onSelect} />);
    fireEvent.keyDown(window, { key: "j" });
    expect(onSelect).not.toHaveBeenCalled();
  });
});
