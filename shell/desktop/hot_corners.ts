// Hot corners: the pointer resting in a corner for a moment runs that corner's action; passing through runs nothing.
// On X-DE each corner is a 1 by 1 pixel layer surface of its own; the page tells this when the pointer enters and
// leaves one.

import type { Corner, CornerAction, ShellSettings } from "../settings.ts";

export type Schedule = (run: () => void, delay_ms: number) => () => void;

const timeout: Schedule = (run, delay_ms) => {
  const timer = setTimeout(run, delay_ms);
  return () => clearTimeout(timer);
};

export class CornerWatch {
  private pending: { corner: Corner; cancel: () => void } | null = null;

  private readonly settings: () => ShellSettings;
  private readonly act: (action: CornerAction, corner: Corner) => void;
  private readonly schedule: Schedule;

  constructor(settings: () => ShellSettings, act: (action: CornerAction, corner: Corner) => void, schedule: Schedule = timeout) {
    this.settings = settings;
    this.act = act;
    this.schedule = schedule;
  }

  enter(corner: Corner): void {
    this.leave();
    const { hot_corners, corner_delay_ms } = this.settings().desktop;
    if (hot_corners[corner] === "none") return;
    const cancel = this.schedule(() => {
      this.pending = null;
      // Read again, so a setting changed while the pointer rested is the one that runs.
      const action = this.settings().desktop.hot_corners[corner];
      if (action !== "none") this.act(action, corner);
    }, corner_delay_ms);
    this.pending = { corner, cancel };
  }

  leave(): void {
    this.pending?.cancel();
    this.pending = null;
  }
}
