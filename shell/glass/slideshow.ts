// Glass's launcher as plain data: which slides there are, which one shows, and what each touchpad move does. The page
// draws the state; this decides it, so it is tested without a page. See docs/shell.md, Glass.

import type { AppInfo } from "../bridge.ts";
import { place_of, type ShellSettings, type SlidePlace } from "../settings.ts";

export type Slide = { kind: "app"; app_id: string; place: SlidePlace } | { kind: "other" };

/** A move on Glass's touchpad, after a reversed setting is applied. */
export type Gesture = "forward" | "back" | "tap" | "down";

export interface SlideshowState {
  index: number;
  /** When the slide showing came up, or when the slideshow last restarted its time. */
  shown_at: number;
  /** The last touch, for unpinning an app left alone. */
  touched_at: number;
  /** The app pinned on its home screen, if any. */
  pinned: string | null;
  /** On the Other apps slide: whether the list has the touchpad, and which app is picked. */
  other: { open: boolean; index: number };
}

/** Only apps that work with the touchpad are offered on Glass. */
export function glass_apps(apps: AppInfo[]): AppInfo[] {
  return apps.filter((app) => app.input.includes("touchpad"));
}

/** The slides: apps in the slideshow or swipe only, in the user's order, then Other apps, always last. */
export function build_slides(apps: AppInfo[], settings: ShellSettings): Slide[] {
  const offered = glass_apps(apps);
  const ordered = [
    ...settings.glass.order.map((id) => offered.find((app) => app.id === id)).filter((app): app is AppInfo => app !== undefined),
    ...offered.filter((app) => !settings.glass.order.includes(app.id)),
  ];
  const slides: Slide[] = ordered
    .map((app) => ({ kind: "app" as const, app_id: app.id, place: place_of(settings, app.id) }))
    .filter((slide) => slide.place !== "other");
  return [...slides, { kind: "other" }];
}

/** The apps listed in the Other apps slide. */
export function other_apps(apps: AppInfo[], settings: ShellSettings): AppInfo[] {
  return glass_apps(apps).filter((app) => place_of(settings, app.id) === "other");
}

export function start(now: number): SlideshowState {
  return { index: 0, shown_at: now, touched_at: now, pinned: null, other: { open: false, index: 0 } };
}

/** Whether the slideshow moves on by itself to this slide; swipe-only slides come up only when swiped to. */
function comes_up_by_itself(slide: Slide): boolean {
  return slide.kind === "other" || slide.place === "slideshow";
}

/** The next slide the slideshow comes to by itself, or the same one when no other qualifies. */
export function next_auto(slides: Slide[], index: number): number {
  for (let step = 1; step <= slides.length; step++) {
    const candidate = (index + step) % slides.length;
    if (candidate === index) return index;
    const slide = slides[candidate];
    if (slide && comes_up_by_itself(slide)) return candidate;
  }
  return index;
}

/** Turns a raw swipe into a gesture, honouring the setting that reverses forward and back. */
export function oriented(gesture: Gesture, reverse: boolean): Gesture {
  if (!reverse) return gesture;
  if (gesture === "forward") return "back";
  if (gesture === "back") return "forward";
  return gesture;
}

/** The time passing: the next slide when its time is up, and, when the setting asks for it, unpinning an app left
 *  alone too long. */
export function tick(state: SlideshowState, slides: Slide[], settings: ShellSettings, now: number): SlideshowState {
  if (state.pinned !== null) {
    const after = settings.glass.unpin_after_seconds;
    if (after !== null && now - state.touched_at >= after * 1000) return { ...state, pinned: null, shown_at: now };
    return state;
  }
  if (state.other.open || !settings.glass.auto_advance) return state;
  if (now - state.shown_at < settings.glass.slide_seconds * 1000) return state;
  return { ...state, index: next_auto(slides, state.index), shown_at: now };
}

export interface GestureResult {
  state: SlideshowState;
  /** An app to open, pinned on its home screen. */
  open?: string;
  /** Unpinned: the app goes back to being a slide. */
  unpinned?: string;
}

/** A touchpad move while the slideshow has the touchpad. While an app is pinned, only its swipe down on the home screen
 *  reaches here, as the app's request to unpin. */
export function gesture(state: SlideshowState, slides: Slide[], others: AppInfo[], move: Gesture, now: number): GestureResult {
  const touched = { ...state, touched_at: now };
  const count = slides.length;
  const slide = slides[state.index];

  if (state.pinned !== null) {
    if (move === "down") return { state: { ...touched, pinned: null, shown_at: now }, unpinned: state.pinned };
    return { state: touched };
  }

  if (state.other.open) {
    const length = others.length;
    if (move === "down") return { state: { ...touched, other: { open: false, index: 0 }, shown_at: now } };
    if (length === 0) return { state: touched };
    if (move === "forward") return { state: { ...touched, other: { open: true, index: (state.other.index + 1) % length } } };
    if (move === "back") return { state: { ...touched, other: { open: true, index: (state.other.index - 1 + length) % length } } };
    const picked = others[state.other.index];
    if (!picked) return { state: touched };
    return { state: { ...touched, pinned: picked.id, other: { open: false, index: 0 } }, open: picked.id };
  }

  if (move === "forward") return { state: { ...touched, index: (state.index + 1) % count, shown_at: now } };
  if (move === "back") return { state: { ...touched, index: (state.index - 1 + count) % count, shown_at: now } };
  if (move === "down") return { state: { ...touched, shown_at: now } };
  if (slide?.kind === "app") return { state: { ...touched, pinned: slide.app_id }, open: slide.app_id };
  if (slide?.kind === "other") return { state: { ...touched, other: { open: true, index: 0 } } };
  return { state: touched };
}

/** Keeps the index on a slide that still exists after the apps or settings changed. */
export function clamp(state: SlideshowState, slides: Slide[]): SlideshowState {
  if (state.index < slides.length) return state;
  return { ...state, index: Math.max(0, slides.length - 1) };
}
