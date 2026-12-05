import { describe, expect, it } from "vitest";

import { desktop_surfaces, dock_size, tray_menu_rows } from "../../src/session/surfaces.ts";
import { default_settings } from "../../src/shell/settings.ts";

const screen = { class: "desktop" as const, width: 1920, height: 1080 };

describe("desktop_surfaces", () => {
  it("gives the dock layout a top bar, a dock and the hot corners in use, each keeping its space", () => {
    const surfaces = desktop_surfaces(default_settings(), "none", screen);
    expect(surfaces.map((surface) => surface.name)).toEqual(["bar", "dock", "widgets", "corner_top_left"]);
    expect(surfaces[0]?.layer).toEqual({ layer: "top", anchor: ["top", "left", "right"], exclusive_zone: 32, keyboard: "none" });
    expect(surfaces[1]?.layer).toMatchObject({ anchor: ["bottom", "left", "right"], exclusive_zone: dock_size(32) });
    expect(surfaces[3]?.layer).toEqual({ layer: "overlay", anchor: ["top", "left"], exclusive_zone: -1, keyboard: "none" });
  });

  it("puts a dock on a side edge, and keeps no space for one that hides", () => {
    const settings = default_settings();
    settings.desktop.dock = { edge: "left", icon_size: 48, autohide: true };
    const dock = desktop_surfaces(settings, "none", screen).find((surface) => surface.name === "dock");
    expect(dock).toMatchObject({ width: 88, height: 1080, layer: { anchor: ["left", "top", "bottom"], exclusive_zone: 0 } });
  });

  it("gives the sidebar layout a sidebar that takes the keyboard when clicked, and moves the launcher past it", () => {
    const settings = default_settings();
    settings.desktop.layout = "sidebar";
    const surfaces = desktop_surfaces(settings, "launcher", screen);
    expect(surfaces.find((surface) => surface.name === "sidebar")).toMatchObject({ width: 240, layer: { exclusive_zone: 240, keyboard: "on_demand" } });
    expect(surfaces.at(-1)).toMatchObject({ name: "launcher", layer: { layer: "overlay", keyboard: "exclusive", margin: [8, 0, 0, 248] } });
    settings.desktop.sidebar = { ...settings.desktop.sidebar, collapsed: true, edge: "right" };
    const collapsed = desktop_surfaces(settings, "launcher", screen);
    expect(collapsed.find((surface) => surface.name === "sidebar")?.width).toBe(48);
    expect(collapsed.at(-1)?.layer.margin).toEqual([8, 0, 0, 8]);
  });

  it("opens one panel at a time over the rest", () => {
    expect(desktop_surfaces(default_settings(), "sheet", screen).at(-1)).toMatchObject({ name: "sheet", layer: { anchor: ["top"], keyboard: "on_demand" } });
    expect(desktop_surfaces(default_settings(), "switcher", screen).at(-1)).toEqual({ name: "switcher", width: 760, height: 200, layer: { layer: "overlay", keyboard: "exclusive" } });
    expect(desktop_surfaces(default_settings(), "overview", screen).at(-1)).toMatchObject({ name: "overview", layer: { anchor: ["top", "bottom", "left", "right"], keyboard: "exclusive" } });
  });

  it("puts the widget sidebar on the top layer, keeping its width or its collapsed strip clear, and none when hidden", () => {
    const settings = default_settings();
    expect(desktop_surfaces(settings, "none", screen).find((surface) => surface.name === "widgets")).toEqual({
      name: "widgets",
      width: 280,
      height: 1080,
      layer: { layer: "top", anchor: ["right", "top", "bottom"], exclusive_zone: 280, keyboard: "on_demand" },
    });
    settings.desktop.widgets = { ...settings.desktop.widgets, collapsed: true, edge: "left" };
    expect(desktop_surfaces(settings, "none", screen).find((surface) => surface.name === "widgets")).toMatchObject({ width: 48, layer: { anchor: ["left", "top", "bottom"], exclusive_zone: 48 } });
    // Under the pointer the strip widens over the windows, keeping only its own width clear; unless that is turned off.
    expect(desktop_surfaces(settings, "none", screen, true).find((surface) => surface.name === "widgets")).toMatchObject({ width: 280, layer: { exclusive_zone: 48 } });
    settings.desktop.widgets.widen_on_hover = false;
    expect(desktop_surfaces(settings, "none", screen, true).find((surface) => surface.name === "widgets")?.width).toBe(48);
    settings.desktop.widgets.shown = false;
    expect(desktop_surfaces(settings, "none", screen).some((surface) => surface.name === "widgets")).toBe(false);
  });

  it("pops new notifications up at the top right, three at most, and drops a tray item's menu sized to its entries", () => {
    const settings = default_settings();
    const named = (name: string, showing: { popups: number; tray_rows: number }, panel: "none" | "tray" = "none") => desktop_surfaces(settings, panel, screen, false, showing).find((surface) => surface.name === name);
    expect(named("popups", { popups: 0, tray_rows: 0 })).toBeUndefined();
    expect(named("popups", { popups: 2, tray_rows: 0 })).toMatchObject({ width: 340, height: 256, layer: { layer: "overlay", anchor: ["top", "right"], keyboard: "none" } });
    expect(named("popups", { popups: 5, tray_rows: 0 })?.height).toBe(388);
    expect(named("tray", { popups: 0, tray_rows: 3 }, "tray")).toMatchObject({ width: 260, height: 112, layer: { layer: "overlay", anchor: ["top", "right"], keyboard: "on_demand" } });
    const entry = (id: number, type: "normal" | "separator" | "submenu", submenu: never[] | ReturnType<typeof Object>[] = []) => ({ id, type, label: "", enabled: true, checked: false, submenu });
    expect(tray_menu_rows([entry(1, "normal"), entry(2, "separator"), entry(3, "separator"), entry(4, "separator"), entry(5, "submenu", [entry(6, "normal")])])).toBe(4);
  });
});
