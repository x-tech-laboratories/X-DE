import { describe, expect, it } from "vitest";

import { RemoteBridge, type ShellChannel } from "../../shell/remote.ts";
import { StandInBridge } from "../../shell/stand_in.ts";
import type { SystemState } from "../../shell/bridge.ts";

const channel = (first: SystemState) => {
  const calls: [string, unknown[]][] = [];
  let push: (state: SystemState) => void = () => undefined;
  const fake: ShellChannel = {
    state: async () => first,
    call: async (name, args) => {
      calls.push([name, args]);
      if (name === "search") return [{ kind: "app", id: "a", app_id: "a", title: "A" }];
      if (name === "lock") throw new Error("no lock screen yet");
      if (name === "unlock") return args[0] === "right";
      return undefined;
    },
    on_state: (listener) => {
      push = listener;
    },
  };
  return { fake, calls, push: (state: SystemState) => push(state) };
};

describe("RemoteBridge", () => {
  it("draws the system's state and follows its changes", async () => {
    const first = new StandInBridge().state();
    const { fake, push } = channel(first);
    const bridge = await RemoteBridge.connect(fake);
    expect(bridge.state()).toBe(first);
    let heard = 0;
    const stop = bridge.subscribe(() => heard++);
    push({ ...first, panel: "sheet" });
    expect(bridge.state().panel).toBe("sheet");
    expect(heard).toBe(1);
    stop();
    push(first);
    expect(heard).toBe(1);
  });

  it("sends every call by name, and works a settings change out before sending it", async () => {
    const first = new StandInBridge().state();
    const { fake, calls } = channel(first);
    const bridge = await RemoteBridge.connect(fake);
    bridge.launch("x-tasks");
    bridge.open_link("x-tasks://task/1");
    bridge.focus("1");
    bridge.minimize("1");
    bridge.close("1");
    bridge.move_to_workspace("1", "2");
    bridge.switch_workspace("2");
    bridge.show_desktop();
    bridge.dismiss("n");
    bridge.dismiss_all();
    bridge.mark_read();
    bridge.set_status({ volume: 10 });
    bridge.update_settings((settings) => ({ ...settings, desktop: { ...settings.desktop, layout: "sidebar" } }));
    bridge.show_home("x-tasks");
    bridge.pin(null);
    bridge.open_panel("overview");
    bridge.back();
    bridge.peek_widgets(true);
    bridge.activate_notice("n", 1);
    bridge.tray_click("t");
    bridge.open_tray("t");
    bridge.tray_menu("t", 2);
    expect(await bridge.search("a")).toEqual([{ kind: "app", id: "a", app_id: "a", title: "A" }]);
    expect(bridge.home_snapshot()).toBeNull();
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void errors.push(args);
    bridge.lock();
    await new Promise((resolve) => setTimeout(resolve, 0));
    console.error = original;
    expect(errors).toHaveLength(1);
    // The password goes to the system, which answers whether it was right.
    expect(await bridge.unlock("right")).toBe(true);
    expect(await bridge.unlock("wrong")).toBe(false);
    expect(calls.map(([name]) => name)).toEqual(["launch", "open_link", "focus", "minimize", "close", "move_to_workspace", "switch_workspace", "show_desktop", "dismiss", "dismiss_all", "mark_read", "set_status", "set_settings", "show_home", "pin", "open_panel", "back", "peek_widgets", "activate_notice", "tray_click", "open_tray", "tray_menu", "search", "lock", "unlock", "unlock"]);
    const sent = calls.find(([name]) => name === "set_settings");
    expect((sent?.[1][0] as SystemState["settings"] | undefined)?.desktop.layout).toBe("sidebar");
  });

  it("sends the widgets' slots, the user's trust, a power action and the wish for a picture", async () => {
    const { fake, calls } = channel(new StandInBridge().state());
    const bridge = await RemoteBridge.connect(fake);
    const slots = [{ id: "pad-1", x: 10, y: 40, width: 260, height: 300 }];
    bridge.place_widgets(slots);
    bridge.untrust("x-pad");
    bridge.answer_trust(3, true);
    bridge.power("log_out");
    expect(await bridge.pick_image()).toBeNull();
    expect(calls).toEqual([["place_widgets", [slots]], ["untrust", ["x-pad"]], ["answer_trust", [3, true]], ["power", ["log_out"]], ["pick_image", []]]);
  });
});
