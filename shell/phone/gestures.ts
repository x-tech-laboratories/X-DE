// The phone's gesture handle: what a swipe along the bottom of the screen means, from where it started, where it ended
// and how long it took. See docs/shell.md#phone.

export type HandleGesture = "home" | "switcher" | "previous" | "next" | null;

/** How far a swipe has to go, in the pages' pixels, before it counts. */
export const swipe_distance = 30;
/** How long a swipe up has to hold, in milliseconds, to open the switcher rather than go home. */
export const hold_ms = 350;

/** A swipe up goes home, or opens the switcher if it held; a sideways swipe moves to the previous or next app. */
export function handle_gesture(dx: number, dy: number, ms: number): HandleGesture {
  if (-dy >= swipe_distance && -dy >= Math.abs(dx)) return ms >= hold_ms ? "switcher" : "home";
  if (Math.abs(dx) >= swipe_distance && Math.abs(dx) > Math.abs(dy)) return dx > 0 ? "previous" : "next";
  return null;
}

/** A pull down from the status bar opens the sheet; a second pull, with it open, shows every tile. */
export function pulled_down(dy: number): boolean {
  return dy >= swipe_distance;
}
