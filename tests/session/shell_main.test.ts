import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// A stand-in for WPE-Node's electron module: windows are recorded, not drawn.
const fake = vi.hoisted(() => {
  class FakeWindow {
    static all: FakeWindow[] = [];
    options: Record<string, unknown>;
    listeners = new Map<string, (() => void)[]>();
    destroyed = false;
    sent: unknown[] = [];
    loaded: [string, unknown] | null = null;
    webContents = { send: (_channel: string, state: unknown) => this.sent.push(state) };
    hidden: boolean;
    constructor(options: Record<string, unknown>) {
      this.options = options;
      this.hidden = options.show === false;
      FakeWindow.all.push(this);
    }
    hide() {
      this.hidden = true;
      this.emit("blur");
    }
    show() {
      this.hidden = false;
    }
    on(event: string, listener: () => void) {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    }
    emit(event: string) {
      for (const listener of this.listeners.get(event) ?? []) listener();
    }
    close() {
      this.destroyed = true;
      this.emit("closed");
    }
    isDestroyed() {
      return this.destroyed;
    }
    focused = 0;
    focus() {
      this.focused += 1;
    }
    sizes: [number, number][] = [];
    layers: unknown[] = [];
    setSize(width: number, height: number) {
      this.sizes.push([width, height]);
    }
    setWpeNodeShell(layer: unknown) {
      this.layers.push(layer);
    }
    loadFile(path: string, options: unknown) {
      this.loaded = [path, options];
      return Promise.resolve();
    }
  }
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  // The port to the system process, as a worker has it: what the shell posts, and what it hears.
  const posted: unknown[] = [];
  const port_listeners: ((message: unknown) => void)[] = [];
  const parent_port = { postMessage: (message: unknown) => posted.push(message), on: (_event: string, listener: (message: unknown) => void) => port_listeners.push(listener) };
  // X-DE's shell module, as WPE-Node passes requests to it: it answers with the lock's state and the screens.
  const wpe_node = {
    requests: [] as unknown[],
    fail: false,
    listeners: [] as ((event: unknown) => void)[],
    shellRequest(request: Record<string, unknown>) {
      this.requests.push(request);
      if (this.fail) return Promise.reject(new Error("no shell module"));
      return Promise.resolve("state" in request ? { state: "locking", screens: [1, 2] } : { state: "locking" });
    },
    on(_event: string, listener: (event: unknown) => void) {
      this.listeners.push(listener);
    },
  };
  // WPE-Node's file dialog: answers with a picture, or fails as a desktop without a portal does.
  const dialog = {
    answer: { canceled: false, filePaths: ["/pictures/hills.png"] } as { canceled: boolean; filePaths: string[] } | Error,
    showOpenDialog() {
      return this.answer instanceof Error ? Promise.reject(this.answer) : Promise.resolve(this.answer);
    },
  };
  return { FakeWindow, handlers, posted, port_listeners, parent_port, wpe_node, dialog };
});

vi.mock("node:worker_threads", async (original) => ({ ...(await original<object>()), parentPort: fake.parent_port }));

vi.mock("wpe-node/electron", () => ({
  app: { on: () => undefined, whenReady: () => Promise.resolve() },
  screen: { getPrimaryDisplay: () => ({ size: { width: 1600, height: 900 } }) },
  ipcMain: { handle: (channel: string, handler: (...args: unknown[]) => unknown) => fake.handlers.set(channel, handler) },
  BrowserWindow: fake.FakeWindow,
  wpeNode: fake.wpe_node,
  dialog: fake.dialog,
}));

import type { ShellSettings } from "../../src/shell/settings.ts";

const { entry_app, no_controls, run_shell, shell_files } = await import("../../src/session/shell_main.ts");

const until = async (test: () => boolean) => {
  while (!test()) await new Promise((resolve) => setTimeout(resolve, 5));
};
const open_names = () => fake.FakeWindow.all.filter((window) => !window.destroyed && !window.hidden).map((window) => window.options.title);

describe("run_shell", () => {
  it("opens a window per surface, follows the window manager, and opens and closes panels", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "x-de-shell-")), "wm.sock");
    const received: string[] = [];
    let client: Socket | null = null;
    const server = createServer((socket) => {
      client = socket;
      socket.on("data", (data) => received.push(...data.toString().split("\n").filter(Boolean)));
      socket.write(`${JSON.stringify({ device: "desktop", workspace: 1, workspaces: [1, 2], tiling: [], focused: 1, windows: [{ id: 1, app_id: "foot", title: "Terminal", workspace: 1, floating: false, minimized: false, fullscreen: false, maximized: false }] })}\n`);
    });
    server.listen(path);

    await run_shell({ apps: [], pages: "/pages", preload: "/preload.js", wm_socket: path });
    // The parts open at once, the top bar first, so it keeps its space first.
    expect(open_names()).toEqual(["X-DE bar", "X-DE background", "X-DE widgets", "X-DE dock", "X-DE corner_top_left"]);
    const bar = fake.FakeWindow.all[0];
    expect(bar?.options).toMatchObject({ width: 1600, height: 32, transparent: true, wpeNode: { shell: { role: "layer", namespace: "x-de-shell", anchor: ["top", "left", "right"] } }, webPreferences: { preload: "/preload.js" } });
    expect(bar?.loaded).toEqual(["/pages/surface.html", { query: { surface: "bar" } }]);

    // Every surface hears the window manager's view.
    await until(() => (bar?.sent.length ?? 0) > 0 && ((fake.handlers.get("x-de:state")?.() as { windows: unknown[] } | undefined)?.windows.length ?? 0) > 0);
    const state = fake.handlers.get("x-de:state")?.() as { windows: { title: string }[] };
    expect(state.windows.map((window) => window.title)).toEqual(["Terminal"]);

    // A page's call opens the launcher, which closes when it loses focus.
    const call = fake.handlers.get("x-de:call");
    // The launcher and the sheet are made at the start, hidden, and the launcher shows in its page made then.
    const launcher = fake.FakeWindow.all.find((window) => window.options.title === "X-DE launcher");
    expect(launcher?.hidden).toBe(true);
    expect(fake.FakeWindow.all.some((window) => window.options.title === "X-DE sheet" && window.hidden)).toBe(true);
    call?.({}, "open_panel", ["launcher"]);
    await until(() => open_names().includes("X-DE launcher"));
    expect(fake.FakeWindow.all.filter((window) => window.options.title === "X-DE launcher")).toEqual([launcher]);
    launcher?.emit("blur");
    expect(open_names()).not.toContain("X-DE launcher");
    // Hidden again rather than closed, its page kept for the next time.
    expect(launcher?.destroyed).toBe(false);
    call?.({}, "focus", "not a list");
    call?.({}, "focus", ["1"]);
    await until(() => received.includes("focus 1"));

    // An app with no window is handed to the system process; run alone here, there is none to hand it to.
    (client as Socket | null)?.write(`${JSON.stringify({ shell: "launch x-tasks" })}\n`);

    // A key binding's command reaches the shell through the window manager.
    const wm_client = client as Socket | null;
    wm_client?.write(`${JSON.stringify({ shell: "overview" })}\n${JSON.stringify({ error: "no window 9" })}\n`);
    await until(() => open_names().includes("X-DE overview"));
    // The collapsed widget sidebar narrows, and widens under the pointer, in place, keeping its page.
    const widgets = fake.FakeWindow.all.find((window) => window.options.title === "X-DE widgets" && !window.destroyed);
    const before = (fake.handlers.get("x-de:state")?.() as { settings: { desktop: { widgets: object } } } | undefined)?.settings;
    if (!before) throw new Error("no state");
    call?.({}, "set_settings", [{ ...before, desktop: { ...before.desktop, widgets: { ...before.desktop.widgets, collapsed: true } } }]);
    call?.({}, "peek_widgets", [true]);
    expect(widgets?.destroyed).toBe(false);
    expect(widgets?.sizes).toEqual([[48, 868], [280, 868]]);
    expect(widgets?.layers.at(-1)).toMatchObject({ layer: "top", exclusive_zone: -1 });
    // The window manager keeps the collapsed strip clear of windows, not the widened sidebar.
    await until(() => received.includes("reserve right 48"));
    expect(received).toContain("reserve right 280");
    // A changed layout opens the sidebar in place of the dock; a closed surface opens again on the next change.
    const read_state = fake.handlers.get("x-de:state");
    if (!read_state) throw new Error("no state handler");
    const settings = (read_state() as { settings: { desktop: object } }).settings;
    call?.({}, "set_settings", [{ ...settings, desktop: { ...settings.desktop, layout: "sidebar" } }]);
    await until(() => open_names().includes("X-DE sidebar"));
    expect(open_names()).not.toContain("X-DE dock");
    fake.FakeWindow.all.find((window) => window.options.title === "X-DE bar" && !window.destroyed)?.close();
    call?.({}, "open_panel", ["none"]);
    await until(() => open_names().includes("X-DE bar"));
    server.close();
  });

  it("asks for an app's widget window over the slot its page leaves, and hides it when the slot goes", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "x-de-shell-")), "wm.sock");
    const server = createServer(() => undefined);
    server.listen(path);
    await run_shell({ apps: [], pages: "/pages", preload: "/preload.js", wm_socket: path });
    const call = fake.handlers.get("x-de:call");
    const settings = (fake.handlers.get("x-de:state")?.() as { settings: ShellSettings }).settings;
    const app = { app_id: "x-pad", app_name: "X-Pad", widget: "pad", name: "Pad", size: "fill" as const };
    const tab = { id: "t", name: "Widgets", widgets: [{ id: "pad-1", kind: "app" as const, app, folded: false, data: {} }] };
    call?.({}, "set_settings", [{ ...settings, desktop: { ...settings.desktop, widgets: { ...settings.desktop.widgets, shown: true, collapsed: false, tabs: [tab], active_tab: "t" } } }]);
    const wanted = () => fake.posted.filter((message): message is { app_widgets: Record<string, { shell: unknown; width: number }[]> } => typeof message === "object" && message !== null && "app_widgets" in message).at(-1)?.app_widgets["x-pad"];

    call?.({}, "place_widgets", [[{ id: "pad-1", x: 10, y: 40, width: 260, height: 300 }]]);
    expect(wanted()).toEqual([expect.objectContaining({ id: "pad-1", widget: "pad", width: 260, shell: expect.objectContaining({ role: "layer" }) })]);
    call?.({}, "place_widgets", [[]]);
    expect(wanted()).toEqual([expect.objectContaining({ id: "pad-1", shell: null })]);
    call?.({}, "set_settings", [settings]);
    server.close();
  });

  it("shows the notifications and tray items the system process passes on, and sends the user's answers back", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "x-de-shell-")), "wm.sock");
    const server = createServer(() => undefined);
    server.listen(path);
    await run_shell({ apps: [], pages: "/pages", preload: "/preload.js", wm_socket: path });
    const tell = (news: unknown) => fake.port_listeners.forEach((listener) => listener(news));
    tell({ app_request: { app_id: "x-tasks", request: { notification: "show", spec: { id: 3, title: "Due", body: "Now", silent: false, urgency: "normal", actions: [] } } } });
    const state = () => fake.handlers.get("x-de:state")?.() as { notices: { id: string }[]; popups: string[] };
    expect(state().notices.map((notice) => notice.id)).toContain("x-tasks/3");
    expect(fake.posted).toContainEqual({ app_event: { app_id: "x-tasks", event: { notification: 3, event: "shown" } } });
    // The popup opens a surface of its own while it shows.
    await until(() => open_names().includes("X-DE popups"));
    // A tray item's menu opens as a panel sized to its rows.
    const menu = [{ id: 1, type: "normal", label: "Open", enabled: true, checked: false, submenu: [] }];
    tell({ app_request: { app_id: "x-tasks", request: { tray: "create", spec: { id: 1, tooltip: "X-Tasks", title: "", menu } } } });
    fake.handlers.get("x-de:call")?.({}, "open_tray", ["x-tasks/1"]);
    await until(() => open_names().includes("X-DE tray"));
    tell({ app_ended: "x-tasks" });
    await until(() => !open_names().includes("X-DE tray"));
    // An app the user just trusted joins the apps the shell offers.
    tell({ apps: [{ id: "x-budget", name: "X-Budget", home: null, input: [], system: false }] });
    const offered = fake.handlers.get("x-de:state")?.() as { apps: { id: string }[] } | undefined;
    expect(offered?.apps.map((app) => app.id)).toEqual(["x-budget", "settings"]);
    fake.handlers.get("x-de:call")?.({}, "activate_notice", ["x-tasks/3"]);
    expect(fake.posted).not.toContainEqual({ app_event: { app_id: "x-tasks", event: { notification: 3, event: "clicked" } } });
    server.close();
  });

  it("opens Settings in a window of its own, keeps the settings it changes, and passes untrusting on", async () => {
    const folder = mkdtempSync(join(tmpdir(), "x-de-shell-"));
    const path = join(folder, "wm.sock");
    const server = createServer(() => undefined);
    server.listen(path);
    const settings_file = join(folder, "config", "shell.json");
    mkdirSync(join(folder, "config"));
    writeFileSync(settings_file, JSON.stringify({ desktop: { layout: "sidebar" } }));
    const controlled: string[] = [];
    const controls = {
      ...no_controls,
      read: () => Promise.resolve({ battery: { percent: 64, charging: false }, volume: null, brightness: null, network: { kind: "none" as const, name: null, wifi_enabled: null }, bluetooth: null }),
      set_volume: (percent: number) => Promise.resolve(void controlled.push(`volume ${percent}`)),
      power: (action: string) => (action === "shutdown" ? Promise.reject(new Error("not allowed")) : Promise.resolve(void controlled.push(`power ${action}`))),
    };
    const started: string[] = [];
    const entry = { id: "foot", name: "Foot", comment: null, exec: ["foot"], icon: "foot", categories: [], keywords: [], startup_wm_class: null, terminal: false, path: "/apps/foot.desktop" };
    const broken = { ...entry, id: "broken", name: "Broken" };
    await run_shell({
      apps: [],
      pages: "/pages",
      preload: "/preload.js",
      wm_socket: path,
      settings_file,
      controls,
      entries: () => [entry, broken],
      launch_entry: (chosen) => (chosen.id === "broken" ? Promise.reject(new Error("Broken could not start: broken is not installed.")) : Promise.resolve(void started.push(chosen.id))),
    });
    // Ending the session stops following the quick settings.
    const stop_news = () => fake.port_listeners.forEach((listener) => listener({ stop: true }));
    const call = (name: string, args: unknown[] = []) => fake.handlers.get("x-de:call")?.({}, name, args);
    const state = () => fake.handlers.get("x-de:state")?.() as { settings: ShellSettings; trusted: { id: string }[]; trust_offers: { id: number }[] };
    // The kept settings are the ones the shell starts on.
    expect(state().settings.desktop.layout).toBe("sidebar");
    const settings_windows = () => fake.FakeWindow.all.filter((window) => window.options.title === "Settings" && !window.destroyed);

    call("launch", ["settings"]);
    expect(settings_windows()).toHaveLength(1);
    const window = settings_windows()[0];
    expect(window?.options).toMatchObject({ width: 960, height: 680, webPreferences: { preload: "/preload.js" } });
    expect(window?.options.wpeNode).toBeUndefined();
    expect(window?.loaded).toEqual(["/pages/surface.html", { query: { surface: "settings" } }]);
    // Asked again before the window manager has seen it, the open window is brought forward, not opened twice.
    call("launch", ["settings"]);
    expect(settings_windows()).toHaveLength(1);
    expect(window?.focused).toBe(1);

    // A change from the Settings window is kept, and every window hears it.
    const before: ShellSettings = state().settings;
    call("set_settings", [{ ...before, phone: { navigation: "buttons" } }]);
    expect(JSON.parse(readFileSync(settings_file, "utf8")).phone.navigation).toBe("buttons");
    const heard = window?.sent.at(-1) as { settings: ShellSettings } | undefined;
    expect(heard?.settings.phone.navigation).toBe("buttons");

    // A wallpaper picture through the file dialog: the path chosen, none when cancelled, none without a dialog.
    expect(await call("pick_image")).toBe("/pictures/hills.png");
    fake.dialog.answer = { canceled: true, filePaths: [] };
    expect(await call("pick_image")).toBeNull();
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fake.dialog.answer = new Error("no portal");
    expect(await call("pick_image")).toBeNull();
    expect(errors.mock.calls[0]?.[0]).toContain("no file dialog");
    errors.mockRestore();

    // The installed apps join the shell's, once read, and start on their own.
    const listed = () => (fake.handlers.get("x-de:state")?.() as { apps: { id: string }[] } | undefined)?.apps ?? [];
    await until(() => listed().some((app) => app.id === "foot"));
    call("launch", ["foot"]);
    expect(started).toEqual(["foot"]);
    const start_errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    call("launch", ["broken"]);
    await until(() => start_errors.mock.calls.some((args) => String(args[0]).includes("Broken could not start")));
    start_errors.mockRestore();

    // The quick settings, through the controls given; logging out ends river through the window manager.
    call("set_status", [{ volume: 15 }]);
    await until(() => controlled.includes("volume 15"));
    call("power", ["restart"]);
    await until(() => controlled.includes("power restart"));
    const power_errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    call("power", ["shutdown"]);
    await until(() => power_errors.mock.calls.some((args) => String(args[0]).includes("could not shutdown")));
    call("power", ["log_out"]);
    const battery = (fake.handlers.get("x-de:state")?.() as { status: { battery: number } } | undefined)?.status.battery;
    expect(battery).toBe(64);

    call("untrust", ["x-notes"]);
    expect(fake.posted).toContainEqual({ untrust: "x-notes" });
    fake.port_listeners.forEach((listener) => listener({ trusted: [{ id: "x-budget", name: "X-Budget", target: "/apps/x-budget", installed: true }] }));
    expect(state().trusted.map((app) => app.id)).toEqual(["x-budget"]);
    fake.port_listeners.forEach((listener) => listener({ trust_offers: [{ id: 3, name: "X-Media", target: "/apps/x-media" }] }));
    expect(state().trust_offers.map((offer) => offer.id)).toEqual([3]);
    call("answer_trust", [3, true]);
    expect(fake.posted).toContainEqual({ trust_answer: { offer: 3, trust: true } });

    power_errors.mockRestore();
    stop_news();
    // Closed, it opens afresh.
    window?.close();
    call("launch", ["settings"]);
    expect(settings_windows()).toHaveLength(1);
    expect(settings_windows()[0]).not.toBe(window);
    server.close();
  });

  it("reads nothing and changes nothing with no controls, and says when the installed apps cannot be read", async () => {
    await expect(no_controls.read()).resolves.toMatchObject({ volume: null, bluetooth: null });
    await Promise.all([no_controls.set_volume(1), no_controls.set_muted(true), no_controls.set_brightness(1), no_controls.set_wifi(true), no_controls.set_bluetooth(true), no_controls.power("suspend")]);
    await expect(no_controls.can_power()).resolves.toEqual({ suspend: false, restart: false, shutdown: false });
    no_controls.watch(() => undefined)();
    expect(entry_app({ id: "foot", name: "Foot", comment: null, exec: ["foot"], icon: null, categories: [], keywords: [], startup_wm_class: "footclient", terminal: false, path: "/a" })).toMatchObject({ entry: true, icon: null, aliases: ["footclient"] });

    const path = join(mkdtempSync(join(tmpdir(), "x-de-shell-")), "wm.sock");
    const server = createServer(() => undefined);
    server.listen(path);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await run_shell({ apps: [], pages: "/pages", preload: "/preload.js", wm_socket: path, entries: () => { throw new Error("no applications folder"); } });
    await until(() => errors.mock.calls.some((args) => String(args[0]).includes("the installed apps could not be read: no applications folder")));
    errors.mockRestore();
    server.close();
  });

  it("finds the built pages beside the code", () => {
    const files = shell_files();
    expect(files.pages.endsWith(join("dist", "pages"))).toBe(true);
    expect(files.preload.endsWith(join("shell", "surface", "preload.js"))).toBe(true);
  });

  it("locks the session with a lock screen on every screen, and unlocks it only for the right password", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "x-de-shell-")), "wm.sock");
    const server = createServer(() => undefined);
    server.listen(path);
    await run_shell({ apps: [], pages: "/pages", preload: "/preload.js", wm_socket: path, check_password: (password) => Promise.resolve(password === "right") });
    const emit = (event: unknown) => fake.wpe_node.listeners.at(-1)?.(event);
    const call = (name: string, args: unknown[] = []) => fake.handlers.get("x-de:call")?.({}, name, args);
    const lock = () => fake.handlers.get("x-de:state")?.() as { lock: string };
    const lock_screens = () => fake.FakeWindow.all.filter((window) => window.options.title === "X-DE lock" && !window.destroyed);
    const screens_of = () => lock_screens().map((window) => (window.options.wpeNode as { shell: { screen: number } }).shell.screen);

    call("lock");
    await until(() => lock_screens().length === 2);
    expect(fake.wpe_node.requests.slice(-2)).toEqual([{ lock: true }, { state: true }]);
    expect(lock_screens()[0]?.options).toMatchObject({ width: 1600, height: 900, wpeNode: { shell: { role: "lock", screen: 1 } }, webPreferences: { preload: "/preload.js" } });
    expect(lock_screens()[0]?.loaded).toEqual(["/pages/surface.html", { query: { surface: "lock" } }]);
    expect(lock().lock).toBe("locking");
    emit({ lock: "locked" });
    expect(lock().lock).toBe("locked");
    // A lock screen follows each screen that comes or goes.
    emit({ screens: [2, 3] });
    expect(screens_of()).toEqual([2, 3]);
    lock_screens()[1]?.close();
    emit({ screens: [2, 3] });
    expect(screens_of()).toEqual([2, 3]);

    await expect(call("unlock", ["wrong"])).resolves.toBe(false);
    expect(fake.wpe_node.requests).not.toContainEqual({ unlock: true });
    await expect(call("unlock", ["right"])).resolves.toBe(true);
    expect(fake.wpe_node.requests.at(-1)).toEqual({ unlock: true });
    expect(lock_screens()).toEqual([]);
    expect(lock().lock).toBe("unlocked");

    // The compositor may refuse or end the lock; then the lock screens go.
    call("lock");
    await until(() => lock_screens().length === 2);
    emit({ lock: "finished" });
    expect(lock_screens()).toEqual([]);
    expect(lock().lock).toBe("unlocked");
    emit({ screens: [1] });
    expect(lock_screens()).toEqual([]);

    // With no shell module, the session stays unlocked; a module refusing to unlock keeps the lock screens.
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fake.wpe_node.fail = true;
    call("lock");
    await until(() => errors.mock.calls.length === 1);
    expect(lock().lock).toBe("unlocked");
    fake.wpe_node.fail = false;
    call("lock");
    await until(() => lock_screens().length === 2);
    emit({ lock: "locked" });
    fake.wpe_node.fail = true;
    await expect(call("unlock", ["right"])).resolves.toBe(false);
    expect(lock_screens()).toHaveLength(2);
    expect(String(errors.mock.calls.at(-1)?.[0])).toContain("could not be unlocked");
    fake.wpe_node.fail = false;
    emit({ lock: "unlocked" });
    expect(lock_screens()).toEqual([]);
    errors.mockRestore();
    server.close();
  });
});

describe("run_shell on Glass", () => {
  it("opens one window filling the display for Glass's shell, with no layer role and no window manager", async () => {
    const before = fake.FakeWindow.all.length;
    await run_shell({ apps: [], pages: "/pages", preload: "/preload.js", device: "glass", wm_socket: "/nowhere/wm.sock" });
    const opened = fake.FakeWindow.all.slice(before).filter((window) => !window.destroyed);
    expect(opened.map((window) => window.options.title)).toEqual(["X-DE glass"]);
    const glass = opened[0];
    expect(glass?.options).toMatchObject({ fullscreen: true, backgroundColor: "#000000", webPreferences: { preload: "/preload.js" } });
    expect(glass?.options).not.toHaveProperty("wpeNode");
    expect(glass?.loaded).toEqual(["/pages/surface.html", { query: { surface: "glass" } }]);
    const state = fake.handlers.get("x-de:state")?.() as { device: { class: string } };
    expect(state.device.class).toBe("glass");

    // Tapped, an app is the system process's to start and to give the display; let go, the shell asks for it back.
    const call = (name: string, args: unknown[]) => fake.handlers.get("x-de:call")?.({}, name, args);
    const pinned = () => (fake.handlers.get("x-de:state")?.() as { pinned: string | null } | undefined)?.pinned;
    fake.posted.length = 0;
    call("launch", ["x-pad"]);
    call("pin", ["x-pad"]);
    expect(fake.posted).toEqual([{ launch: "x-pad" }]);
    call("pin", [null]);
    expect(fake.posted).toEqual([{ launch: "x-pad" }, { home: true }]);
    // The app gave the display back itself.
    call("pin", ["x-pad"]);
    fake.port_listeners.at(-1)?.({ home: true });
    expect(pinned()).toBeNull();

    // With no window manager, what would go to it goes nowhere.
    fake.handlers.get("x-de:call")?.({}, "focus", ["1"]);
    // A change to the state reaches the window, and leaves it the only one, opened once.
    fake.handlers.get("x-de:call")?.({}, "open_panel", ["launcher"]);
    await until(() => (glass?.sent.length ?? 0) > 0);
    expect(fake.FakeWindow.all.slice(before).filter((window) => !window.destroyed)).toHaveLength(1);
    glass?.close();
    fake.handlers.get("x-de:call")?.({}, "open_panel", ["none"]);
    await until(() => fake.FakeWindow.all.slice(before).filter((window) => !window.destroyed).length === 1);
  });
});
