// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "@x-tech-laboratories/x-app/web/react/test_stubs";

import { DesktopShell } from "../../shell/desktop/DesktopShell.tsx";
import { recent_windows, Switcher, switcher_index } from "../../shell/desktop/parts.tsx";
import { StandInBridge } from "../../shell/stand_in.ts";

afterEach(cleanup);

const selected = () => screen.getByRole("option", { selected: true }).textContent ?? "";

describe("switcher_index", () => {
  it("wraps round both ways", () => {
    expect(switcher_index(3, 1)).toBe(1);
    expect(switcher_index(3, 4)).toBe(1);
    expect(switcher_index(3, -1)).toBe(2);
    expect(switcher_index(0, 5)).toBe(0);
  });
});

describe("recent_windows", () => {
  it("puts the most recently used first, and windows not yet used after", () => {
    const bridge = new StandInBridge({ device: "desktop" });
    bridge.focus("w3");
    expect(recent_windows(bridge.state()).map((window) => window.id).slice(0, 2)).toEqual(["w3", "w1"]);
    const state = { ...bridge.state(), recent: ["w2"] };
    expect(recent_windows(state).map((window) => window.id)).toEqual(["w2", "w1", "w3", "w4", "w5"]);
  });
});

describe("Switcher", () => {
  it("opens on the window used before, moves with Tab and the arrows, and focuses the one shown when Alt is let go", () => {
    const bridge = new StandInBridge({ device: "desktop" });
    let closed = 0;
    render(<Switcher system={bridge.state()} bridge={bridge} step={1} close={() => closed++} />);
    expect(selected()).toContain("December");
    fireEvent.keyDown(window, { key: "Tab" });
    expect(selected()).toContain("~/X-DE");
    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(selected()).toContain("Today");
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "x" });
    fireEvent.keyUp(window, { key: "Shift" });
    fireEvent.keyUp(window, { key: "Alt" });
    expect(bridge.state().windows.find((window) => window.focused)?.title).toBe("December");
    expect(closed).toBe(1);
  });

  it("picks a window by pointing and clicking, or by Enter", () => {
    const bridge = new StandInBridge({ device: "desktop" });
    render(<Switcher system={bridge.state()} bridge={bridge} step={1} close={() => undefined} />);
    const files = screen.getByText("Documents").closest("button") as HTMLElement;
    fireEvent.pointerEnter(files);
    expect(selected()).toContain("Documents");
    fireEvent.keyDown(window, { key: "Enter" });
    expect(bridge.state().windows.find((window) => window.focused)?.title).toBe("Documents");
    cleanup();
    render(<Switcher system={bridge.state()} bridge={bridge} step={1} close={() => undefined} />);
    fireEvent.click(screen.getByText("Today").closest("button") as HTMLElement);
    expect(bridge.state().windows.find((window) => window.focused)?.title).toBe("Today");
  });

  it("says so when no window is open", () => {
    const bridge = new StandInBridge({ device: "desktop" });
    render(<Switcher system={{ ...bridge.state(), windows: [], recent: [] }} bridge={bridge} step={1} close={() => undefined} />);
    expect(screen.getByText("No open windows")).toBeTruthy();
  });
});

describe("the desktop shell's switcher", () => {
  it("shows while the system has it open, one further for each Alt+Tab", () => {
    const bridge = new StandInBridge({ device: "desktop" });
    render(<DesktopShell bridge={bridge} />);
    expect(screen.queryByLabelText("Window switcher")).toBeNull();
    act(() => bridge.open_panel("switcher"));
    expect(selected()).toContain("December");
    act(() => bridge.switch_next());
    expect(selected()).toContain("~/X-DE");
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.keyUp(window, { key: "Alt" });
    expect(screen.queryByLabelText("Window switcher")).toBeNull();
  });
});
