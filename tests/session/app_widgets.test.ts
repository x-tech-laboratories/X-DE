import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { WidgetWindowSpec } from "@x-tech-laboratories/x-app/app/widget_windows";
import type { WidgetSpec } from "@x-tech-laboratories/x-app/app/widgets";
import { describe, expect, it, vi } from "vitest";

import { AppWidgets, widget_offers_path, WidgetOffers } from "../../src/session/app_widgets.ts";
import type { AppInfo } from "../../src/shell/bridge.ts";

const pad: WidgetSpec = { id: "pad", name: "Pad", sizes: ["fill", "tall"], places: ["sidebar"] };
const window = (shell: WidgetWindowSpec["shell"]): WidgetWindowSpec => ({ id: "x-pad-pad", widget: "pad", place: "sidebar", size: "fill", width: 280, height: 400, shell });
const app = (id: string, name: string): AppInfo => ({ id, name, home: null, input: [], system: false });

describe("WidgetOffers", () => {
  it("keeps what each app offers, and lists those for the sidebar of the apps X-DE runs", () => {
    const path = join(mkdtempSync(join(tmpdir(), "x-de-offers-")), "x-de", "app_widgets.json");
    const offers = new WidgetOffers(path);
    offers.set("x-pad", { name: "X-Pad", widgets: [pad, { ...pad, id: "card", places: ["glass"] }] });
    offers.set("x-tasks", { name: "X-Tasks", widgets: [pad] });

    const again = new WidgetOffers(path);

    expect(again.for_sidebar([app("x-pad", "x-pad")])).toEqual([{ app_id: "x-pad", app_name: "X-Pad", widget: "pad", name: "Pad", size: "fill" }]);
  });

  it("starts empty on a damaged file, and leaves out what is no widget", () => {
    const path = join(mkdtempSync(join(tmpdir(), "x-de-offers-")), "app_widgets.json");
    writeFileSync(path, "{");
    expect(new WidgetOffers(path).for_sidebar([app("x-pad", "X-Pad")])).toEqual([]);
    writeFileSync(path, JSON.stringify({ "x-pad": { name: "X-Pad", widgets: [{ id: "pad" }, pad] }, "x-tasks": "none" }));
    expect(new WidgetOffers(path).for_sidebar([app("x-pad", "X-Pad"), app("x-tasks", "X-Tasks")])).toHaveLength(1);
  });

  it("writes only what changed, beside the shell's settings", () => {
    expect(widget_offers_path({ XDG_CONFIG_HOME: "/config" })).toBe("/config/x-de/app_widgets.json");
    const path = join(mkdtempSync(join(tmpdir(), "x-de-offers-")), "app_widgets.json");
    const offers = new WidgetOffers(path);
    offers.set("x-pad", { name: "X-Pad", widgets: [pad] });
    writeFileSync(path, "kept");
    offers.set("x-pad", { name: "X-Pad", widgets: [pad] });
    expect(readFileSync(path, "utf8")).toBe("kept");
  });
});

describe("AppWidgets", () => {
  function setup() {
    const running = new Set<string>();
    const send = vi.fn();
    const start = vi.fn((app_id: string) => void running.add(app_id));
    const offered = vi.fn();
    return { running, send, start, offered, widgets: new AppWidgets({ running: (app_id) => running.has(app_id), send, start, offered }) };
  }

  it("starts an app once one of its widgets is in view, and tells it the windows once it listens", () => {
    const { widgets, start, send, offered } = setup();
    widgets.want({ "x-pad": [window(null)] });
    expect(start).not.toHaveBeenCalled();
    widgets.want({ "x-pad": [window({ role: "layer" })] });
    expect(start).toHaveBeenCalledExactlyOnceWith("x-pad");
    expect(send).not.toHaveBeenCalled();

    widgets.message("x-pad", { app_name: "X-Pad", widgets_offered: [pad] });

    expect(offered).toHaveBeenCalledWith("x-pad", { name: "X-Pad", widgets: [pad] });
    expect(send).toHaveBeenCalledExactlyOnceWith("x-pad", { widget_windows: [window({ role: "layer" })] });
  });

  it("tells only the apps whose windows changed, and an app whose last widget went", () => {
    const { widgets, send } = setup();
    widgets.message("x-pad", { app_name: "X-Pad", widgets_offered: [pad] });
    widgets.message("x-tasks", { app_name: "X-Pad", widgets_offered: [pad] });
    widgets.want({ "x-pad": [window(null)], "x-tasks": [window(null)] });
    send.mockClear();

    widgets.want({ "x-tasks": [window(null)] });

    expect(send).toHaveBeenCalledExactlyOnceWith("x-pad", { widget_windows: [] });
  });

  it("opens the window of an app launched while it runs only for its widgets, once it listens", () => {
    const { widgets, send } = setup();
    widgets.open_app("x-pad");
    expect(send).not.toHaveBeenCalled();
    widgets.message("x-pad", { app_name: "X-Pad", widgets_offered: [pad] });
    expect(send).toHaveBeenCalledExactlyOnceWith("x-pad", { open_app: true });
    widgets.open_app("x-pad");
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("leaves an app that ended closed until its widgets change, and ignores other messages", () => {
    const { widgets, running, start, send } = setup();
    widgets.message("x-pad", { something: "else" });
    widgets.want({ "x-pad": [window({ role: "layer" })] });
    running.delete("x-pad");
    widgets.ended("x-pad");
    widgets.want({ "x-pad": [window({ role: "layer" })] });
    expect(start).toHaveBeenCalledOnce();
    widgets.want({ "x-pad": [{ ...window({ role: "layer" }), height: 300 }] });
    expect(start).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalled();
  });
});
