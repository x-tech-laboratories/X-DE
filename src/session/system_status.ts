// The computer's quick settings as the shell shows them: the battery, the sound, the backlight, the network, Bluetooth
// and what the Power menu may do, read through X-App's desktop controls when the sound server or the network says
// something changed, and every half minute for the battery and the backlight, which say nothing. The user's changes go
// back the same way, the latest value of each winning, so dragging a slider runs one program at a time.

import type { DesktopControls, DesktopControlsState, PowerAbilities, PowerAction } from "@x-tech-laboratories/x-app/agent/desktop_controls";

import type { Status, StatusChange } from "../shell/bridge.ts";

/** The part of the shell's status the controls' reading gives. */
export function status_from(reading: DesktopControlsState, power: PowerAbilities): Omit<Status, "do_not_disturb" | "dark"> {
  return {
    battery: reading.battery?.percent ?? null,
    charging: reading.battery?.charging ?? false,
    network: { kind: reading.network.kind, name: reading.network.name ?? "", wifi: reading.network.wifi_enabled },
    bluetooth: reading.bluetooth?.powered ?? null,
    volume: reading.volume?.percent ?? null,
    muted: reading.volume?.muted ?? false,
    brightness: reading.brightness,
    power,
  };
}

export interface SystemStatus {
  /** Reads everything again now. */
  refresh(): Promise<void>;
  /** The user changed a quick setting; the system is told, and read again once it has done it. */
  change(change: Omit<StatusChange, "dark" | "do_not_disturb">): void;
  power(action: PowerAction): Promise<void>;
  stop(): void;
}

type Setting = "volume" | "muted" | "brightness" | "bluetooth" | "wifi";

export function follow_system_status(controls: DesktopControls, apply: (status: ReturnType<typeof status_from>) => void, poll_ms = 30_000): SystemStatus {
  let stopped = false;
  const say = (what: string, error: unknown) => console.error(`[x-de shell] ${what}: ${error instanceof Error ? error.message : String(error)}`);
  const refresh = async () => {
    const [reading, power] = await Promise.all([controls.read(), controls.can_power().catch(() => ({ suspend: false, restart: false, shutdown: false }))]);
    if (!stopped) apply(status_from(reading, power));
  };
  const read_again = () => void refresh().catch((error: unknown) => say("the quick settings could not be read", error));

  // One change at a time for each setting, the latest waiting value replacing any older one.
  const pending = new Map<Setting, number | boolean>();
  const running = new Set<Setting>();
  const run_one = async (setting: Setting) => {
    running.add(setting);
    while (pending.has(setting)) {
      const value = pending.get(setting) as number & boolean;
      pending.delete(setting);
      try {
        if (setting === "volume") await controls.set_volume(value);
        else if (setting === "muted") await controls.set_muted(value);
        else if (setting === "brightness") await controls.set_brightness(value);
        else if (setting === "bluetooth") await controls.set_bluetooth(value);
        else await controls.set_wifi(value);
      } catch (error) {
        say(`the ${setting === "muted" ? "sound" : setting} could not be changed`, error);
      }
    }
    running.delete(setting);
    read_again();
  };

  const stop_watching = controls.watch(read_again);
  const timer = setInterval(read_again, poll_ms);
  timer.unref();
  read_again();

  return {
    refresh,
    change(change) {
      for (const [setting, value] of Object.entries(change) as [Setting, number | boolean | null | undefined][]) {
        if (value === undefined || value === null) continue;
        pending.set(setting, value);
        if (!running.has(setting)) void run_one(setting);
      }
    },
    power: (action) => controls.power(action),
    stop() {
      stopped = true;
      clearInterval(timer);
      stop_watching();
    },
  };
}
