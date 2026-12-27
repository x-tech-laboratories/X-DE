// A system that lives in memory, with made-up apps, windows and notifications, so every part of the shell runs in a
// browser and in tests before WPE-Node's host daemon exists. X-DE's system process gives the real one.

import type {
  AppInfo,
  DeviceClass,
  DeviceInfo,
  HomeSnapshot,
  Notice,
  Panel,
  PowerAction,
  SearchResult,
  ShellBridge,
  StatusChange,
  SystemState,
  WidgetSlot,
  WindowInfo,
  Workspace,
} from "./bridge.ts";
import { default_settings, type ShellSettings } from "./settings.ts";

const screens: Record<DeviceClass, Omit<DeviceInfo, "class">> = {
  desktop: { width: 1280, height: 720 },
  phone: { width: 360, height: 720 },
  glass: { width: 640, height: 360 },
};

const app = (id: string, name: string, home: string | null, system = false): AppInfo => ({
  id,
  name,
  home,
  input: ["pointer", "keyboard", "touch", ...(home ? ["touchpad"] : [])],
  system,
});

const stand_in_apps: AppInfo[] = [
  app("clock", "Clock", "/", true),
  app("x-tasks", "X-Tasks", "/home"),
  app("x-fitness", "X-Fitness", "/home"),
  app("x-budget", "X-Budget", "/home"),
  app("x-media-tracker", "X-Media-Tracker", "/home"),
  app("x-nix", "X-Nix", "/home"),
  app("x-backups", "X-Backups", null),
  app("notifications", "Notifications", "/", true),
  app("settings", "Settings", "/", true),
  app("files", "Files", null),
  app("terminal", "Terminal", null),
];

const homes: Record<string, HomeSnapshot> = {
  "x-tasks": {
    heading: "Today",
    lines: [{ text: "Review X-DE docs", detail: "22:00" }, { text: "Groceries" }],
    footer: "2 more today",
  },
  "x-fitness": {
    heading: "Today",
    lines: [{ text: "1 420 of 2 200 kcal" }, { text: "Push day", detail: "3 of 5 done" }],
    footer: "Protein 96 g",
  },
  "x-budget": {
    heading: "December",
    lines: [{ text: "Groceries", detail: "12% over" }, { text: "Left to spend", detail: "412.50" }],
  },
  "x-media-tracker": {
    heading: "Up next",
    lines: [{ text: "Severance", detail: "S2 E4" }, { text: "Dune: Part Two" }],
  },
  "x-nix": {
    heading: "Fleet",
    lines: [{ text: "4 hosts up to date" }, { text: "1 build running" }],
  },
};

const items = [
  { app_id: "x-tasks", id: "x-tasks://task/12", title: "Review X-DE docs", detail: "Task, due today" },
  { app_id: "x-tasks", id: "x-tasks://list/3", title: "Groceries", detail: "List" },
  { app_id: "x-budget", id: "x-budget://line/groceries", title: "Groceries", detail: "Budget line, December" },
  { app_id: "x-fitness", id: "x-fitness://workout/push", title: "Push day", detail: "Workout" },
];

export interface StandInOptions {
  device?: DeviceClass;
  /** The clock the stand-in stamps notifications with; tests pass a fixed one. */
  now?: () => number;
}

export class StandInBridge implements ShellBridge {
  private current: SystemState;
  private readonly listeners = new Set<() => void>();
  private readonly now: () => number;
  private next_id = 100;

  constructor(options: StandInOptions = {}) {
    this.now = options.now ?? Date.now;
    const device = options.device ?? "desktop";
    const at = this.now();
    this.current = {
      device: { class: device, ...screens[device] },
      apps: stand_in_apps,
      windows: [
        { id: "w1", app_id: "x-tasks", title: "Today", focused: true, minimized: false, workspace: "1" },
        { id: "w2", app_id: "x-budget", title: "December", focused: false, minimized: false, workspace: "1" },
        { id: "w3", app_id: "terminal", title: "~/X-DE", focused: false, minimized: false, workspace: "1" },
        { id: "w4", app_id: "terminal", title: "~/X-Libs", focused: false, minimized: false, workspace: "1" },
        { id: "w5", app_id: "files", title: "Documents", focused: false, minimized: false, workspace: "2" },
      ],
      counts: [{ app_id: "x-tasks", count: 3 }, { app_id: "x-media-tracker", count: 120 }],
      workspaces: [
        { id: "1", name: "1", active: true },
        { id: "2", name: "2", active: false },
      ],
      notices: [
        { id: "n1", app_id: "x-tasks", title: "Review X-DE docs", body: "Due today at 22:00", at: at - 5 * 60_000, read: false, link: "x-tasks://task/12" },
        { id: "n2", app_id: "x-backups", title: "Backup finished", body: "All repositories checked", at: at - 20 * 60_000, read: true },
      ],
      popups: [],
      tray: [
        {
          id: "x-tasks/1",
          app_id: "x-tasks",
          icon: null,
          tooltip: "X-Tasks",
          title: "",
          menu: [
            { id: 1, type: "normal", label: "Open X-Tasks", enabled: true, checked: false, submenu: [] },
            { id: 2, type: "checkbox", label: "Pomodoro running", enabled: true, checked: false, submenu: [] },
            { id: 3, type: "separator", label: "", enabled: true, checked: false, submenu: [] },
            { id: 4, type: "normal", label: "Quit", enabled: true, checked: false, submenu: [] },
          ],
        },
      ],
      tray_open: null,
      status: {
        battery: device === "desktop" ? null : 87,
        charging: false,
        network: { kind: device === "phone" ? "mobile" : "wifi", name: "Home", wifi: true },
        bluetooth: false,
        volume: 45,
        muted: false,
        brightness: 70,
        power: { suspend: true, restart: true, shutdown: true },
        do_not_disturb: false,
        dark: device !== "desktop",
      },
      settings: default_settings(),
      pinned: null,
      panel: "none",
      switcher_step: 0,
      widgets_peek: false,
      lock: "unlocked",
      user: { name: "Sam", host: "x-de-preview" },
      trusted: [
        { id: "x-notes", name: "X-Notes", target: "/home/sam/Apps/x-notes", installed: true },
        { id: "old-tool", name: "old-tool", target: "/home/sam/Apps/old-tool", installed: false },
      ],
      app_widgets: [
        { app_id: "x-tasks", app_name: "X-Tasks", widget: "today", name: "Due today", size: "medium" },
        { app_id: "x-pad", app_name: "X-Pad", widget: "pad", name: "Pad", size: "fill" },
      ],
      trust_offers: [{ id: 1, name: "X-Budget", target: "/home/sam/Apps/x-budget" }],
      recent: ["w1", "w2", "w3", "w4", "w5"],
    };
  }

  state(): SystemState {
    return this.current;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Not part of the bridge: lets the preview switch between device classes. */
  set_device(device: DeviceClass): void {
    const status = { ...this.current.status, battery: device === "desktop" ? null : 87, dark: device !== "desktop" };
    this.change({ device: { class: device, ...screens[device] }, pinned: null, status });
  }

  /** Not part of the bridge: a notification arriving, as an app would send one. */
  notify(app_id: string, title: string, body: string, link?: string): Notice {
    const notice: Notice = { id: `n${this.next_id++}`, app_id, title, body, at: this.now(), read: false, link };
    this.change({ notices: [notice, ...this.current.notices], popups: this.current.status.do_not_disturb ? this.current.popups : [notice.id, ...this.current.popups] });
    return notice;
  }

  launch(app_id: string): void {
    const open = this.current.windows.find((window) => window.app_id === app_id);
    if (open) return this.focus(open.id);
    const name = this.current.apps.find((app) => app.id === app_id)?.name ?? app_id;
    const workspace = this.active_workspace();
    const window: WindowInfo = { id: `w${this.next_id++}`, app_id, title: name, focused: true, minimized: false, workspace };
    this.change({ windows: [...this.current.windows.map((w) => ({ ...w, focused: false })), window], recent: [window.id, ...this.current.recent] });
  }

  open_link(link: string): void {
    const scheme = link.split("://")[0] ?? "";
    this.launch(scheme);
  }

  focus(window_id: string): void {
    const target = this.current.windows.find((window) => window.id === window_id);
    if (!target) return;
    this.change({
      windows: this.current.windows.map((window) => ({ ...window, focused: window.id === window_id, minimized: window.id === window_id ? false : window.minimized })),
      workspaces: this.with_active(target.workspace),
      recent: [window_id, ...this.current.recent.filter((id) => id !== window_id)],
    });
  }

  minimize(window_id: string): void {
    this.change({
      windows: this.current.windows.map((window) => (window.id === window_id ? { ...window, minimized: true, focused: false } : window)),
    });
  }

  close(window_id: string): void {
    this.change({ windows: this.current.windows.filter((window) => window.id !== window_id) });
  }

  move_to_workspace(window_id: string, workspace_id: string): void {
    const workspaces = this.current.workspaces.some((space) => space.id === workspace_id)
      ? this.current.workspaces
      : [...this.current.workspaces, { id: workspace_id, name: workspace_id, active: false }];
    this.change({
      windows: this.current.windows.map((window) => (window.id === window_id ? { ...window, workspace: workspace_id } : window)),
      workspaces,
    });
  }

  switch_workspace(workspace_id: string): void {
    const exists = this.current.workspaces.some((space) => space.id === workspace_id);
    const workspaces = exists ? this.current.workspaces : [...this.current.workspaces, { id: workspace_id, name: workspace_id, active: false }];
    this.current = { ...this.current, workspaces };
    this.change({ workspaces: this.with_active(workspace_id) });
  }

  show_desktop(): void {
    const workspace = this.active_workspace();
    this.change({
      windows: this.current.windows.map((window) => (window.workspace === workspace ? { ...window, minimized: true, focused: false } : window)),
    });
  }

  /** Not part of the bridge: the password the stand-in's lock screen takes, in place of the user's account password. */
  password = "x-de";

  lock(): void {
    this.change({ lock: "locked", panel: "none", tray_open: null });
  }

  unlock(password: string): Promise<boolean> {
    if (this.current.lock === "unlocked") return Promise.resolve(true);
    const right = password === this.password;
    if (right) this.change({ lock: "unlocked" });
    return Promise.resolve(right);
  }

  dismiss(notice_id: string): void {
    this.change({ notices: this.current.notices.filter((notice) => notice.id !== notice_id), popups: this.current.popups.filter((id) => id !== notice_id) });
  }

  activate_notice(notice_id: string, _action?: number): void {
    const notice = this.current.notices.find((shown) => shown.id === notice_id);
    this.dismiss(notice_id);
    if (notice) {
      if (notice.link) this.open_link(notice.link);
      else this.launch(notice.app_id);
    }
  }

  /** What the stand-in's tray items were asked, for the preview and tests: clicks and chosen menu entries. */
  tray_asked: string[] = [];

  tray_click(tray_id: string): void {
    this.tray_asked.push(`click ${tray_id}`);
  }

  open_tray(tray_id: string): void {
    const open = this.current.tray_open === tray_id;
    this.change({ tray_open: open ? null : tray_id, panel: open ? "none" : "tray", switcher_step: 0 });
  }

  tray_menu(tray_id: string, item_id: number): void {
    this.tray_asked.push(`menu ${tray_id} ${item_id}`);
    this.change({ tray_open: null, panel: "none" });
  }

  dismiss_all(): void {
    this.change({ notices: [], popups: [] });
  }

  mark_read(): void {
    this.change({ notices: this.current.notices.map((notice) => ({ ...notice, read: true })) });
  }

  /** The preview has no computer to switch off; the choice is kept, for tests. */
  powered: (PowerAction | "log_out")[] = [];

  power(action: PowerAction | "log_out"): void {
    this.powered.push(action);
  }

  set_status(change: StatusChange): void {
    const { wifi, ...rest } = change;
    const status = this.current.status;
    this.change({ status: { ...status, ...rest, network: wifi === undefined ? status.network : { ...status.network, wifi } } });
  }

  update_settings(change: (settings: ShellSettings) => ShellSettings): void {
    this.change({ settings: change(this.current.settings) });
  }

  /** The preview has no file dialog. */
  pick_image(): Promise<string | null> {
    return Promise.resolve(null);
  }

  untrust(app_id: string): void {
    this.change({ trusted: this.current.trusted.filter((app) => app.id !== app_id) });
  }

  answer_trust(offer: number, trust: boolean): void {
    const answered = this.current.trust_offers.find((candidate) => candidate.id === offer);
    if (!answered) return;
    const trusted = trust ? [...this.current.trusted, { id: answered.name.toLowerCase(), name: answered.name, target: answered.target, installed: true }] : this.current.trusted;
    this.change({ trusted, trust_offers: this.current.trust_offers.filter((candidate) => candidate !== answered) });
  }

  async search(query: string): Promise<SearchResult[]> {
    const words = query.trim().toLowerCase();
    if (!words) return [];
    const matches = (text: string) => text.toLowerCase().includes(words);
    const apps = this.current.apps
      .filter((app) => matches(app.name))
      .map((app): SearchResult => ({ kind: "app", id: app.id, app_id: app.id, title: app.name }));
    const found_items = items
      .filter((item) => matches(item.title))
      .map((item): SearchResult => ({ kind: "item", id: item.id, app_id: item.app_id, title: item.title, detail: item.detail }));
    const windows = this.current.windows
      .filter((window) => matches(window.title))
      .map((window): SearchResult => ({ kind: "window", id: window.id, app_id: window.app_id, title: window.title, detail: "Open window" }));
    return [...apps, ...found_items, ...windows];
  }

  show_home(_app_id: string): void {
    // On X-DE this brings the app's window forward; the preview draws the snapshot instead.
  }

  home_snapshot(app_id: string): HomeSnapshot | null {
    return homes[app_id] ?? null;
  }

  pin(app_id: string | null): void {
    this.change({ pinned: app_id });
  }

  /** How many times an app was asked to go back, for the preview and tests; no stand-in app has pages to go back on. */
  backs = 0;

  back(): void {
    this.backs += 1;
  }

  /** Alt+Tab again while the switcher is open, which a browser keeps for itself. */
  switch_next(): void {
    this.change({ switcher_step: this.current.switcher_step + 1 });
  }

  open_panel(panel: Panel): void {
    this.change({ panel, switcher_step: panel === "switcher" ? 1 : 0, tray_open: panel === "tray" ? this.current.tray_open : null });
  }

  peek_widgets(on: boolean): void {
    if (on !== this.current.widgets_peek) this.change({ widgets_peek: on });
  }

  /** Where the sidebar last left room for apps' widgets; the preview has no app windows to lay over it. */
  widget_slots: WidgetSlot[] = [];

  place_widgets(slots: WidgetSlot[]): void {
    this.widget_slots = slots;
  }

  private active_workspace(): string {
    return this.current.workspaces.find((space) => space.active)?.id ?? "1";
  }

  private with_active(workspace_id: string): Workspace[] {
    return this.current.workspaces.map((space) => ({ ...space, active: space.id === workspace_id }));
  }

  private change(part: Partial<SystemState>): void {
    this.current = { ...this.current, ...part };
    for (const listener of this.listeners) listener();
  }
}
