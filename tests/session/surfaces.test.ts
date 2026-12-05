import { describe, expect, it } from "vitest";

import { desktop_surfaces, dock_size } from "../../src/session/surfaces.ts";
import { default_settings } from "../../src/shell/settings.ts";

const screen = { class: "desktop" as const, width: 1920, height: 1080 };

describe("desktop_surfaces", () => {
  it("gives the dock layout a top bar, a dock and the hot corners in use, each keeping its space", () => {
    const surfaces = desktop_surfaces(default_settings(), "none", screen);
    expect(surfaces.map((surface) => surface.name)).toEqual(["bar", "dock", "corner_top_left"]);
    expect(surfaces[0]?.layer).toEqual({ layer: "top", anchor: ["top", "left", "right"], exclusive_zone: 32, keyboard: "none" });
    expect(surfaces[1]?.layer).toMatchObject({ anchor: ["bottom", "left", "right"], exclusive_zone: dock_size(32) });
    expect(surfaces[2]?.layer).toEqual({ layer: "overlay", anchor: ["top", "left"], exclusive_zone: -1, keyboard: "none" });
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
    expect(desktop_surfaces(default_settings(), "overview", screen).at(-1)).toMatchObject({ name: "overview", layer: { anchor: ["top", "bottom", "left", "right"], keyboard: "exclusive" } });
  });
});
