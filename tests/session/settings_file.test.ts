import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { SettingsFile, settings_path } from "../../src/session/settings_file.ts";
import { default_settings, moved, settings_from } from "../../src/shell/settings.ts";

const file_in = () => new SettingsFile(join(mkdtempSync(join(tmpdir(), "x-de-settings-")), "x-de", "shell.json"));

describe("settings_path", () => {
  it("keeps the shell's settings in X-DE's configuration folder", () => {
    expect(settings_path({ XDG_CONFIG_HOME: "/config" })).toBe("/config/x-de/shell.json");
    expect(settings_path({}).endsWith(join(".config", "x-de", "shell.json"))).toBe(true);
  });
});

describe("settings_from", () => {
  it("is the defaults when nothing was kept", () => {
    expect(settings_from(undefined)).toEqual(default_settings());
    expect(settings_from("nonsense")).toEqual(default_settings());
  });

  it("keeps the user's values, and fills in what is missing or damaged from the defaults", () => {
    const settings = settings_from({
      desktop: {
        layout: "sidebar",
        pinned: ["x-tasks", 3, "files"],
        dock: { edge: "top", icon_size: "big", autohide: true },
        sidebar: { edge: "right" },
        widgets: { edge: "middle", tabs: [{ id: "t", name: "Work", widgets: [{ id: "n", kind: "note", folded: true, data: { text: "hi" } }, { id: "x", kind: "radio", folded: false, data: {} }] }, "junk"], active_tab: "gone" },
        hot_corners: { top_left: "lock", top_right: "explode" },
        unknown: true,
      },
      phone: { navigation: "buttons" },
      glass: { order: ["clock", null], places: { "x-tasks": "other", files: "attic" }, unpin_after_seconds: 300, slide_seconds: "8" },
    });
    expect(settings.desktop.layout).toBe("sidebar");
    expect(settings.desktop.pinned).toEqual(["x-tasks", "files"]);
    expect(settings.desktop.dock).toEqual({ edge: "bottom", icon_size: 32, autohide: true });
    expect(settings.desktop.sidebar.edge).toBe("right");
    expect(settings.desktop.sidebar.width).toBe(240);
    expect(settings.desktop.widgets.edge).toBe("right");
    expect(settings.desktop.widgets.tabs).toEqual([{ id: "t", name: "Work", widgets: [{ id: "n", kind: "note", folded: true, data: { text: "hi" } }] }]);
    expect(settings.desktop.widgets.active_tab).toBe("t");
    expect(settings.desktop.hot_corners).toEqual({ top_left: "lock", top_right: "none", bottom_left: "none", bottom_right: "none" });
    expect("unknown" in settings.desktop).toBe(false);
    expect(settings.phone.navigation).toBe("buttons");
    expect(settings.glass.order).toEqual(["clock"]);
    expect(settings.glass.places).toEqual({ "x-tasks": "other" });
    expect(settings.glass.unpin_after_seconds).toBe(300);
    expect(settings.glass.slide_seconds).toBe(8);
  });

  it("keeps a wallpaper's colour only when it is one, and a fit only when the shell has it", () => {
    expect(settings_from({ appearance: { dark: true, wallpaper: { color: "#123456", image: "/p.png", fit: "contain" } } }).appearance).toEqual({ dark: true, do_not_disturb: false, wallpaper: { color: "#123456", image: "/p.png", fit: "contain" } });
    expect(settings_from({ appearance: { wallpaper: { color: "red; background: url(x)", fit: "tile" } } }).appearance.wallpaper).toEqual({ color: "#cbd5e1", image: "", fit: "cover" });
  });

  it("keeps the default tabs when none kept is whole, and a bad navigation or layout gives way", () => {
    const settings = settings_from({ desktop: { layout: "grid", widgets: { tabs: [] } }, phone: { navigation: "voice" }, glass: { unpin_after_seconds: "soon" } });
    expect(settings.desktop.layout).toBe("dock");
    expect(settings.desktop.widgets.tabs).toEqual(default_settings().desktop.widgets.tabs);
    expect(settings.phone.navigation).toBe("gestures");
    expect(settings.glass.unpin_after_seconds).toBeNull();
  });
});

describe("moved", () => {
  it("moves an item within the list, and leaves the list alone out of range", () => {
    expect(moved(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    const items = ["a", "b"];
    expect(moved(items, 1, 1)).toBe(items);
    expect(moved(items, 0, 5)).toBe(items);
    expect(moved(items, -1, 0)).toBe(items);
  });
});

describe("SettingsFile", () => {
  it("reads the defaults until settings are kept, then reads them back", () => {
    const file = file_in();
    expect(file.read()).toEqual(default_settings());
    const settings = default_settings();
    settings.desktop.layout = "sidebar";
    file.write(settings);
    expect(JSON.parse(readFileSync(file.path, "utf8")).desktop.layout).toBe("sidebar");
    expect(new SettingsFile(file.path).read().desktop.layout).toBe("sidebar");
  });

  it("writes only a change", () => {
    const file = file_in();
    const settings = default_settings();
    file.write(settings);
    writeFileSync(file.path, "left alone");
    file.write(settings);
    expect(readFileSync(file.path, "utf8")).toBe("left alone");
  });

  it("starts on the defaults from a damaged file, and says when settings cannot be kept", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const file = file_in();
    mkdirSync(join(file.path, ".."), { recursive: true });
    writeFileSync(file.path, "{ not json");
    expect(file.read()).toEqual(default_settings());
    expect(errors.mock.calls[0]?.[0]).toContain("could not be read");
    // A folder where the file should be cannot be replaced by a file.
    const blocked = new SettingsFile(join(file.path, "..", ".."));
    blocked.write(default_settings());
    expect(errors.mock.calls[1]?.[0]).toContain("could not be kept");
    errors.mockRestore();
  });
});
