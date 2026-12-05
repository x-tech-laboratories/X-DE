// The desktop shell's layer surfaces: which ones the settings and the open panel call for, where each sits on the
// screen, and what space it keeps clear of windows. Each surface is a WPE-Node window loading the shell's surface page.
// The layouts follow docs/shell.md: a top bar always, then the dock or the sidebar, and one panel at a time.

import type { DeviceInfo, Panel, TrayMenuItem } from "../shell/bridge.ts";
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

export type SurfaceName = "bar" | "dock" | "sidebar" | "widgets" | "switcher" | "launcher" | "sheet" | "overview" | "tray" | "popups" | `corner_${Corner}`;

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

/** The surfaces the desktop shows now, the panel's last so it opens over the others. `peek` is the pointer over the
 *  collapsed widget sidebar, which widens it over the windows without moving them. */
export function desktop_surfaces(settings: ShellSettings, panel: Panel, device: DeviceInfo, peek = false, showing: Showing = { popups: 0, tray_rows: 0 }): Surface[] {
  const desktop = settings.desktop;
  const surfaces: Surface[] = [
    { name: "bar", width: device.width, height: bar_height, layer: { layer: "top", anchor: ["top", "left", "right"], exclusive_zone: bar_height, keyboard: "none" } },
  ];

  let side_width = 0;
  if (desktop.layout === "dock") {
    const size = dock_size(desktop.dock.icon_size);
    const edge = desktop.dock.edge;
    const across: LayerSettings["anchor"] = edge === "bottom" ? ["bottom", "left", "right"] : [edge, "top", "bottom"];
    const zone = desktop.dock.autohide ? 0 : size;
    surfaces.push({ name: "dock", width: edge === "bottom" ? device.width : size, height: edge === "bottom" ? size : device.height, layer: { layer: "top", anchor: across, exclusive_zone: zone, keyboard: "none" } });
  } else {
    side_width = desktop.sidebar.collapsed ? collapsed_width : desktop.sidebar.width;
    const edge = desktop.sidebar.edge;
    // The sidebar has a search field, so it takes the keyboard when clicked.
    surfaces.push({ name: "sidebar", width: side_width, height: device.height, layer: { layer: "top", anchor: [edge, "top", "bottom"], exclusive_zone: side_width, keyboard: "on_demand" } });
  }

  // The widget sidebar sits on the top layer, opened after the bar: river keeps the space of the bottom layer before the
  // top layer's, and on one layer in the order the surfaces opened, so this way the bar spans the screen and the sidebar
  // starts under it. Collapsed, it keeps only its strip of tab icons clear; under the pointer it widens over the windows,
  // as a surface changed in place, while its zone stays the strip's.
  const widgets = desktop.widgets;
  if (widgets.shown) {
    const zone = widgets.collapsed ? collapsed_width : widgets.width;
    const width = widgets.collapsed && !(peek && widgets.widen_on_hover) ? collapsed_width : widgets.width;
    surfaces.push({ name: "widgets", width, height: device.height, layer: { layer: "top", anchor: [widgets.edge, "top", "bottom"], exclusive_zone: zone, keyboard: "on_demand" } });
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
    surfaces.push({ name: "sheet", width: 760, height: 560, layer: { layer: "overlay", anchor: ["top"], keyboard: "on_demand", margin: [panel_gap, 0, 0, 0] } });
  } else if (panel === "tray") {
    // A tray item's menu drops from the top bar's status area, sized to its entries.
    surfaces.push({ name: "tray", width: 260, height: Math.ceil(showing.tray_rows * tray_row_height) + 2 * panel_gap, layer: { layer: "overlay", anchor: ["top", "right"], keyboard: "on_demand", margin: [panel_gap, panel_gap, 0, 0] } });
  } else if (panel === "switcher") {
    // Centred, as no edge is anchored, and holding the keyboard so letting go of Alt is heard.
    surfaces.push({ name: "switcher", width: Math.min(device.width - 64, 760), height: 200, layer: { layer: "overlay", keyboard: "exclusive" } });
  } else if (panel === "overview") {
    // The overview covers the windows but leaves the top bar and the dock or sidebar in view.
    surfaces.push({ name: "overview", width: device.width, height: device.height, layer: { layer: "top", anchor: ["top", "bottom", "left", "right"], keyboard: "exclusive" } });
  }
  return surfaces;
}
