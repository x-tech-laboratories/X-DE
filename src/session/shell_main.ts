// The desktop shell's main code, run like any app in a worker of X-DE's system process: it keeps the shell's state from
// the window manager's socket, opens one WPE-Node window per layer surface the state calls for, hands each page the state
// after every change, and runs the pages' calls. Apps the shell starts are handed to the system process, which runs them.

import { fileURLToPath } from "node:url";
import { parentPort } from "node:worker_threads";

import { app, BrowserWindow, dialog, ipcMain, screen, wpeNode } from "wpe-node/electron";

import type { DriverEvent, DriverRequest } from "../driver/protocol.ts";
import { control_path } from "../wm/control.ts";
import type { AppInfo, DeviceClass, Panel, TrustedAppInfo, TrustOffer, WidgetSlot } from "../shell/bridge.ts";
import type { AppWidget } from "../shell/settings.ts";
import type { WantedWidgets } from "./app_widgets.ts";
import { check_password } from "./password.ts";
import { linux_desktop_controls, type DesktopControls } from "@x-tech-laboratories/x-app/agent/desktop_controls";
import { desktop_entries, icon_file, launch_entry, type DesktopEntry } from "@x-tech-laboratories/x-app/agent/desktop_entries";

import { SettingsFile, settings_path } from "./settings_file.ts";
import { follow_system_status } from "./system_status.ts";
import { SessionState } from "./state.ts";
import { app_widget_windows, desktop_surfaces, phone_surfaces, tray_menu_rows, widget_reserve, type LayerSettings, type Surface, type SurfaceName } from "./surfaces.ts";
import { link_window_manager } from "./wm_link.ts";

export interface ShellOptions {
  apps: AppInfo[];
  /** The kind of device, which picks the layout; by default a desktop. Glass runs with no compositor: its shell is the
   *  one window WPE's DRM display allows, and there is no window manager to follow. */
  device?: DeviceClass;
  /** The folder of the shell's built pages, holding surface.html. */
  pages: string;
  preload: string;
  wm_socket?: string;
  /** Checks the user's password for the lock screen; by default against the account's, through PAM's helper. */
  check_password?: (password: string) => Promise<boolean>;
  /** Where the shell's settings are kept; by default $XDG_CONFIG_HOME/x-de/shell.json. */
  settings_file?: string;
  /** The computer's quick settings; by default X-App's Linux desktop controls. */
  controls?: DesktopControls;
  /** The computer's installed apps; by default read from their desktop entries. */
  entries?: () => DesktopEntry[];
  /** Starts an installed app; by default X-App's launch_entry. */
  launch_entry?: (entry: DesktopEntry) => Promise<void>;
}

/** What the shell asks of the system process, over the worker's port to it: an app to start, an event for an app's
 *  platform driver, such as a click on its notification, or, on Glass, the display back from an app. */
export type ShellRequest = { launch: string } | { home: true } | { app_event: { app_id: string; event: DriverEvent } } | { untrust: string } | { app_widgets: WantedWidgets } | { trust_answer: { offer: number; trust: boolean } };

/** What the system process tells the shell: a request from an app's platform driver, an app that ended, the apps it
 *  offers now, after the user trusted one, or, on Glass, that the shell has the display back. */
export type ShellNews = { app_request: { app_id: string; request: DriverRequest; client?: string } } | { app_ended: string } | { apps: AppInfo[] } | { trusted: TrustedAppInfo[] } | { trust_offers: TrustOffer[] } | { app_widgets: AppWidget[] } | { home: true } | { stop: true };

const panels = new Set<SurfaceName>(["launcher", "sheet", "tray"]);
/** Parts that come and go often: once made, each is hidden rather than closed, keeping its page loaded, so it shows at
 *  once the next time. A new page is slow to start, on a phone a second or more. */
const kept = new Set<SurfaceName>(["launcher", "sheet", "tray", "switcher", "overview"]);
/** The panels made hidden at the start, so even their first opening is quick. */
const ready_panels: Record<DeviceClass, SurfaceName[]> = { phone: ["sheet", "switcher"], desktop: ["launcher", "sheet"], glass: [] };
const shown_key = (surface: Surface) => JSON.stringify([surface.width, surface.height, surface.layer]);
/** A part's settings for X-DE's shell module, which makes its window a layer surface: plain JSON, with no field unset. */
export const layer_shell = (layer: LayerSettings) => JSON.parse(JSON.stringify({ role: "layer", namespace: "x-de-shell", ...layer })) as { [key: string]: string | number | string[] | number[] };


export async function run_shell(options: ShellOptions): Promise<void> {
  // The shell's windows come and go with the layout and the panels; the shell itself stays.
  app.on("window-all-closed", () => undefined);
  await app.whenReady();

  const display = screen.getPrimaryDisplay();
  const device = { class: options.device ?? "desktop", width: display.size.width, height: display.size.height };
  const glass = device.class === "glass";
  const ask = (request: ShellRequest) => parentPort?.postMessage(request);
  const wm: Pick<ReturnType<typeof link_window_manager>, "send"> = glass ? { send: () => undefined } : link_window_manager(options.wm_socket ?? control_path(), {
    view: (view) => state.set_view(view),
    shell: (command) => state.shell_command(command),
    // A window manager just reached knows no reservations yet.
    connected: () => {
      reserved.left = 0;
      reserved.right = 0;
      reserve();
    },
    error: (message) => console.error(`[x-de shell] window manager: ${message}`),
  });
  const lock_screens = new Map<number, BrowserWindow>();
  let entries: DesktopEntry[] = [];
  let settings_window: BrowserWindow | null = null;
  const settings_file = new SettingsFile(options.settings_file ?? settings_path(process.env));
  const state = new SessionState({
    device,
    apps: options.apps,
    settings: settings_file.read(),
    save: (settings) => settings_file.write(settings),
    untrust: (app_id) => ask({ untrust: app_id }),
    answer_trust: (offer, trust) => ask({ trust_answer: { offer, trust } }),
    place_widgets: (slots) => {
      widget_slots = slots;
      want_widgets();
    },
    pick_image: () => pick_image(),
    system: {
      change: (change) => system_status.change(change),
      power: (action) => {
        // Logging out ends river, and the session with it.
        if (action === "log_out") wm.send("exit");
        else void system_status.power(action).catch((error: unknown) => console.error(`[x-de shell] could not ${action}: ${error instanceof Error ? error.message : String(error)}`));
      },
    },
    send: (command) => wm.send(command),
    // Settings is the shell's own page, in an ordinary window; an installed app starts on its own; the apps X-DE runs
    // are the system process's.
    launch: (app_id) => {
      if (app_id === "settings") return open_settings();
      const entry = entries.find((candidate) => candidate.id === app_id);
      if (!entry) return ask({ launch: app_id });
      void (options.launch_entry ?? launch_entry)(entry).catch((error: unknown) => console.error(`[x-de shell] ${error instanceof Error ? error.message : String(error)}`));
    },
    lock: () => void lock(),
    unlock: (password) => unlock(password),
    unpinned: () => {
      if (glass) ask({ home: true });
    },
  });

  // X_DE_QUICK_SETTINGS=off leaves the computer's settings alone, as the tests do.
  const controls = options.controls ?? (process.env.X_DE_QUICK_SETTINGS === "off" ? no_controls : linux_desktop_controls());
  const system_status = follow_system_status(controls, (status) => state.set_system_status(status));

  // The apps' notifications, tray items and counts come from the system process, which runs the apps.
  parentPort?.on("message", (news: ShellNews) => {
    if ("stop" in news) return system_status.stop();
    if ("home" in news) return state.unpin();
    if ("app_ended" in news) return state.app_ended(news.app_ended);
    if ("apps" in news) return state.set_apps(news.apps);
    if ("trusted" in news) return state.set_trusted(news.trusted);
    if ("app_widgets" in news) return state.set_app_widgets(news.app_widgets);
    if ("trust_offers" in news) return state.set_trust_offers(news.trust_offers);
    const { app_id, request, client = app_id } = news.app_request;
    state.app_request(app_id, request, (event) => ask({ app_event: { app_id: client, event } }), client);
  });

  ipcMain.handle("x-de:state", () => state.state());
  ipcMain.handle("x-de:call", (_event, name: unknown, args: unknown) => state.call(String(name), Array.isArray(args) ? args : []));

  const open = new Map<SurfaceName, { window: BrowserWindow; key: string; hidden: boolean }>();
  const page = `${options.pages}/surface.html`;
  const wanted_surfaces = () => {
    const current = state.state();
    const tray = current.tray.find((item) => item.id === current.tray_open);
    if (device.class === "phone") return phone_surfaces(current.settings, current.panel, device, current.popups.length);
    return desktop_surfaces(current.settings, current.panel, device, current.widgets_peek, { popups: current.popups.length, tray_rows: tray ? tray_menu_rows(tray.menu) : 0 });
  };

  // X-DE's shell module gives each part its layer surface, with its whole state, as its window is made, so river keeps
  // the parts' space in the order they open: the top bar first, spanning the screen, then the parts beside and under it.
  const show = (surface: Surface, hidden = false) => {
    const window = new BrowserWindow({
      title: `X-DE ${surface.name}`,
      width: surface.width,
      height: surface.height,
      show: !hidden,
      resizable: false,
      // The parts draw their own backgrounds, so the dock and the panels float with their rounded corners and shadows.
      transparent: true,
      webPreferences: { preload: options.preload },
      wpeNode: { shell: layer_shell(surface.layer) },
    });
    open.set(surface.name, { window, key: shown_key(surface), hidden });
    window.on("closed", () => {
      if (open.get(surface.name)?.window === window) open.delete(surface.name);
    });
    // A panel closes when the pointer or keyboard goes elsewhere, as a menu does; a panel being hidden is already closed.
    if (panels.has(surface.name)) window.on("blur", () => open.get(surface.name)?.hidden || state.call("open_panel", ["none"]));
    void window.loadFile(page, { query: { surface: surface.name } });
  };

  // The window manager keeps the widget sidebar's strip clear of windows, told whenever it changes.
  const reserved = { left: 0, right: 0 };
  const reserve = () => {
    // A phone has no widget sidebar; its bars keep their space as layer surfaces.
    const { edge, width } = device.class === "phone" ? { edge: "left", width: 0 } : widget_reserve(state.state().settings);
    for (const side of ["left", "right"] as const) {
      const wanted = side === edge ? width : 0;
      if (reserved[side] === wanted) continue;
      reserved[side] = wanted;
      wm.send(`reserve ${side} ${wanted}`);
    }
  };

  // The apps' widgets, each app's own window laid over the room the sidebar's page leaves; the system process hands the
  // apps what changed.
  let widget_slots: WidgetSlot[] = [];
  let widgets_told = "{}";
  const want_widgets = () => {
    if (device.class !== "desktop") return;
    const wanted = app_widget_windows(state.state().settings, widget_slots);
    const text = JSON.stringify(wanted);
    if (text === widgets_told) return;
    widgets_told = text;
    ask({ app_widgets: wanted });
  };

  // Glass's shell is one window filling the display, with no layer role: WPE's DRM display has no compositor. The system
  // process hides it while an app has the display.
  const glass_window = () => {
    if (open.has("glass")) return;
    const window = new BrowserWindow({ title: "X-DE glass", width: device.width, height: device.height, fullscreen: true, backgroundColor: "#000000", webPreferences: { preload: options.preload } });
    open.set("glass", { window, key: "", hidden: false });
    window.on("closed", () => {
      if (open.get("glass")?.window === window) open.delete("glass");
    });
    void window.loadFile(page, { query: { surface: "glass" } });
  };

  const arrange = () => {
    if (glass) return glass_window();
    reserve();
    const wanted = wanted_surfaces();
    const names = new Set(wanted.map((surface) => surface.name));
    for (const [name, shown] of open) {
      if (names.has(name)) continue;
      if (kept.has(name)) {
        if (!shown.hidden) {
          shown.hidden = true;
          shown.window.hide();
        }
        continue;
      }
      open.delete(name);
      shown.window.close();
      // The next sidebar's page says where its slots are once it is up, so the apps' windows open over it, not under.
      if (name === "widgets") widget_slots = [];
    }
    for (const surface of wanted) {
      const shown = open.get(surface.name);
      if (!shown) {
        show(surface);
        continue;
      }
      // A part keeps its layer, so a change to it is made in place, keeping its page.
      if (shown.key !== shown_key(surface)) {
        shown.window.setSize(surface.width, surface.height);
        shown.window.setWpeNodeShell(layer_shell(surface.layer));
        shown.key = shown_key(surface);
      }
      if (shown.hidden) {
        shown.hidden = false;
        shown.window.show();
      }
    }
  };

  // The panels opened most are made at the start, hidden, as their opening would make them.
  const ready = () => {
    const current = state.state();
    for (const panel of ready_panels[device.class]) {
      if (open.has(panel)) continue;
      const surfaces = device.class === "phone" ? phone_surfaces(current.settings, panel as Panel, device) : desktop_surfaces(current.settings, panel as Panel, device, false, { popups: 0, tray_rows: 0 });
      const surface = surfaces.find((candidate) => candidate.name === panel);
      if (surface) show(surface, true);
    }
  };

  // A picture for the wallpaper, through WPE-Node's file dialog, which asks the desktop portal.
  const pick_image = async (): Promise<string | null> => {
    try {
      const answer = await dialog.showOpenDialog({ title: "Wallpaper picture", properties: ["openFile"], filters: [{ name: "Pictures", extensions: ["png", "jpg", "jpeg", "webp", "svg", "gif"] }] });
      return answer.canceled ? null : (answer.filePaths[0] ?? null);
    } catch (error) {
      console.error(`[x-de shell] no file dialog: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  };

  // Settings is an ordinary window the window manager places like an app's, drawing the same state as the parts.
  const open_settings = () => {
    if (settings_window && !settings_window.isDestroyed()) return settings_window.focus();
    const window = new BrowserWindow({ title: "Settings", width: 960, height: 680, webPreferences: { preload: options.preload } });
    settings_window = window;
    window.on("closed", () => {
      if (settings_window === window) settings_window = null;
    });
    void window.loadFile(page, { query: { surface: "settings" } });
  };

  // The session lock, through X-DE's shell module: the compositor hides everything but a lock screen on each screen
  // until the shell unlocks it, which it does only for the user's password.
  const show_lock_screens = (screens: number[]) => {
    for (const [id, window] of lock_screens) {
      if (screens.includes(id)) continue;
      lock_screens.delete(id);
      window.close();
    }
    for (const id of screens) {
      if (lock_screens.has(id)) continue;
      const window = new BrowserWindow({
        title: "X-DE lock",
        width: display.size.width,
        height: display.size.height,
        resizable: false,
        webPreferences: { preload: options.preload },
        wpeNode: { shell: { role: "lock", screen: id } },
      });
      lock_screens.set(id, window);
      window.on("closed", () => {
        if (lock_screens.get(id) === window) lock_screens.delete(id);
      });
      void window.loadFile(page, { query: { surface: "lock" } });
    }
  };
  const lock = async () => {
    state.set_lock("locking");
    try {
      await wpeNode.shellRequest({ lock: true });
      const answer = (await wpeNode.shellRequest({ state: true })) as { screens?: number[] };
      show_lock_screens(answer.screens ?? []);
    } catch (error) {
      console.error(`[x-de shell] the session could not be locked: ${error instanceof Error ? error.message : String(error)}`);
      state.set_lock("unlocked");
    }
  };
  const unlock = async (password: string) => {
    if (!(await (options.check_password ?? check_password)(password))) return false;
    try {
      await wpeNode.shellRequest({ unlock: true });
    } catch (error) {
      console.error(`[x-de shell] the session could not be unlocked: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
    show_lock_screens([]);
    state.set_lock("unlocked");
    return true;
  };
  wpeNode.on("shell-event", (event: { lock?: string; screens?: number[] }) => {
    if (event.lock === "locked") state.set_lock("locked");
    else if (event.lock === "finished" || event.lock === "unlocked") {
      // The compositor refused the lock or ended it: the lock screens have nothing left to cover.
      show_lock_screens([]);
      state.set_lock("unlocked");
    } else if (event.screens && state.state().lock !== "unlocked") show_lock_screens(event.screens);
  });

  // The installed apps are read once the parts are up, since reading them and their icons takes a second or two, and
  // again every ten minutes for apps installed since.
  const read_entries = () => {
    try {
      entries = (options.entries ?? (() => desktop_entries()))();
      state.set_entries(entries.map(entry_app));
    } catch (error) {
      console.error(`[x-de shell] the installed apps could not be read: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  setTimeout(read_entries, 0).unref();
  setInterval(read_entries, 10 * 60_000).unref();

  state.subscribe(() => {
    arrange();
    want_widgets();
    const current = state.state();
    for (const window of [...[...open.values()].map((shown) => shown.window), ...lock_screens.values(), ...(settings_window ? [settings_window] : [])]) if (!window.isDestroyed()) window.webContents.send("x-de:state", current);
  });
  arrange();
  if (!glass) ready();
}

/** An installed app as the shell lists it, with its icon file found in the icon themes. */
export function entry_app(entry: DesktopEntry): AppInfo {
  return {
    id: entry.id,
    name: entry.name,
    home: null,
    input: ["pointer", "keyboard"],
    system: false,
    entry: true,
    icon: entry.icon ? icon_file(entry.icon) : null,
    aliases: entry.startup_wm_class ? [entry.startup_wm_class] : [],
  };
}

/** Controls that read nothing and change nothing. */
export const no_controls: DesktopControls = {
  read: () => Promise.resolve({ battery: null, volume: null, brightness: null, network: { kind: "none", name: null, wifi_enabled: null }, bluetooth: null }),
  set_volume: () => Promise.resolve(),
  set_muted: () => Promise.resolve(),
  set_brightness: () => Promise.resolve(),
  set_wifi: () => Promise.resolve(),
  set_bluetooth: () => Promise.resolve(),
  power: () => Promise.resolve(),
  can_power: () => Promise.resolve({ suspend: false, restart: false, shutdown: false }),
  watch: () => () => undefined,
};

/** Where the shell's pages and preload are, built or run from source. */
export function shell_files(): Pick<ShellOptions, "pages" | "preload"> {
  return {
    pages: fileURLToPath(new URL("../../dist/pages", import.meta.url)),
    preload: fileURLToPath(new URL("../../shell/surface/preload.js", import.meta.url)),
  };
}
