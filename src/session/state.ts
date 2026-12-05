// What the shell's pages draw from on X-DE, kept in the system process: the window manager's windows and workspaces,
// the apps X-DE can start, the shell's settings and the open panel. Every surface gets the same state after each change,
// and its calls come back here, by name, to become window manager commands or changes to the state.

import type { AppInfo, DeviceInfo, Notice, Panel, SearchResult, Status, SystemState, WindowInfo, Workspace } from "../shell/bridge.ts";
import { default_settings, type ShellSettings } from "../shell/settings.ts";
import type { WmView } from "../wm/control.ts";

export interface SessionStateOptions {
  device: DeviceInfo;
  apps: AppInfo[];
  settings?: ShellSettings;
  /** Sends a command to the window manager, such as `focus 3`. */
  send: (command: string) => void;
  /** Starts an app the window manager found no window of. */
  launch: (app_id: string) => void;
}

/** The calls a page may make, as the bridge names them; `search` alone answers. */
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
  "dismiss",
  "dismiss_all",
  "mark_read",
  "set_status",
  "set_settings",
  "search",
  "show_home",
  "pin",
  "open_panel",
  "back",
  "peek_widgets",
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
  #pinned: string | null = null;
  #panel: Panel = "none";
  #switcher_step = 0;
  #widgets_peek = false;
  #current: SystemState;
  #listeners = new Set<() => void>();

  constructor(options: SessionStateOptions) {
    this.#options = options;
    this.#settings = options.settings ?? default_settings();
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

  /** A command the window manager meant for the shell: a panel or the widget sidebar from a key binding, or an app to
   *  start. */
  shell_command(command: string): void {
    const [name, argument] = command.split(" ");
    if (name === "launch" && argument) this.#options.launch(argument);
    else if (name === "widgets") {
      const widgets = this.#settings.desktop.widgets;
      this.#settings = { ...this.#settings, desktop: { ...this.#settings.desktop, widgets: { ...widgets, shown: !widgets.shown } } };
      this.#changed();
    }
    else if (name === "switcher") {
      // Alt+Tab opens the switcher on the window used before this one; each press while it is open goes one further.
      if (this.#panel === "switcher") {
        this.#switcher_step += 1;
        this.#changed();
      } else this.#open_panel("switcher");
    } else if (name === "launcher" || name === "overview" || name === "sheet") this.#open_panel(this.#panel === name ? "none" : name);
  }

  /** Runs a page's call; throws on a name the bridge does not have. */
  call(name: string, args: unknown[]): unknown {
    if (!(session_calls as readonly string[]).includes(name)) throw new Error(`No such shell call: ${name}`);
    const [first, second] = args as [unknown, unknown];
    const text = (value: unknown) => String(value);
    switch (name as SessionCall) {
      case "launch":
      case "show_home":
        // The window manager brings the app's window forward, or answers `launch <app>` when it has none.
        this.#options.send(`show ${text(first)}`);
        this.#open_panel("none");
        return undefined;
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
      case "back":
        // The lock screen and an app's Back wait on WPE-Node: a session-lock surface, and the driver's call into a page.
        return undefined;
      case "dismiss":
        this.#notices = this.#notices.filter((notice) => notice.id !== first);
        this.#changed();
        return undefined;
      case "dismiss_all":
        this.#notices = [];
        this.#changed();
        return undefined;
      case "mark_read":
        this.#notices = this.#notices.map((notice) => ({ ...notice, read: true }));
        this.#changed();
        return undefined;
      case "set_status":
        this.#status = { ...this.#status, ...(first as Partial<Status>) };
        this.#changed();
        return undefined;
      case "set_settings":
        this.#settings = first as ShellSettings;
        this.#changed();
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

  #open_panel(panel: Panel): void {
    if (panel === this.#panel) return;
    this.#panel = panel;
    this.#switcher_step = panel === "switcher" ? 1 : 0;
    this.#changed();
  }

  #changed(): void {
    this.#current = this.#build();
    for (const listener of this.#listeners) listener();
  }

  #build(): SystemState {
    const view = this.#view;
    const windows: WindowInfo[] = view.windows.map((window) => ({
      id: String(window.id),
      app_id: window.app_id,
      title: window.title,
      focused: window.id === view.focused,
      minimized: window.minimized,
      workspace: String(window.workspace),
    }));
    const workspaces: Workspace[] = view.workspaces.map((number) => ({ id: String(number), name: String(number), active: number === view.workspace }));
    return {
      device: this.#options.device,
      apps: this.#options.apps,
      windows,
      workspaces,
      notices: this.#notices,
      status: this.#status,
      settings: this.#settings,
      pinned: this.#pinned,
      panel: this.#panel,
      switcher_step: this.#switcher_step,
      widgets_peek: this.#widgets_peek,
      // The top of the stack is the window used last; one the stack does not hold yet comes after the rest.
      recent: [...(view.stack ?? [])].reverse().concat(view.windows.map((window) => window.id).filter((id) => !(view.stack ?? []).includes(id))).map(String),
    };
  }
}
