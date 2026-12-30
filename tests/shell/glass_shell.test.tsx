// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GlassShell } from "../../shell/glass/GlassShell.tsx";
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

function pass(ms: number) {
  clock += ms;
  act(() => vi.advanceTimersByTime(ms));
}

describe("GlassShell", () => {
  it("starts on the clock and moves on by itself", () => {
    const bridge = new StandInBridge({ device: "glass", now });
    render(<GlassShell bridge={bridge} now={now} />);
    expect(screen.getByLabelText("Clock").textContent).toContain("21:40");
    expect(screen.getByLabelText(/Slide 1 of/)).toBeTruthy();
    pass(8_000);
    expect(screen.getByLabelText("X-Tasks home screen").textContent).toContain("Review X-DE docs");
  });

  it("pins the app showing on Enter, and unpins it on Escape", () => {
    const bridge = new StandInBridge({ device: "glass", now });
    render(<GlassShell bridge={bridge} now={now} />);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "Enter" });
    expect(bridge.state().pinned).toBe("x-tasks");
    expect(screen.getByText("pinned")).toBeTruthy();
    pass(30_000);
    expect(screen.getByLabelText("X-Tasks home screen")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(bridge.state().pinned).toBeNull();
    expect(screen.queryByText("pinned")).toBeNull();
  });

  it("reads two keys at once in order", () => {
    const bridge = new StandInBridge({ device: "glass", now });
    render(<GlassShell bridge={bridge} now={now} />);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    });
    expect(bridge.state().pinned).toBe("x-tasks");
  });

  it("keeps an app pinned, and unpins one left alone only when set to", () => {
    const bridge = new StandInBridge({ device: "glass", now });
    render(<GlassShell bridge={bridge} now={now} />);
    fireEvent.keyDown(window, { key: "Enter" });
    pass(600_000);
    expect(bridge.state().pinned).toBe("clock");
    fireEvent.keyDown(window, { key: "Escape" });
    act(() => bridge.update_settings((settings) => ({ ...settings, glass: { ...settings.glass, unpin_after_seconds: 120 } })));
    fireEvent.keyDown(window, { key: "Enter" });
    expect(bridge.state().pinned).toBe("clock");
    pass(120_250);
    expect(bridge.state().pinned).toBeNull();
  });

  it("carries on from the app's slide when the app gives the display back, with no time passed while it was hidden", () => {
    const bridge = new StandInBridge({ device: "glass", now });
    bridge.update_settings((settings) => ({ ...settings, glass: { ...settings.glass, unpin_after_seconds: 60 } }));
    render(<GlassShell bridge={bridge} now={now} />);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "Enter" });

    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    pass(600_000);
    expect(bridge.state().pinned).toBe("x-tasks");
    hidden.mockRestore();
    act(() => bridge.pin(null));
    expect(screen.queryByText("pinned")).toBeNull();
    pass(7_000);
    expect(screen.getByLabelText("X-Tasks home screen")).toBeTruthy();
    pass(1_250);
    expect(screen.queryByLabelText("X-Tasks home screen")).toBeNull();
  });

  it("reads a mouse drag as a swipe", () => {
    const bridge = new StandInBridge({ device: "glass", now });
    render(<GlassShell bridge={bridge} now={now} />);
    const glass = screen.getByLabelText("Glass");
    fireEvent.pointerDown(glass, { clientX: 300, clientY: 100 });
    fireEvent.pointerUp(glass, { clientX: 200, clientY: 110 });
    expect(screen.getByLabelText("X-Tasks home screen")).toBeTruthy();
  });

  it("shows a new notification as a strip for a few seconds", () => {
    const bridge = new StandInBridge({ device: "glass", now });
    render(<GlassShell bridge={bridge} now={now} />);
    act(() => void bridge.notify("x-budget", "Groceries over plan", "12% over"));
    pass(250);
    expect(screen.getByRole("status").textContent).toContain("Groceries over plan");
    pass(6_000);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("lists other apps and opens the one picked", () => {
    const bridge = new StandInBridge({ device: "glass", now });
    bridge.update_settings((settings) => ({ ...settings, glass: { ...settings.glass, places: { "x-nix": "other", "x-budget": "other" } } }));
    render(<GlassShell bridge={bridge} now={now} />);
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByLabelText("Other apps").textContent).toContain("X-Budget");
    fireEvent.keyDown(window, { key: "Enter" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "Enter" });
    expect(bridge.state().pinned).toBe("x-nix");
  });

  it("draws the shell's own home screens and a bare one for an app with no snapshot", () => {
    const bridge = new StandInBridge({ device: "glass", now });
    bridge.update_settings((settings) => ({ ...settings, glass: { ...settings.glass, order: ["notifications", "settings", "x-nix"] } }));
    render(<GlassShell bridge={bridge} now={now} />);
    expect(screen.getByLabelText("Notifications").textContent).toContain("Review X-DE docs");
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByLabelText("Quick settings").textContent).toContain("87%");
  });

  it("shows an app with no home screen as its icon and name, or the hexagon and name without an icon", () => {
    const bridge = new StandInBridge({ device: "glass", now });
    const app = { home: null, input: ["touchpad"], system: false };
    const state = { ...bridge.state(), apps: [{ ...app, id: "x-pad", name: "X-Pad", icon: "/apps/x pad/icon.svg" }, { ...app, id: "x-dev", name: "X-Dev", icon: null }] };
    bridge.state = () => state;

    render(<GlassShell bridge={bridge} now={now} />);
    const with_icon = screen.getByLabelText("X-Pad");
    expect(with_icon.textContent).toBe("X-Pad");
    expect(with_icon.querySelector("img")?.getAttribute("src")).toBe("file:///apps/x%20pad/icon.svg");

    fireEvent.keyDown(window, { key: "ArrowRight" });
    const without_icon = screen.getByLabelText("X-Dev");
    expect(without_icon.querySelector("img")).toBeNull();
    expect(without_icon.querySelector("svg")).toBeTruthy();
  });
});

describe("GlassShell on Glass's touchpad", () => {
  it("moves on with two fingers scrolling and unpins with one finger and no button, once each stroke stops", () => {
    const bridge = new StandInBridge({ device: "glass", now });
    const lines: string[] = [];
    render(<GlassShell bridge={bridge} now={now} log={(line) => lines.push(line)} />);
    const glass = screen.getByRole("application");
    const locked = vi.fn(() => Promise.reject(new Error("no lock")));
    glass.requestPointerLock = locked;
    fireEvent.wheel(glass, { deltaX: 50, deltaY: 0 });
    fireEvent.wheel(glass, { deltaX: 30, deltaY: 0 });
    pass(200);
    expect(screen.getByLabelText("X-Tasks home screen")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Enter" });
    expect(bridge.state().pinned).toBe("x-tasks");
    fireEvent.pointerMove(glass, { buttons: 0, pointerType: "mouse", movementX: -4, movementY: -70 });
    pass(200);
    expect(bridge.state().pinned).toBeNull();
    expect(locked).toHaveBeenCalled();
    expect(lines).toContain("wheel 50 0");
    expect(lines).toContain("stroke forward");
    expect(lines).toContain("stroke down");
  });

  it("goes on reading swipes when the pointer cannot be locked", () => {
    const bridge = new StandInBridge({ device: "glass", now });
    const lines: string[] = [];
    render(<GlassShell bridge={bridge} now={now} log={(line) => lines.push(line)} />);
    const glass = screen.getByRole("application");
    glass.requestPointerLock = () => {
      throw new Error("not here");
    };
    fireEvent.pointerMove(glass, { buttons: 0, pointerType: "mouse", movementX: 80, movementY: 0 });
    pass(200);
    expect(lines).toContain("pointer lock refused: Error: not here");
    expect(screen.getByLabelText("X-Tasks home screen")).toBeTruthy();
  });
});
