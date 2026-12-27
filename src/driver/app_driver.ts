// The platform driver an app's worker installs: its notifications, tray items and the count on its icon go to X-DE's
// system process over the worker's driver port, and what the user does with them comes back the same way. The parts
// X-DE does not answer yet are left to WPE-Node's own driver for ordinary desktops.

import type { MessagePort } from "node:worker_threads";

import type { NotificationEvents, PlatformDriver, TrayEvents } from "wpe-node/runtime";

import type { DriverEvent, DriverRequest } from "./protocol.ts";

/** The driver's part for the count on an app's icon, which the npm release of WPE-Node does not type yet. */
export interface BadgeDriver {
  badge: { set(badge: { count: number; desktop_file: string | null }): boolean };
}

export function port_driver(port: MessagePort): PlatformDriver & BadgeDriver {
  const notifications = new Map<number, NotificationEvents>();
  const trays = new Map<number, TrayEvents>();
  const send = (request: DriverRequest) => port.postMessage(request);

  port.on("message", (message: DriverEvent) => {
    if ("notification" in message) {
      const events = notifications.get(message.notification);
      if (!events) return;
      if (message.event === "action") events.action(message.index);
      else if (message.event === "failed") events.failed(message.error);
      else events[message.event]();
      // A notification closed is gone; nothing more comes for it.
      if (message.event === "closed" || message.event === "failed") notifications.delete(message.notification);
    } else {
      const events = trays.get(message.tray);
      if (!events) return;
      if (message.event === "menu_click") events.menu_click(message.item_id);
      else events[message.event]();
    }
  });
  // The port alone keeps no app running: an app with nothing else to do still ends.
  port.unref();

  return {
    notifications: {
      show(spec, events) {
        notifications.set(spec.id, events);
        send({ notification: "show", spec });
      },
      close(id) {
        send({ notification: "close", id });
      },
    },
    tray: {
      create(spec, events) {
        trays.set(spec.id, events);
        send({ tray: "create", spec });
      },
      update(spec) {
        send({ tray: "update", spec });
      },
      destroy(id) {
        trays.delete(id);
        send({ tray: "destroy", id });
      },
    },
    badge: {
      // The port says which app it is, so its desktop file is not needed.
      set({ count }) {
        if (!Number.isSafeInteger(count) || count < 0) return false;
        send({ badge: "set", count });
        return true;
      },
    },
  };
}
