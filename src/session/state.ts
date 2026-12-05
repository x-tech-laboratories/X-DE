// What the shell's pages draw from on X-DE, kept in the system process: the window manager's windows and workspaces,
// the apps X-DE can start, the shell's settings and the open panel. Every surface gets the same state after each change,
// and its calls come back here, by name, to become window manager commands or changes to the state.

import { readFileSync } from "node:fs";
import { hostname, userInfo } from "node:os";

import type { DriverEvent, DriverRequest, MenuItemSpec, TraySpec } from "../driver/protocol.ts";
import { popup_ms, type AppInfo, type TrustedAppInfo, type DeviceInfo, type LockState, type Notice, type Panel, type SearchResult, type Status, type SystemState, type TrayItem, type TrayMenuItem, type WindowInfo, type Workspace } from "../shell/bridge.ts";
import { default_settings, type ShellSettings } from "../shell/settings.ts";
import type { WmView } from "../wm/control.ts";

export interface SessionStateOptions {
  device: DeviceInfo;
  apps: AppInfo[];
  settings?: ShellSettings;
  /** Who is signed in, and on which computer; by default the user running X-DE. */
  user?: { name: string; host: string };
  /** Sends a command to the window manager, such as `focus 3`. */
  send: (command: string) => void;
  /** Starts an app the window manager found no window of. */
  launch: (app_id: string) => void;
  /** Asks the compositor to lock the session; the lock's progress comes back through `set_lock`. */
  lock?: () => void;
  /** Unlocks the session when the password is the user's; answers whether it was. */
  unlock?: (password: string) => Promise<boolean>;
  /** Keeps the shell's settings after each change, so they outlast the session. */
  save?: (settings: ShellSettings) => void;
  /** Stops trusting an app; the system process answers with the apps and trusted apps as they are now. */
  untrust?: (app_id: string) => void;
  /** Asks the user for a picture file through the system's file dialog; null when none was chosen. */
  pick_image?: () => Promise<string | null>;
}

/** The app id WPE-Node's window host gives the shell's windows, named by the shell's package in shell/surface. */
export const shell_app_id = "x-de-shell";

/** The apps the shell itself draws, in ordinary windows of its own. The only one of the shell's windows the window
 *  manager sees is Settings', so it lists them under the shell's app id and the state names them Settings. */
export const shell_apps: AppInfo[] = [{ id: "settings", name: "Settings", home: null, input: ["pointer", "keyboard"], system: true }];

/** The calls a page may make, as the bridge names them; `search` and `unlock` alone answer. */
export const session_calls = [
  "launch",
  "open_link",
  "focus",
  "minimize",
  "close",
  "move_to_workspace",
  "switch_workspace",
  "show_desktop",
  "lock",
  "unlock",
  "dismiss",
  "dismiss_all",
  "activate_notice",
  "tray_click",
  "open_tray",
  "tray_menu",
  "mark_read",
  "set_status",
  "set_settings",
  "search",
  "show_home",
  "pin",
  "open_panel",
  "back",
  "peek_widgets",
  "untrust",
  "pick_image",
] as const;
export type SessionCall = (typeof session_calls)[number];

const no_view: WmView = { device: "desktop", workspace: 1, workspaces: [1, 2], tiling: [], focused: null, stack: [], windows: [] };

const initial_status: Status = {
  battery: null,
  charging: false,
  network: { kind: "wired", name: "Wired" },
  bluetooth: false,
  volume: 50,
  brightness: 100,
  do_not_disturb: false,
  dark: false,
};

export class SessionState {
  #options: SessionStateOptions;
  #view: WmView = no_view;
  #settings: ShellSettings;
  #status: Status = initial_status;
  #notices: Notice[] = [];
  /** How to tell an app what became of each of its notifications that still shows, by notice id. */
  #notice_replies = new Map<string, { id: number; reply: (event: DriverEvent) => void }>();
  #popups: string[] = [];
  #trays = new Map<string, { item: TrayItem; id: number; reply: (event: DriverEvent) => void }>();
  #tray_open: string | null = null;
  #pinned: string | null = null;
  #panel: Panel = "none";
  #switcher_step = 0;
  #widgets_peek = false;
  #lock: LockState = "unlocked";
  #apps: AppInfo[];
  #trusted: TrustedAppInfo[] = [];
  #current: SystemState;
  #listeners = new Set<() => void>();

  constructor(options: SessionStateOptions) {
    this.#options = options;
    this.#settings = options.settings ?? default_settings();
    this.#apps = options.apps;
    this.#current = this.#build();
  }

  state(): SystemState {
    return this.#current;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The window manager's latest view, as its control socket sends it. */
  set_view(view: WmView): void {
    this.#view = view;
    this.#changed();
  }

  /** The apps the shell offers, when they change. */
  set_apps(apps: AppInfo[]): void {
    this.#apps = apps;
    this.#changed();
  }

  /** The apps the user trusts, when the list changes. */
  set_trusted(trusted: TrustedAppInfo[]): void {
    this.#trusted = trusted;
    this.#changed();
  }

  /** How far the session's lock has got, as the compositor tells it. Locking closes any open panel. */
  set_lock(lock: LockState): void {
    if (lock === this.#lock) return;
    this.#lock = lock;
    if (lock !== "unlocked") this.#open_panel("none");
    this.#changed();
  }

  /** A command the window manager meant for the shell: a panel or the widget sidebar from a key binding, or an app to
   *  start. */
  shell_command(command: string): void {
    const [name, argument] = command.split(" ");
    if (name === "launch" && argument) this.#options.launch(argument);
    else if (name === "lock") this.call("lock", []);
    else if (name === "widgets") {
      const widgets = this.#settings.desktop.widgets;
      this.#set_settings({ ...this.#settings, desktop: { ...this.#settings.desktop, widgets: { ...widgets, shown: !widgets.shown } } });
    }
    else if (name === "switcher") {
      // Alt+Tab opens the switcher on the window used before this one; each press while it is open goes one further.
      if (this.#panel === "switcher") {
        this.#switcher_step += 1;
        this.#changed();
      } else this.#open_panel("switcher");
    } else if (name === "launcher" || name === "overview" || name === "sheet") this.#open_panel(this.#panel === name ? "none" : name);
  }

  /** A request from an app's platform driver: a notification to show or close, or a tray item to make, change or
   *  remove. `client` keeps apart requests from different senders for one app, such as the app's window and its
   *  daemon on the session bus; it is the app's id unless given. */
  app_request(app_id: string, request: DriverRequest, reply: (event: DriverEvent) => void, client = app_id): void {
    if ("notification" in request) {
      if (request.notification === "show") {
        const { spec } = request;
        const id = `${client}/${spec.id}`;
        const notice: Notice = { id, app_id, title: spec.title, body: spec.body, at: Date.now(), read: false, ...(spec.actions.length > 0 ? { actions: spec.actions } : {}) };
        this.#notices = [notice, ...this.#notices.filter((shown) => shown.id !== id)];
        this.#notice_replies.set(id, { id: spec.id, reply });
        reply({ notification: spec.id, event: "shown" });
        if (!this.#settings.appearance.do_not_disturb) this.#pop(id);
      } else this.#close_notice(`${client}/${request.id}`);
    } else {
      const id = `${app_id}/${request.tray === "destroy" ? request.id : request.spec.id}`;
      if (request.tray === "destroy") {
        this.#trays.delete(id);
        if (this.#tray_open === id) this.#close_tray();
      } else this.#trays.set(id, { item: tray_item(id, app_id, request.spec), id: request.spec.id, reply });
    }
    this.#changed();
  }

  /** An app ended: its tray items go, and its notifications stay in the list with nobody left to hear them. */
  app_ended(app_id: string): void {
    for (const [id, tray] of this.#trays) if (tray.item.app_id === app_id) this.#trays.delete(id);
    for (const id of this.#notice_replies.keys()) if (id.startsWith(`${app_id}/`)) this.#notice_replies.delete(id);
    if (this.#tray_open && !this.#trays.has(this.#tray_open)) this.#close_tray();
    this.#changed();
  }

  /** Runs a page's call; throws on a name the bridge does not have. */
  call(name: string, args: unknown[]): unknown {
    if (!(session_calls as readonly string[]).includes(name)) throw new Error(`No such shell call: ${name}`);
    const [first, second] = args as [unknown, unknown];
    const text = (value: unknown) => String(value);
    switch (name as SessionCall) {
      case "launch":
      case "show_home": {
        // The shell's own apps are its to start: one already open comes forward, any other is opened.
        if (shell_apps.some((app) => app.id === text(first))) {
          const open = this.#current.windows.find((window) => window.app_id === text(first));
          if (open) this.#options.send(`focus ${open.id}`);
          else this.#options.launch(text(first));
          this.#open_panel("none");
          return undefined;
        }
        // The window manager brings the app's window forward, or answers `launch <app>` when it has none.
        this.#options.send(`show ${text(first)}`);
        this.#open_panel("none");
        return undefined;
      }
      case "open_link":
        return undefined;
      case "focus":
        this.#options.send(`focus ${text(first)}`);
        this.#open_panel("none");
        return undefined;
      case "minimize":
        this.#options.send(`minimize ${text(first)}`);
        return undefined;
      case "close":
        this.#options.send(`close ${text(first)}`);
        return undefined;
      case "move_to_workspace":
        this.#options.send(`send ${text(first)} ${text(second)}`);
        return undefined;
      case "switch_workspace":
        this.#options.send(`workspace ${text(first)}`);
        return undefined;
      case "show_desktop":
        for (const window of this.#view.windows) if (window.workspace === this.#view.workspace && !window.minimized) this.#options.send(`minimize ${window.id}`);
        return undefined;
      case "lock":
        if (this.#lock === "unlocked") this.#options.lock?.();
        return undefined;
      case "unlock":
        // Only a lock held is unlocked; the password goes no further than the check.
        if (this.#lock === "unlocked" || !this.#options.unlock) return Promise.resolve(this.#lock === "unlocked");
        return this.#options.unlock(text(first));
      case "back":
        // An app's Back waits on WPE-Node: the driver's call into a page.
        return undefined;
      case "dismiss":
        this.#close_notice(text(first));
        this.#changed();
        return undefined;
      case "dismiss_all":
        for (const notice of this.#notices) this.#close_notice(notice.id);
        this.#changed();
        return undefined;
      case "activate_notice": {
        const owner = this.#notice_replies.get(text(first));
        if (owner) owner.reply(typeof second === "number" ? { notification: owner.id, event: "action", index: second } : { notification: owner.id, event: "clicked" });
        this.#close_notice(text(first));
        this.#changed();
        return undefined;
      }
      case "tray_click": {
        const tray = this.#trays.get(text(first));
        tray?.reply({ tray: tray.id, event: "click" });
        return undefined;
      }
      case "open_tray": {
        const tray = this.#trays.get(text(first));
        if (!tray || this.#tray_open === tray.item.id) {
          this.#close_tray();
        } else {
          tray.reply({ tray: tray.id, event: "right_click" });
          this.#tray_open = tray.item.id;
          this.#panel = "tray";
          this.#switcher_step = 0;
        }
        this.#changed();
        return undefined;
      }
      case "tray_menu": {
        const tray = this.#trays.get(text(first));
        tray?.reply({ tray: tray.id, event: "menu_click", item_id: Number(second) });
        this.#close_tray();
        this.#changed();
        return undefined;
      }
      case "mark_read":
        this.#notices = this.#notices.map((notice) => ({ ...notice, read: true }));
        this.#changed();
        return undefined;
      case "set_status": {
        // The theme and do not disturb are settings, kept with the rest; the other quick settings are the system's.
        const { dark, do_not_disturb, ...rest } = first as Partial<Status>;
        this.#status = { ...this.#status, ...rest };
        if (dark !== undefined || do_not_disturb !== undefined) {
          const appearance = this.#settings.appearance;
          this.#set_settings({ ...this.#settings, appearance: { ...appearance, dark: dark ?? appearance.dark, do_not_disturb: do_not_disturb ?? appearance.do_not_disturb } });
        } else this.#changed();
        return undefined;
      }
      case "set_settings":
        this.#set_settings(first as ShellSettings);
        return undefined;
      case "pick_image":
        return this.#options.pick_image?.() ?? Promise.resolve(null);
      case "untrust":
        this.#options.untrust?.(text(first));
        return undefined;
      case "search":
        return this.search(text(first));
      case "pin":
        this.#pinned = first === null ? null : text(first);
        this.#changed();
        return undefined;
      case "open_panel":
        this.#open_panel(first as Panel);
        return undefined;
      case "peek_widgets":
        if (Boolean(first) !== this.#widgets_peek) {
          this.#widgets_peek = Boolean(first);
          this.#changed();
        }
        return undefined;
    }
  }

  /** App names and window titles holding the query, apps first. */
  search(query: string): SearchResult[] {
    const wanted = query.trim().toLowerCase();
    if (!wanted) return [];
    const apps: SearchResult[] = this.#current.apps
      .filter((app) => app.name.toLowerCase().includes(wanted))
      .map((app) => ({ kind: "app", id: app.id, app_id: app.id, title: app.name }));
    const windows: SearchResult[] = this.#current.windows
      .filter((window) => window.title.toLowerCase().includes(wanted))
      .map((window) => ({ kind: "window", id: window.id, app_id: window.app_id, title: window.title }));
    return [...apps, ...windows];
  }

  #set_settings(settings: ShellSettings): void {
    this.#settings = settings;
    this.#options.save?.(settings);
    this.#changed();
  }

  #open_panel(panel: Panel): void {
    // Nothing opens while the session is locked: only the lock screens show.
    if (panel === this.#panel || (panel !== "none" && this.#lock !== "unlocked")) return;
    if (panel !== "tray") this.#tray_open = null;
    this.#panel = panel;
    this.#switcher_step = panel === "switcher" ? 1 : 0;
    this.#changed();
  }

  /** Takes a notification away, telling its app, which hears nothing more of it. */
  #close_notice(id: string): void {
    this.#notices = this.#notices.filter((notice) => notice.id !== id);
    this.#popups = this.#popups.filter((popup) => popup !== id);
    const owner = this.#notice_replies.get(id);
    this.#notice_replies.delete(id);
    owner?.reply({ notification: owner.id, event: "closed" });
  }

  /** Shows a notification as a popup for a while. */
  #pop(id: string): void {
    this.#popups = [id, ...this.#popups.filter((popup) => popup !== id)];
    setTimeout(() => {
      if (!this.#popups.includes(id)) return;
      this.#popups = this.#popups.filter((popup) => popup !== id);
      this.#changed();
    }, popup_ms).unref();
  }

  #close_tray(): void {
    this.#tray_open = null;
    if (this.#panel === "tray") this.#panel = "none";
  }

  #changed(): void {
    this.#current = this.#build();
    for (const listener of this.#listeners) listener();
  }

  #build(): SystemState {
    const view = this.#view;
    const windows: WindowInfo[] = view.windows.map((window) => ({
      id: String(window.id),
      app_id: window.app_id === shell_app_id ? "settings" : window.app_id,
      title: window.title,
      focused: window.id === view.focused,
      minimized: window.minimized,
      workspace: String(window.workspace),
    }));
    const workspaces: Workspace[] = view.workspaces.map((number) => ({ id: String(number), name: String(number), active: number === view.workspace }));
    return {
      device: this.#options.device,
      apps: [...this.#apps, ...shell_apps.filter((shell_app) => !this.#apps.some((app) => app.id === shell_app.id))],
      windows,
      workspaces,
      notices: this.#notices,
      popups: this.#popups,
      tray: [...this.#trays.values()].map((tray) => tray.item),
      tray_open: this.#tray_open,
      status: { ...this.#status, dark: this.#settings.appearance.dark, do_not_disturb: this.#settings.appearance.do_not_disturb },
      settings: this.#settings,
      pinned: this.#pinned,
      panel: this.#panel,
      switcher_step: this.#switcher_step,
      widgets_peek: this.#widgets_peek,
      lock: this.#lock,
      user: this.#options.user ?? { name: userInfo().username, host: hostname() },
      trusted: this.#trusted,
      // The top of the stack is the window used last; one the stack does not hold yet comes after the rest.
      recent: [...(view.stack ?? [])].reverse().concat(view.windows.map((window) => window.id).filter((id) => !(view.stack ?? []).includes(id))).map(String),
    };
  }
}

/** A tray item as the shell draws it: the icon read into a data URL, since a page cannot open the app's file. */
function tray_item(id: string, app_id: string, spec: TraySpec): TrayItem {
  let icon: string | null = null;
  try {
    if (spec.icon) icon = `data:image/png;base64,${readFileSync(spec.icon).toString("base64")}`;
  } catch {
    icon = null;
  }
  return { id, app_id, icon, tooltip: spec.tooltip, title: spec.title, menu: spec.menu.map(menu_item) };
}

function menu_item(spec: MenuItemSpec): TrayMenuItem {
  return { id: spec.id, type: spec.type, label: spec.label, enabled: spec.enabled, checked: spec.checked, submenu: spec.submenu.map(menu_item) };
}
