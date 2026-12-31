// What the shell's pages draw from on X-DE, kept in the system process: the window manager's windows and workspaces,
// the apps X-DE can start, the shell's settings and the open panel. Every surface gets the same state after each change,
// and its calls come back here, by name, to become window manager commands or changes to the state.

import { readFileSync } from "node:fs";
import { hostname, userInfo } from "node:os";

import type { DriverEvent, DriverRequest, MenuItemSpec, TraySpec } from "../driver/protocol.ts";
import { popup_ms, type PowerAction, type StatusChange, type AppInfo, type TrustedAppInfo, type TrustOffer, type DeviceInfo, type LockState, type Notice, type Panel, type SearchResult, type Status, type SystemState, type TrayItem, type TrayMenuItem, type WidgetSlot, type WindowInfo, type Workspace } from "../shell/bridge.ts";
import { default_settings, type AppWidget, type ShellSettings } from "../shell/settings.ts";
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
  /** The user let the pinned app go. */
  unpinned?: () => void;
  /** Keeps the shell's settings after each change, so they outlast the session. */
  save?: (settings: ShellSettings) => void;
  /** The widget sidebar's page left room for these apps' widgets; no part draws them, so the state does not change. */
  place_widgets?: (slots: WidgetSlot[]) => void;
  /** Stops trusting an app; the system process answers with the apps and trusted apps as they are now. */
  untrust?: (app_id: string) => void;
  /** Answers an app waiting to be trusted. */
  answer_trust?: (offer: number, trust: boolean) => void;
  /** Changes the computer's quick settings, and runs the Power menu's choices. */
  system?: { change(change: Omit<StatusChange, "dark" | "do_not_disturb">): void; power(action: PowerAction | "log_out"): void };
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
  "place_widgets",
  "untrust",
  "answer_trust",
  "pick_image",
  "power",
] as const;
export type SessionCall = (typeof session_calls)[number];

const no_view: WmView = { device: "desktop", workspace: 1, workspaces: [1, 2], tiling: [], focused: null, stack: [], windows: [] };

/** What the shell shows until the system's quick settings are read: nothing it cannot back. */
const initial_status: Status = {
  battery: null,
  charging: false,
  network: { kind: "none", name: "", wifi: null },
  bluetooth: null,
  volume: null,
  muted: false,
  brightness: null,
  do_not_disturb: false,
  dark: false,
  power: { suspend: false, restart: false, shutdown: false },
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
  /** The counts on apps' icons by who sent them, the latest last; `name` is an app's id or its desktop file's name. */
  #counts = new Map<string, { name: string; count: number }>();
  #tray_open: string | null = null;
  #pinned: string | null = null;
  #panel: Panel = "none";
  #switcher_step = 0;
  #widgets_peek = false;
  #lock: LockState = "unlocked";
  #apps: AppInfo[];
  /** The computer's installed apps, from their desktop entries. */
  #entries: AppInfo[] = [];
  #trusted: TrustedAppInfo[] = [];
  #trust_offers: TrustOffer[] = [];
  #app_widgets: AppWidget[] = [];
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

  /** The computer's installed apps, as their desktop entries are read. */
  set_entries(entries: AppInfo[]): void {
    this.#entries = entries;
    this.#changed();
  }

  /** The apps the shell offers, when they change. */
  set_apps(apps: AppInfo[]): void {
    this.#apps = apps;
    this.#changed();
  }

  /** The computer's quick settings as last read. */
  set_system_status(status: Omit<Status, "dark" | "do_not_disturb">): void {
    this.#status = { ...this.#status, ...status };
    this.#changed();
  }

  /** The apps the user trusts, when the list changes. */
  set_trusted(trusted: TrustedAppInfo[]): void {
    this.#trusted = trusted;
    this.#changed();
  }

  /** The apps waiting to be trusted or not, when the list changes. */
  set_trust_offers(offers: TrustOffer[]): void {
    this.#trust_offers = offers;
    this.#changed();
  }

  /** The apps' widgets the sidebar can add, when they change. */
  set_app_widgets(widgets: AppWidget[]): void {
    this.#app_widgets = widgets;
    this.#changed();
  }

  /** How far the session's lock has got, as the compositor tells it. Locking closes any open panel. */
  set_lock(lock: LockState): void {
    if (lock === this.#lock) return;
    this.#lock = lock;
    if (lock !== "unlocked") this.#open_panel("none");
    this.#changed();
  }

  /** No app is pinned any more, as when Glass's shell has the display back from one. */
  unpin(): void {
    if (this.#pinned === null) return;
    this.#pinned = null;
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

  /** A request from an app's platform driver: a notification to show or close, a tray item to make, change or
   *  remove, or the count on its icon. `client` keeps apart requests from different senders for one app, such as the
   *  app's window and its daemon on the session bus; it is the app's id unless given. */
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
    } else if ("badge" in request) {
      if (request.count === (this.#counts.get(client)?.count ?? 0)) return;
      this.#counts.delete(client);
      if (request.count > 0) this.#counts.set(client, { name: app_id, count: request.count });
    } else {
      const id = `${app_id}/${request.tray === "destroy" ? request.id : request.spec.id}`;
      if (request.tray === "destroy") {
        this.#trays.delete(id);
        if (this.#tray_open === id) this.#close_tray();
      } else this.#trays.set(id, { item: tray_item(id, app_id, request.spec), id: request.spec.id, reply });
    }
    this.#changed();
  }

  /** An app ended: its tray items and its count go, and its notifications stay in the list with nobody left to hear
   *  them. */
  app_ended(app_id: string): void {
    this.#counts.delete(app_id);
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
        // Glass has no window manager: its shell draws the slides itself, and the system process gives an app the display.
        if (this.#options.device.class === "glass") {
          if (name === "launch") this.#options.launch(text(first));
          return undefined;
        }
        // The shell's own apps and the computer's are the shell's to start: one already open comes forward, any other is
        // opened. Their windows may carry another app id, so the state's windows, already named, are searched.
        if (shell_apps.some((app) => app.id === text(first)) || this.#current.apps.some((app) => app.id === text(first) && app.entry)) {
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
        const { dark, do_not_disturb, wifi, ...rest } = first as StatusChange;
        // Shown at once, so a slider follows the pointer, and read back from the system once it has done it.
        this.#status = { ...this.#status, ...rest, network: wifi === undefined ? this.#status.network : { ...this.#status.network, wifi } };
        if (wifi !== undefined || Object.keys(rest).length > 0) this.#options.system?.change({ ...rest, ...(wifi === undefined ? {} : { wifi }) });
        if (dark !== undefined || do_not_disturb !== undefined) {
          const appearance = this.#settings.appearance;
          this.#set_settings({ ...this.#settings, appearance: { ...appearance, dark: dark ?? appearance.dark, do_not_disturb: do_not_disturb ?? appearance.do_not_disturb } });
        } else this.#changed();
        return undefined;
      }
      case "set_settings":
        this.#set_settings(first as ShellSettings);
        return undefined;
      case "power":
        this.#options.system?.power(first as PowerAction | "log_out");
        return undefined;
      case "pick_image":
        return this.#options.pick_image?.() ?? Promise.resolve(null);
      case "untrust":
        this.#options.untrust?.(text(first));
        return undefined;
      case "answer_trust":
        this.#options.answer_trust?.(Number(first), second === true);
        return undefined;
      case "search":
        return this.search(text(first));
      case "pin":
        this.#pinned = first === null ? null : text(first);
        this.#changed();
        if (first === null) this.#options.unpinned?.();
        return undefined;
      case "open_panel":
        this.#open_panel(first as Panel);
        return undefined;
      case "place_widgets":
        this.#options.place_widgets?.(first as WidgetSlot[]);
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

  /** The apps X-DE runs, then the shell's own, then the computer's others; an installed app that is one X-DE runs lends
   *  it its icon and is listed once, and `merged` gives the listed app each of its names belongs to. */
  #all_apps(): { apps: AppInfo[]; merged: Map<string, string> } {
    const matches = (entry: AppInfo, app: AppInfo) => [entry.id, ...(entry.aliases ?? [])].some((name) => name.toLowerCase() === app.id.toLowerCase() || name.toLowerCase().split(".").at(-1) === app.id.toLowerCase());
    const own = this.#apps.map((app) => {
      if (app.icon) return app;
      const entry = this.#entries.find((candidate) => matches(candidate, app));
      return entry?.icon ? { ...app, icon: entry.icon } : app;
    });
    const shell = shell_apps.filter((shell_app) => !this.#apps.some((app) => app.id === shell_app.id));
    const others: AppInfo[] = [];
    const merged = new Map<string, string>();
    for (const entry of this.#entries) {
      const into = own.find((app) => matches(entry, app)) ?? shell.find((app) => app.id === entry.id);
      if (!into) others.push(entry);
      else for (const name of [entry.id, ...(entry.aliases ?? [])]) merged.set(name.toLowerCase(), into.id);
    }
    return { apps: [...own, ...shell, ...others], merged };
  }

  #changed(): void {
    this.#current = this.#build();
    for (const listener of this.#listeners) listener();
  }

  #build(): SystemState {
    const view = this.#view;
    const { apps, merged } = this.#all_apps();
    // A window goes by the app it belongs to: Settings' by the shell's id, an installed app's by its entry's id or one
    // of its aliases, the rest by their own.
    const owner = new Map<string, string>();
    for (const app of apps) for (const name of [app.id, ...(app.aliases ?? [])]) if (!owner.has(name.toLowerCase())) owner.set(name.toLowerCase(), app.id);
    // Then by the last part of an installed app's reverse-domain id, as foot's window says "foot" for org.codeberg.dnkl.foot.
    for (const app of apps) {
      const last = app.entry ? app.id.toLowerCase().split(".").at(-1) : undefined;
      if (last && !owner.has(last)) owner.set(last, app.id);
    }
    const app_of = (name: string) => owner.get(name.toLowerCase()) ?? name;
    const windows: WindowInfo[] = view.windows.map((window) => ({
      id: String(window.id),
      app_id: window.app_id === shell_app_id ? "settings" : app_of(window.app_id),
      title: window.title,
      focused: window.id === view.focused,
      minimized: window.minimized,
      workspace: String(window.workspace),
    }));
    // A count goes to its name's app, else to the app that name was merged into; an app two programs count shows the last.
    const known = new Set([...apps.map((app) => app.id), ...windows.map((window) => window.app_id)]);
    const counted_app = (name: string) => (known.has(app_of(name)) ? app_of(name) : (merged.get(name.toLowerCase()) ?? app_of(name)));
    const counts = new Map([...this.#counts.values()].map(({ name, count }) => [counted_app(name), count] as const).filter(([app_id]) => known.has(app_id)));
    const workspaces: Workspace[] = view.workspaces.map((number) => ({ id: String(number), name: String(number), active: number === view.workspace }));
    return {
      device: this.#options.device,
      apps,
      windows,
      counts: [...counts].map(([app_id, count]) => ({ app_id, count })),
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
      trust_offers: this.#trust_offers,
      app_widgets: this.#app_widgets,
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
