// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "@x-tech-laboratories/x-app/web/react/test_stubs";

import { SettingsApp } from "../../shell/settings/SettingsApp.tsx";
import { StandInBridge } from "../../shell/stand_in.ts";
import { Surface } from "../../shell/surface/Surface.tsx";

afterEach(cleanup);

const setup = () => {
  const bridge = new StandInBridge({ device: "desktop" });
  render(<SettingsApp bridge={bridge} />);
  const settings = () => bridge.state().settings;
  const pick = (label: string, value: string) => act(() => void fireEvent.change(screen.getByRole("combobox", { name: label }), { target: { value } }));
  // A switch ignores clicks until its change is saved, which takes a moment even here.
  const flip = (label: string) => act(async () => void fireEvent.click(screen.getByRole("switch", { name: label })));
  const press = (name: string) => act(() => void fireEvent.click(screen.getByRole("button", { name })));
  return { bridge, settings, pick, flip, press };
};

describe("the Settings app", () => {
  it("changes the desktop's layout, dock and sidebar", async () => {
    const { settings, pick, flip, press } = setup();
    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
    pick("Dock's edge", "left");
    expect(settings().desktop.dock.edge).toBe("left");
    press("More icon size");
    expect(settings().desktop.dock.icon_size).toBe(36);
    await flip("Hide the dock");
    expect(settings().desktop.dock.autohide).toBe(true);

    act(() => void fireEvent.click(screen.getByRole("radio", { name: "Top bar and sidebar" })));
    expect(settings().desktop.layout).toBe("sidebar");
    pick("Sidebar's edge", "right");
    press("Less sidebar's width");
    await flip("Group an app's windows");
    await flip("Start the sidebar collapsed");
    expect(settings().desktop.sidebar).toEqual({ edge: "right", width: 220, collapsed: true, group_windows: false });
  });

  it("orders, unpins and pins apps", () => {
    const { settings, pick, press } = setup();
    const first = settings().desktop.pinned;
    press(`Unpin X-Tasks`);
    expect(settings().desktop.pinned).toEqual(first.filter((id) => id !== "x-tasks"));
    pick("Pin an app", "x-tasks");
    expect(settings().desktop.pinned.at(-1)).toBe("x-tasks");
    const pinned = screen.getByText("Pinned apps", { selector: "h3" }).closest("section") as HTMLElement;
    act(() => void fireEvent.click(within(pinned).getAllByRole("button", { name: "Move up" })[1] as HTMLElement));
    expect(settings().desktop.pinned[0]).toBe(first[2]);
    pick("Pin an app", "");
    expect(settings().desktop.pinned).toHaveLength(first.length);
  });

  it("sets what each hot corner does, and how long it waits", () => {
    const { settings, pick, press } = setup();
    pick("Bottom right corner", "lock");
    expect(settings().desktop.hot_corners.bottom_right).toBe("lock");
    press("More wait before acting");
    expect(settings().desktop.corner_delay_ms).toBe(200);
  });

  it("changes the widget sidebar, its tabs and their widgets", async () => {
    const { settings, pick, flip, press } = setup();
    const widgets = () => settings().desktop.widgets;
    await flip("Show the widget sidebar");
    pick("Widget sidebar's edge", "left");
    press("More widget sidebar's width");
    await flip("Start the widget sidebar collapsed");
    await flip("Widen when pointed at");
    expect(widgets()).toMatchObject({ shown: false, edge: "left", width: 300, collapsed: true, widen_on_hover: false });

    // The only tab cannot be removed.
    expect(screen.queryByRole("button", { name: "Remove tab Today" })).toBeNull();
    pick("Add a widget to Today", "note");
    expect(widgets().tabs[0]?.widgets.map((widget) => widget.id)).toEqual(["clock", "timer", "note", "note-2"]);
    pick("Add a widget to Today", "x-pad/pad");
    expect(widgets().tabs[0]?.widgets.at(-1)).toMatchObject({ id: "x-pad-pad", kind: "app" });
    press("Remove Pad from Today");
    pick("Add a widget to Today", "");
    press("Remove Clock from Today");
    const tab = screen.getByLabelText("Name of tab Today").closest(".x_de_settings_tab") as HTMLElement;
    act(() => void fireEvent.click(within(tab).getAllByRole("button", { name: "Move down" })[1] as HTMLElement));
    // The first Move down is the tab's own; the next is the timer's.
    expect(widgets().tabs[0]?.widgets.map((widget) => widget.id)).toEqual(["note", "timer", "note-2"]);

    const name = screen.getByLabelText("Name of tab Today") as HTMLInputElement;
    act(() => {
      fireEvent.change(name, { target: { value: "  " } });
      fireEvent.blur(name);
    });
    expect(widgets().tabs[0]?.name).toBe("Today");
    act(() => {
      fireEvent.change(name, { target: { value: "Desk" } });
      fireEvent.blur(name);
    });
    expect(widgets().tabs[0]?.name).toBe("Desk");

    const new_tab = screen.getByLabelText("New tab's name");
    act(() => void fireEvent.submit(new_tab.closest("form") as HTMLFormElement));
    expect(widgets().tabs).toHaveLength(1);
    act(() => void fireEvent.change(new_tab, { target: { value: "Work" } }));
    press("Add tab");
    expect(widgets().tabs.map((tab) => tab.name)).toEqual(["Desk", "Work"]);
    const work = screen.getByLabelText("Name of tab Work").closest(".x_de_settings_tab") as HTMLElement;
    act(() => void fireEvent.click(within(work).getByRole("button", { name: "Move up" })));
    expect(widgets().tabs.map((tab) => tab.name)).toEqual(["Work", "Desk"]);
    act(() => void fireEvent.click(within(work).getByRole("button", { name: "Move down" })));
    expect(widgets().tabs.map((tab) => tab.name)).toEqual(["Desk", "Work"]);
    press("Remove tab Work");
    expect(widgets().tabs.map((tab) => tab.name)).toEqual(["Desk"]);
  });

  it("sets the phone's navigation and Glass's slideshow", async () => {
    const { settings, pick, flip, press } = setup();
    act(() => void fireEvent.click(screen.getByRole("radio", { name: "Buttons" })));
    expect(settings().phone.navigation).toBe("buttons");
    press("More each slide shows for");
    await flip("Move on by itself");
    await flip("Reverse swipes");
    pick("Unpin an app left alone", "300");
    expect(settings().glass).toMatchObject({ slide_seconds: 9, auto_advance: false, reverse_swipes: true, unpin_after_seconds: 300 });
    pick("Unpin an app left alone", "never");
    expect(settings().glass.unpin_after_seconds).toBeNull();
    pick("Where X-Tasks is", "other");
    expect(settings().glass.places["x-tasks"]).toBe("other");
    const glass = screen.getByText("Glass", { selector: "h3" }).closest("section") as HTMLElement;
    act(() => void fireEvent.click(within(glass).getAllByRole("button", { name: "Move up" })[1] as HTMLElement));
    expect(settings().glass.order.slice(0, 2)).toEqual(["x-tasks", "clock"]);
  });

  it("sets the theme, do not disturb and the wallpaper", async () => {
    const { settings, flip, pick } = setup();
    await flip("Dark theme");
    await flip("Do not disturb");
    expect(settings().appearance).toMatchObject({ dark: true, do_not_disturb: true });
    act(() => void fireEvent.click(screen.getByRole("radio", { name: "#1e3a5f" })));
    expect(settings().appearance.wallpaper.color).toBe("#1e3a5f");
    const path = screen.getByLabelText("Wallpaper picture");
    act(() => {
      fireEvent.change(path, { target: { value: " /pictures/hills.png " } });
      fireEvent.blur(path);
    });
    expect(settings().appearance.wallpaper.image).toBe("/pictures/hills.png");
    pick("Picture fit", "center");
    expect(settings().appearance.wallpaper.fit).toBe("center");
    // The preview has no file dialog, so Browse leaves the picture as it is.
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Browse…" })));
    expect(settings().appearance.wallpaper.image).toBe("/pictures/hills.png");
  });

  it("lists the trusted apps, and stops trusting one", () => {
    const { bridge } = setup();
    expect(screen.getByText("(not installed there now)", { exact: false })).toBeTruthy();
    act(() => void fireEvent.click(screen.getAllByRole("button", { name: "Stop trusting" })[0] as HTMLElement));
    expect(bridge.state().trusted.map((app) => app.id)).toEqual(["old-tool"]);
  });

  it("lists the apps waiting to be trusted, with Trust and Reject", () => {
    const { bridge } = setup();
    expect(screen.getByText(/Ran on its own from \/home\/sam\/Apps\/x-budget/)).toBeTruthy();
    act(() => void fireEvent.click(screen.getByRole("button", { name: "Trust" })));
    expect(bridge.state().trust_offers).toEqual([]);
    expect(bridge.state().trusted.map((app) => app.name)).toContain("X-Budget");
  });

  it("rejects an app waiting to be trusted", () => {
    const { bridge } = setup();
    act(() => void fireEvent.click(screen.getByRole("button", { name: "Reject" })));
    expect(bridge.state().trust_offers).toEqual([]);
    expect(bridge.state().trusted.map((app) => app.name)).not.toContain("X-Budget");
    bridge.answer_trust(1, true);
  });

  it("says how an app comes to be trusted when none is", () => {
    const bridge = new StandInBridge({ device: "desktop" });
    bridge.untrust("x-notes");
    bridge.untrust("old-tool");
    render(<Surface name="settings" bridge={bridge} />);
    expect(screen.getByText(/x-de trust adds one from a terminal/)).toBeTruthy();
  });
});
