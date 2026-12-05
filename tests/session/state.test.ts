import { describe, expect, it } from "vitest";

import { SessionState } from "../../src/session/state.ts";
import { default_settings } from "../../src/shell/settings.ts";
import type { WmView } from "../../src/wm/control.ts";

const view: WmView = {
  device: "desktop",
  workspace: 2,
  workspaces: [1, 2, 3],
  tiling: [],
  focused: 7,
  windows: [
    { id: 7, app_id: "x-tasks", title: "Tasks", workspace: 2, floating: false, minimized: false, fullscreen: false, maximized: false },
    { id: 8, app_id: "foot", title: "Terminal", workspace: 2, floating: true, minimized: false, fullscreen: false, maximized: false },
    { id: 9, app_id: "foot", title: "Logs", workspace: 1, floating: false, minimized: false, fullscreen: false, maximized: false },
  ],
};

const make = () => {
  const sent: string[] = [];
  const launched: string[] = [];
  const state = new SessionState({
    device: { class: "desktop", width: 1280, height: 720 },
    apps: [{ id: "x-tasks", name: "X-Tasks", home: null, input: [], system: false }],
    send: (command) => sent.push(command),
    launch: (app_id) => launched.push(app_id),
  });
  return { state, sent, launched };
};

describe("SessionState", () => {
  it("shows the window manager's windows and workspaces as the bridge has them", () => {
    const { state } = make();
    let changes = 0;
    const stop = state.subscribe(() => changes++);
    state.set_view(view);
    expect(changes).toBe(1);
    stop();
    state.set_view(view);
    expect(changes).toBe(1);
    const current = state.state();
    expect(current.windows[0]).toEqual({ id: "7", app_id: "x-tasks", title: "Tasks", focused: true, minimized: false, workspace: "2" });
    expect(current.windows[1]?.focused).toBe(false);
    expect(current.workspaces).toEqual([
      { id: "1", name: "1", active: false },
      { id: "2", name: "2", active: true },
      { id: "3", name: "3", active: false },
    ]);
    expect(current.panel).toBe("none");
  });

  it("turns the pages' window calls into window manager commands", () => {
    const { state, sent } = make();
    state.set_view(view);
    state.call("open_panel", ["overview"]);
    state.call("focus", ["8"]);
    expect(state.state().panel).toBe("none");
    state.call("minimize", ["8"]);
    state.call("close", ["9"]);
    state.call("move_to_workspace", ["8", "3"]);
    state.call("switch_workspace", ["1"]);
    state.call("launch", ["x-tasks"]);
    state.call("show_home", ["x-tasks"]);
    state.call("show_desktop", []);
    expect(sent).toEqual(["focus 8", "minimize 8", "close 9", "send 8 3", "workspace 1", "show x-tasks", "show x-tasks", "minimize 7", "minimize 8"]);
  });

  it("starts an app the window manager has no window of, and opens the panels its keys ask for", () => {
    const { state, launched } = make();
    state.shell_command("launch x-tasks");
    expect(launched).toEqual(["x-tasks"]);
    state.shell_command("launcher");
    expect(state.state().panel).toBe("launcher");
    state.shell_command("launcher");
    expect(state.state().panel).toBe("none");
    state.shell_command("switcher");
    expect(state.state().panel).toBe("none");
    // Super+S shows or hides the widget sidebar.
    state.shell_command("widgets");
    expect(state.state().settings.desktop.widgets.shown).toBe(false);
    state.shell_command("widgets");
    expect(state.state().settings.desktop.widgets.shown).toBe(true);
  });

  it("keeps the notices, status, settings and pinned app the pages change", () => {
    const { state } = make();
    expect(state.call("open_link", ["x-tasks://task/1"])).toBeUndefined();
    expect(state.call("lock", [])).toBeUndefined();
    state.call("set_status", [{ volume: 20 }]);
    expect(state.state().status.volume).toBe(20);
    const settings = default_settings();
    settings.desktop.layout = "sidebar";
    state.call("set_settings", [settings]);
    expect(state.state().settings.desktop.layout).toBe("sidebar");
    state.call("pin", ["x-tasks"]);
    expect(state.state().pinned).toBe("x-tasks");
    state.call("pin", [null]);
    expect(state.state().pinned).toBeNull();
    state.call("mark_read", []);
    state.call("dismiss", ["n1"]);
    state.call("dismiss_all", []);
    expect(state.state().notices).toEqual([]);
    expect(() => state.call("format_disk", [])).toThrow("No such shell call: format_disk");
  });

  it("searches app names and window titles", () => {
    const { state } = make();
    state.set_view(view);
    expect(state.call("search", ["  "])).toEqual([]);
    expect(state.call("search", ["task"])).toEqual([
      { kind: "app", id: "x-tasks", app_id: "x-tasks", title: "X-Tasks" },
      { kind: "window", id: "7", app_id: "x-tasks", title: "Tasks" },
    ]);
    expect(state.search("LOG")).toEqual([{ kind: "window", id: "9", app_id: "foot", title: "Logs" }]);
  });
});
