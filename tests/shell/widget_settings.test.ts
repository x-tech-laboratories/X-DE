import { describe, expect, it } from "vitest";

import { add_tab, add_widget, default_settings, fresh_id, move_tab, move_widget, remove_tab, remove_widget, rename_tab } from "../../shell/settings.ts";

const widgets = () => default_settings().desktop.widgets;

describe("changing the widget sidebar", () => {
  it("makes ids that are not taken", () => {
    expect(fresh_id("tab", [])).toBe("tab");
    expect(fresh_id("tab", ["tab", "tab-2"])).toBe("tab-3");
  });

  it("adds, renames, moves and removes tabs, keeping the last one", () => {
    let sidebar = add_tab(widgets(), "Work");
    expect(sidebar.tabs.map((tab) => tab.id)).toEqual(["today", "tab"]);
    expect(sidebar.active_tab).toBe("tab");
    sidebar = rename_tab(sidebar, "tab", "Office");
    expect(sidebar.tabs[1]?.name).toBe("Office");
    sidebar = move_tab(sidebar, "tab", -1);
    expect(sidebar.tabs.map((tab) => tab.id)).toEqual(["tab", "today"]);
    expect(move_tab(sidebar, "tab", -1)).toEqual(sidebar);
    expect(move_tab(sidebar, "nothing", 1)).toEqual(sidebar);
    sidebar = remove_tab(sidebar, "tab");
    expect(sidebar.tabs.map((tab) => tab.id)).toEqual(["today"]);
    expect(sidebar.active_tab).toBe("today");
    expect(remove_tab(sidebar, "today")).toBe(sidebar);
    const kept = remove_tab({ ...add_tab(widgets(), "Work"), active_tab: "today" }, "tab");
    expect(kept.active_tab).toBe("today");
  });

  it("adds, moves and removes widgets within their tab", () => {
    let sidebar = add_widget(widgets(), "today", "clock");
    expect(sidebar.tabs[0]?.widgets.map((widget) => widget.id)).toEqual(["clock", "timer", "note", "clock-2"]);
    expect(add_widget(widgets(), "today", "note").tabs[0]?.widgets.at(-1)?.data).toEqual({ text: "" });
    sidebar = move_widget(sidebar, "clock-2", -1);
    expect(sidebar.tabs[0]?.widgets.map((widget) => widget.id)).toEqual(["clock", "timer", "clock-2", "note"]);
    expect(move_widget(sidebar, "clock", -1).tabs[0]?.widgets[0]?.id).toBe("clock");
    sidebar = remove_widget(sidebar, "timer");
    expect(sidebar.tabs[0]?.widgets.map((widget) => widget.id)).toEqual(["clock", "clock-2", "note"]);
  });
});
