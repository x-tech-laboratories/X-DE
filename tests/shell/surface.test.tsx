// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@x-tech-laboratories/x-app/web/react/test_stubs";

import { Surface, surface_named } from "../../shell/surface/Surface.tsx";
import { StandInBridge } from "../../shell/stand_in.ts";

let clock = new Date(2026, 11, 5, 9, 30).getTime();
const now = () => clock;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const show = (name: Parameters<typeof Surface>[0]["name"]) => {
  const bridge = new StandInBridge({ device: "desktop", now });
  render(<Surface name={name} bridge={bridge} now={now} />);
  return bridge;
};

describe("surface_named", () => {
  it("takes only the surfaces the shell has", () => {
    expect(surface_named("bar")).toBe("bar");
    expect(surface_named("corner_bottom_right")).toBe("corner_bottom_right");
    expect(surface_named("terminal")).toBeNull();
    expect(surface_named(null)).toBeNull();
  });
});

describe("Surface", () => {
  it("draws Glass's whole shell as the glass surface", () => {
    expect(surface_named("glass")).toBe("glass");
    render(<Surface name="glass" bridge={new StandInBridge({ device: "glass", now })} now={now} />);
    expect(screen.getByRole("application", { name: "Glass" })).toBeTruthy();
  });

  it("draws the wallpaper, with its picture as a file address, and follows the dark theme", () => {
    const bridge = show("background");
    const ground = document.querySelector(".desk_background") as HTMLElement;
    expect(ground.style.background).toContain("203, 213, 225");
    expect(document.querySelector("img")).toBeNull();
    expect(document.documentElement.dataset.theme).toBe("light");
    act(() => bridge.update_settings((settings) => ({ ...settings, appearance: { ...settings.appearance, wallpaper: { color: "#000000", image: "/home/sam/My Pictures/hills.png", fit: "contain" } } })));
    const picture = document.querySelector("img") as HTMLImageElement;
    expect(picture.getAttribute("src")).toBe("file:///home/sam/My%20Pictures/hills.png");
    expect(picture.className).toContain("desk_background_contain");
    act(() => bridge.set_status({ dark: true }));
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("draws the top bar alone, ticking its clock, and opens panels through the system", () => {
    const bridge = show("bar");
    expect(screen.getByLabelText("Top bar")).toBeTruthy();
    expect(screen.queryByLabelText("Dock")).toBeNull();
    clock += 60_000;
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.getByLabelText("Top bar").textContent).toContain("09:31");
    fireEvent.click(screen.getByLabelText("Launcher"));
    expect(bridge.state().panel).toBe("launcher");
    fireEvent.click(screen.getByLabelText("Launcher"));
    expect(bridge.state().panel).toBe("none");
  });

  it("draws the dock, the sidebar, the sheet and the overview each on its own", () => {
    show("dock");
    expect(screen.getByLabelText("Dock")).toBeTruthy();
    cleanup();
    const bridge = show("sidebar");
    expect(document.querySelector(".desk_sidebar")).toBeTruthy();
    // Typing in the sidebar's search opens the launcher, whose own surface takes the keyboard.
    const field = document.querySelector(".desk_side_search input") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "tasks" } });
    expect(bridge.state().panel).toBe("launcher");
    cleanup();
    show("sheet");
    expect(document.querySelector(".desk_sheet")).toBeTruthy();
    cleanup();
    show("overview");
    expect(screen.getByLabelText("Overview")).toBeTruthy();
    cleanup();
    const bridge_with_switcher = show("switcher");
    expect(screen.getByLabelText("Window switcher")).toBeTruthy();
    fireEvent.keyUp(window, { key: "Alt" });
    expect(bridge_with_switcher.state().panel).toBe("none");
  });

  it("closes an open panel on Escape", () => {
    const bridge = show("launcher");
    bridge.open_panel("launcher");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(bridge.state().panel).toBe("none");
  });

  it("runs a hot corner's action once the pointer rests in it", () => {
    const bridge = show("corner_top_left");
    const corner = document.querySelector("[data-corner=top_left]") as HTMLElement;
    fireEvent.pointerEnter(corner);
    act(() => void vi.advanceTimersByTime(200));
    expect(bridge.state().panel).toBe("overview");
    fireEvent.pointerLeave(corner);
    bridge.update_settings((settings) => ({ ...settings, desktop: { ...settings.desktop, hot_corners: { ...settings.desktop.hot_corners, top_left: "show_desktop" } } }));
    fireEvent.pointerEnter(corner);
    act(() => void vi.advanceTimersByTime(200));
    bridge.update_settings((settings) => ({ ...settings, desktop: { ...settings.desktop, hot_corners: { ...settings.desktop.hot_corners, top_left: "lock" } } }));
    fireEvent.pointerEnter(corner);
    act(() => void vi.advanceTimersByTime(200));
  });
});
