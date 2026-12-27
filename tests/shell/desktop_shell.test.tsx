// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@x-tech-laboratories/x-app/web/react/test_stubs";

import { DesktopShell } from "../../shell/desktop/DesktopShell.tsx";
import { click_app, dock_entries, icon_count, month_days, power_menu, sidebar_rows } from "../../shell/desktop/parts.tsx";
import { StandInBridge } from "../../shell/stand_in.ts";

let clock = 0;
const now = () => clock;

beforeEach(() => {
  vi.useFakeTimers();
  clock = new Date(2026, 11, 4, 21, 40).getTime();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function setup(layout: "dock" | "sidebar" = "dock") {
  const bridge = new StandInBridge({ device: "desktop", now });
  bridge.update_settings((settings) => ({ ...settings, desktop: { ...settings.desktop, layout } }));
  render(<DesktopShell bridge={bridge} now={now} thumbnail={(window) => <span>{window.title}</span>} />);
  return bridge;
}

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
}

describe("the top bar", () => {
  it("shows the focused window, the date and time, and opens the sheet", () => {
    setup();
    const bar = screen.getByLabelText("Top bar");
    expect(bar.textContent).toContain("X-Tasks");
    expect(bar.textContent).toContain("21:40");
    fireEvent.click(screen.getByLabelText("Status and quick settings"));
    expect(screen.getByLabelText("Notifications and quick settings")).toBeTruthy();
  });
});

describe("the dock", () => {
  it("lists pinned apps, then running apps that are not pinned", () => {
    const bridge = new StandInBridge({ now });
    expect(dock_entries(bridge.state())).toEqual({ pinned: ["x-tasks", "x-budget", "x-fitness", "x-media-tracker", "files"], running: ["terminal"] });
  });

  it("starts an app with no window, minimises its focused window, and focuses an unfocused one", () => {
    const bridge = setup();
    const dock = screen.getByLabelText("Dock");
    fireEvent.click(within(dock).getByLabelText("X-Fitness"));
    expect(bridge.state().windows.some((window) => window.app_id === "x-fitness" && window.focused)).toBe(true);
    fireEvent.click(within(dock).getByLabelText("X-Fitness"));
    expect(bridge.state().windows.find((window) => window.app_id === "x-fitness")?.minimized).toBe(true);
    fireEvent.click(within(dock).getByLabelText("X-Budget"));
    expect(bridge.state().windows.find((window) => window.app_id === "x-budget")?.focused).toBe(true);
  });

  it("shows the count on an app's icon in the dock and the launcher, 99+ over 99, and says it in full", () => {
    const bridge = setup();
    const dock = within(screen.getByLabelText("Dock"));
    expect(dock.getByLabelText("X-Tasks, count 3").textContent).toBe("3");
    expect(dock.getByLabelText("X-Media-Tracker, count 120").textContent).toBe("99+");
    expect(dock.getByLabelText("X-Budget").textContent).toBe("");
    expect(icon_count(bridge.state(), "constructor")).toBe(0);

    fireEvent.click(dock.getByLabelText("All apps"));
    expect(within(screen.getByRole("dialog", { name: "Launcher" })).getByLabelText("X-Tasks, count 3").textContent).toBe("3X-Tasks");
  });

  it("asks which window when an app has several", () => {
    const bridge = new StandInBridge({ now });
    const several = click_app(bridge, bridge.state(), "terminal");
    expect(several?.map((window) => window.title)).toEqual(["~/X-DE", "~/X-Libs"]);
  });

  it("opens the launcher from all apps, and searches apps and items", async () => {
    const bridge = setup();
    fireEvent.click(screen.getByLabelText("All apps"));
    const launcher = screen.getByLabelText("Launcher", { selector: "section" });
    expect(within(launcher).getByText("X-Media-Tracker")).toBeTruthy();
    fireEvent.change(within(launcher).getByRole("textbox"), { target: { value: "groc" } });
    await settle();
    expect(within(launcher).getByLabelText("Items").textContent).toContain("Groceries");
    fireEvent.click(within(within(launcher).getByLabelText("Items")).getAllByRole("button")[0]!);
    expect(bridge.state().windows.find((window) => window.focused)?.app_id).toBe("x-tasks");
    expect(screen.queryByLabelText("Launcher", { selector: "section" })).toBeNull();
  });
});

describe("the sidebar", () => {
  it("folds an app's windows under one row, or lists them all", () => {
    const windows = new StandInBridge({ now }).state().windows;
    const grouped = sidebar_rows(windows, true);
    expect(grouped.map((row) => (row.kind === "group" ? `${row.app_id} (${row.windows.length})` : row.window.title))).toEqual(["Today", "December", "terminal (2)", "Documents"]);
    expect(sidebar_rows(windows, false)).toHaveLength(5);
  });

  it("focuses and closes windows, folds groups, and collapses", () => {
    const bridge = setup("sidebar");
    const sidebar = screen.getByLabelText("Sidebar");
    fireEvent.click(within(sidebar).getByTitle("X-Budget · December"));
    expect(bridge.state().windows.find((window) => window.app_id === "x-budget")?.focused).toBe(true);
    fireEvent.click(within(sidebar).getByLabelText("Close ~/X-Libs"));
    expect(bridge.state().windows.some((window) => window.title === "~/X-Libs")).toBe(false);
    fireEvent.click(within(sidebar).getByLabelText("Collapse the sidebar"));
    expect(bridge.state().settings.desktop.sidebar.collapsed).toBe(true);
  });

  it("opens the launcher with what is typed in its search", () => {
    setup("sidebar");
    fireEvent.change(screen.getByLabelText("Search apps and items", { selector: ".desk_sidebar input" }), { target: { value: "nix" } });
    expect(screen.getByLabelText("Launcher", { selector: "section" })).toBeTruthy();
  });
});

describe("the overview and hot corners", () => {
  it("opens from the top-left corner after the pointer rests there", () => {
    setup();
    const corner = document.querySelector('[data-corner="top_left"]')!;
    fireEvent.pointerEnter(corner);
    act(() => vi.advanceTimersByTime(149));
    expect(screen.queryByLabelText("Overview")).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    const overview = screen.getByLabelText("Overview");
    expect(within(overview).getByLabelText("Windows").textContent).toContain("~/X-DE");
    expect(within(overview).getByLabelText("Workspace 1, current")).toBeTruthy();
  });

  it("does nothing when the pointer passes through", () => {
    setup();
    const corner = document.querySelector('[data-corner="top_left"]')!;
    fireEvent.pointerEnter(corner);
    fireEvent.pointerLeave(corner);
    act(() => vi.advanceTimersByTime(500));
    expect(screen.queryByLabelText("Overview")).toBeNull();
  });

  it("toggles with Super alone, focuses a window from it, and switches workspaces", () => {
    const bridge = setup();
    fireEvent.keyDown(window, { key: "Meta" });
    fireEvent.keyUp(window, { key: "Meta" });
    const overview = screen.getByLabelText("Overview");
    fireEvent.click(within(overview).getByLabelText("X-Budget · December"));
    expect(bridge.state().windows.find((window) => window.app_id === "x-budget")?.focused).toBe(true);
    expect(screen.queryByLabelText("Overview")).toBeNull();
    fireEvent.keyDown(window, { key: "Meta" });
    fireEvent.keyUp(window, { key: "Meta" });
    fireEvent.click(screen.getByLabelText("Workspace 2"));
    expect(bridge.state().workspaces.find((space) => space.active)?.id).toBe("2");
    fireEvent.click(screen.getByLabelText("New workspace"));
    expect(bridge.state().workspaces.find((space) => space.active)?.id).toBe("3");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByLabelText("Overview")).toBeNull();
  });

  it("opens the launcher with Super+A, not the overview", () => {
    setup();
    fireEvent.keyDown(window, { key: "Meta" });
    fireEvent.keyDown(window, { key: "a", metaKey: true });
    fireEvent.keyUp(window, { key: "Meta" });
    expect(screen.getByLabelText("Launcher", { selector: "section" })).toBeTruthy();
    expect(screen.queryByLabelText("Overview")).toBeNull();
  });
});

describe("the sheet and popups", () => {
  it("toggles quick settings and clears notifications", () => {
    const bridge = setup();
    fireEvent.click(screen.getByText(/21:40/));
    const sheet = screen.getByLabelText("Notifications and quick settings");
    fireEvent.click(within(sheet).getByText("Bluetooth"));
    expect(bridge.state().status.bluetooth).toBe(true);
    fireEvent.click(within(sheet).getByLabelText("Dismiss Review X-DE docs"));
    expect(bridge.state().notices).toHaveLength(1);
    fireEvent.click(within(sheet).getByText("Clear all"));
    expect(bridge.state().notices).toHaveLength(0);
  });

  it("shows a new notification for a few seconds, unless do not disturb is on", () => {
    const bridge = setup();
    act(() => void bridge.notify("x-budget", "Groceries over plan", "12% over"));
    expect(screen.getByRole("status").textContent).toContain("Groceries over plan");
    clock += 6000;
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.queryByRole("status")).toBeNull();
    act(() => bridge.set_status({ do_not_disturb: true }));
    act(() => void bridge.notify("x-tasks", "Quiet", "Not shown"));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("opens a notification's app when it is clicked, and passes on its buttons", () => {
    const bridge = setup();
    const asked: string[] = [];
    const activate = bridge.activate_notice.bind(bridge);
    bridge.activate_notice = (id, action) => {
      asked.push(`${id} ${action ?? "click"}`);
      activate(id, action);
    };
    act(() => {
      const notice = bridge.notify("x-budget", "Groceries over plan", "12% over");
      bridge.dismiss(notice.id);
    });
    let id = "";
    act(() => {
      id = bridge.notify("x-fitness", "Push day", "Time to train").id;
    });
    // A notification with buttons, as an app gives them.
    act(() => bridge["change"]({ notices: bridge.state().notices.map((notice) => (notice.id === id ? { ...notice, actions: ["Snooze", "Done"] } : notice)) }));
    fireEvent.click(within(screen.getByRole("status")).getByText("Done"));
    expect(asked).toEqual([`${id} 1`]);
    expect(bridge.state().notices.some((notice) => notice.id === id)).toBe(false);
    fireEvent.click(screen.getByText(/21:40/));
    const sheet = screen.getByLabelText("Notifications and quick settings");
    fireEvent.click(within(sheet).getByText("Review X-DE docs"));
    expect(asked).toEqual([`${id} 1`, "n1 click"]);
    // The task's link opened X-Tasks, which was open already, so its window came forward.
    expect(bridge.state().windows.find((window) => window.focused)?.app_id).toBe("x-tasks");
    act(() => void bridge.notify("x-media-tracker", "New episode", "S2 E5"));
    act(() => bridge.activate_notice(bridge.state().notices[0]?.id ?? ""));
    expect(bridge.state().windows.find((window) => window.focused)?.app_id).toBe("x-media-tracker");
  });

  it("shows apps' tray items in the top bar, and opens their menus", () => {
    const bridge = setup();
    const item = within(screen.getByLabelText("Top bar")).getByLabelText("X-Tasks", { selector: "button.desk_tray" });
    fireEvent.click(item);
    const menu = screen.getByRole("menu", { name: "X-Tasks" });
    expect(within(menu).getByRole("menuitemcheckbox", { name: "Pomodoro running" }).getAttribute("aria-checked")).toBe("false");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Quit" }));
    expect(bridge.tray_asked).toEqual(["menu x-tasks/1 4"]);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.contextMenu(item);
    expect(screen.getByRole("menu")).toBeTruthy();
    act(() => bridge.open_panel("sheet"));
    expect(bridge.state().tray_open).toBeNull();
    // An item with no menu hears the click itself.
    act(() => bridge["change"]({ tray: [{ ...bridge.state().tray[0]!, menu: [], title: "3", icon: "data:image/png;base64,AA==" }] }));
    fireEvent.click(within(screen.getByLabelText("Top bar")).getByText("3"));
    expect(bridge.tray_asked).toEqual(["menu x-tasks/1 4", "click x-tasks/1"]);
    // Submenus show under their heading, and entries the app turned off cannot be chosen.
    const entry = (id: number, type: "normal" | "radio" | "submenu", label: string, more: object = {}) => ({ id, type, label, enabled: true, checked: false, submenu: [], ...more });
    act(() => bridge["change"]({ tray: [{ ...bridge.state().tray[0]!, title: "", icon: null, menu: [entry(1, "submenu", "Lists", { submenu: [entry(2, "radio", "Today", { checked: true }), entry(3, "normal", "Later", { enabled: false })] })] }] }));
    fireEvent.click(within(screen.getByLabelText("Top bar")).getByLabelText("X-Tasks", { selector: "button.desk_tray" }));
    const lists = screen.getByRole("menu");
    expect(within(lists).getByText("Lists")).toBeTruthy();
    expect(within(lists).getByRole("menuitemradio", { name: "Today" }).getAttribute("aria-checked")).toBe("true");
    expect((within(lists).getByRole("menuitem", { name: "Later" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("lays out a month from Monday", () => {
    const days = month_days(new Date(2026, 11, 4));
    expect(days.slice(0, 2)).toEqual([null, 1]);
    expect(days.at(-1)).toBe(31);
  });
});

describe("more of the desktop", () => {
  it("picks one of an app's several windows from the dock", () => {
    const bridge = setup();
    fireEvent.click(within(screen.getByLabelText("Dock")).getByLabelText("Terminal"));
    fireEvent.click(screen.getByText("~/X-Libs"));
    expect(bridge.state().windows.find((window) => window.focused)?.title).toBe("~/X-Libs");
  });

  it("pins and unpins from an app's menu", () => {
    const bridge = setup();
    fireEvent.contextMenu(within(screen.getByLabelText("Dock")).getByLabelText("Terminal"));
    fireEvent.click(screen.getByText("Pin"));
    expect(bridge.state().settings.desktop.pinned).toContain("terminal");
    fireEvent.contextMenu(within(screen.getByLabelText("Dock")).getByLabelText("Terminal"));
    fireEvent.click(screen.getByText("Quit"));
    expect(bridge.state().windows.some((window) => window.app_id === "terminal")).toBe(false);
    fireEvent.contextMenu(within(screen.getByLabelText("Dock")).getByLabelText("Terminal"));
    fireEvent.click(screen.getByText("Unpin"));
    expect(bridge.state().settings.desktop.pinned).not.toContain("terminal");
  });

  it("starts apps from the sidebar's grid, folds a group, and opens Settings", () => {
    const bridge = setup("sidebar");
    const sidebar = screen.getByLabelText("Sidebar");
    fireEvent.click(within(within(sidebar).getByLabelText("Pinned apps")).getByLabelText("X-Fitness"));
    expect(bridge.state().windows.some((window) => window.app_id === "x-fitness")).toBe(true);
    const group = within(sidebar).getByText("Terminal").closest("button")!;
    expect(group.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(group);
    expect(group.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(group);
    expect(group.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(within(sidebar).getByLabelText("Settings"));
    expect(bridge.state().windows.some((window) => window.app_id === "settings")).toBe(true);
  });

  it("searches from the overview and opens the first result on Enter", async () => {
    const bridge = setup();
    fireEvent.keyDown(window, { key: "Meta" });
    fireEvent.keyUp(window, { key: "Meta" });
    const field = screen.getByLabelText("Search apps, items and windows");
    fireEvent.change(field, { target: { value: "x-nix" } });
    await settle();
    expect(screen.getByLabelText("Apps").textContent).toContain("X-Nix");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(bridge.state().windows.find((window) => window.focused)?.app_id).toBe("x-nix");
  });

  it("closes a window from the overview and drops one on a workspace", () => {
    const bridge = setup();
    fireEvent.keyDown(window, { key: "Meta" });
    fireEvent.keyUp(window, { key: "Meta" });
    const overview = screen.getByLabelText("Overview");
    fireEvent.click(within(overview).getByLabelText("Close ~/X-DE"));
    expect(bridge.state().windows.some((window) => window.title === "~/X-DE")).toBe(false);
    const thumb = within(overview).getByLabelText("X-Budget · December").closest("li")!;
    fireEvent.dragStart(thumb);
    fireEvent.drop(within(overview).getByLabelText("Workspace 2"));
    expect(bridge.state().windows.find((window) => window.id === "w2")?.workspace).toBe("2");
    fireEvent.click(overview);
    expect(screen.queryByLabelText("Overview")).toBeNull();
  });

  it("runs each corner action", () => {
    const bridge = setup();
    const lock = vi.spyOn(bridge, "lock");
    act(() =>
      bridge.update_settings((settings) => ({
        ...settings,
        desktop: { ...settings.desktop, hot_corners: { top_left: "launcher", top_right: "sheet", bottom_left: "show_desktop", bottom_right: "lock" } },
      })),
    );
    const rest = (corner: string) => {
      fireEvent.pointerEnter(document.querySelector(`[data-corner="${corner}"]`)!);
      act(() => vi.advanceTimersByTime(150));
    };
    rest("top_left");
    expect(screen.getByLabelText("Launcher", { selector: "section" })).toBeTruthy();
    rest("top_right");
    expect(screen.getByLabelText("Notifications and quick settings")).toBeTruthy();
    rest("bottom_left");
    expect(bridge.state().windows.filter((window) => window.workspace === "1").every((window) => window.minimized)).toBe(true);
    expect(screen.getByLabelText("Top bar").textContent).toContain("Desktop");
    // A window of an app X-DE does not list goes by its app id.
    act(() => bridge.launch("foot"));
    expect(screen.getByLabelText("Top bar").textContent).toContain("foot");
    rest("bottom_right");
    expect(lock).toHaveBeenCalled();
  });

  it("changes dark theme, do not disturb, brightness and volume from the sheet", () => {
    const bridge = setup();
    fireEvent.click(screen.getByLabelText("Status and quick settings"));
    const sheet = screen.getByLabelText("Notifications and quick settings");
    fireEvent.click(within(sheet).getByText("Dark theme"));
    fireEvent.click(within(sheet).getByText("Do not disturb"));
    const [brightness, volume] = within(sheet).getAllByRole("slider");
    fireEvent.change(brightness!, { target: { value: "20" } });
    fireEvent.change(volume!, { target: { value: "90" } });
    expect(bridge.state().status).toMatchObject({ dark: true, do_not_disturb: true, brightness: 20, volume: 90 });
    fireEvent.click(within(sheet).getByText("Lock"));
    fireEvent.click(within(sheet).getByText("Settings"));
    expect(bridge.state().windows.some((window) => window.app_id === "settings")).toBe(true);
  });

  it("switches Wi-Fi and Bluetooth, mutes, hides what the computer lacks, and offers the power actions it allows", () => {
    const bridge = setup();
    fireEvent.click(screen.getByLabelText("Status and quick settings"));
    const sheet = () => screen.getByLabelText("Notifications and quick settings");
    fireEvent.click(within(sheet()).getByText("Wi-Fi"));
    expect(bridge.state().status.network.wifi).toBe(false);
    fireEvent.click(within(sheet()).getByText("Bluetooth"));
    expect(bridge.state().status.bluetooth).toBe(true);
    fireEvent.click(within(sheet()).getByRole("button", { name: "Mute" }));
    expect(bridge.state().status.muted).toBe(true);
    expect(within(screen.getByLabelText("Top bar")).getByLabelText("Muted")).toBeTruthy();
    fireEvent.click(within(sheet()).getByRole("button", { name: "Unmute" }));

    // A cable, no Wi-Fi radio to switch, no Bluetooth adapter, no backlight and no sound server.
    act(() => bridge.set_status({}));
    act(() => {
      const status = bridge.state().status;
      Object.assign(status, { network: { kind: "wired", name: "Office", wifi: null }, bluetooth: null, brightness: null, volume: null, power: { suspend: true, restart: false, shutdown: true } });
      bridge.set_status({});
    });
    expect(within(sheet()).getByText("Wired · Office")).toBeTruthy();
    expect(within(sheet()).queryByText("Bluetooth")).toBeNull();
    expect(within(sheet()).queryAllByRole("slider")).toHaveLength(0);
    // Wi-Fi off and nothing connected.
    act(() => {
      Object.assign(bridge.state().status, { network: { kind: "none", name: "", wifi: false } });
      bridge.set_status({});
    });
    expect(within(sheet()).getByText("Wi-Fi").closest("button")?.textContent).toBe("Wi-FiOff");

    fireEvent.click(within(sheet()).getByRole("button", { name: "Power" }));
    expect(screen.getByRole("menuitem", { name: "Restart" }).hasAttribute("disabled") || screen.getByRole("menuitem", { name: "Restart" }).getAttribute("aria-disabled") === "true").toBe(true);
    fireEvent.click(screen.getByRole("menuitem", { name: "Suspend" }));
    fireEvent.click(within(sheet()).getByRole("button", { name: "Power" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Shut down" }));
    fireEvent.click(within(sheet()).getByRole("button", { name: "Power" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Log out" }));
    expect(bridge.powered).toEqual(["suspend", "shutdown", "log_out"]);
    // Restart is offered only when allowed.
    const items = power_menu({ ...bridge.state().status, power: { suspend: true, restart: true, shutdown: true } }, bridge);
    items.find((item) => item.label === "Restart")?.run();
    expect(bridge.powered.at(-1)).toBe("restart");
  });

  it("starts an app from the launcher's grid and closes on a click on the desktop", () => {
    const bridge = setup();
    fireEvent.click(screen.getByLabelText("Launcher", { selector: "button" }));
    fireEvent.click(within(screen.getByLabelText("Apps")).getByText("X-Nix"));
    expect(bridge.state().windows.some((window) => window.app_id === "x-nix")).toBe(true);
    fireEvent.click(screen.getByLabelText("Launcher", { selector: "button" }));
    fireEvent.click(document.querySelector(".desk_windows")!);
    expect(screen.queryByLabelText("Launcher", { selector: "section" })).toBeNull();
  });

  it("dismisses a popup", () => {
    const bridge = setup();
    act(() => void bridge.notify("x-budget", "Groceries over plan", "12% over"));
    fireEvent.click(within(screen.getByRole("status")).getByLabelText("Dismiss Groceries over plan"));
    expect(bridge.state().notices.some((notice) => notice.title === "Groceries over plan")).toBe(false);
  });
});
