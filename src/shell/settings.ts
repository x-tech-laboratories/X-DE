// The shell's settings, with their defaults. Each layout reads only its own part. See docs/shell.md.

export type DesktopLayout = "dock" | "sidebar";
export type PhoneNavigation = "gestures" | "buttons";
export type Corner = "top_left" | "top_right" | "bottom_left" | "bottom_right";
export type CornerAction = "overview" | "launcher" | "sheet" | "show_desktop" | "lock" | "none";
/** Where an app is on Glass: its slide comes up by itself, only when swiped to, or it is listed in Other apps. */
export type SlidePlace = "slideshow" | "swipe_only" | "other";

/** The shell's own widgets. Apps' widgets join these once X-App defines them; see docs/shell.md#widgets. */
export type WidgetKind = "clock" | "timer" | "note";
export const widget_kinds: WidgetKind[] = ["clock", "timer", "note"];

/** One widget placed in the widget sidebar: which kind, folded under its header or not, and its own settings. */
export interface PlacedWidget {
  id: string;
  kind: WidgetKind;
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

export interface ShellSettings {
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

/** A new widget of `kind` at the foot of a tab. */
export function add_widget(widgets: WidgetSidebarSettings, tab_id: string, kind: WidgetKind): WidgetSidebarSettings {
  const id = fresh_id(kind, widget_ids(widgets));
  const data = kind === "note" ? { text: "" } : {};
  return { ...widgets, tabs: widgets.tabs.map((tab) => (tab.id === tab_id ? { ...tab, widgets: [...tab.widgets, { id, kind, folded: false, data }] } : tab)) };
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
