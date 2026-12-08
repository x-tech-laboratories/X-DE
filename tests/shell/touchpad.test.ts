import { describe, expect, it } from "vitest";

import { classify_drag, key_gesture, stroke_gap_ms, Strokes } from "../../shell/glass/touchpad.ts";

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

describe("Strokes", () => {
  it("sums a quick run of movement into a swipe once the touchpad is still", () => {
    const strokes = new Strokes();
    expect(strokes.add(-30, 2, 0)).toBeNull();
    expect(strokes.add(-30, 2, 40)).toBeNull();
    expect(strokes.finish()).toBe("forward");
  });

  it("gives a finished stroke's swipe when the next movement starts after a pause", () => {
    const strokes = new Strokes();
    strokes.add(10, 60, 0);
    expect(strokes.add(-50, 0, stroke_gap_ms + 10)).toBe("down");
    expect(strokes.finish()).toBe("forward");
  });

  it("ignores a slow drift, a twitch and an empty finish", () => {
    const strokes = new Strokes();
    for (let at = 0; at <= 1_000; at += 100) strokes.add(8, 0, at);
    expect(strokes.finish()).toBeNull();
    strokes.add(3, 2, 2_000);
    expect(strokes.finish()).toBeNull();
    expect(strokes.finish()).toBeNull();
  });
});
