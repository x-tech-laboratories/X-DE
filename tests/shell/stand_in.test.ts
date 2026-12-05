import { describe, expect, it, vi } from "vitest";

import { ago, clock_time, long_date, short_date } from "../../shell/format.ts";
import { StandInBridge } from "../../shell/stand_in.ts";

const now = () => new Date(2026, 11, 4, 21, 40).getTime();

describe("StandInBridge", () => {
  it("tells listeners of every change, until they stop", () => {
    const bridge = new StandInBridge({ now });
    const heard = vi.fn();
    const stop = bridge.subscribe(heard);
    bridge.mark_read();
    expect(heard).toHaveBeenCalledOnce();
    expect(bridge.state().notices.every((notice) => notice.read)).toBe(true);
    stop();
    bridge.mark_read();
    expect(heard).toHaveBeenCalledOnce();
  });

  it("opens a link in the app its scheme names", () => {
    const bridge = new StandInBridge({ now });
    bridge.open_link("x-fitness://workout/push");
    expect(bridge.state().windows.find((window) => window.focused)?.app_id).toBe("x-fitness");
    bridge.launch("unknown-app");
    expect(bridge.state().windows.find((window) => window.focused)?.title).toBe("unknown-app");
    bridge.focus("missing");
    expect(bridge.state().windows.find((window) => window.focused)?.title).toBe("unknown-app");
  });

  it("moves windows between workspaces, adding one when needed", () => {
    const bridge = new StandInBridge({ now });
    bridge.move_to_workspace("w1", "2");
    expect(bridge.state().windows.find((window) => window.id === "w1")?.workspace).toBe("2");
    bridge.move_to_workspace("w2", "5");
    expect(bridge.state().workspaces.map((space) => space.id)).toEqual(["1", "2", "5"]);
    bridge.focus("w5");
    expect(bridge.state().workspaces.find((space) => space.active)?.id).toBe("2");
  });

  it("minimises the workspace's windows to show the desktop", () => {
    const bridge = new StandInBridge({ now });
    bridge.show_desktop();
    expect(bridge.state().windows.filter((window) => window.workspace === "1").every((window) => window.minimized)).toBe(true);
    expect(bridge.state().windows.find((window) => window.id === "w5")?.minimized).toBe(false);
    bridge.lock();
  });

  it("searches windows' titles as well as apps and items, and finds nothing for nothing", async () => {
    const bridge = new StandInBridge({ now });
    expect((await bridge.search("x-de")).map((result) => result.kind)).toEqual(["item", "window"]);
    expect(await bridge.search("  ")).toEqual([]);
  });

  it("gives phones and Glass a battery and the dark scheme", () => {
    const bridge = new StandInBridge({ device: "phone", now });
    expect(bridge.state().status.network.kind).toBe("mobile");
    bridge.set_device("desktop");
    expect(bridge.state().status.battery).toBeNull();
    bridge.set_device("glass");
    expect(bridge.state().status).toMatchObject({ battery: 87, dark: true });
    expect(bridge.state().device).toEqual({ class: "glass", width: 640, height: 360 });
  });

  it("has a snapshot only for apps with a home screen of their own", () => {
    const bridge = new StandInBridge({ now });
    expect(bridge.home_snapshot("x-tasks")?.heading).toBe("Today");
    expect(bridge.home_snapshot("files")).toBeNull();
    bridge.show_home("x-tasks");
  });

  it("uses the real clock by default", () => {
    expect(new StandInBridge().notify("x-tasks", "A", "B").at).toBeGreaterThan(0);
  });
});

describe("format", () => {
  const at = new Date(2026, 11, 4, 9, 5);
  it("writes times and dates", () => {
    expect(clock_time(at)).toBe("09:05");
    expect(long_date(at)).toBe("Friday 4 December");
    expect(short_date(at)).toBe("Fri 4 Dec");
  });
  it("says how long ago in the fewest words", () => {
    const then = at.getTime();
    expect(ago(then, then + 30_000)).toBe("now");
    expect(ago(then, then + 5 * 60_000)).toBe("5 min");
    expect(ago(then, then + 3 * 3_600_000)).toBe("3 h");
    expect(ago(then, then + 2 * 86_400_000)).toBe("2 d");
  });
});
