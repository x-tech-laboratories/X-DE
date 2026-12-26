// The shell's settings, with their defaults. Each layout reads only its own part. See docs/shell.md.

import { widget_sizes, type WidgetSize } from "@x-tech-laboratories/x-app/app/widgets";

export type DesktopLayout = "dock" | "sidebar";
export type PhoneNavigation = "gestures" | "buttons";
export type Corner = "top_left" | "top_right" | "bottom_left" | "bottom_right";
export type CornerAction = "overview" | "launcher" | "sheet" | "show_desktop" | "lock" | "none";
/** Where an app is on Glass: its slide comes up by itself, only when swiped to, or it is listed in Other apps. */
export type SlidePlace = "slideshow" | "swipe_only" | "other";

/** The shell's own widgets; apps offer theirs beside them. See docs/shell.md#widgets. */
export type WidgetKind = "clock" | "timer" | "note";
export const widget_kinds: WidgetKind[] = ["clock", "timer", "note"];

/** A widget an app offers, as the app names it, at the height the sidebar draws it. */
export interface AppWidget {
  app_id: string;
  app_name: string;
  widget: string;
  name: string;
  size: WidgetSize;
}

/** One widget placed in the widget sidebar: which kind, folded under its header or not, and its own settings. */
export interface PlacedWidget {
  id: string;
  kind: WidgetKind | "app";
  /** Which app's widget it is, for the kind "app". */
  app?: AppWidget;
  folded: boolean;
  /** The widget's own data, such as a note's text. */
  data: Record<string, unknown>;
}

export interface WidgetTab {
  id: string;
  name: string;
  widgets: PlacedWidget[];
}

export interface WidgetSidebarSettings {
  shown: boolean;
  edge: "left" | "right";
  width: number;
  collapsed: boolean;
  /** Widen the collapsed strip while the pointer is over it, without moving the windows. */
  widen_on_hover: boolean;
  tabs: WidgetTab[];
  active_tab: string;
}

export const corners: Corner[] = ["top_left", "top_right", "bottom_left", "bottom_right"];
export const corner_actions: CornerAction[] = ["overview", "launcher", "sheet", "show_desktop", "lock", "none"];

/** The desktop's ground: a colour, or a picture over it when `image` names one. */
export interface Wallpaper {
  color: string;
  /** A picture file's path; empty for none. */
  image: string;
  fit: "cover" | "contain" | "center";
}

export interface ShellSettings {
  /** How every part looks, and whether notifications pop up, on every device. */
  appearance: { dark: boolean; do_not_disturb: boolean; wallpaper: Wallpaper };
  desktop: {
    layout: DesktopLayout;
    /** App ids in the dock, or the sidebar's grid, in order. */
    pinned: string[];
    dock: { edge: "bottom" | "left" | "right"; icon_size: number; autohide: boolean };
    sidebar: { edge: "left" | "right"; width: number; collapsed: boolean; group_windows: boolean };
    /** The widget sidebar, apart from the vertical-tabs sidebar and on either layout. */
    widgets: WidgetSidebarSettings;
    hot_corners: Record<Corner, CornerAction>;
    /** How long the pointer rests in a corner before its action runs, so passing through starts nothing. */
    corner_delay_ms: number;
  };
  phone: { navigation: PhoneNavigation };
  glass: {
    /** App ids in slide order; apps not listed follow in the order they were installed. */
    order: string[];
    places: Record<string, SlidePlace>;
    slide_seconds: number;
    auto_advance: boolean;
    reverse_swipes: boolean;
    /** A pinned app stays until the user swipes down on its home screen. When this is set, one left this long with no
     *  touch unpins itself; null, the default, never does. */
    unpin_after_seconds: number | null;
  };
}

export function default_settings(): ShellSettings {
  return {
    appearance: { dark: false, do_not_disturb: false, wallpaper: { color: "#cbd5e1", image: "", fit: "cover" } },
    desktop: {
      layout: "dock",
      pinned: ["x-tasks", "x-budget", "x-fitness", "x-media-tracker", "files"],
      dock: { edge: "bottom", icon_size: 32, autohide: false },
      sidebar: { edge: "left", width: 240, collapsed: false, group_windows: true },
      widgets: {
        shown: true,
        edge: "right",
        width: 280,
        collapsed: false,
        widen_on_hover: true,
        tabs: [
          {
            id: "today",
            name: "Today",
            widgets: [
              { id: "clock", kind: "clock", folded: false, data: {} },
              { id: "timer", kind: "timer", folded: false, data: {} },
              { id: "note", kind: "note", folded: false, data: { text: "" } },
            ],
          },
        ],
        active_tab: "today",
      },
      hot_corners: { top_left: "overview", top_right: "none", bottom_left: "none", bottom_right: "none" },
      corner_delay_ms: 150,
    },
    phone: { navigation: "gestures" },
    glass: {
      order: ["clock", "x-tasks", "x-fitness"],
      places: {},
      slide_seconds: 8,
      auto_advance: true,
      reverse_swipes: false,
      unpin_after_seconds: null,
    },
  };
}

// ── Reading kept settings ───────────────────────────────────────────────────────────────────────────────────────────

const is_record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** `stored` laid over `defaults`, value by value: a value of the wrong kind, or one the defaults lack, gives way to the
 *  default, so settings kept by an older X-DE gain the new ones and a damaged value costs only itself. An empty object
 *  in the defaults, such as Glass's places, is a map that takes the stored keys. */
function laid_over(defaults: unknown, stored: unknown): unknown {
  if (stored === undefined) return defaults;
  if (Array.isArray(defaults)) return Array.isArray(stored) ? stored : defaults;
  if (defaults === null) return typeof stored === "number" ? stored : null;
  if (is_record(defaults)) {
    if (!is_record(stored)) return defaults;
    if (Object.keys(defaults).length === 0) return stored;
    return Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, laid_over(value, stored[key])]));
  }
  return typeof stored === typeof defaults ? stored : defaults;
}

const one_of = <Value extends string>(value: string, allowed: readonly Value[], fallback: Value): Value => ((allowed as readonly string[]).includes(value) ? (value as Value) : fallback);
const strings = (values: unknown[]) => values.filter((value): value is string => typeof value === "string");
const slide_places: SlidePlace[] = ["slideshow", "swipe_only", "other"];

function is_app_widget(value: unknown): value is AppWidget {
  return is_record(value) && [value.app_id, value.app_name, value.widget, value.name].every((part) => typeof part === "string") && (widget_sizes as readonly unknown[]).includes(value.size);
}

function widget_tab(value: unknown): WidgetTab | null {
  if (!is_record(value) || typeof value.id !== "string" || typeof value.name !== "string" || !Array.isArray(value.widgets)) return null;
  const widgets = value.widgets.filter(
    (widget): widget is PlacedWidget => is_record(widget) && typeof widget.id === "string" && (widget.kind === "app" ? is_app_widget(widget.app) : widget_kinds.includes(widget.kind as WidgetKind)) && typeof widget.folded === "boolean" && is_record(widget.data),
  );
  return { id: value.id, name: value.name, widgets };
}

/** The shell's settings from what was kept of them, such as X-DE's settings file: anything missing or damaged is the
 *  default, and the rest is the user's. */
export function settings_from(stored: unknown): ShellSettings {
  const defaults = default_settings();
  const settings = laid_over(defaults, stored) as ShellSettings;
  const { appearance, desktop, phone, glass } = settings;
  const tabs = desktop.widgets.tabs.map(widget_tab).filter((tab): tab is WidgetTab => tab !== null);
  const kept_tabs = tabs.length > 0 ? tabs : defaults.desktop.widgets.tabs;
  const color = /^#[0-9a-f]{3,8}$/i.test(appearance.wallpaper.color) ? appearance.wallpaper.color : defaults.appearance.wallpaper.color;
  return {
    appearance: { ...appearance, wallpaper: { ...appearance.wallpaper, color, fit: one_of(appearance.wallpaper.fit, ["cover", "contain", "center"], "cover") } },
    desktop: {
      ...desktop,
      layout: one_of(desktop.layout, ["dock", "sidebar"], "dock"),
      pinned: strings(desktop.pinned),
      dock: { ...desktop.dock, edge: one_of(desktop.dock.edge, ["bottom", "left", "right"], "bottom") },
      sidebar: { ...desktop.sidebar, edge: one_of(desktop.sidebar.edge, ["left", "right"], "left") },
      widgets: {
        ...desktop.widgets,
        edge: one_of(desktop.widgets.edge, ["left", "right"], "right"),
        tabs: kept_tabs,
        active_tab: kept_tabs.some((tab) => tab.id === desktop.widgets.active_tab) ? desktop.widgets.active_tab : (kept_tabs[0]?.id ?? ""),
      },
      hot_corners: Object.fromEntries(corners.map((corner) => [corner, one_of(String(desktop.hot_corners[corner]), corner_actions, defaults.desktop.hot_corners[corner])])) as Record<Corner, CornerAction>,
    },
    phone: { navigation: one_of(phone.navigation, ["gestures", "buttons"], "gestures") },
    glass: {
      ...glass,
      order: strings(glass.order),
      places: Object.fromEntries(Object.entries(glass.places).filter(([, place]) => slide_places.includes(place))),
    },
  };
}

/** An app's place on Glass; one with no place set is in the slideshow. */
export function place_of(settings: ShellSettings, app_id: string): SlidePlace {
  return settings.glass.places[app_id] ?? "slideshow";
}

/** The settings with the widget sidebar changed. */
export function with_widgets(settings: ShellSettings, change: (widgets: WidgetSidebarSettings) => WidgetSidebarSettings): ShellSettings {
  return { ...settings, desktop: { ...settings.desktop, widgets: change(settings.desktop.widgets) } };
}

/** The settings with one placed widget changed, wherever it is. */
export function with_widget(settings: ShellSettings, id: string, change: (widget: PlacedWidget) => PlacedWidget): ShellSettings {
  return with_widgets(settings, (widgets) => ({
    ...widgets,
    tabs: widgets.tabs.map((tab) => ({ ...tab, widgets: tab.widgets.map((widget) => (widget.id === id ? change(widget) : widget)) })),
  }));
}

// ── Changing the widget sidebar ─────────────────────────────────────────────────────────────────────────────────────

/** An id not yet used among `taken`, from a stem such as "tab" or "note". */
export function fresh_id(stem: string, taken: string[]): string {
  if (!taken.includes(stem)) return stem;
  let number = 2;
  while (taken.includes(`${stem}-${number}`)) number++;
  return `${stem}-${number}`;
}

const tab_ids = (widgets: WidgetSidebarSettings) => widgets.tabs.map((tab) => tab.id);
const widget_ids = (widgets: WidgetSidebarSettings) => widgets.tabs.flatMap((tab) => tab.widgets.map((widget) => widget.id));

/** A new empty tab after the others, opened. */
export function add_tab(widgets: WidgetSidebarSettings, name: string): WidgetSidebarSettings {
  const id = fresh_id("tab", tab_ids(widgets));
  return { ...widgets, tabs: [...widgets.tabs, { id, name, widgets: [] }], active_tab: id };
}

export function rename_tab(widgets: WidgetSidebarSettings, id: string, name: string): WidgetSidebarSettings {
  return { ...widgets, tabs: widgets.tabs.map((tab) => (tab.id === id ? { ...tab, name } : tab)) };
}

/** Removes a tab and its widgets; the last tab stays, so the sidebar always has one. */
export function remove_tab(widgets: WidgetSidebarSettings, id: string): WidgetSidebarSettings {
  if (widgets.tabs.length <= 1) return widgets;
  const tabs = widgets.tabs.filter((tab) => tab.id !== id);
  const active_tab = widgets.active_tab === id ? (tabs[0]?.id ?? "") : widgets.active_tab;
  return { ...widgets, tabs, active_tab };
}

/** Moves a tab one place earlier (-1) or later (1), staying put at either end. */
export function move_tab(widgets: WidgetSidebarSettings, id: string, by: -1 | 1): WidgetSidebarSettings {
  return { ...widgets, tabs: shifted(widgets.tabs, widgets.tabs.findIndex((tab) => tab.id === id), by) };
}

/** A new widget at the foot of a tab: one of the shell's own kinds, or one an app offers. */
export function add_widget(widgets: WidgetSidebarSettings, tab_id: string, what: WidgetKind | AppWidget): WidgetSidebarSettings {
  const own = typeof what === "string";
  const id = fresh_id(own ? what : `${what.app_id}-${what.widget}`, widget_ids(widgets));
  const placed: PlacedWidget = own ? { id, kind: what, folded: false, data: what === "note" ? { text: "" } : {} } : { id, kind: "app", app: what, folded: false, data: {} };
  return { ...widgets, tabs: widgets.tabs.map((tab) => (tab.id === tab_id ? { ...tab, widgets: [...tab.widgets, placed] } : tab)) };
}

export function remove_widget(widgets: WidgetSidebarSettings, id: string): WidgetSidebarSettings {
  return { ...widgets, tabs: widgets.tabs.map((tab) => ({ ...tab, widgets: tab.widgets.filter((widget) => widget.id !== id) })) };
}

/** Moves a widget one place up (-1) or down (1) within its tab, staying put at either end. */
export function move_widget(widgets: WidgetSidebarSettings, id: string, by: -1 | 1): WidgetSidebarSettings {
  return {
    ...widgets,
    tabs: widgets.tabs.map((tab) => {
      const index = tab.widgets.findIndex((widget) => widget.id === id);
      return index === -1 ? tab : { ...tab, widgets: shifted(tab.widgets, index, by) };
    }),
  };
}

function shifted<Item>(items: Item[], index: number, by: -1 | 1): Item[] {
  const to = index + by;
  if (index < 0 || to < 0 || to >= items.length) return items;
  const next = [...items];
  const [item] = next.splice(index, 1);
  next.splice(to, 0, item as Item);
  return next;
}

/** The list with the item at `from` moved to `to`; out of range, the list as it was. For RowActions' moves. */
export function moved<Item>(items: Item[], from: number, to: number): Item[] {
  if (from < 0 || from >= items.length || to < 0 || to >= items.length || from === to) return items;
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as Item);
  return next;
}
