// X-DE's notification service on the session bus: org.freedesktop.Notifications, which notify-send, X-App's daemons
// and every other Linux program send their notifications to. Each one goes to the shell as an app's notification does
// through the platform driver, and what the user does with it goes back out as the spec's signals: an action invoked,
// then the notification closed.

import { createRequire } from "node:module";

import type { DriverEvent, DriverRequest } from "./driver/protocol.ts";

type DbusNext = typeof import("dbus-next");
type MessageBus = ReturnType<DbusNext["sessionBus"]>;

export const notifications_name = "org.freedesktop.Notifications";
export const notifications_path = "/org/freedesktop/Notifications";

/** Why a notification closed, as the spec numbers them. */
export const closed_reason = { expired: 1, dismissed: 2, closed_by_call: 3 } as const;

/** Where the bus's notifications go: `request` as an app's driver requests go, from the program the bus names. */
export interface NotificationSink {
  request(app_name: string, request: DriverRequest, reply: (event: DriverEvent) => void): void;
}

export interface NotifyBus {
  close(): void;
}

/** A notification as the spec's Notify call gives it, and what the shell needs of it. */
export function notify_request(id: number, summary: string, body: string, actions: string[], hints: Record<string, { value: unknown }>): { spec: Extract<DriverRequest, { notification: "show" }>["spec"]; keys: string[] } {
  // Actions come as key and label pairs; "default" is a click on the notification itself, not a button.
  const buttons: { key: string; label: string }[] = [];
  for (let index = 0; index + 1 < actions.length; index += 2) {
    const key = actions[index] ?? "";
    if (key !== "default") buttons.push({ key, label: actions[index + 1] ?? key });
  }
  const urgency = hints.urgency?.value === 0 ? "low" : hints.urgency?.value === 2 ? "critical" : "normal";
  return {
    spec: { id, title: summary, body, silent: hints["suppress-sound"]?.value === true, urgency, actions: buttons.map((button) => button.label) },
    keys: buttons.map((button) => button.key),
  };
}

/** Takes org.freedesktop.Notifications on the session bus, unless another service has it; then resolves to null. */
export async function serve_notify_bus(sink: NotificationSink, bus_address?: string): Promise<NotifyBus | null> {
  const dbus = createRequire(import.meta.url)("dbus-next") as DbusNext;
  const bus: MessageBus = dbus.sessionBus(bus_address ? { busAddress: bus_address } : {});
  // A bus that cannot be reached, or goes away, fails the request below or ends the service, never the session.
  bus.on("error", () => undefined);
  let next_id = 1;
  // What each notification still showing needs: the program that sent it, its action keys, whether it has a default
  // action, and whether its sender closed it.
  const showing = new Map<number, { app_name: string; keys: string[]; has_default: boolean; closing: boolean }>();

  class Notifications extends dbus.interface.Interface {
    GetCapabilities(): string[] {
      return ["body", "actions"];
    }

    Notify(app_name: string, replaces_id: number, _app_icon: string, summary: string, body: string, actions: string[], hints: Record<string, { value: unknown }>, _expire_timeout: number): number {
      const id = replaces_id > 0 && showing.has(replaces_id) ? replaces_id : next_id++;
      const { spec, keys } = notify_request(id, summary, body, actions, hints);
      const sender = app_name || "notify-send";
      showing.set(id, { app_name: sender, keys, has_default: actions.some((action, index) => index % 2 === 0 && action === "default"), closing: false });
      sink.request(sender, { notification: "show", spec }, (event) => this.#answer(event));
      return id;
    }

    CloseNotification(id: number): void {
      const shown = showing.get(id);
      if (!shown) return;
      // The shell takes it away and says so, and NotificationClosed goes out from there.
      shown.closing = true;
      sink.request(shown.app_name, { notification: "close", id }, (event) => this.#answer(event));
    }

    GetServerInformation(): [string, string, string, string] {
      return ["X-DE", "X-Tech Laboratories", "0.1.0", "1.2"];
    }

    ActionInvoked(id: number, key: string): [number, string] {
      return [id, key];
    }

    NotificationClosed(id: number, reason: number): [number, number] {
      return [id, reason];
    }

    #answer(event: DriverEvent): void {
      if (!("notification" in event)) return;
      const shown = showing.get(event.notification);
      if (!shown) return;
      if (event.event === "clicked" && shown.has_default) this.ActionInvoked(event.notification, "default");
      else if (event.event === "action") this.ActionInvoked(event.notification, shown.keys[event.index] ?? "");
      else if (event.event === "closed" || event.event === "failed") {
        showing.delete(event.notification);
        this.NotificationClosed(event.notification, shown.closing ? closed_reason.closed_by_call : closed_reason.dismissed);
      }
    }
  }
  Notifications.configureMembers({
    methods: {
      GetCapabilities: { inSignature: "", outSignature: "as" },
      Notify: { inSignature: "susssasa{sv}i", outSignature: "u" },
      CloseNotification: { inSignature: "u", outSignature: "" },
      GetServerInformation: { inSignature: "", outSignature: "ssss" },
    },
    signals: {
      ActionInvoked: { signature: "us" },
      NotificationClosed: { signature: "uu" },
    },
  });

  const service = new Notifications(notifications_name);
  bus.export(notifications_path, service);
  // DO_NOT_QUEUE: a desktop that already has a notification service keeps it.
  const unreachable = new Promise<never>((_, reject) => bus.once("error", reject));
  const reply = await Promise.race([bus.requestName(notifications_name, dbus.NameFlag.DO_NOT_QUEUE), unreachable]).catch((error: unknown) => {
    bus.disconnect();
    throw error;
  });
  if (reply !== dbus.RequestNameReply.PRIMARY_OWNER) {
    bus.disconnect();
    return null;
  }
  return {
    close: () => bus.disconnect(),
  };
}
