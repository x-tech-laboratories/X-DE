import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DriverEvent, DriverRequest } from "../src/driver/protocol.ts";
import { closed_reason, notifications_name, notifications_path, notify_request, serve_notify_bus } from "../src/notify_bus.ts";

const dbus = createRequire(import.meta.url)("dbus-next") as typeof import("dbus-next");

// A session bus of the test's own, so nothing reaches the desktop the tests run on.
let daemon: ChildProcess;
let address = "";

beforeAll(async () => {
  const folder = mkdtempSync(join(tmpdir(), "x-de-bus-"));
  daemon = spawn("dbus-daemon", ["--session", "--nofork", "--print-address=1", `--address=unix:path=${join(folder, "bus")}`], { stdio: ["ignore", "pipe", "inherit"] });
  address = await new Promise<string>((resolve) => daemon.stdout?.once("data", (data: Buffer) => resolve(data.toString().trim())));
});

afterAll(() => {
  daemon.kill();
});

describe("notify_request", () => {
  it("makes buttons of the actions but the default one, and reads the urgency", () => {
    expect(notify_request(4, "Due", "Now", ["default", "Open", "snooze", "Snooze", "odd"], { urgency: { value: 2 }, "suppress-sound": { value: true } })).toEqual({
      spec: { id: 4, title: "Due", body: "Now", silent: true, urgency: "critical", actions: ["Snooze"] },
      keys: ["snooze"],
    });
    expect(notify_request(5, "A", "", [], { urgency: { value: 0 } }).spec.urgency).toBe("low");
    expect(notify_request(6, "A", "", [], {}).spec).toMatchObject({ urgency: "normal", silent: false });
  });
});

describe("serve_notify_bus", () => {
  it("fails on a bus that is not there", async () => {
    await expect(serve_notify_bus({ request: () => undefined }, `unix:path=${join(tmpdir(), "x-de-no-bus", "bus")}`)).rejects.toThrow();
  });

  it("takes the notification service, shows what programs send, and tells them what the user did", async () => {
    const heard: { app_name: string; request: DriverRequest }[] = [];
    const replies = new Map<number, (event: DriverEvent) => void>();
    const service = await serve_notify_bus(
      {
        request(app_name, request, reply) {
          heard.push({ app_name, request });
          if (!("notification" in request)) return;
          if (request.notification === "show") replies.set(request.spec.id, reply);
          // The shell closes it when its sender asks, and says so.
          else replies.get(request.id)?.({ notification: request.id, event: "closed" });
        },
      },
      address,
    );
    expect(service).not.toBeNull();
    // A second service finds the name taken.
    expect(await serve_notify_bus({ request: () => undefined }, address)).toBeNull();

    const client = dbus.sessionBus({ busAddress: address });
    const notifications = (await client.getProxyObject(notifications_name, notifications_path)).getInterface(notifications_name);
    const signals: unknown[][] = [];
    notifications.on("ActionInvoked", (...args: unknown[]) => signals.push(["action", ...args]));
    notifications.on("NotificationClosed", (...args: unknown[]) => signals.push(["closed", ...args]));
    const call = (name: string, ...args: unknown[]) => (notifications[name] as (...args: unknown[]) => Promise<unknown>)(...args);
    const settle = async (count: number) => {
      for (let tries = 0; tries < 100 && signals.length < count; tries++) await new Promise((resolve) => setTimeout(resolve, 10));
    };

    expect(await call("GetCapabilities")).toEqual(["body", "actions"]);
    expect(await call("GetServerInformation")).toEqual(["X-DE", "X-Tech Laboratories", "0.1.0", "1.2"]);
    const urgent = { urgency: new dbus.Variant("y", 2) };
    const first = (await call("Notify", "X-Tasks", 0, "", "Review X-DE docs", "Due at 22:00", ["default", "Open", "snooze", "Snooze"], urgent, -1)) as number;
    expect(heard[0]).toEqual({ app_name: "X-Tasks", request: { notification: "show", spec: { id: first, title: "Review X-DE docs", body: "Due at 22:00", silent: false, urgency: "critical", actions: ["Snooze"] } } });

    // Its button, then the click on it, then its closing reach the program.
    replies.get(first)?.({ notification: first, event: "shown" });
    replies.get(first)?.({ notification: first, event: "action", index: 0 });
    replies.get(first)?.({ notification: first, event: "clicked" });
    replies.get(first)?.({ notification: first, event: "closed" });
    await settle(3);
    expect(signals).toEqual([["action", first, "snooze"], ["action", first, "default"], ["closed", first, closed_reason.dismissed]]);

    // One sent again in its place keeps its id; one closed by its sender says so; one with no default action hears
    // nothing of a click; nothing comes of a notification gone.
    const second = (await call("Notify", "", 0, "", "Backup", "Done", [], {}, -1)) as number;
    expect(heard.at(-1)?.app_name).toBe("notify-send");
    expect(await call("Notify", "", second, "", "Backup", "Done again", [], {}, -1)).toBe(second);
    replies.get(second)?.({ notification: second, event: "clicked" });
    await call("CloseNotification", second);
    await settle(4);
    expect(signals.at(-1)).toEqual(["closed", second, closed_reason.closed_by_call]);
    await call("CloseNotification", second);
    replies.get(second)?.({ notification: second, event: "closed" });
    replies.get(second)?.({ tray: 1, event: "click" } as DriverEvent);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(signals).toHaveLength(4);

    client.disconnect();
    service?.close();
  });
});
