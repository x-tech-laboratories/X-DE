// The desktop shell's layer surfaces: which ones the settings and the open panel call for, where each sits on the
// screen, and what space it keeps clear of windows. Each surface is a WPE-Node window loading the shell's surface page.
// The layouts follow docs/shell.md: a top bar always, then the dock or the sidebar, and one panel at a time.

import type { WidgetWindowSpec } from "@x-tech-laboratories/x-app/app/widget_windows";

import type { DeviceInfo, Panel, TrayMenuItem, WidgetSlot } from "../shell/bridge.ts";
import { corners, type Corner, type ShellSettings } from "../shell/settings.ts";

/** A shell window's layer settings, as X-DE's shell module takes them under `wpeNode.shell` with `role: "layer"`. */
export interface LayerSettings {
  layer: "background" | "bottom" | "top" | "overlay";
  anchor?: ("top" | "bottom" | "left" | "right")[];
  /** Space kept clear of windows along the anchored edge; -1 ignores other surfaces' space. */
  exclusive_zone?: number;
  keyboard?: "none" | "exclusive" | "on_demand";
  /** From the top, right, bottom and left edges. */
  margin?: [number, number, number, number];
}

export type SurfaceName = "background" | "glass" | "phone_bar" | "phone_nav" | "home" | "bar" | "dock" | "sidebar" | "widgets" | "switcher" | "launcher" | "sheet" | "overview" | "tray" | "popups" | `corner_${Corner}`;

export interface Surface {
  name: SurfaceName;
  /** The size asked for; a surface anchored to two opposite edges fills between them whatever is asked. */
  width: number;
  height: number;
  layer: LayerSettings;
}

export const bar_height = 32;
/** The dock's strip: its icons, their padding and the dot under a running app's icon. */
export const dock_size = (icon_size: number) => icon_size + 40;
const corner_size = 4;
const collapsed_width = 48;
const panel_gap = 8;

const corner_anchors: Record<Corner, LayerSettings["anchor"]> = {
  top_left: ["top", "left"],
  top_right: ["top", "right"],
  bottom_left: ["bottom", "left"],
  bottom_right: ["bottom", "right"],
};

/** What else the desktop shows besides its parts and the panel: how many notifications pop up, and how many rows the
 *  open tray menu takes. */
export interface Showing {
  popups: number;
  tray_rows: number;
}

/** The rows a tray item's menu takes, a separator as a third of one, for the size of its surface. */
export function tray_menu_rows(menu: TrayMenuItem[]): number {
  return menu.reduce((rows, entry) => rows + (entry.type === "separator" ? 1 / 3 : entry.type === "submenu" ? 1 + tray_menu_rows(entry.submenu) : 1), 0);
}

const popup_height = 124;
const tray_row_height = 32;

/** The strip of the screen's edge the widget sidebar keeps clear of windows: its width, or its tab icons' collapsed;
 *  none while hidden. The window manager is told it with `reserve <edge> <width>`. */
export function widget_reserve(settings: ShellSettings): { edge: "left" | "right"; width: number } {
  const widgets = settings.desktop.widgets;
  return { edge: widgets.edge, width: widgets.shown ? (widgets.collapsed ? collapsed_width : widgets.width) : 0 };
}

/** The windows wanted of each app for its widgets in the sidebar, by the app's id. Each lies over its slot, on the
 *  sidebar's own layer, so what opens over the sidebar opens over it too; one with no slot in view is hidden. */
export function app_widget_windows(settings: ShellSettings, slots: WidgetSlot[]): Record<string, WidgetWindowSpec[]> {
  const widgets = settings.desktop.widgets;
  const wanted: Record<string, WidgetWindowSpec[]> = {};
  for (const placed of widgets.tabs.flatMap((tab) => tab.widgets)) {
    if (!placed.app) continue;
    const slot = widgets.shown && !widgets.collapsed ? slots.find((each) => each.id === placed.id) : undefined;
    const from_right = slot && widgets.edge === "right" ? widgets.width - slot.x - slot.width : 0;
    const from_left = slot && widgets.edge === "left" ? slot.x : 0;
    const layer: LayerSettings | null = slot ? { layer: "top", anchor: ["top", widgets.edge], exclusive_zone: -1, keyboard: "on_demand", margin: [bar_height + slot.y, from_right, 0, from_left] } : null;
    (wanted[placed.app.app_id] ??= []).push({
      id: placed.id,
      widget: placed.app.widget,
      place: "sidebar",
      size: placed.app.size,
      width: slot?.width ?? 0,
      height: slot?.height ?? 0,
      shell: layer && { role: "layer", namespace: "x-de-widget", ...layer },
    });
  }
  return wanted;
}

/** The surfaces the desktop shows now, the panel's last so it opens over the others. `peek` is the pointer over the
 *  collapsed widget sidebar, which widens it over the windows without moving them. */
export function desktop_surfaces(settings: ShellSettings, panel: Panel, device: DeviceInfo, peek = false, showing: Showing = { popups: 0, tray_rows: 0 }): Surface[] {
  const desktop = settings.desktop;
  const surfaces: Surface[] = [
    { name: "bar", width: device.width, height: bar_height, layer: { layer: "top", anchor: ["top", "left", "right"], exclusive_zone: bar_height, keyboard: "none" } },
    // The wallpaper fills the screen under everything, the space other surfaces keep included. It has a layer of its
    // own, so opening after the bar costs the bar nothing.
    { name: "background", width: device.width, height: device.height, layer: { layer: "background", anchor: ["top", "bottom", "left", "right"], exclusive_zone: -1, keyboard: "none" } },
  ];

  // The widget sidebar runs from under the bar to the screen's foot whatever space the other surfaces keep, since river
  // applies the zones of one layer in an order X-DE cannot set; it keeps its strip clear of windows through the window
  // manager instead (see widget_reserve). Collapsed, the strip is its tab icons'; under the pointer it widens over the
  // windows, as a surface changed in place.
  const widgets = desktop.widgets;
  const reserve = widget_reserve(settings);
  if (widgets.shown) {
    const width = widgets.collapsed && !(peek && widgets.widen_on_hover) ? collapsed_width : widgets.width;
    surfaces.push({ name: "widgets", width, height: device.height - bar_height, layer: { layer: "top", anchor: [widgets.edge, "top", "bottom"], exclusive_zone: -1, keyboard: "on_demand", margin: [bar_height, 0, 0, 0] } });
  }

  let side_width = 0;
  if (desktop.layout === "dock") {
    const size = dock_size(desktop.dock.icon_size);
    const edge = desktop.dock.edge;
    const across: LayerSettings["anchor"] = edge === "bottom" ? ["bottom", "left", "right"] : [edge, "top", "bottom"];
    const zone = desktop.dock.autohide ? 0 : size;
    // Beside the widget sidebar, so a bottom dock centres in the space left and a side dock keeps clear of it.
    const margin: [number, number, number, number] = [0, reserve.edge === "right" ? reserve.width : 0, 0, reserve.edge === "left" ? reserve.width : 0];
    surfaces.push({ name: "dock", width: edge === "bottom" ? device.width - reserve.width : size, height: edge === "bottom" ? size : device.height, layer: { layer: "top", anchor: across, exclusive_zone: zone, keyboard: "none", ...(reserve.width > 0 ? { margin } : {}) } });
  } else {
    side_width = desktop.sidebar.collapsed ? collapsed_width : desktop.sidebar.width;
    const edge = desktop.sidebar.edge;
    // The sidebar has a search field, so it takes the keyboard when clicked.
    surfaces.push({ name: "sidebar", width: side_width, height: device.height, layer: { layer: "top", anchor: [edge, "top", "bottom"], exclusive_zone: side_width, keyboard: "on_demand" } });
  }

  for (const corner of corners) {
    if (desktop.hot_corners[corner] === "none") continue;
    surfaces.push({ name: `corner_${corner}`, width: corner_size, height: corner_size, layer: { layer: "overlay", anchor: corner_anchors[corner], exclusive_zone: -1, keyboard: "none" } });
  }

  // New notifications pop up at the top right, under the top bar, over everything and taking no keyboard.
  const popups = Math.min(showing.popups, 3);
  if (popups > 0) {
    surfaces.push({ name: "popups", width: 340, height: popups * popup_height + (popups - 1) * panel_gap, layer: { layer: "overlay", anchor: ["top", "right"], keyboard: "none", margin: [panel_gap, panel_gap, 0, 0] } });
  }

  const left = desktop.layout === "sidebar" && desktop.sidebar.edge === "left" ? side_width : 0;
  if (panel === "launcher") {
    surfaces.push({ name: "launcher", width: 640, height: 480, layer: { layer: "overlay", anchor: ["top", "left"], keyboard: "exclusive", margin: [panel_gap, 0, 0, left + panel_gap] } });
  } else if (panel === "sheet") {
    // Centred over the space the widget sidebar leaves.
    const sheet_left = Math.max(0, Math.round((device.width - reserve.width - 760) / 2)) + (reserve.edge === "left" ? reserve.width : 0);
    surfaces.push({ name: "sheet", width: 760, height: 560, layer: { layer: "overlay", anchor: ["top", "left"], keyboard: "on_demand", margin: [panel_gap, 0, 0, sheet_left] } });
  } else if (panel === "tray") {
    // A tray item's menu drops from the top bar's status area, sized to its entries.
    surfaces.push({ name: "tray", width: 260, height: Math.ceil(showing.tray_rows * tray_row_height) + 2 * panel_gap, layer: { layer: "overlay", anchor: ["top", "right"], keyboard: "on_demand", margin: [panel_gap, panel_gap, 0, 0] } });
  } else if (panel === "switcher") {
    // Centred, as no edge is anchored, and holding the keyboard so letting go of Alt is heard.
    surfaces.push({ name: "switcher", width: Math.min(device.width - 64, 760), height: 200, layer: { layer: "overlay", keyboard: "exclusive" } });
  } else if (panel === "overview") {
    // The overview covers the windows but leaves the top bar and the dock or sidebar in view.
    const beside: [number, number, number, number] = [0, reserve.edge === "right" ? reserve.width : 0, 0, reserve.edge === "left" ? reserve.width : 0];
    surfaces.push({ name: "overview", width: device.width - reserve.width, height: device.height, layer: { layer: "top", anchor: ["top", "bottom", "left", "right"], keyboard: "exclusive", ...(reserve.width > 0 ? { margin: beside } : {}) } });
  }
  return surfaces;
}

/** The phone's status bar, and its navigation at the foot: a gesture handle or a bar of buttons. */
export const phone_bar_height = 28;
export const phone_nav_height = (navigation: ShellSettings["phone"]["navigation"]) => (navigation === "buttons" ? 44 : 20);

/** The surfaces the phone shows now, after docs/shell.md#phone: the status bar and the navigation keep their space, the
 *  launcher is the home screen on the layer under the apps, filling what the bars leave, and an app shown full screen
 *  covers it. The sheet drops over everything; the window switcher covers the apps between the bars. */
export function phone_surfaces(settings: ShellSettings, panel: Panel, device: DeviceInfo, popups = 0): Surface[] {
  const nav = phone_nav_height(settings.phone.navigation);
  const between = device.height - phone_bar_height - nav;
  const surfaces: Surface[] = [
    { name: "phone_bar", width: device.width, height: phone_bar_height, layer: { layer: "top", anchor: ["top", "left", "right"], exclusive_zone: phone_bar_height, keyboard: "none" } },
    { name: "phone_nav", width: device.width, height: nav, layer: { layer: "top", anchor: ["bottom", "left", "right"], exclusive_zone: nav, keyboard: "none" } },
    { name: "background", width: device.width, height: device.height, layer: { layer: "background", anchor: ["top", "bottom", "left", "right"], exclusive_zone: -1, keyboard: "none" } },
    // Its search field takes the keyboard when tapped.
    { name: "home", width: device.width, height: between, layer: { layer: "bottom", anchor: ["top", "bottom", "left", "right"], keyboard: "on_demand" } },
  ];
  const shown = Math.min(popups, 2);
  if (shown > 0) {
    surfaces.push({ name: "popups", width: device.width - 2 * panel_gap, height: shown * popup_height + (shown - 1) * panel_gap, layer: { layer: "overlay", anchor: ["top", "left", "right"], keyboard: "none", margin: [panel_gap, panel_gap, 0, panel_gap] } });
  }
  if (panel === "sheet") {
    surfaces.push({ name: "sheet", width: device.width, height: device.height, layer: { layer: "overlay", anchor: ["top", "bottom", "left", "right"], exclusive_zone: -1, keyboard: "on_demand" } });
  } else if (panel === "switcher") {
    surfaces.push({ name: "switcher", width: device.width, height: between, layer: { layer: "top", anchor: ["top", "bottom", "left", "right"], keyboard: "on_demand" } });
  }
  return surfaces;
}
