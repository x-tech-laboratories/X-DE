import { MessageChannel } from "node:worker_threads";
import { describe, expect, it, vi } from "vitest";

import { port_driver } from "../../src/driver/app_driver.ts";
import type { DriverEvent, DriverRequest } from "../../src/driver/protocol.ts";

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("port_driver", () => {
  it("sends an app's notifications and tray items to the system process, and hands back what the user did", async () => {
    const { port1, port2 } = new MessageChannel();
    const sent: DriverRequest[] = [];
    port1.on("message", (request: DriverRequest) => sent.push(request));
    const driver = port_driver(port2);
    const notice = { shown: vi.fn(), clicked: vi.fn(), action: vi.fn(), closed: vi.fn(), failed: vi.fn() };
    const tray = { click: vi.fn(), right_click: vi.fn(), menu_click: vi.fn() };
    const spec = { id: 1, title: "Due", body: "Now", silent: false, urgency: "normal" as const, actions: ["Snooze"] };
    const tray_spec = { id: 4, tooltip: "X", title: "", menu: [] };

    driver.notifications?.show(spec, notice);
    driver.notifications?.show({ ...spec, id: 2 }, { ...notice, failed: vi.fn() });
    driver.notifications?.close(1);
    driver.tray?.create(tray_spec, tray);
    driver.tray?.update({ ...tray_spec, title: "3" });
    await settle();
    expect(sent).toEqual([
      { notification: "show", spec },
      { notification: "show", spec: { ...spec, id: 2 } },
      { notification: "close", id: 1 },
      { tray: "create", spec: tray_spec },
      { tray: "update", spec: { ...tray_spec, title: "3" } },
    ]);

    const events: DriverEvent[] = [
      { notification: 1, event: "shown" },
      { notification: 1, event: "action", index: 0 },
      { notification: 1, event: "clicked" },
      { notification: 1, event: "closed" },
      // Nothing more comes for a closed notification, nor for one never shown.
      { notification: 1, event: "clicked" },
      { notification: 9, event: "clicked" },
      { notification: 2, event: "failed", error: "no room" },
      { notification: 2, event: "clicked" },
      { tray: 4, event: "click" },
      { tray: 4, event: "right_click" },
      { tray: 4, event: "menu_click", item_id: 2 },
      { tray: 8, event: "click" },
    ];
    for (const event of events) port1.postMessage(event);
    await settle();
    expect(notice.shown).toHaveBeenCalledTimes(1);
    expect(notice.action).toHaveBeenCalledWith(0);
    expect(notice.clicked).toHaveBeenCalledTimes(1);
    expect(notice.closed).toHaveBeenCalledTimes(1);
    expect(tray.click).toHaveBeenCalledTimes(1);
    expect(tray.right_click).toHaveBeenCalledTimes(1);
    expect(tray.menu_click).toHaveBeenCalledWith(2);

    driver.tray?.destroy(4);
    port1.postMessage({ tray: 4, event: "click" });
    await settle();
    expect(tray.click).toHaveBeenCalledTimes(1);
    expect(sent.at(-1)).toEqual({ tray: "destroy", id: 4 });
    port1.close();
  });

  it("sends the count on the app's icon, and says at once that it shows", async () => {
    const { port1, port2 } = new MessageChannel();
    const sent: DriverRequest[] = [];
    port1.on("message", (request: DriverRequest) => sent.push(request));
    const driver = port_driver(port2);

    expect(driver.badge?.set({ count: 3, desktop_file: "x-tasks.desktop" })).toBe(true);
    expect(driver.badge?.set({ count: 0, desktop_file: null })).toBe(true);
    for (const count of [-1, 1.5, Number.NaN, 2 ** 60]) expect(driver.badge?.set({ count, desktop_file: null })).toBe(false);
    await settle();

    expect(sent).toEqual([{ badge: "set", count: 3 }, { badge: "set", count: 0 }]);
    port1.close();
  });
});
