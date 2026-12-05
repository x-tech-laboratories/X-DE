// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "@x-tech-laboratories/x-app/web/react/test_stubs";

import { DesktopShell } from "../../shell/desktop/DesktopShell.tsx";
import { StandInBridge } from "../../shell/stand_in.ts";
import { Surface } from "../../shell/surface/Surface.tsx";

const now = () => new Date(2026, 11, 5, 9, 5).getTime();

afterEach(cleanup);

async function type_and_submit(password: string) {
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: password } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
  });
}

describe("the lock screen", () => {
  it("covers the desktop until the password is right", async () => {
    const bridge = new StandInBridge({ device: "desktop", now });
    render(<DesktopShell bridge={bridge} now={now} />);
    expect(screen.queryByLabelText("Password")).toBeNull();

    act(() => bridge.lock());
    expect(screen.getByText("09:05")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Sam" })).toBeTruthy();
    expect(screen.getByText("x-de-preview")).toBeTruthy();

    // An empty field asks nothing; a wrong password says so and clears the field.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
    });
    expect(bridge.state().lock).toBe("locked");
    await type_and_submit("guess");
    expect(screen.getByRole("status").textContent).toBe("That is not the password. Try again.");
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("");
    expect(bridge.state().lock).toBe("locked");

    await type_and_submit("x-de");
    expect(bridge.state().lock).toBe("unlocked");
    expect(screen.queryByLabelText("Password")).toBeNull();
    // Unlocking an unlocked session is already done.
    await expect(bridge.unlock("anything")).resolves.toBe(true);
  });

  it("fills a lock surface of its own on X-DE, and waits while the password is checked", async () => {
    const bridge = new StandInBridge({ device: "desktop", now });
    let answer: (right: boolean) => void = () => undefined;
    bridge.unlock = () => new Promise((resolve) => (answer = resolve));
    bridge.lock();
    render(<Surface name="lock" bridge={bridge} now={now} />);
    await type_and_submit("secret");
    expect(screen.getByRole("status").textContent).toBe("Checking…");
    expect((screen.getByLabelText("Password") as HTMLInputElement).disabled).toBe(true);
    // A second submit while checking asks nothing more.
    fireEvent.submit(screen.getByLabelText("Password"));
    await act(async () => answer(false));
    expect(screen.getByRole("status").textContent).toBe("That is not the password. Try again.");
  });
});
