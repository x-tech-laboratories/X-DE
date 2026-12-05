import { describe, expect, it, vi } from "vitest";

import type { DesktopControls, DesktopControlsState } from "@x-tech-laboratories/x-app/agent/desktop_controls";

import { follow_system_status, status_from } from "../../src/session/system_status.ts";

const reading: DesktopControlsState = {
  battery: { percent: 87, charging: true },
  volume: { percent: 45, muted: false },
  brightness: 70,
  network: { kind: "wifi", name: "Home", wifi_enabled: true },
  bluetooth: { powered: false },
};

const until = async (test: () => boolean) => {
  while (!test()) await new Promise((resolve) => setTimeout(resolve, 2));
};

/** Controls that record what they were asked, and can be slowed or made to fail. */
function fake_controls() {
  const calls: string[] = [];
  let changed: (() => void) | null = null;
  const waiting: (() => void)[] = [];
  const slow = { on: false };
  const step = async (call: string) => {
    calls.push(call);
    if (slow.on) await new Promise<void>((resolve) => waiting.push(resolve));
    if (call.includes("fail")) throw new Error("pactl is not installed");
  };
  const controls: DesktopControls = {
    read: () => Promise.resolve(reading),
    set_volume: (percent) => step(`volume ${percent}`),
    set_muted: (muted) => step(`muted ${muted}`),
    set_brightness: (percent) => step(`brightness ${percent}`),
    set_wifi: (on) => step(`wifi ${on}`),
    set_bluetooth: (on) => step(on ? "bluetooth fail" : "bluetooth false"),
    power: (action) => step(`power ${action}`),
    can_power: () => Promise.resolve({ suspend: true, restart: true, shutdown: false }),
    watch: (on_change) => {
      changed = on_change;
      return () => (changed = null);
    },
  };
  return { controls, calls, slow, change: () => changed?.(), watching: () => changed !== null, release: () => waiting.splice(0).forEach((resolve) => resolve()) };
}

describe("status_from", () => {
  it("turns the controls' reading into the shell's status, nothing it cannot back", () => {
    const power = { suspend: true, restart: false, shutdown: true };
    expect(status_from(reading, power)).toEqual({ battery: 87, charging: true, network: { kind: "wifi", name: "Home", wifi: true }, bluetooth: false, volume: 45, muted: false, brightness: 70, power });
    expect(status_from({ battery: null, volume: null, brightness: null, network: { kind: "none", name: null, wifi_enabled: null }, bluetooth: null }, power)).toEqual({
      battery: null,
      charging: false,
      network: { kind: "none", name: "", wifi: null },
      bluetooth: null,
      volume: null,
      muted: false,
      brightness: null,
      power,
    });
  });
});

describe("follow_system_status", () => {
  it("reads at once, when the system says something changed, and on a timer", async () => {
    vi.useFakeTimers();
    const fake = fake_controls();
    const applied: unknown[] = [];
    const system = follow_system_status(fake.controls, (status) => applied.push(status), 1000);
    await vi.advanceTimersByTimeAsync(0);
    expect(applied).toHaveLength(1);
    fake.change();
    await vi.advanceTimersByTimeAsync(0);
    expect(applied).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(applied).toHaveLength(3);
    system.stop();
    expect(fake.watching()).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    await system.refresh();
    expect(applied).toHaveLength(3);
    vi.useRealTimers();
  });

  it("changes one setting at a time, the latest waiting value winning, says what failed, and powers off", async () => {
    const fake = fake_controls();
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const system = follow_system_status(fake.controls, () => undefined, 60_000);
    fake.slow.on = true;
    system.change({ volume: 10 });
    system.change({ volume: 20, brightness: 30 });
    system.change({ volume: 40 });
    await until(() => fake.calls.includes("brightness 30"));
    fake.release();
    await until(() => fake.calls.includes("volume 40"));
    fake.slow.on = false;
    fake.release();
    expect(fake.calls).toEqual(["volume 10", "brightness 30", "volume 40"]);
    system.change({ muted: true, wifi: false, bluetooth: true, volume: undefined });
    await until(() => errors.mock.calls.length > 0);
    expect(fake.calls.slice(3)).toEqual(["muted true", "wifi false", "bluetooth fail"]);
    expect(errors.mock.calls[0]?.[0]).toContain("the bluetooth could not be changed: pactl is not installed");
    await system.power("suspend");
    expect(fake.calls.at(-1)).toBe("power suspend");
    system.stop();
    errors.mockRestore();
  });

  it("says when the settings cannot be read, and takes no power action as allowed when logind cannot be asked", async () => {
    const fake = fake_controls();
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const applied: { power: object }[] = [];
    fake.controls.can_power = () => Promise.reject(new Error("no busctl"));
    const system = follow_system_status(fake.controls, (status) => applied.push(status), 60_000);
    await until(() => applied.length === 1);
    expect(applied[0]?.power).toEqual({ suspend: false, restart: false, shutdown: false });
    fake.controls.read = () => Promise.reject(new Error("broken"));
    fake.change();
    await until(() => errors.mock.calls.length > 0);
    expect(errors.mock.calls[0]?.[0]).toContain("the quick settings could not be read");
    system.stop();
    errors.mockRestore();
  });
});
