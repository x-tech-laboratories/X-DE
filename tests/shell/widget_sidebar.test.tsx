// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@x-tech-laboratories/x-app/web/react/test_stubs";

import { DesktopShell } from "../../shell/desktop/DesktopShell.tsx";
import { ContextMenus } from "@x-tech-laboratories/x-app/web/react/menus";

import { WidgetSidebar, tab_icon } from "../../shell/desktop/widget_sidebar.tsx";
import { visible_slots } from "../../shell/desktop/app_widget.tsx";
import { add_widget, settings_from, with_widgets, type AppWidget } from "../../shell/settings.ts";
import { StandInBridge } from "../../shell/stand_in.ts";
import { countdown_text, widget_info } from "../../shell/widgets/widgets.tsx";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const setup = () => {
  const bridge = new StandInBridge({ device: "desktop" });
  const view = render(<Sidebar bridge={bridge} />);
  return { bridge, view };
};

function Sidebar({ bridge }: { bridge: StandInBridge }) {
  return <WidgetSidebar system={bridge.state()} bridge={bridge} />;
}

const rerender = (bridge: StandInBridge, view: ReturnType<typeof render>) => view.rerender(<Sidebar bridge={bridge} />);

describe("countdown_text", () => {
  it("shows minutes and seconds, and hours once there are any", () => {
    expect(countdown_text(0)).toBe("0:00");
    expect(countdown_text(65.2)).toBe("1:06");
    expect(countdown_text(3725)).toBe("1:02:05");
    expect(countdown_text(-3)).toBe("0:00");
  });
});

describe("tab_icon", () => {
  it("takes the first widget's icon, or a grid for an empty tab", () => {
    expect(tab_icon({ id: "t", name: "T", widgets: [{ id: "n", kind: "note", folded: false, data: {} }] })).toBe(widget_info.note.icon);
    expect(tab_icon({ id: "t", name: "T", widgets: [] })).not.toBe(widget_info.note.icon);
  });
});

describe("WidgetSidebar", () => {
  it("shows the clock, the timer and the note, each folding under its header", () => {
    const { bridge, view } = setup();
    expect(screen.getByLabelText("Widgets").textContent).toContain("Clock");
    expect(screen.getByLabelText("Note")).toBeTruthy();
    fireEvent.click(screen.getAllByLabelText("Fold")[0] as HTMLElement);
    expect(bridge.state().settings.desktop.widgets.tabs[0]?.widgets[0]?.folded).toBe(true);
    rerender(bridge, view);
    expect(screen.getAllByLabelText("Open")).toHaveLength(1);
  });

  it("saves the note a moment after typing stops, and when it goes", () => {
    const { bridge, view } = setup();
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Buy milk" } });
    expect(bridge.state().settings.desktop.widgets.tabs[0]?.widgets[2]?.data.text).toBe("");
    act(() => void vi.advanceTimersByTime(700));
    expect(bridge.state().settings.desktop.widgets.tabs[0]?.widgets[2]?.data.text).toBe("Buy milk");
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Buy milk and eggs" } });
    view.unmount();
    expect(bridge.state().settings.desktop.widgets.tabs[0]?.widgets[2]?.data.text).toBe("Buy milk and eggs");
  });

  it("runs a timer from a preset, pauses, resumes and stops it, and says when it is done", () => {
    setup();
    fireEvent.click(screen.getByText("5 min"));
    act(() => void vi.advanceTimersByTime(60_000));
    expect(screen.getByText("4:00")).toBeTruthy();
    fireEvent.click(screen.getByText("Pause"));
    fireEvent.click(screen.getByText("Resume"));
    fireEvent.click(screen.getByText("Stop"));
    expect(screen.getByText("0:00")).toBeTruthy();
    fireEvent.click(screen.getByText("5 min"));
    act(() => void vi.advanceTimersByTime(5 * 60_000 + 500));
    expect(screen.getByText("Done")).toBeTruthy();
  });

  it("collapses to its tabs' icons, widens under the pointer, and opens on the tab clicked", () => {
    const { bridge, view } = setup();
    bridge.update_settings((settings) =>
      with_widgets(settings, (widgets) => ({ ...widgets, tabs: [...widgets.tabs, { id: "work", name: "Work", widgets: [] }] })),
    );
    rerender(bridge, view);
    fireEvent.click(screen.getByText("Work"));
    expect(bridge.state().settings.desktop.widgets.active_tab).toBe("work");
    rerender(bridge, view);
    expect(screen.getByText(/No widgets on this tab/)).toBeTruthy();

    fireEvent.click(screen.getByLabelText("Collapse the widgets"));
    rerender(bridge, view);
    expect(screen.getByLabelText("Widget tabs").querySelectorAll("button")).toHaveLength(2);
    const aside = screen.getByLabelText("Widgets");
    fireEvent.pointerEnter(aside);
    expect(aside.className).toContain("desk_widgets_peek");
    // The system hears of it too, since on X-DE the sidebar's own surface must widen.
    expect(bridge.state().widgets_peek).toBe(true);
    fireEvent.pointerLeave(aside);
    expect(bridge.state().widgets_peek).toBe(false);
    fireEvent.click(screen.getByLabelText("Today"));
    expect(bridge.state().settings.desktop.widgets).toMatchObject({ collapsed: false, active_tab: "today" });

    bridge.update_settings((settings) => with_widgets(settings, (widgets) => ({ ...widgets, edge: "left", collapsed: true })));
    rerender(bridge, view);
    expect(screen.getByLabelText("Expand the widgets")).toBeTruthy();
  });
});

describe("the desktop shell's widget sidebar", () => {
  it("shows and hides from the top bar and with Super+S", () => {
    const bridge = new StandInBridge({ device: "desktop" });
    render(<DesktopShell bridge={bridge} />);
    expect(screen.getByLabelText("Widgets")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Hide the widgets"));
    expect(screen.queryByLabelText("Widgets")).toBeNull();
    fireEvent.keyDown(window, { key: "s", metaKey: true });
    expect(screen.getByLabelText("Widgets")).toBeTruthy();
  });
});

describe("editing the widget sidebar", () => {
  const menu_item = (label: string) => screen.getByRole("menuitem", { name: label });

  it("adds widgets, moves and removes them, from the menus", () => {
    const bridge = new StandInBridge({ device: "desktop" });
    const view = render(<Editable bridge={bridge} />);
    const again = () => view.rerender(<Editable bridge={bridge} />);
    fireEvent.click(screen.getByLabelText("Today tab menu"));
    fireEvent.click(menu_item("Add note"));
    again();
    const today = () => bridge.state().settings.desktop.widgets.tabs[0]?.widgets.map((widget) => widget.id);
    expect(today()).toEqual(["clock", "timer", "note", "note-2"]);
    fireEvent.click(screen.getAllByLabelText("Note menu")[1] as HTMLElement);
    fireEvent.click(menu_item("Move up"));
    again();
    expect(today()).toEqual(["clock", "timer", "note-2", "note"]);
    fireEvent.click(screen.getAllByLabelText("Clock menu")[0] as HTMLElement);
    fireEvent.click(menu_item("Remove"));
    again();
    expect(today()).toEqual(["timer", "note-2", "note"]);
    fireEvent.click(screen.getByLabelText("Timer menu"));
    fireEvent.click(menu_item("Move down"));
    again();
    expect(today()).toEqual(["note-2", "timer", "note"]);
    for (const kind of ["clock", "timer"]) {
      fireEvent.click(screen.getByLabelText("Today tab menu"));
      fireEvent.click(menu_item(`Add ${kind}`));
      again();
    }
    expect(today()).toEqual(["note-2", "timer", "note", "clock", "timer-2"]);
  });

  it("adds a tab and names it, renames, moves and removes tabs", () => {
    const bridge = new StandInBridge({ device: "desktop" });
    const view = render(<Editable bridge={bridge} />);
    const again = () => view.rerender(<Editable bridge={bridge} />);
    fireEvent.click(screen.getByLabelText("Today tab menu"));
    fireEvent.click(menu_item("New tab"));
    again();
    const field = screen.getByLabelText("Tab name") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "Work" } });
    fireEvent.keyDown(field, { key: "Enter" });
    again();
    const tabs = () => bridge.state().settings.desktop.widgets.tabs.map((tab) => tab.name);
    expect(tabs()).toEqual(["Today", "Work"]);
    expect(bridge.state().settings.desktop.widgets.active_tab).toBe("tab");
    fireEvent.click(screen.getByLabelText("Work tab menu"));
    fireEvent.click(menu_item("Move tab earlier"));
    again();
    expect(tabs()).toEqual(["Work", "Today"]);
    fireEvent.click(screen.getByLabelText("Work tab menu"));
    fireEvent.click(menu_item("Move tab later"));
    again();
    expect(tabs()).toEqual(["Today", "Work"]);
    // Renaming left empty, or with Escape, keeps the name.
    fireEvent.click(screen.getByLabelText("Work tab menu"));
    fireEvent.click(menu_item("Rename tab"));
    again();
    fireEvent.keyDown(screen.getByLabelText("Tab name"), { key: "Escape" });
    again();
    expect(tabs()).toEqual(["Today", "Work"]);
    fireEvent.click(screen.getByLabelText("Work tab menu"));
    fireEvent.click(menu_item("Remove tab"));
    again();
    expect(tabs()).toEqual(["Today"]);
  });
});

function Editable({ bridge }: { bridge: StandInBridge }) {
  return (
    <>
      <WidgetSidebar system={bridge.state()} bridge={bridge} />
      <ContextMenus />
    </>
  );
}

describe("an app's widget", () => {
  const pad: AppWidget = { app_id: "x-pad", app_name: "X-Pad", widget: "pad", name: "Pad", size: "fill" };
  // jsdom lays nothing out, so the boxes are given: the stack's, then the slot's.
  const lay_out = (slot_top: number) =>
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.className.includes("desk_widgets_stack")) return new DOMRect(8, 50, 280, 600);
      if (this.hasAttribute("data-widget-slot")) return new DOMRect(12.4, slot_top, 270, 300);
      return new DOMRect();
    });
  const with_pad = (bridge: StandInBridge) => bridge.update_settings((settings) => with_widgets(settings, (widgets) => add_widget(widgets, widgets.tabs[0]!.id, pad)));
  afterEach(() => vi.restoreAllMocks());

  it("is added from the tab's menu, and leaves room that the system hears of", () => {
    lay_out(100);
    const { bridge, view } = setup();
    render(<ContextMenus />);
    fireEvent.click(screen.getByLabelText("Today tab menu"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Add X-Pad: Pad" }));
    rerender(bridge, view);
    expect(bridge.state().settings.desktop.widgets.tabs[0]?.widgets.at(-1)).toMatchObject({ id: "x-pad-pad", kind: "app", app: pad });
    expect(bridge.widget_slots).toEqual([{ id: "x-pad-pad", x: 12, y: 100, width: 270, height: 300 }]);
  });

  it("gives its room up when folded, and while the sidebar is collapsed", () => {
    lay_out(100);
    const { bridge, view } = setup();
    with_pad(bridge);
    rerender(bridge, view);
    expect(bridge.widget_slots).toHaveLength(1);
    fireEvent.click(screen.getAllByLabelText("Fold").at(-1) as HTMLElement);
    rerender(bridge, view);
    expect(bridge.widget_slots).toEqual([]);
    fireEvent.click(screen.getByLabelText("Open"));
    rerender(bridge, view);
    expect(bridge.widget_slots).toHaveLength(1);

    bridge.update_settings((settings) => with_widgets(settings, (widgets) => ({ ...widgets, collapsed: true })));
    rerender(bridge, view);
    fireEvent.pointerEnter(screen.getByLabelText("Widgets"));
    expect(bridge.widget_slots).toEqual([]);
    expect(screen.getByText("Expand the sidebar to use this widget.")).toBeTruthy();
  });

  it("gives its room up while a menu is open over it", () => {
    lay_out(100);
    const { bridge, view } = setup();
    render(<ContextMenus />);
    with_pad(bridge);
    rerender(bridge, view);
    fireEvent.click(screen.getByLabelText("Pad menu"));
    const menu = screen.getByRole("menu").closest<HTMLElement>("[popover]")!;
    Object.assign(menu, { matches: (selector: string) => selector === ":popover-open" });
    fireEvent(menu, new Event("toggle"));
    expect(bridge.widget_slots).toEqual([]);
  });

  it("is left out while scrolled partly out of view", () => {
    lay_out(500);
    const { bridge, view } = setup();
    with_pad(bridge);
    rerender(bridge, view);
    expect(visible_slots(view.container.querySelector<HTMLElement>(".desk_widgets_stack")!)).toEqual([]);
  });

  it("is kept with the settings, unless what was kept names no widget", () => {
    const kept = (app: unknown) => settings_from({ desktop: { widgets: { tabs: [{ id: "t", name: "T", widgets: [{ id: "a", kind: "app", app, folded: false, data: {} }] }] } } }).desktop.widgets.tabs[0]?.widgets;
    expect(kept(pad)).toHaveLength(1);
    expect(kept({ ...pad, size: "huge" })).toEqual([]);
    expect(kept(undefined)).toEqual([]);
  });
});
