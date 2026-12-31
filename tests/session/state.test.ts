import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import type { DriverEvent } from "../../src/driver/protocol.ts";

import { SessionState } from "../../src/session/state.ts";
import { default_settings } from "../../src/shell/settings.ts";
import type { WmView } from "../../src/wm/control.ts";

const view: WmView = {
  device: "desktop",
  workspace: 2,
  workspaces: [1, 2, 3],
  tiling: [],
  focused: 7,
  stack: [9, 8, 7],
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
    // Alt+Tab opens the switcher one window back, and each press while it is open goes one further.
    state.shell_command("switcher");
    expect(state.state()).toMatchObject({ panel: "switcher", switcher_step: 1 });
    state.shell_command("switcher");
    expect(state.state().switcher_step).toBe(2);
    state.call("open_panel", ["none"]);
    expect(state.state()).toMatchObject({ panel: "none", switcher_step: 0 });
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
    expect(state.call("back", [])).toBeUndefined();
    let changes = 0;
    state.subscribe(() => (changes += 1));
    state.call("peek_widgets", [true]);
    state.call("peek_widgets", [true]);
    expect(state.state().widgets_peek).toBe(true);
    expect(changes).toBe(1);
    state.call("peek_widgets", [false]);
    expect(state.state().widgets_peek).toBe(false);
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

  it("on Glass starts the app opened, leaves the slides to the page, and says when the pinned app is let go", () => {
    const sent: string[] = [];
    const launched: string[] = [];
    let let_go = 0;
    const state = new SessionState({
      device: { class: "glass", width: 640, height: 360 },
      apps: [{ id: "x-pad", name: "X-Pad", home: null, input: ["touchpad"], system: false }],
      send: (command) => sent.push(command),
      launch: (app_id) => launched.push(app_id),
      unpinned: () => (let_go += 1),
    });
    state.call("show_home", ["x-pad"]);
    expect(launched).toEqual([]);
    state.call("launch", ["x-pad"]);
    state.call("pin", ["x-pad"]);
    expect(launched).toEqual(["x-pad"]);
    expect(sent).toEqual([]);
    expect(let_go).toBe(0);

    state.call("pin", [null]);
    expect(let_go).toBe(1);

    // The display given back by the app itself: every page hears it once.
    state.call("pin", ["x-pad"]);
    let changes = 0;
    state.subscribe(() => (changes += 1));
    state.unpin();
    state.unpin();
    expect(state.state().pinned).toBeNull();
    expect(changes).toBe(1);
    expect(let_go).toBe(1);
  });

  it("lists the windows most recently used first for the switcher, keeping the window list steady", () => {
    const { state } = make();
    state.set_view({ ...view, stack: [8, 7] });
    expect(state.state().recent).toEqual(["7", "8", "9"]);
    expect(state.state().windows.map((window) => window.id)).toEqual(["7", "8", "9"]);
    // A window manager from before the stack was shared sends none.
    const { stack: _stack, ...older } = view;
    state.set_view(older as WmView);
    expect(state.state().recent).toEqual(["7", "8", "9"]);
  });

  it("shows an app's notifications, pops them up for a while, and tells the app what became of each", () => {
    vi.useFakeTimers();
    try {
      const { state } = make();
      const heard: DriverEvent[] = [];
      const reply = (event: DriverEvent) => heard.push(event);
      const spec = (id: number, actions: string[] = []) => ({ id, title: `Task ${id}`, body: "Due today", silent: false, urgency: "normal" as const, actions });
      state.app_request("x-tasks", { notification: "show", spec: spec(1, ["Snooze"]) }, reply);
      expect(state.state().notices[0]).toMatchObject({ id: "x-tasks/1", app_id: "x-tasks", title: "Task 1", actions: ["Snooze"], read: false });
      expect(state.state().popups).toEqual(["x-tasks/1"]);
      expect(heard).toEqual([{ notification: 1, event: "shown" }]);
      vi.advanceTimersByTime(5000);
      expect(state.state().popups).toEqual([]);

      // A button, a click and a dismissal each reach the app, and the notification goes.
      state.call("activate_notice", ["x-tasks/1", 0]);
      expect(heard.slice(1)).toEqual([{ notification: 1, event: "action", index: 0 }, { notification: 1, event: "closed" }]);
      state.app_request("x-tasks", { notification: "show", spec: spec(2) }, reply);
      state.call("activate_notice", ["x-tasks/2"]);
      expect(heard.slice(4)).toEqual([{ notification: 2, event: "clicked" }, { notification: 2, event: "closed" }]);
      state.app_request("x-tasks", { notification: "show", spec: spec(3) }, reply);
      state.app_request("x-tasks", { notification: "show", spec: spec(4) }, reply);
      state.call("dismiss", ["x-tasks/3"]);
      state.call("dismiss_all", []);
      expect(heard.filter((event) => event.event === "closed").map((event) => ("notification" in event ? event.notification : 0))).toEqual([1, 2, 3, 4]);
      expect(state.state().notices).toEqual([]);

      // The app closing its own, or showing one again with the same id, replaces it.
      state.app_request("x-tasks", { notification: "show", spec: spec(5) }, reply);
      state.app_request("x-tasks", { notification: "show", spec: { ...spec(5), title: "Again" } }, reply);
      expect(state.state().notices.map((notice) => notice.title)).toEqual(["Again"]);
      state.app_request("x-tasks", { notification: "close", id: 5 }, reply);
      expect(state.state().notices).toEqual([]);

      // Do not disturb keeps them in the list without popping up; an ended app's stay, with nobody to tell.
      state.call("set_status", [{ do_not_disturb: true }]);
      state.app_request("x-tasks", { notification: "show", spec: spec(6) }, reply);
      expect(state.state().popups).toEqual([]);
      state.app_ended("x-tasks");
      const before = heard.length;
      state.call("activate_notice", ["x-tasks/6"]);
      expect(heard.length).toBe(before);
      // A popup dismissed before its time is gone already when the time comes.
      state.call("set_status", [{ do_not_disturb: false }]);
      state.app_request("x-tasks", { notification: "show", spec: spec(7) }, reply);
      state.call("dismiss", ["x-tasks/7"]);
      vi.advanceTimersByTime(5000);
      expect(state.state().popups).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows an app's tray items, opens their menus as a panel, and passes clicks and choices to the app", () => {
    const { state } = make();
    const heard: DriverEvent[] = [];
    const reply = (event: DriverEvent) => heard.push(event);
    const icon = join(mkdtempSync(join(tmpdir(), "x-de-tray-")), "icon.png");
    writeFileSync(icon, "png");
    const menu = [
      { id: 1, type: "normal" as const, label: "Open", enabled: true, checked: false, submenu: [] },
      { id: 2, type: "submenu" as const, label: "More", enabled: true, checked: false, submenu: [{ id: 3, type: "checkbox" as const, label: "Running", enabled: true, checked: true, submenu: [] }] },
    ];
    state.app_request("x-tasks", { tray: "create", spec: { id: 1, icon, tooltip: "X-Tasks", title: "", menu } }, reply);
    expect(state.state().tray).toEqual([{ id: "x-tasks/1", app_id: "x-tasks", icon: `data:image/png;base64,${Buffer.from("png").toString("base64")}`, tooltip: "X-Tasks", title: "", menu }]);
    state.app_request("x-tasks", { tray: "update", spec: { id: 1, icon: "/no/such/icon.png", tooltip: "X-Tasks", title: "3", menu } }, reply);
    expect(state.state().tray[0]).toMatchObject({ icon: null, title: "3" });

    state.call("tray_click", ["x-tasks/1"]);
    state.call("tray_click", ["x-tasks/9"]);
    state.call("open_tray", ["x-tasks/1"]);
    expect(state.state()).toMatchObject({ panel: "tray", tray_open: "x-tasks/1" });
    state.call("tray_menu", ["x-tasks/1", 3]);
    expect(state.state()).toMatchObject({ panel: "none", tray_open: null });
    expect(heard).toEqual([{ tray: 1, event: "click" }, { tray: 1, event: "right_click" }, { tray: 1, event: "menu_click", item_id: 3 }]);

    // Opening it again closes it, as does another panel, or the item going away.
    state.call("open_tray", ["x-tasks/1"]);
    state.call("open_tray", ["x-tasks/1"]);
    expect(state.state().panel).toBe("none");
    state.call("open_tray", ["x-tasks/1"]);
    state.call("open_panel", ["launcher"]);
    expect(state.state()).toMatchObject({ panel: "launcher", tray_open: null });
    state.call("open_tray", ["x-tasks/1"]);
    state.app_request("x-tasks", { tray: "destroy", id: 1 }, reply);
    expect(state.state()).toMatchObject({ panel: "none", tray_open: null, tray: [] });
    state.app_request("x-tasks", { tray: "create", spec: { id: 2, tooltip: "X-Tasks", title: "", menu } }, reply);
    state.call("open_tray", ["x-tasks/2"]);
    state.app_ended("x-tasks");
    expect(state.state()).toMatchObject({ panel: "none", tray: [] });
  });

  it("locks the session through the system, refuses panels while locked, and unlocks only for the right password", async () => {
    const asked: string[] = [];
    const state = new SessionState({
      device: { class: "desktop", width: 1280, height: 720 },
      apps: [],
      user: { name: "sam", host: "desk" },
      send: () => undefined,
      launch: () => undefined,
      lock: () => asked.push("lock"),
      unlock: (password) => Promise.resolve(password === "right"),
    });
    expect(state.state()).toMatchObject({ lock: "unlocked", user: { name: "sam", host: "desk" } });
    // Unlocking an unlocked session is already done.
    await expect(state.call("unlock", ["anything"])).resolves.toBe(true);

    state.call("open_panel", ["launcher"]);
    state.shell_command("lock");
    expect(asked).toEqual(["lock"]);
    state.set_lock("locking");
    state.set_lock("locking");
    // Locking closes the panel, and nothing opens while locked; a second lock asks nothing more.
    expect(state.state()).toMatchObject({ lock: "locking", panel: "none" });
    state.call("lock", []);
    expect(asked).toEqual(["lock"]);
    state.set_lock("locked");
    state.call("open_panel", ["sheet"]);
    state.shell_command("launcher");
    expect(state.state().panel).toBe("none");
    await expect(state.call("unlock", ["wrong"])).resolves.toBe(false);
    await expect(state.call("unlock", ["right"])).resolves.toBe(true);
    state.set_lock("unlocked");
    state.call("open_panel", ["sheet"]);
    expect(state.state().panel).toBe("sheet");
  });

  it("names the user running X-DE when none is given, and cannot unlock with no way to check a password", async () => {
    const { state } = make();
    expect(state.state().user.name.length).toBeGreaterThan(0);
    state.set_lock("locked");
    await expect(state.call("unlock", ["right"])).resolves.toBe(false);
  });
});

describe("SessionState and the counts on apps' icons", () => {
  const no_reply = () => undefined;
  const installed = (id: string, aliases: string[] = []) => ({ id, name: id, home: null, input: [], system: false, entry: true, icon: null, aliases });

  it("shows an app's count until it is 0 or the app ends", () => {
    const { state } = make();
    expect(state.state().counts).toEqual([]);

    state.app_request("x-tasks", { badge: "set", count: 3 }, no_reply);
    expect(state.state().counts).toEqual([{ app_id: "x-tasks", count: 3 }]);
    state.app_request("x-tasks", { badge: "set", count: 0 }, no_reply);
    expect(state.state().counts).toEqual([]);

    state.app_request("x-tasks", { badge: "set", count: 4 }, no_reply);
    state.app_ended("x-tasks");
    expect(state.state().counts).toEqual([]);
  });

  it("finds the app a desktop file names, and shows the count that came last", () => {
    const { state } = make();
    // The counts may come before the installed apps are read.
    state.app_request("ORG.kde.kmail2", { badge: "set", count: 7 }, no_reply, "count::1.5/ORG.kde.kmail2");
    state.app_request("kmail", { badge: "set", count: 8 }, no_reply, "count::1.6/kmail");
    expect(state.state().counts).toEqual([]);
    state.set_entries([installed("org.kde.kmail2", ["kmail"])]);
    expect(state.state().counts).toEqual([{ app_id: "org.kde.kmail2", count: 8 }]);

    // The other sender's count is left when the last one goes.
    state.app_request("kmail", { badge: "set", count: 0 }, no_reply, "count::1.6/kmail");
    expect(state.state().counts).toEqual([{ app_id: "org.kde.kmail2", count: 7 }]);
  });

  it("changes nothing for the count a sender already shows, nor makes it the latest", () => {
    const { state } = make();
    state.app_request("x-tasks", { badge: "set", count: 2 }, no_reply, "count::1.4/x-tasks");
    state.app_request("x-tasks", { badge: "set", count: 5 }, no_reply);
    let changes = 0;
    state.subscribe(() => changes++);

    state.app_request("x-tasks", { badge: "set", count: 2 }, no_reply, "count::1.4/x-tasks");
    state.app_request("x-tasks", { badge: "set", count: 0 }, no_reply, "count::1.9/x-tasks");

    expect(changes).toBe(0);
    expect(state.state().counts).toEqual([{ app_id: "x-tasks", count: 5 }]);
  });

  it("gives an app of the same last name its own window and count, and shows none for an app it does not know", () => {
    const state = new SessionState({
      device: { class: "desktop", width: 1, height: 1 },
      apps: [{ id: "calendar", name: "Calendar", home: null, input: [], system: false }],
      send: () => undefined,
      launch: () => undefined,
    });
    state.set_entries([installed("org.gnome.Calendar")]);
    state.app_request("org.gnome.Calendar", { badge: "set", count: 3 }, no_reply, "count::1.4/org.gnome.Calendar");
    expect(state.state().counts).toEqual([{ app_id: "calendar", count: 3 }]);

    state.set_view({ ...view, windows: [{ id: 3, app_id: "org.gnome.Calendar", title: "December", workspace: 2, floating: false, minimized: false, fullscreen: false, maximized: false }] });
    expect(state.state().windows[0]?.app_id).toBe("org.gnome.Calendar");
    expect(state.state().counts).toEqual([{ app_id: "org.gnome.Calendar", count: 3 }]);
  });

  it("shows no count for an app it does not know", () => {
    const { state } = make();
    state.app_request("org.example.Unknown", { badge: "set", count: 3 }, no_reply);
    expect(state.state().counts).toEqual([]);
  });

  it("shows a count naming a desktop file merged into an app on that app, and names no window by it", () => {
    const { state } = make();
    state.set_entries([installed("org.example.X-Tasks", ["TasksFlatpak", "foot"]), installed("settings", ["ControlCenter"]), installed("foot")]);

    for (const name of ["org.example.x-tasks", "tasksflatpak"]) {
      state.app_request(name, { badge: "set", count: 2 }, no_reply, "count::1.4/merged");
      expect(state.state().counts).toEqual([{ app_id: "x-tasks", count: 2 }]);
      state.app_request(name, { badge: "set", count: 0 }, no_reply, "count::1.4/merged");
    }
    state.app_request("controlcenter", { badge: "set", count: 3 }, no_reply);
    expect(state.state().counts).toEqual([{ app_id: "settings", count: 3 }]);

    // An app's own id wins over a merged name.
    state.app_request("controlcenter", { badge: "set", count: 0 }, no_reply);
    state.app_request("foot", { badge: "set", count: 4 }, no_reply);
    expect(state.state().counts).toEqual([{ app_id: "foot", count: 4 }]);

    state.set_view({ ...view, windows: [{ id: 3, app_id: "org.example.X-Tasks", title: "Tasks", workspace: 2, floating: false, minimized: false, fullscreen: false, maximized: false }] });
    expect(state.state().windows[0]?.app_id).toBe("org.example.X-Tasks");
  });

  it("lets an app's own alias win over a merged name", () => {
    const { state } = make();
    state.set_entries([installed("org.example.X-Tasks", ["kmail"]), installed("org.kde.kmail2", ["kmail"])]);
    state.app_request("kmail", { badge: "set", count: 5 }, no_reply);
    expect(state.state().counts).toEqual([{ app_id: "org.kde.kmail2", count: 5 }]);
  });
});

describe("SessionState and the computer's installed apps", () => {
  it("lists them after X-DE's own, lends an X-app its entry's icon, names windows by their entries, and starts them itself", () => {
    const sent: string[] = [];
    const launched: string[] = [];
    const state = new SessionState({
      device: { class: "desktop", width: 1, height: 1 },
      apps: [{ id: "x-tasks", name: "X-Tasks", home: null, input: [], system: false }],
      send: (command) => sent.push(command),
      launch: (app_id) => launched.push(app_id),
    });
    const entry = (id: string, icon: string | null, aliases: string[] = []) => ({ id, name: id, home: null, input: [], system: false, entry: true, icon, aliases });
    state.set_entries([entry("org.example.X-Tasks", "/icons/x-tasks.png"), entry("foot", "/icons/foot.svg"), entry("org.keepassxc.KeePassXC", null, ["keepassxc"]), entry("settings", null)]);
    const apps = state.state().apps;
    expect(apps.map((app) => app.id)).toEqual(["x-tasks", "settings", "foot", "org.keepassxc.KeePassXC"]);
    expect(apps[0]?.icon).toBe("/icons/x-tasks.png");
    expect(apps[1]?.system).toBe(true);
    state.set_view({ ...view, windows: [...view.windows, { id: 12, app_id: "KeePassXC", title: "Passwords", workspace: 2, floating: false, minimized: false, fullscreen: false, maximized: false }] });
    expect(state.state().windows.find((window) => window.id === "12")?.app_id).toBe("org.keepassxc.KeePassXC");
    // A reverse-domain entry owns windows named by its last part.
    state.set_entries([entry("org.codeberg.dnkl.foot", "/icons/foot.svg")]);
    expect(state.state().windows.filter((window) => window.app_id === "org.codeberg.dnkl.foot").map((window) => window.id)).toEqual(["8", "9"]);
    state.set_entries([entry("org.example.X-Tasks", "/icons/x-tasks.png"), entry("foot", "/icons/foot.svg"), entry("org.keepassxc.KeePassXC", null, ["keepassxc"]), entry("settings", null)]);
    state.call("launch", ["org.keepassxc.KeePassXC"]);
    state.call("launch", ["foot"]);
    state.call("launch", ["org.example.unknown"]);
    expect(sent).toEqual(["focus 12", "focus 8", "show org.example.unknown"]);
    state.set_view({ ...view, windows: [] });
    state.call("launch", ["foot"]);
    expect(launched).toEqual(["foot"]);
  });
});

describe("SessionState and the computer's quick settings", () => {
  it("shows nothing it cannot back until read, passes the user's changes to the system at once, and runs the Power menu", () => {
    const changes: object[] = [];
    const powered: string[] = [];
    const state = new SessionState({
      device: { class: "desktop", width: 1, height: 1 },
      apps: [],
      send: () => undefined,
      launch: () => undefined,
      system: { change: (change) => changes.push(change), power: (action) => powered.push(action) },
    });
    expect(state.state().status).toMatchObject({ volume: null, brightness: null, bluetooth: null, network: { kind: "none", wifi: null } });
    state.set_system_status({ battery: 50, charging: false, network: { kind: "wifi", name: "Home", wifi: true }, bluetooth: true, volume: 30, muted: false, brightness: 60, power: { suspend: true, restart: true, shutdown: true } });
    expect(state.state().status.volume).toBe(30);
    state.call("set_status", [{ volume: 35, muted: true }]);
    state.call("set_status", [{ wifi: false }]);
    expect(state.state().status).toMatchObject({ volume: 35, muted: true, network: { kind: "wifi", wifi: false } });
    expect(changes).toEqual([{ volume: 35, muted: true }, { wifi: false }]);
    // The theme alone goes to the settings, not the system.
    state.call("set_status", [{ dark: true }]);
    expect(changes).toHaveLength(2);
    state.call("power", ["suspend"]);
    state.call("power", ["log_out"]);
    expect(powered).toEqual(["suspend", "log_out"]);
  });
});

describe("SessionState and the appearance", () => {
  it("keeps the theme and do not disturb as settings, and pops nothing up while do not disturb is on", async () => {
    const saved: boolean[] = [];
    const state = new SessionState({ device: { class: "desktop", width: 1, height: 1 }, apps: [], send: () => undefined, launch: () => undefined, save: (settings) => saved.push(settings.appearance.dark) });
    state.call("set_status", [{ dark: true }]);
    expect(state.state().status.dark).toBe(true);
    expect(state.state().settings.appearance.dark).toBe(true);
    state.call("set_status", [{ volume: 10 }]);
    expect(saved).toEqual([true]);
    expect(state.state().status.volume).toBe(10);
    state.call("set_status", [{ do_not_disturb: true }]);
    expect(state.state().status).toMatchObject({ dark: true, do_not_disturb: true });
    state.app_request("x-tasks", { notification: "show", spec: { id: 1, title: "Due", body: "", silent: false, urgency: "normal", actions: [] } }, () => undefined);
    expect(state.state().popups).toEqual([]);
    expect(state.state().notices).toHaveLength(1);
    // Without a file dialog there is no picture to pick.
    expect(await state.call("pick_image", [])).toBeNull();
  });
});

describe("SessionState and the Settings app", () => {
  it("keeps every change to the settings, and asks the system to stop trusting an app", () => {
    const saved: string[] = [];
    const untrusted: string[] = [];
    const state = new SessionState({
      device: { class: "desktop", width: 1280, height: 720 },
      apps: [],
      send: () => undefined,
      launch: () => undefined,
      save: (settings) => saved.push(settings.desktop.layout + (settings.desktop.widgets.shown ? "" : " hidden")),
      untrust: (app_id) => untrusted.push(app_id),
      answer_trust: (offer, trust) => untrusted.push(`${offer} ${trust}`),
    });
    const settings = default_settings();
    settings.desktop.layout = "sidebar";
    state.call("set_settings", [settings]);
    state.shell_command("widgets");
    expect(saved).toEqual(["sidebar", "sidebar hidden"]);
    state.call("untrust", ["x-notes"]);
    expect(untrusted).toEqual(["x-notes"]);
    state.set_trusted([{ id: "x-notes", name: "X-Notes", target: "/apps/x-notes", installed: true }]);
    expect(state.state().trusted.map((app) => app.id)).toEqual(["x-notes"]);
    state.set_trust_offers([{ id: 2, name: "X-Budget", target: "/apps/x-budget" }]);
    expect(state.state().trust_offers.map((offer) => offer.id)).toEqual([2]);
    state.call("answer_trust", [2, false]);
    expect(untrusted).toEqual(["x-notes", "2 false"]);
  });

  it("offers Settings among the apps, opens it from the shell, and brings its window forward once open", () => {
    const { state, sent, launched } = make();
    expect(state.state().apps.map((app) => app.id)).toEqual(["x-tasks", "settings"]);
    state.call("open_panel", ["launcher"]);
    state.call("launch", ["settings"]);
    expect(launched).toEqual(["settings"]);
    expect(sent).toEqual([]);
    expect(state.state().panel).toBe("none");
    // The window manager sees Settings' window under the shell's own app id.
    state.set_view({ ...view, windows: [...view.windows, { id: 11, app_id: "x-de-shell", title: "Settings", workspace: 2, floating: false, minimized: false, fullscreen: false, maximized: false }] });
    expect(state.state().windows.find((window) => window.id === "11")?.app_id).toBe("settings");
    state.call("show_home", ["settings"]);
    expect(sent).toEqual(["focus 11"]);
    expect(launched).toEqual(["settings"]);
  });

  it("lists an app the session offers as Settings only once", () => {
    const state = new SessionState({ device: { class: "desktop", width: 1, height: 1 }, apps: [{ id: "settings", name: "Other settings", home: null, input: [], system: false }], send: () => undefined, launch: () => undefined });
    expect(state.state().apps.map((app) => app.name)).toEqual(["Other settings"]);
  });
});
