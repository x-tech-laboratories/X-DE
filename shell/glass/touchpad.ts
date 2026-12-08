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

/** How long the touchpad stays still before a stroke counts as finished, and the longest a stroke may take to be a
 *  swipe rather than the pointer drifting. */
export const stroke_gap_ms = 120;
const stroke_longest_ms = 500;

/** Swipes read from movement without a button, as Glass's touchpad sends them on WPE's DRM display: one finger moves
 *  the pointer with no button down, and two fingers scroll. Each run of movement is summed until the touchpad has
 *  been still for stroke_gap_ms, then read as a swipe; a slow drift or a short twitch is no gesture. */
export class Strokes {
  #dx = 0;
  #dy = 0;
  #started = 0;
  #last: number | null = null;

  /** Adds a movement at time `at`; when the previous stroke had already ended, gives its gesture first. */
  add(dx: number, dy: number, at: number): Gesture | null {
    const ended = this.#last !== null && at - this.#last >= stroke_gap_ms ? this.finish() : null;
    if (this.#last === null) this.#started = at;
    this.#dx += dx;
    this.#dy += dy;
    this.#last = at;
    return ended;
  }

  /** Ends the stroke under way, giving its swipe, or null when it was none. */
  finish(): Gesture | null {
    const found = this.#last !== null && this.#last - this.#started <= stroke_longest_ms ? classify_drag(this.#dx, this.#dy) : null;
    this.#dx = 0;
    this.#dy = 0;
    this.#last = null;
    return found === "tap" ? null : found;
  }
}
