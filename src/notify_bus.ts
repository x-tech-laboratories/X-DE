// X-DE's notification service on the session bus: org.freedesktop.Notifications, which notify-send, X-App's daemons
// and every other Linux program send their notifications to. Each one goes to the shell as an app's notification does
// through the platform driver, and what the user does with it goes back out as the spec's signals: an action invoked,
// then the notification closed. The bus is read in a worker (notify_bus_thread.ts), and what is showing is kept in the
// system process, so notifications and their ids outlive a worker that a message on the bus ended.

import { keep_bus_worker, open_session_bus } from "./bus_worker.ts";
import type { DriverEvent, DriverRequest, NotificationSpec } from "./driver/protocol.ts";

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

// ---------------------------------------------------------------------------------------------------------------------
// What the worker and the system process say to each other

/** A program's notification, with only what the shell shows of it: its other hints, such as an image, stay behind. */
export interface SentNotification {
  app_name: string;
  /** The notification it takes the place of; 0 for none. */
  replaces_id: number;
  spec: Omit<NotificationSpec, "id">;
  /** The key of each of the spec's actions. */
  keys: string[];
  /** Whether a click on the notification itself is an action. */
  has_default: boolean;
}

export type FromWorker =
  // The worker holds the service's name, or another service does.
  | { service: "taken_up" | "held_by_another" }
  // `call` pairs what a program asks with its answer.
  | { call: number; notify: SentNotification }
  | { call: number; close: number }
  // The signal of this number is on the bus.
  | { signalled: number };

/** What the user did with a notification, which its program hears as a signal. */
export type NotificationSignal = { invoked: number; key: string } | { closed: number; reason: number };

export type NumberedSignal = NotificationSignal & { signal: number };

/** A call's answer is the notification's id, or why it failed. */
export type ToWorker = { call: number; id: number } | { call: number; error: string } | NumberedSignal;

// ---------------------------------------------------------------------------------------------------------------------
// Reading a notification

/** What the shell needs of a notification, from what the spec's Notify call gives. */
export function read_notification(app_name: string, replaces_id: number, summary: string, body: string, actions: string[], hints: Record<string, { value: unknown }>): SentNotification {
  // Actions come as key and label pairs; "default" is a click on the notification itself, not a button.
  const buttons: { key: string; label: string }[] = [];
  let has_default = false;
  for (let index = 0; index < actions.length; index += 2) {
    const key = actions[index] ?? "";
    if (key === "default") has_default = true;
    else if (index + 1 < actions.length) buttons.push({ key, label: actions[index + 1] ?? key });
  }
  const urgency = hints.urgency?.value === 0 ? "low" : hints.urgency?.value === 2 ? "critical" : "normal";
  return {
    app_name: app_name || "notify-send",
    replaces_id,
    spec: { title: summary, body, silent: hints["suppress-sound"]?.value === true, urgency, actions: buttons.map((button) => button.label) },
    keys: buttons.map((button) => button.key),
    has_default,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Answering programs on the bus, in the worker

/** Takes org.freedesktop.Notifications on the bus and passes on what programs ask through `tell`; resolves to what
 *  hears the system process's answers. Fails when another service has the name, which it says first. */
export async function answer_programs(tell: (message: FromWorker) => void, bus_address?: string): Promise<(message: ToWorker) => void> {
  const { dbus, bus } = open_session_bus(bus_address);
  const waiting = new Map<number, { resolve(id: number): void; reject(error: Error): void }>();
  let last_call = 0;
  const ask = (question: { notify: SentNotification } | { close: number }) => {
    const call = ++last_call;
    const answered = new Promise<number>((resolve, reject) => waiting.set(call, { resolve, reject }));
    tell({ call, ...question });
    return answered;
  };

  class Notifications extends dbus.interface.Interface {
    GetCapabilities(): string[] {
      return ["body", "actions"];
    }

    Notify(app_name: string, replaces_id: number, _app_icon: string, summary: string, body: string, actions: string[], hints: Record<string, { value: unknown }>, _expire_timeout: number): Promise<number> {
      return ask({ notify: read_notification(app_name, replaces_id, summary, body, actions, hints) });
    }

    async CloseNotification(id: number): Promise<void> {
      await ask({ close: id });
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
  const reply = await bus.requestName(notifications_name, dbus.NameFlag.DO_NOT_QUEUE);
  if (reply !== dbus.RequestNameReply.PRIMARY_OWNER) {
    tell({ service: "held_by_another" });
    bus.disconnect();
    throw new Error("another notification service has its name");
  }
  tell({ service: "taken_up" });

  return (message) => {
    if ("call" in message) {
      const caller = waiting.get(message.call);
      waiting.delete(message.call);
      if ("id" in message) caller?.resolve(message.id);
      else caller?.reject(new dbus.DBusError("org.freedesktop.DBus.Error.Failed", message.error));
      return;
    }
    if ("invoked" in message) service.ActionInvoked(message.invoked, message.key);
    else service.NotificationClosed(message.closed, message.reason);
    tell({ signalled: message.signal });
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// What is showing, in the system process

/** The programs' notifications still showing, each with an id no other one showing has. */
export class ShownNotifications {
  #next_id = 1;
  #showing = new Map<number, { app_name: string; keys: string[]; has_default: boolean; closed_by_call: boolean }>();
  #sink: NotificationSink;
  #tell: (signal: NotificationSignal) => void;

  constructor(sink: NotificationSink, tell: (signal: NotificationSignal) => void) {
    this.#sink = sink;
    this.#tell = tell;
  }

  /** Shows one, in the place of the one it replaces while that shows, and returns its id. When the sink throws, what
   *  showed before still does. */
  show({ app_name, replaces_id, spec, keys, has_default }: SentNotification): number {
    const replaced = this.#showing.get(replaces_id);
    const id = replaced ? replaces_id : this.#next_id++;
    this.#showing.set(id, { app_name, keys, has_default, closed_by_call: false });
    try {
      this.#sink.request(app_name, { notification: "show", spec: { id, ...spec } }, this.#answer);
    } catch (error) {
      if (replaced) this.#showing.set(id, replaced);
      else this.#showing.delete(id);
      throw error;
    }
    return id;
  }

  /** Has the shell take one away at its program's wish; the shell says so, and the program hears it from there. */
  close(id: number): void {
    const shown = this.#showing.get(id);
    if (!shown) return;
    shown.closed_by_call = true;
    try {
      this.#sink.request(shown.app_name, { notification: "close", id }, this.#answer);
    } catch (error) {
      shown.closed_by_call = false;
      throw error;
    }
  }

  #answer = (event: DriverEvent): void => {
    if (!("notification" in event)) return;
    const id = event.notification;
    const shown = this.#showing.get(id);
    if (!shown) return;
    if (event.event === "clicked" && shown.has_default) this.#tell({ invoked: id, key: "default" });
    else if (event.event === "action") this.#tell({ invoked: id, key: shown.keys[event.index] ?? "" });
    else if (event.event === "closed" || event.event === "failed") {
      this.#showing.delete(id);
      this.#tell({ closed: id, reason: shown.closed_by_call ? closed_reason.closed_by_call : closed_reason.dismissed });
    }
  };
}

/** The most signals kept for a service that is away; past it the oldest go. */
export const most_kept_signals = 1000;

/** Sends the worker its signals in order, each kept until the worker says it is on the bus, so what the user does while
 *  the service is away reaches the program once it is back. */
export class KeptSignals {
  #kept: NumberedSignal[] = [];
  #last_signal = 0;
  #serving = false;
  #send: (signal: NumberedSignal) => void;

  constructor(send: (signal: NumberedSignal) => void) {
    this.#send = send;
  }

  add(signal: NotificationSignal): void {
    const numbered = { ...signal, signal: ++this.#last_signal };
    this.#kept.push(numbered);
    if (this.#kept.length > most_kept_signals) this.#kept.shift();
    if (this.#serving) this.#send(numbered);
  }

  signalled(signal: number): void {
    this.#kept = this.#kept.filter((kept) => kept.signal !== signal);
  }

  service_taken_up(): void {
    this.#serving = true;
    for (const signal of this.#kept) this.#send(signal);
  }

  service_ended(): void {
    this.#serving = false;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Keeping the service running, in the system process

/** Serves notifications on the session bus from a worker, and resolves once it answers programs, or once its first try
 *  failed and another follows. Resolves to null when another service has the name as X-DE starts, which then keeps it;
 *  a name lost later is asked for again. */
export function serve_notify_bus(sink: NotificationSink, bus_address?: string): Promise<NotifyBus | null> {
  return new Promise((resolve) => {
    let tried = false;
    const settle = (service: NotifyBus | null) => {
      tried = true;
      resolve(service);
    };
    const signals = new KeptSignals((signal) => worker.tell(signal));
    const notifications = new ShownNotifications(sink, (signal) => signals.add(signal));
    const answer = (message: Extract<FromWorker, { call: number }>) => {
      try {
        if ("notify" in message) return worker.tell({ call: message.call, id: notifications.show(message.notify) });
        notifications.close(message.close);
        worker.tell({ call: message.call, id: message.close });
      } catch (error) {
        const failed = `X-DE could not ${"notify" in message ? "show" : "close"} the notification: ${error instanceof Error ? error.message : String(error)}`;
        console.error(`[x-de] ${failed}`);
        worker.tell({ call: message.call, error: failed });
      }
    };
    const worker = keep_bus_worker<FromWorker, ToWorker>({
      thread: "notify_bus_thread",
      name: "notification service",
      ended_message: "the notification service on the session bus stopped, and starts again soon",
      bus_address,
      // Programs' notifications fail while there is no service, so it is soon back.
      first_delay_in_milliseconds: 100,
      longest_delay_in_milliseconds: 30_000,
      heard(message) {
        if ("call" in message) answer(message);
        else if ("signalled" in message) signals.signalled(message.signalled);
        else if (message.service === "taken_up") {
          signals.service_taken_up();
          settle(worker);
        } else if (!tried) {
          worker.close();
          settle(null);
        }
      },
      ended() {
        signals.service_ended();
        settle(worker);
      },
    });
  });
}
