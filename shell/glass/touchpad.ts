// Glass's side touchpad, read as four moves. On Glass it arrives as pointer motion and clicks; in a browser the arrow
// keys, Enter and Escape stand in for it, and a mouse drag does as a swipe.

import type { Gesture } from "./slideshow.ts";

/** How far a drag must travel, in pixels, to count as a swipe rather than a tap. */
export const swipe_distance = 40;
const tap_distance = 10;

/** A finished drag as a move: a short one is a tap, a mostly-downward one is down, a sideways one forward or back.
 *  Dragging towards the left moves forward, as the cards sit to the right of the one showing. */
export function classify_drag(dx: number, dy: number): Gesture | null {
  const across = Math.abs(dx);
  const down = Math.abs(dy);
  if (across < tap_distance && down < tap_distance) return "tap";
  if (dy >= swipe_distance && down > across) return "down";
  if (across >= swipe_distance && across >= down) return dx < 0 ? "forward" : "back";
  return null;
}

export function key_gesture(key: string): Gesture | null {
  switch (key) {
    case "ArrowRight":
      return "forward";
    case "ArrowLeft":
      return "back";
    case "Enter":
    case " ":
      return "tap";
    case "ArrowDown":
    case "Escape":
    case "Backspace":
      return "down";
    default:
      return null;
  }
}
