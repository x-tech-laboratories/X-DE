// What the shell knows of the system and asks of it. The shell's pages see the system only through this, so they run
// the same on X-DE's system process, which answers it over IPC, and on the stand-in a browser preview uses.

import type { AppWidget, ShellSettings } from "./settings.ts";

/** The device classes, each with its own layout of the shell. */
export type DeviceClass = "desktop" | "phone" | "glass";

export interface DeviceInfo {
  class: DeviceClass;
  /** The screen in the pages' pixels, after scaling. */
  width: number;
  height: number;
}

/** An installed app, from its manifest. */
export interface AppInfo {
  id: string;
  name: string;
  /** The route of the app's home screen, from the manifest's `home`; null when it has none. */
  home: string | null;
  /** The input the app works with, from the manifest's `devices.input`. */
  input: string[];
  /** Apps that ship with X-DE, such as Clock and Settings. */
  system: boolean;
  /** The app's icon file, from its folder or its desktop entry; null or absent for none. */
  icon?: string | null;
  /** An app installed on the computer, from its desktop entry, which runs on its own rather than inside X-DE. */
  entry?: boolean;
  /** Other app ids its windows carry, such as a desktop entry's StartupWMClass. */
  aliases?: string[];
}

/** An app that ran on its own, waiting for the user to trust it or not, as Settings lists it until answered. */
export interface TrustOffer {
  id: number;
  name: string;
  /** The app folder or packaged app's launcher a launcher ran. */
  target: string;
}

/** An app the user trusts to run inside X-DE's own process, as the Settings app lists them. */
export interface TrustedAppInfo {
  id: string;
  name: string;
  /** The app folder or packaged app's launcher it was trusted by. */
  target: string;
  /** False when nothing is installed there any more; it is kept, in case it comes back. */
  installed: boolean;
}

/** The count an app put on its icon, such as how many items are unread. */
export interface AppCount {
  app_id: string;
  /** 1 or more. */
  count: number;
}

/** An open window, from the compositor's foreign-toplevel list; native windows included. */
export interface WindowInfo {
  id: string;
  app_id: string;
  title: string;
  focused: boolean;
  minimized: boolean;
  workspace: string;
}

export interface Workspace {
  id: string;
  name: string;
  active: boolean;
}

/** How long a new notification shows as a popup, in milliseconds. */
export const popup_ms = 5000;

/** A notification an app sent. `at` is milliseconds since the epoch. */
export interface Notice {
  id: string;
  app_id: string;
  title: string;
  body: string;
  at: number;
  read: boolean;
  /** An item link the notification opens, such as `x-tasks://task/12`. */
  link?: string;
  /** Buttons the app gave it, by their text. */
  actions?: string[];
}

/** An entry of a tray item's menu, as the app built it. */
export interface TrayMenuItem {
  id: number;
  type: "normal" | "separator" | "checkbox" | "radio" | "submenu";
  label: string;
  enabled: boolean;
  checked: boolean;
  submenu: TrayMenuItem[];
}

/** An app's item in the top bar's status area, as Electron's Tray makes one. */
export interface TrayItem {
  id: string;
  app_id: string;
  /** The icon as a data URL, or null for none. */
  icon: string | null;
  tooltip: string;
  title: string;
  menu: TrayMenuItem[];
}

export interface Status {
  /** 0 to 100, or null on a device with no battery. */
  battery: number | null;
  charging: boolean;
  /** The connection in use and its name; `wifi` is whether Wi-Fi's radio is on, null where it cannot be told. */
  network: { kind: "wifi" | "mobile" | "wired" | "none"; name: string; wifi: boolean | null };
  /** Whether Bluetooth is on; null with no adapter. */
  bluetooth: boolean | null;
  /** 0 to 100, or null with no sound server. */
  volume: number | null;
  muted: boolean;
  /** 0 to 100, or null with no backlight. */
  brightness: number | null;
  do_not_disturb: boolean;
  dark: boolean;
  /** Which of the power actions the system allows now. */
  power: Record<PowerAction, boolean>;
}

/** What the Power menu offers beside logging out. */
export type PowerAction = "suspend" | "restart" | "shutdown";

/** The quick settings a page may change. */
export type StatusChange = Partial<Pick<Status, "bluetooth" | "volume" | "muted" | "brightness" | "do_not_disturb" | "dark">> & { wifi?: boolean };

/** What an app's home screen shows. On X-DE the home screen is the app's own window, so the system has no snapshot to
 *  give and returns null; the stand-in gives one, so the preview has something to draw. */
export interface HomeSnapshot {
  heading: string;
  lines: { text: string; detail?: string }[];
  footer?: string;
}

/** One result of the launcher's search: an app, an app's item, or an open window. */
export interface SearchResult {
  kind: "app" | "item" | "window";
  id: string;
  app_id: string;
  title: string;
  detail?: string;
}

/** The desktop panel open over the windows, if any. Each is its own layer surface on X-DE, so which one is open is
 *  the system's to know, not a page's. */
export type Panel = "none" | "launcher" | "sheet" | "overview" | "switcher" | "tray";

/** Whether the session is locked: "locking" while the compositor has not yet hidden everything behind the lock
 *  screens. */
export type LockState = "unlocked" | "locking" | "locked";

/** Everything the shell draws from, read at once so a page never sees half a change. */
export interface SystemState {
  device: DeviceInfo;
  apps: AppInfo[];
  windows: WindowInfo[];
  /** The counts on apps' icons; an app with none is not listed. */
  counts: AppCount[];
  workspaces: Workspace[];
  notices: Notice[];
  /** The notifications showing as popups now; each goes after a few seconds. */
  popups: string[];
  /** The apps' tray items, in the order they came. */
  tray: TrayItem[];
  /** The tray item whose menu is open, with the "tray" panel. */
  tray_open: string | null;
  status: Status;
  settings: ShellSettings;
  /** The Glass app pinned on its home screen, if any. */
  pinned: string | null;
  panel: Panel;
  /** How many times Alt+Tab was pressed since the window switcher opened; it picks the window that many back. */
  switcher_step: number;
  /** Window ids, the most recently used first, for the window switcher; the window list keeps a steady order. */
  recent: string[];
  /** Desktop: the pointer is over the collapsed widget sidebar, which widens over the windows without moving them. */
  widgets_peek: boolean;
  lock: LockState;
  /** Who is signed in, and on which computer, as the lock screen names them. */
  user: { name: string; host: string };
  /** The apps the user trusts to run inside X-DE, beside the ones the session offers. */
  trusted: TrustedAppInfo[];
  /** Apps waiting to be trusted or not; the notification asking may be long gone. */
  trust_offers: TrustOffer[];
  /** The apps' widgets the widget sidebar can add. */
  app_widgets: AppWidget[];
}

/** Where the widget sidebar's page leaves room for an app's widget, in the page's pixels. */
export interface WidgetSlot {
  /** The placed widget's id. */
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ShellBridge {
  state(): SystemState;
  /** Calls `listener` after every change; returns the call that stops it. */
  subscribe(listener: () => void): () => void;

  /** Starts an app, or brings its window forward when it has one. */
  launch(app_id: string): void;
  /** Opens an item link in the app that owns it. */
  open_link(link: string): void;
  focus(window_id: string): void;
  minimize(window_id: string): void;
  close(window_id: string): void;
  move_to_workspace(window_id: string, workspace_id: string): void;
  switch_workspace(workspace_id: string): void;
  show_desktop(): void;
  /** Locks the session: only the lock screen shows until the user's password unlocks it. */
  lock(): void;
  /** Unlocks the session when `password` is the user's account password; answers whether it was. */
  unlock(password: string): Promise<boolean>;

  dismiss(notice_id: string): void;
  /** The user clicked the notification, or one of its buttons: the app hears it, and the notification goes. */
  activate_notice(notice_id: string, action?: number): void;
  dismiss_all(): void;
  mark_read(): void;

  set_status(change: StatusChange): void;
  /** Suspends, restarts or shuts down the computer, or ends the session. */
  power(action: PowerAction | "log_out"): void;
  update_settings(change: (settings: ShellSettings) => ShellSettings): void;

  /** Searches app names, the apps' items through their item calls, and open windows' titles. */
  search(query: string): Promise<SearchResult[]>;

  /** Glass: brings the app's window, on its home screen, to the front of the slideshow. */
  show_home(app_id: string): void;
  home_snapshot(app_id: string): HomeSnapshot | null;
  /** Glass: pins the app, so it takes the touchpad; null unpins. */
  pin(app_id: string | null): void;

  /** Phone: asks the focused app to go back a page; X-App's pages answer with their own history. */
  back(): void;

  /** A click on a tray item: its app decides what it does. */
  tray_click(tray_id: string): void;
  /** Opens a tray item's menu, or closes it when it is the one open. */
  open_tray(tray_id: string): void;
  /** The user chose an entry of a tray item's menu; the menu closes. */
  tray_menu(tray_id: string, item_id: number): void;

  /** Opens a desktop panel, closing the one open; "none" closes it. */
  open_panel(panel: Panel): void;
  /** Asks the user for a picture file, as for the wallpaper; null when they chose none or no file dialog answers. */
  pick_image(): Promise<string | null>;

  /** Stops trusting an app: it runs on its own from its next launch, and leaves the apps the shell offers. */
  untrust(app_id: string): void;

  /** Answers an app waiting to be trusted: trusts it, or leaves it running on its own. */
  answer_trust(offer: number, trust: boolean): void;

  /** Desktop: the pointer came onto the collapsed widget sidebar, or left it. */
  peek_widgets(on: boolean): void;
  /** Desktop: the slots in view for apps' widgets, all of them each time; each app's window is laid over its own. */
  place_widgets(slots: WidgetSlot[]): void;
}
