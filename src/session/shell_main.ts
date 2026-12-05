// The desktop shell's main code, run like any app in a worker of X-DE's system process: it keeps the shell's state from
// the window manager's socket, opens one WPE-Node window per layer surface the state calls for, hands each page the state
// after every change, and runs the pages' calls. Apps the shell starts are handed to the system process, which runs them.

import { fileURLToPath } from "node:url";
import { parentPort } from "node:worker_threads";

import { app, BrowserWindow, ipcMain, screen } from "wpe-node/electron";

import type { DriverEvent, DriverRequest } from "../driver/protocol.ts";
import { control_path } from "../wm/control.ts";
import type { AppInfo } from "../shell/bridge.ts";
import { SessionState } from "./state.ts";
import { desktop_surfaces, tray_menu_rows, type LayerSettings, type Surface, type SurfaceName } from "./surfaces.ts";
import { link_window_manager } from "./wm_link.ts";

export interface ShellOptions {
  apps: AppInfo[];
  /** The folder of the shell's built pages, holding surface.html. */
  pages: string;
  preload: string;
  wm_socket?: string;
}

/** What the shell asks of the system process, over the worker's port to it: an app to start, or an event for an app's
 *  platform driver, such as a click on its notification. */
export type ShellRequest = { launch: string } | { app_event: { app_id: string; event: DriverEvent } };

/** What the system process tells the shell: a request from an app's platform driver, or an app that ended. */
export type ShellNews = { app_request: { app_id: string; request: DriverRequest; client?: string } } | { app_ended: string };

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
    error: (message) => console.error(`[x-de shell] window manager: ${message}`),
  });
  const state = new SessionState({ device, apps: options.apps, send: (command) => wm.send(command), launch: (app_id) => ask({ launch: app_id }) });

  // The apps' notifications and tray items come from the system process, which runs the apps.
  parentPort?.on("message", (news: ShellNews) => {
    if ("app_ended" in news) return state.app_ended(news.app_ended);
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

  const arrange = () => {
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

  state.subscribe(() => {
    arrange();
    const current = state.state();
    for (const { window } of open.values()) if (!window.isDestroyed()) window.webContents.send("x-de:state", current);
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
