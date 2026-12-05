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
