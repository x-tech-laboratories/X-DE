// The desktop shell's main code, run like any app in a worker of X-DE's system process: it keeps the shell's state from
// the window manager's socket, opens one WPE-Node window per layer surface the state calls for, hands each page the state
// after every change, and runs the pages' calls. Apps the shell starts are handed to the system process, which runs them.

import { fileURLToPath } from "node:url";
import { parentPort } from "node:worker_threads";

import { app, BrowserWindow, dialog, ipcMain, screen, wpeNode } from "wpe-node/electron";

import type { DriverEvent, DriverRequest } from "../driver/protocol.ts";
import { control_path } from "../wm/control.ts";
import type { AppInfo, TrustedAppInfo } from "../shell/bridge.ts";
import { check_password } from "./password.ts";
import { SettingsFile, settings_path } from "./settings_file.ts";
import { SessionState } from "./state.ts";
import { desktop_surfaces, tray_menu_rows, widget_reserve, type LayerSettings, type Surface, type SurfaceName } from "./surfaces.ts";
import { link_window_manager } from "./wm_link.ts";

export interface ShellOptions {
  apps: AppInfo[];
  /** The folder of the shell's built pages, holding surface.html. */
  pages: string;
  preload: string;
  wm_socket?: string;
  /** Checks the user's password for the lock screen; by default against the account's, through PAM's helper. */
  check_password?: (password: string) => Promise<boolean>;
  /** Where the shell's settings are kept; by default $XDG_CONFIG_HOME/x-de/shell.json. */
  settings_file?: string;
}

/** What the shell asks of the system process, over the worker's port to it: an app to start, or an event for an app's
 *  platform driver, such as a click on its notification. */
export type ShellRequest = { launch: string } | { app_event: { app_id: string; event: DriverEvent } } | { untrust: string };

/** What the system process tells the shell: a request from an app's platform driver, an app that ended, or the apps
 *  it offers now, after the user trusted one. */
export type ShellNews = { app_request: { app_id: string; request: DriverRequest; client?: string } } | { app_ended: string } | { apps: AppInfo[] } | { trusted: TrustedAppInfo[] };

const panels = new Set<SurfaceName>(["launcher", "sheet", "tray"]);
const shown_key = (surface: Surface) => JSON.stringify([surface.width, surface.height, surface.layer]);
/** A part's settings for X-DE's shell module, which makes its window a layer surface: plain JSON, with no field unset. */
export const layer_shell = (layer: LayerSettings) => JSON.parse(JSON.stringify({ role: "layer", namespace: "x-de-shell", ...layer })) as { [key: string]: string | number | string[] | number[] };


export async function run_shell(options: ShellOptions): Promise<void> {
  // The shell's windows come and go with the layout and the panels; the shell itself stays.
  app.on("window-all-closed", () => undefined);
  await app.whenReady();

  const display = screen.getPrimaryDisplay();
  const device = { class: "desktop" as const, width: display.size.width, height: display.size.height };
  const ask = (request: ShellRequest) => parentPort?.postMessage(request);
  const wm = link_window_manager(options.wm_socket ?? control_path(), {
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
  let settings_window: BrowserWindow | null = null;
  const settings_file = new SettingsFile(options.settings_file ?? settings_path(process.env));
  const state = new SessionState({
    device,
    apps: options.apps,
    settings: settings_file.read(),
    save: (settings) => settings_file.write(settings),
    untrust: (app_id) => ask({ untrust: app_id }),
    pick_image: () => pick_image(),
    send: (command) => wm.send(command),
    // Settings is the shell's own page, in an ordinary window; every other app is the system process's to run.
    launch: (app_id) => (app_id === "settings" ? open_settings() : ask({ launch: app_id })),
    lock: () => void lock(),
    unlock: (password) => unlock(password),
  });

  // The apps' notifications and tray items come from the system process, which runs the apps.
  parentPort?.on("message", (news: ShellNews) => {
    if ("app_ended" in news) return state.app_ended(news.app_ended);
    if ("apps" in news) return state.set_apps(news.apps);
    if ("trusted" in news) return state.set_trusted(news.trusted);
    const { app_id, request, client = app_id } = news.app_request;
    state.app_request(app_id, request, (event) => ask({ app_event: { app_id: client, event } }), client);
  });

  ipcMain.handle("x-de:state", () => state.state());
  ipcMain.handle("x-de:call", (_event, name: unknown, args: unknown) => state.call(String(name), Array.isArray(args) ? args : []));

  const open = new Map<SurfaceName, { window: BrowserWindow; key: string }>();
  const page = `${options.pages}/surface.html`;
  const wanted_surfaces = () => {
    const current = state.state();
    const tray = current.tray.find((item) => item.id === current.tray_open);
    return desktop_surfaces(current.settings, current.panel, device, current.widgets_peek, { popups: current.popups.length, tray_rows: tray ? tray_menu_rows(tray.menu) : 0 });
  };

  // X-DE's shell module gives each part its layer surface, with its whole state, as its window is made, so river keeps
  // the parts' space in the order they open: the top bar first, spanning the screen, then the parts beside and under it.
  const show = (surface: Surface) => {
    const window = new BrowserWindow({
      title: `X-DE ${surface.name}`,
      width: surface.width,
      height: surface.height,
      resizable: false,
      // The parts draw their own backgrounds, so the dock and the panels float with their rounded corners and shadows.
      transparent: true,
      webPreferences: { preload: options.preload },
      wpeNode: { shell: layer_shell(surface.layer) },
    });
    open.set(surface.name, { window, key: shown_key(surface) });
    window.on("closed", () => {
      if (open.get(surface.name)?.window === window) open.delete(surface.name);
    });
    // A panel closes when the pointer or keyboard goes elsewhere, as a menu does.
    if (panels.has(surface.name)) window.on("blur", () => state.call("open_panel", ["none"]));
    void window.loadFile(page, { query: { surface: surface.name } });
  };

  // The window manager keeps the widget sidebar's strip clear of windows, told whenever it changes.
  const reserved = { left: 0, right: 0 };
  const reserve = () => {
    const { edge, width } = widget_reserve(state.state().settings);
    for (const side of ["left", "right"] as const) {
      const wanted = side === edge ? width : 0;
      if (reserved[side] === wanted) continue;
      reserved[side] = wanted;
      wm.send(`reserve ${side} ${wanted}`);
    }
  };

  const arrange = () => {
    reserve();
    const wanted = wanted_surfaces();
    const names = new Set(wanted.map((surface) => surface.name));
    for (const [name, shown] of open) {
      if (names.has(name)) continue;
      open.delete(name);
      shown.window.close();
    }
    for (const surface of wanted) {
      const shown = open.get(surface.name);
      if (shown && shown.key === shown_key(surface)) continue;
      // A part keeps its layer, so a change to it is made in place, keeping its page.
      if (shown) {
        shown.window.setSize(surface.width, surface.height);
        shown.window.setWpeNodeShell(layer_shell(surface.layer));
        shown.key = shown_key(surface);
      } else show(surface);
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

  state.subscribe(() => {
    arrange();
    const current = state.state();
    for (const window of [...[...open.values()].map((shown) => shown.window), ...lock_screens.values(), ...(settings_window ? [settings_window] : [])]) if (!window.isDestroyed()) window.webContents.send("x-de:state", current);
  });
  arrange();
}

/** Where the shell's pages and preload are, built or run from source. */
export function shell_files(): Pick<ShellOptions, "pages" | "preload"> {
  return {
    pages: fileURLToPath(new URL("../../dist/pages", import.meta.url)),
    preload: fileURLToPath(new URL("../../shell/surface/preload.js", import.meta.url)),
  };
}
