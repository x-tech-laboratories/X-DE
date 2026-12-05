import { describe, expect, it } from "vitest";

import { default_settings, type ShellSettings } from "../../shell/settings.ts";
import { StandInBridge } from "../../shell/stand_in.ts";
import { build_slides, clamp, gesture, next_auto, oriented, other_apps, start, tick, type Slide } from "../../shell/glass/slideshow.ts";

const apps = new StandInBridge({ device: "glass" }).state().apps;

function with_glass(change: Partial<ShellSettings["glass"]>): ShellSettings {
  const settings = default_settings();
  return { ...settings, glass: { ...settings.glass, ...change } };
}

const ids = (slides: Slide[]) => slides.map((slide) => (slide.kind === "app" ? slide.app_id : "other"));

describe("build_slides", () => {
  it("puts the user's order first, then the other touchpad apps, then Other apps", () => {
    expect(ids(build_slides(apps, default_settings()))).toEqual([
      "clock", "x-tasks", "x-fitness", "x-budget", "x-media-tracker", "x-nix", "notifications", "settings", "other",
    ]);
  });

  it("leaves out apps without a touchpad layout and apps placed in Other apps", () => {
    const settings = with_glass({ places: { "x-nix": "other", "x-budget": "other" } });
    const slides = ids(build_slides(apps, settings));
    expect(slides).not.toContain("files");
    expect(slides).not.toContain("x-nix");
    expect(other_apps(apps, settings).map((app) => app.id)).toEqual(["x-budget", "x-nix"]);
  });

  it("keeps swipe-only apps as slides, marked", () => {
    const slides = build_slides(apps, with_glass({ places: { "x-fitness": "swipe_only" } }));
    expect(slides.find((slide) => slide.kind === "app" && slide.app_id === "x-fitness")).toEqual({ kind: "app", app_id: "x-fitness", place: "swipe_only" });
  });
});

describe("the slideshow moving on by itself", () => {
  const settings = with_glass({ order: ["clock", "x-tasks", "x-fitness"], places: { "x-fitness": "swipe_only", "x-budget": "other", "x-media-tracker": "other", "x-nix": "other", notifications: "other", settings: "other" } });
  const slides = build_slides(apps, settings);

  it("waits for the slide's time, then skips swipe-only slides", () => {
    let state = start(0);
    state = tick(state, slides, settings, 7_999);
    expect(state.index).toBe(0);
    state = tick(state, slides, settings, 8_000);
    expect(ids(slides)[state.index]).toBe("x-tasks");
    state = tick(state, slides, settings, 16_000);
    expect(ids(slides)[state.index]).toBe("other");
    state = tick(state, slides, settings, 24_000);
    expect(ids(slides)[state.index]).toBe("clock");
  });

  it("stays put when it is turned off", () => {
    const off = { ...settings, glass: { ...settings.glass, auto_advance: false } };
    expect(tick(start(0), slides, off, 60_000).index).toBe(0);
  });

  it("stays on the only slide that comes up by itself", () => {
    const lone: Slide[] = [{ kind: "app", app_id: "a", place: "swipe_only" }, { kind: "other" }];
    expect(next_auto(lone, 1)).toBe(1);
    expect(next_auto([{ kind: "app", app_id: "a", place: "swipe_only" }], 0)).toBe(0);
  });
});

describe("touchpad moves", () => {
  const settings = with_glass({ places: { "x-budget": "other", "x-nix": "other" } });
  const slides = build_slides(apps, settings);
  const others = other_apps(apps, settings);

  it("moves one slide either way, wrapping, swipe-only slides included", () => {
    const back = gesture(start(0), slides, others, "back", 5).state;
    expect(ids(slides)[back.index]).toBe("other");
    expect(back.shown_at).toBe(5);
    expect(gesture(back, slides, others, "forward", 6).state.index).toBe(0);
  });

  it("pins the app showing on a tap and unpins it on a swipe down", () => {
    const tapped = gesture(start(0), slides, others, "tap", 1);
    expect(tapped.open).toBe("clock");
    expect(tapped.state.pinned).toBe("clock");
    expect(gesture(tapped.state, slides, others, "forward", 2).state.pinned).toBe("clock");
    const down = gesture(tapped.state, slides, others, "down", 3);
    expect(down.unpinned).toBe("clock");
    expect(down.state.pinned).toBeNull();
  });

  it("opens the Other apps list on a tap, moves through it, and opens the app picked", () => {
    const on_other = { ...start(0), index: slides.length - 1 };
    const open = gesture(on_other, slides, others, "tap", 1).state;
    expect(open.other.open).toBe(true);
    const next = gesture(open, slides, others, "forward", 2).state;
    expect(next.other.index).toBe(1);
    expect(gesture(next, slides, others, "forward", 3).state.other.index).toBe(0);
    expect(gesture(open, slides, others, "back", 3).state.other.index).toBe(1);
    const picked = gesture(next, slides, others, "tap", 4);
    expect(picked.open).toBe("x-nix");
    expect(picked.state.pinned).toBe("x-nix");
    expect(gesture(open, slides, others, "down", 5).state.other.open).toBe(false);
  });

  it("does nothing in an empty Other apps list but leave it", () => {
    const empty = { ...start(0), other: { open: true, index: 0 } };
    expect(gesture(empty, slides, [], "tap", 1).open).toBeUndefined();
    expect(gesture(empty, slides, [], "down", 1).state.other.open).toBe(false);
  });

  it("restarts the slide's time on a swipe down with nothing pinned", () => {
    expect(gesture(start(0), slides, others, "down", 9).state.shown_at).toBe(9);
  });

  it("keeps an app pinned until the user unpins it", () => {
    const pinned = gesture(start(0), slides, others, "tap", 0).state;
    expect(tick(pinned, slides, settings, 24 * 3_600_000).pinned).toBe("clock");
  });

  it("unpins an app left alone too long when the setting asks for it", () => {
    const timed = { ...settings, glass: { ...settings.glass, unpin_after_seconds: 120 } };
    const pinned = gesture(start(0), slides, others, "tap", 0).state;
    expect(tick(pinned, slides, timed, 119_000).pinned).toBe("clock");
    expect(tick(pinned, slides, timed, 120_000).pinned).toBeNull();
  });

  it("swaps forward and back when swipes are reversed", () => {
    expect(oriented("forward", true)).toBe("back");
    expect(oriented("back", true)).toBe("forward");
    expect(oriented("tap", true)).toBe("tap");
    expect(oriented("forward", false)).toBe("forward");
  });

  it("keeps the index on a slide that exists", () => {
    expect(clamp({ ...start(0), index: 40 }, slides).index).toBe(slides.length - 1);
    expect(clamp({ ...start(0), index: 1 }, slides).index).toBe(1);
  });
});
