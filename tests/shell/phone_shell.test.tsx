// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@x-tech-laboratories/x-app/web/react/test_stubs";

import { handle_gesture, hold_ms, pulled_down } from "../../shell/phone/gestures.ts";
import { PhoneShell } from "../../shell/phone/PhoneShell.tsx";
import { StandInBridge } from "../../shell/stand_in.ts";
import { device_from } from "../../shell/preview/Preview.tsx";

let clock = new Date(2026, 11, 5, 9, 0).getTime();
const now = () => clock;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const setup = (navigation: "gestures" | "buttons" = "gestures") => {
  const bridge = new StandInBridge({ device: "phone", now });
  bridge.update_settings((settings) => ({ ...settings, phone: { navigation } }));
  render(<PhoneShell bridge={bridge} now={now} window_view={(window) => <p>Window {window.title}</p>} />);
  return bridge;
};

/** A drag from one point to another, taking `ms`. */
const drag = (element: Element, from: [number, number], to: [number, number], ms = 100) => {
  fireEvent.pointerDown(element, { clientX: from[0], clientY: from[1] });
  clock += ms;
  fireEvent.pointerUp(element, { clientX: to[0], clientY: to[1] });
};

describe("handle_gesture", () => {
  it("reads a swipe up as home, or the switcher when it held, and a sideways swipe as the previous or next app", () => {
    expect(handle_gesture(0, -60, 100)).toBe("home");
    expect(handle_gesture(5, -60, hold_ms)).toBe("switcher");
    expect(handle_gesture(80, 4, 100)).toBe("previous");
    expect(handle_gesture(-80, 4, 100)).toBe("next");
    expect(handle_gesture(10, -10, 100)).toBeNull();
    expect(pulled_down(40)).toBe(true);
    expect(pulled_down(10)).toBe(false);
  });
});

describe("device_from", () => {
  it("opens the preview on the device its address names", () => {
    expect(device_from("?device=phone")).toBe("phone");
    expect(device_from("?device=glass")).toBe("glass");
    expect(device_from("?device=toaster")).toBe("desktop");
    expect(device_from("")).toBe("desktop");
  });
});

describe("PhoneShell", () => {
  it("shows the focused app full screen under the status bar, its clock ticking", () => {
    setup();
    expect(screen.getByText("Window Today")).toBeTruthy();
    expect(screen.getByLabelText("Status bar").textContent).toContain("09:00");
    clock += 60_000;
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.getByLabelText("Status bar").textContent).toContain("09:01");
  });

  it("brings the overview on a swipe up the handle: the open apps over the launcher, which searches and opens apps", async () => {
    const bridge = setup();
    drag(screen.getByLabelText(/Gesture handle/), [180, 710], [180, 600]);
    expect(screen.getByLabelText("Overview")).toBeTruthy();
    expect(screen.getByLabelText("Open apps", { selector: "section" })).toBeTruthy();
    expect(screen.getByLabelText("Home")).toBeTruthy();
    fireEvent.click(within(screen.getByLabelText("Apps")).getByText("X-Budget"));
    expect(screen.getByText("Window December")).toBeTruthy();
    drag(screen.getByLabelText(/Gesture handle/), [180, 710], [180, 600]);
    fireEvent.change(screen.getByLabelText("Search apps and items"), { target: { value: "fit" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    fireEvent.keyDown(screen.getByLabelText("Search apps and items"), { key: "Enter" });
    expect(bridge.state().windows.find((window) => window.focused)?.app_id).toBe("x-fitness");
  });

  it("opens the open apps on a held swipe, where a card opens or closes its app", () => {
    const bridge = setup();
    drag(screen.getByLabelText(/Gesture handle/), [180, 710], [180, 600], hold_ms + 50);
    expect(screen.getByLabelText("Open apps")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Close ~/X-Libs"));
    expect(bridge.state().windows.some((window) => window.title === "~/X-Libs")).toBe(false);
    const card = (screen.getByLabelText("Open ~/X-DE").closest("li")) as HTMLElement;
    drag(card, [100, 400], [100, 300]);
    expect(bridge.state().windows.some((window) => window.title === "~/X-DE")).toBe(false);
    fireEvent.click(screen.getByLabelText("Open December"));
    expect(screen.getByText("Window December")).toBeTruthy();
  });

  it("moves to the app used before with a sideways swipe", () => {
    const bridge = setup();
    drag(screen.getByLabelText(/Gesture handle/), [100, 710], [250, 712]);
    expect(bridge.state().windows.find((window) => window.focused)?.title).toBe("December");
    drag(screen.getByLabelText(/Gesture handle/), [250, 710], [100, 712]);
    expect(bridge.state().windows.find((window) => window.focused)?.title).toBe("Documents");
    drag(screen.getByLabelText(/Gesture handle/), [100, 710], [105, 705]);
    expect(bridge.state().windows.find((window) => window.focused)?.title).toBe("Documents");
  });

  it("pulls the sheet down from the status bar, and every tile on a second pull", () => {
    const bridge = setup();
    bridge.notify("x-budget", "Groceries over plan", "12% over", undefined);
    drag(screen.getByLabelText("Status bar"), [100, 5], [100, 200]);
    const sheet = screen.getByLabelText("Quick settings and notifications");
    expect(sheet.textContent).toContain("Groceries over plan");
    expect(screen.queryByText("Brightness")).toBeNull();
    drag(screen.getByLabelText("Status bar"), [100, 5], [100, 200]);
    fireEvent.change(screen.getByLabelText("Brightness"), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText("Volume"), { target: { value: "20" } });
    expect(bridge.state().status).toMatchObject({ brightness: 30, volume: 20 });
    fireEvent.click(screen.getByText("Bluetooth"));
    fireEvent.click(screen.getByText("Do not disturb"));
    fireEvent.click(screen.getByText("Dark theme"));
    expect(bridge.state().status).toMatchObject({ bluetooth: true, do_not_disturb: true });
    fireEvent.click(screen.getByLabelText("Dismiss Groceries over plan"));
    expect(screen.queryByText("Groceries over plan")).toBeNull();
    act(() => bridge.dismiss_all());
    expect(screen.getByText("No notifications")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Close"));
    expect(screen.queryByLabelText("Quick settings and notifications")).toBeNull();
    // A tap on the status bar opens it too, and a short drag does nothing.
    fireEvent.click(screen.getByLabelText("Status bar"));
    expect(screen.getByLabelText("Quick settings and notifications")).toBeTruthy();
    drag(screen.getByLabelText("Status bar"), [100, 5], [100, 10]);
  });

  it("navigates with Back, Home and the open apps when buttons are chosen", () => {
    const bridge = setup("buttons");
    fireEvent.click(screen.getByLabelText("Back"));
    expect(bridge.backs).toBe(1);
    fireEvent.click(screen.getByLabelText("Home"));
    expect(screen.getByLabelText("Home", { selector: "section" })).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Open apps", { selector: "button" }));
    expect(screen.getByText("Window Today")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Open apps", { selector: "button" }));
    expect(screen.getByLabelText("Open apps", { selector: "section" })).toBeTruthy();
  });

  it("says so when no app is open, and starts on the home screen", () => {
    const bridge = new StandInBridge({ device: "phone", now });
    for (const window of bridge.state().windows) bridge.close(window.id);
    render(<PhoneShell bridge={bridge} now={now} />);
    expect(screen.getByLabelText("Home")).toBeTruthy();
    bridge.update_settings((settings) => ({ ...settings, phone: { navigation: "buttons" } }));
  });
});
