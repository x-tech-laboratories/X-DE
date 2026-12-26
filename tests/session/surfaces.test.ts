import { describe, expect, it } from "vitest";

import { app_widget_windows, desktop_surfaces, dock_size, phone_surfaces, tray_menu_rows, widget_reserve } from "../../src/session/surfaces.ts";
import { add_widget, default_settings, with_widgets, type AppWidget } from "../../src/shell/settings.ts";

const screen = { class: "desktop" as const, width: 1920, height: 1080 };

describe("desktop_surfaces", () => {
  it("gives the dock layout a top bar, a dock and the hot corners in use, each keeping its space", () => {
    const surfaces = desktop_surfaces(default_settings(), "none", screen);
    expect(surfaces.map((surface) => surface.name)).toEqual(["bar", "background", "widgets", "dock", "corner_top_left"]);
    expect(surfaces[0]?.layer).toEqual({ layer: "top", anchor: ["top", "left", "right"], exclusive_zone: 32, keyboard: "none" });
    // The wallpaper fills the whole screen under everything.
    expect(surfaces[1]).toMatchObject({ width: 1920, height: 1080, layer: { layer: "background", anchor: ["top", "bottom", "left", "right"], exclusive_zone: -1 } });
    expect(surfaces[3]?.layer).toMatchObject({ anchor: ["bottom", "left", "right"], exclusive_zone: dock_size(32) });
    expect(surfaces[4]?.layer).toEqual({ layer: "overlay", anchor: ["top", "left"], exclusive_zone: -1, keyboard: "none" });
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
    // The sheet and the overview keep to the space the widget sidebar leaves: 1920 less 280, the sheet centred in it.
    expect(desktop_surfaces(default_settings(), "sheet", screen).at(-1)).toMatchObject({ name: "sheet", layer: { anchor: ["top", "left"], keyboard: "on_demand", margin: [8, 0, 0, 440] } });
    const left = default_settings();
    left.desktop.widgets.edge = "left";
    expect(desktop_surfaces(left, "sheet", screen).at(-1)?.layer.margin).toEqual([8, 0, 0, 720]);
    expect(desktop_surfaces(left, "overview", screen).at(-1)?.layer.margin).toEqual([0, 0, 0, 280]);
    left.desktop.widgets.shown = false;
    expect(desktop_surfaces(left, "overview", screen).at(-1)?.layer.margin).toBeUndefined();
    expect(desktop_surfaces(default_settings(), "switcher", screen).at(-1)).toEqual({ name: "switcher", width: 760, height: 200, layer: { layer: "overlay", keyboard: "exclusive" } });
    expect(desktop_surfaces(default_settings(), "overview", screen).at(-1)).toMatchObject({ name: "overview", width: 1640, layer: { anchor: ["top", "bottom", "left", "right"], keyboard: "exclusive", margin: [0, 280, 0, 0] } });
  });

  it("runs the widget sidebar from under the bar to the screen's foot, reserving its width or its collapsed strip, and none when hidden", () => {
    const settings = default_settings();
    expect(desktop_surfaces(settings, "none", screen).find((surface) => surface.name === "widgets")).toEqual({
      name: "widgets",
      width: 280,
      height: 1048,
      layer: { layer: "top", anchor: ["right", "top", "bottom"], exclusive_zone: -1, keyboard: "on_demand", margin: [32, 0, 0, 0] },
    });
    expect(widget_reserve(settings)).toEqual({ edge: "right", width: 280 });
    // The dock centres in the space the sidebar leaves.
    expect(desktop_surfaces(settings, "none", screen).find((surface) => surface.name === "dock")).toMatchObject({ width: 1640, layer: { margin: [0, 280, 0, 0] } });
    settings.desktop.widgets = { ...settings.desktop.widgets, collapsed: true, edge: "left" };
    expect(desktop_surfaces(settings, "none", screen).find((surface) => surface.name === "widgets")).toMatchObject({ width: 48, layer: { anchor: ["left", "top", "bottom"] } });
    expect(widget_reserve(settings)).toEqual({ edge: "left", width: 48 });
    expect(desktop_surfaces(settings, "none", screen).find((surface) => surface.name === "dock")).toMatchObject({ layer: { margin: [0, 0, 0, 48] } });
    // Under the pointer the strip widens over the windows, its reservation staying the strip's; unless that is turned off.
    expect(desktop_surfaces(settings, "none", screen, true).find((surface) => surface.name === "widgets")).toMatchObject({ width: 280 });
    settings.desktop.widgets.widen_on_hover = false;
    expect(desktop_surfaces(settings, "none", screen, true).find((surface) => surface.name === "widgets")?.width).toBe(48);
    settings.desktop.widgets.shown = false;
    expect(desktop_surfaces(settings, "none", screen).some((surface) => surface.name === "widgets")).toBe(false);
    expect(widget_reserve(settings).width).toBe(0);
    expect(desktop_surfaces(settings, "none", screen).find((surface) => surface.name === "dock")?.layer.margin).toBeUndefined();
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

describe("phone_surfaces", () => {
  const phone = { class: "phone" as const, width: 360, height: 720 };

  it("keeps the status bar's and the handle's space, with home under the apps between them", () => {
    const surfaces = phone_surfaces(default_settings(), "none", phone);
    expect(surfaces.map((surface) => surface.name)).toEqual(["phone_bar", "phone_nav", "background", "home"]);
    expect(surfaces[0]?.layer).toMatchObject({ layer: "top", anchor: ["top", "left", "right"], exclusive_zone: 28 });
    expect(surfaces[1]?.layer).toMatchObject({ layer: "top", anchor: ["bottom", "left", "right"], exclusive_zone: 20 });
    expect(surfaces[3]).toMatchObject({ height: 672, layer: { layer: "bottom", keyboard: "on_demand" } });
  });

  it("gives the buttons 44 px, and opens the sheet over everything and the switcher over the apps", () => {
    const settings = default_settings();
    settings.phone.navigation = "buttons";
    expect(phone_surfaces(settings, "none", phone)[1]?.height).toBe(44);
    expect(phone_surfaces(settings, "sheet", phone).at(-1)).toMatchObject({ name: "sheet", layer: { layer: "overlay", exclusive_zone: -1 } });
    expect(phone_surfaces(settings, "switcher", phone).at(-1)).toMatchObject({ name: "switcher", height: 648, layer: { layer: "top" } });
  });

  it("drops at most two notifications across the top", () => {
    expect(phone_surfaces(default_settings(), "none", phone, 5).at(-1)).toMatchObject({ name: "popups", width: 344, layer: { anchor: ["top", "left", "right"] } });
  });
});

describe("app_widget_windows", () => {
  const pad: AppWidget = { app_id: "x-pad", app_name: "X-Pad", widget: "pad", name: "Pad", size: "fill" };
  const settings = (part = {}) => with_widgets(default_settings(), (widgets) => ({ ...add_widget(widgets, widgets.tabs[0]!.id, pad), width: 320, ...part }));
  const slot = { id: "x-pad-pad", x: 13, y: 200, width: 294, height: 400 };

  it("lays an app's window over its slot, from the edge the sidebar is on and under the top bar", () => {
    expect(app_widget_windows(settings({ edge: "right" }), [slot])).toEqual({
      "x-pad": [{ id: "x-pad-pad", widget: "pad", place: "sidebar", size: "fill", width: 294, height: 400, shell: { role: "layer", namespace: "x-de-widget", layer: "top", anchor: ["top", "right"], exclusive_zone: -1, keyboard: "on_demand", margin: [232, 13, 0, 0] } }],
    });
    expect(app_widget_windows(settings({ edge: "left" }), [slot])["x-pad"]?.[0]?.shell).toMatchObject({ anchor: ["top", "left"], margin: [232, 0, 0, 13] });
  });

  it("hides it with no slot in view, and while the sidebar is hidden or collapsed", () => {
    for (const [part, slots] of [[{}, []], [{ shown: false }, [slot]], [{ collapsed: true }, [slot]]] as const) {
      expect(app_widget_windows(settings(part), [...slots])["x-pad"]?.[0]?.shell).toBeNull();
    }
    expect(app_widget_windows(default_settings(), [slot])).toEqual({});
  });
});
