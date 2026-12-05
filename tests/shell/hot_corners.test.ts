import { describe, expect, it, vi } from "vitest";

import { CornerWatch, type Schedule } from "../../shell/desktop/hot_corners.ts";
import { default_settings } from "../../shell/settings.ts";

function manual() {
  const runs: { run: () => void; delay: number; cancelled: boolean }[] = [];
  const schedule: Schedule = (run, delay) => {
    const entry = { run, delay, cancelled: false };
    runs.push(entry);
    return () => void (entry.cancelled = true);
  };
  return { runs, schedule };
}

describe("CornerWatch", () => {
  it("runs the corner's action once the pointer has rested there", () => {
    const { runs, schedule } = manual();
    const act = vi.fn();
    const watch = new CornerWatch(default_settings, act, schedule);
    watch.enter("top_left");
    expect(runs[0]?.delay).toBe(150);
    runs[0]?.run();
    expect(act).toHaveBeenCalledWith("overview", "top_left");
  });

  it("runs nothing when the pointer leaves first", () => {
    const { runs, schedule } = manual();
    const watch = new CornerWatch(default_settings, vi.fn(), schedule);
    watch.enter("top_left");
    watch.leave();
    expect(runs[0]?.cancelled).toBe(true);
  });

  it("waits for nothing in a corner with no action", () => {
    const { runs, schedule } = manual();
    new CornerWatch(default_settings, vi.fn(), schedule).enter("bottom_right");
    expect(runs).toHaveLength(0);
  });

  it("runs the action set when the time is up", () => {
    const { runs, schedule } = manual();
    let settings = default_settings();
    const act = vi.fn();
    const watch = new CornerWatch(() => settings, act, schedule);
    watch.enter("top_left");
    settings = { ...settings, desktop: { ...settings.desktop, hot_corners: { ...settings.desktop.hot_corners, top_left: "none" } } };
    runs[0]?.run();
    expect(act).not.toHaveBeenCalled();
  });

  it("uses real timers by default", () => {
    vi.useFakeTimers();
    const act = vi.fn();
    new CornerWatch(default_settings, act).enter("top_left");
    vi.advanceTimersByTime(150);
    expect(act).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});
