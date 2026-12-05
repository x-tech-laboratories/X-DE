import { describe, expect, it } from "vitest";

import { classify_drag, key_gesture } from "../../shell/glass/touchpad.ts";

describe("classify_drag", () => {
  it("reads a short drag as a tap", () => expect(classify_drag(3, -4)).toBe("tap"));
  it("reads a leftward drag as forward and a rightward one as back", () => {
    expect(classify_drag(-80, 10)).toBe("forward");
    expect(classify_drag(80, -10)).toBe("back");
  });
  it("reads a mostly downward drag as down", () => expect(classify_drag(20, 90)).toBe("down"));
  it("ignores a drag too short to be a swipe or too long to be a tap", () => expect(classify_drag(20, 20)).toBeNull());
  it("ignores an upward drag", () => expect(classify_drag(5, -90)).toBeNull());
});

describe("key_gesture", () => {
  it("maps the stand-in keys", () => {
    expect(key_gesture("ArrowRight")).toBe("forward");
    expect(key_gesture("ArrowLeft")).toBe("back");
    expect(key_gesture("Enter")).toBe("tap");
    expect(key_gesture(" ")).toBe("tap");
    expect(key_gesture("Escape")).toBe("down");
    expect(key_gesture("ArrowDown")).toBe("down");
    expect(key_gesture("Backspace")).toBe("down");
    expect(key_gesture("a")).toBeNull();
  });
});
