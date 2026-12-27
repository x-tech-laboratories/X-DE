import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DriverEvent, DriverRequest } from "../src/driver/protocol.ts";
import { answer_programs, closed_reason, KeptSignals, most_kept_signals, notifications_name, notifications_path, read_notification, serve_notify_bus, ShownNotifications, type FromWorker, type NotificationSignal, type NotificationSink } from "../src/notify_bus.ts";
import { bus_program, dbus, private_bus } from "./support/private_bus.ts";

// ---------------------------------------------------------------------------------------------------------------------
// A shell that remembers what it was asked, and a program that notifies on a session bus of the test's own

/** A shell that closes a notification when its program asks, and says so. */
function fake_shell() {
  const heard: { app_name: string; request: DriverRequest }[] = [];
  const replies = new Map<number, (event: DriverEvent) => void>();
  const sink: NotificationSink = {
    request(app_name, request, reply) {
      heard.push({ app_name, request });
      if (!("notification" in request)) return;
      if (request.notification === "show") replies.set(request.spec.id, reply);
      else reply({ notification: request.id, event: "closed" });
    },
  };
  return { sink, heard, user: (event: Extract<DriverEvent, { notification: number }>) => replies.get(event.notification)?.(event) };
}

async function notifying_program(address: string) {
  const connected = await bus_program(address);
  const signals: unknown[][] = [];
  connected.bus.on("message", (message: InstanceType<typeof dbus.Message>) => {
    if (message.interface === notifications_name) signals.push([message.member, ...message.body]);
  });
  await connected.bus.call(new dbus.Message({ destination: "org.freedesktop.DBus", path: "/org/freedesktop/DBus", interface: "org.freedesktop.DBus", member: "AddMatch", signature: "s", body: [`type='signal',interface='${notifications_name}'`] }));

  const message = (member: string, signature: string, body: unknown[]) => new dbus.Message({ destination: notifications_name, path: notifications_path, interface: notifications_name, member, signature, body });
  const call = async (member: string, signature = "", body: unknown[] = []) => (await connected.bus.call(message(member, signature, body)))?.body;
  const notification = (title: string, { replaces_id = 0, actions = [] as string[], hints = {}, app_name = "X-Tasks" } = {}) => message("Notify", "susssasa{sv}i", [app_name, replaces_id, "", title, "", actions, hints, 5000]);
  return {
    ...connected,
    signals,
    call,
    notification,
    notify: async (...given: Parameters<typeof notification>) => (await connected.bus.call(notification(...given)))?.body[0] as number,
    close: (id: number) => call("CloseNotification", "u", [id]),
  };
}

let session_bus: ReturnType<typeof private_bus>;

beforeEach(async () => {
  session_bus = private_bus();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await session_bus.start();
});

afterEach(async () => {
  await session_bus.remove();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------------------------------------------------
// Reading a notification

describe("read_notification", () => {
  it("makes buttons of the actions but the default one, and reads the urgency", () => {
    expect(read_notification("X-Tasks", 4, "Due", "Now", ["default", "Open", "snooze", "Snooze", "odd"], { urgency: { value: 2 }, "suppress-sound": { value: true } })).toEqual({
      app_name: "X-Tasks",
      replaces_id: 4,
      spec: { title: "Due", body: "Now", silent: true, urgency: "critical", actions: ["Snooze"] },
      keys: ["snooze"],
      has_default: true,
    });
    expect(read_notification("", 0, "A", "", [], { urgency: { value: 0 } })).toMatchObject({ app_name: "notify-send", has_default: false, spec: { urgency: "low" } });
    expect(read_notification("", 0, "A", "", [], {}).spec).toMatchObject({ urgency: "normal", silent: false });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// What is showing

describe("ShownNotifications", () => {
  it("tells the program what the user did, and nothing of a notification gone", () => {
    const { sink, user } = fake_shell();
    const told: NotificationSignal[] = [];
    const shown = new ShownNotifications(sink, (message) => told.push(message));
    const first = shown.show(read_notification("X-Tasks", 0, "Due", "", ["default", "Open", "snooze", "Snooze"], {}));
    const second = shown.show(read_notification("", 0, "Backup", "", [], {}));

    user({ notification: first, event: "shown" });
    user({ notification: first, event: "action", index: 0 });
    user({ notification: first, event: "action", index: 7 });
    user({ notification: first, event: "clicked" });
    user({ notification: first, event: "closed" });
    user({ notification: first, event: "clicked" });
    user({ notification: second, event: "clicked" });
    shown.close(second);
    shown.close(second);

    expect(told).toEqual([
      { invoked: first, key: "snooze" },
      { invoked: first, key: "" },
      { invoked: first, key: "default" },
      { closed: first, reason: closed_reason.dismissed },
      { closed: second, reason: closed_reason.closed_by_call },
    ]);
  });

  it("keeps the id of one replaced while it shows, and gives any other a new one", () => {
    const { sink, user } = fake_shell();
    const shown = new ShownNotifications(sink, () => undefined);
    const show = (replaces_id: number) => shown.show(read_notification("", replaces_id, "A", "", [], {}));

    const first = show(0);
    expect(show(first)).toBe(first);
    user({ notification: first, event: "closed" });
    const later = [show(first), show(99)];

    expect(new Set([first, ...later]).size).toBe(3);
  });
});

describe("ShownNotifications with a shell that fails", () => {
  it("keeps what showed before, and nothing of what could not be shown", () => {
    const { sink, user } = fake_shell();
    let failing = false;
    const told: NotificationSignal[] = [];
    const shown = new ShownNotifications({
      request(...given) {
        if (failing) throw new Error("no app");
        sink.request(...given);
      },
    }, (signal) => told.push(signal));
    const show = (replaces_id: number, key: string) => shown.show(read_notification("", replaces_id, "A", "", [key, "Label"], {}));
    const first = show(0, "before");

    failing = true;
    expect(() => show(first, "after")).toThrow("no app");
    expect(() => show(0, "new")).toThrow("no app");
    expect(() => shown.close(first)).toThrow("no app");
    user({ notification: first, event: "action", index: 0 });
    user({ notification: first, event: "closed" });

    expect(told).toEqual([{ invoked: first, key: "before" }, { closed: first, reason: closed_reason.dismissed }]);
  });
});

describe("KeptSignals", () => {
  it("sends what is not on the bus yet again, in order, once the service is taken up", () => {
    const sent: number[] = [];
    const signals = new KeptSignals(({ signal }) => sent.push(signal));
    const add = () => signals.add({ closed: 1, reason: closed_reason.dismissed });

    add();
    expect(sent).toEqual([]);
    signals.service_taken_up();
    add();
    signals.signalled(1);
    signals.service_ended();
    add();
    expect(sent).toEqual([1, 2]);
    signals.service_taken_up();

    expect(sent).toEqual([1, 2, 2, 3]);
  });

  it("keeps only the latest", () => {
    const sent: number[] = [];
    const signals = new KeptSignals(({ signal }) => sent.push(signal));

    for (let index = 0; index < most_kept_signals + 5; index++) signals.add({ closed: 1, reason: closed_reason.dismissed });
    signals.service_taken_up();

    expect(sent).toHaveLength(most_kept_signals);
    expect(sent[0]).toBe(6);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Answering programs

describe("answer_programs", () => {
  it("passes on what programs ask, and answers them with what it is told", async () => {
    const asked: FromWorker[] = [];
    const hear = await answer_programs((message) => {
      asked.push(message);
      if ("notify" in message) hear(message.notify.spec.title === "Due" ? { call: message.call, id: 41 } : { call: message.call, error: "no app" });
      else if ("close" in message) hear({ call: message.call, id: message.close });
    }, session_bus.address);
    const program = await notifying_program(session_bus.address);

    expect(await program.call("GetCapabilities")).toEqual([["body", "actions"]]);
    expect(await program.call("GetServerInformation")).toEqual(["X-DE", "X-Tech Laboratories", "0.1.0", "1.2"]);
    expect(await program.notify("Due")).toBe(41);
    await program.close(41);
    await expect(program.notify("Unknown")).rejects.toThrow("no app");
    hear({ signal: 1, invoked: 41, key: "snooze" });
    hear({ signal: 2, closed: 41, reason: closed_reason.dismissed });

    expect(asked).toEqual([
      { service: "taken_up" },
      { call: 1, notify: read_notification("X-Tasks", 0, "Due", "", [], {}) },
      { call: 2, close: 41 },
      { call: 3, notify: read_notification("X-Tasks", 0, "Unknown", "", [], {}) },
      { signalled: 1 },
      { signalled: 2 },
    ]);
    await vi.waitFor(() => expect(program.signals).toEqual([["ActionInvoked", 41, "snooze"], ["NotificationClosed", 41, closed_reason.dismissed]]));
    program.leave();
  });

  it("leaves the name to the service that has it", async () => {
    const asked: FromWorker[] = [];
    const other = await bus_program(session_bus.address);
    await other.bus.requestName(notifications_name, 0);

    await expect(answer_programs((message) => asked.push(message), session_bus.address)).rejects.toThrow("another notification service");

    expect(asked).toEqual([{ service: "held_by_another" }]);
    other.leave();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The service in its worker

/** A hint send_unreadable turns into a file descriptor. */
const unreadable = { hints: { count: new dbus.Variant("u", 0) } };

/** The service answers again from a worker other than the one that had the name. */
const answers_again = async (program: Awaited<ReturnType<typeof notifying_program>>, before: string) =>
  vi.waitFor(async () => expect(await program.owner_of(notifications_name)).not.toBe(before), { timeout: 5000 });

describe("serve_notify_bus", () => {
  it("shows what programs send, and tells them what the user did", async () => {
    const { sink, heard, user } = fake_shell();
    const service = await serve_notify_bus(sink, session_bus.address);
    const program = await notifying_program(session_bus.address);

    const image = new dbus.Variant("(iiibiiay)", [512, 512, 2048, true, 8, 4, Buffer.alloc(1024 * 1024, 7)]);
    const id = await program.notify("Due", { actions: ["snooze", "Snooze"], hints: { urgency: new dbus.Variant("y", 2), "image-data": image } });
    user({ notification: id, event: "action", index: 0 });
    await program.close(id);

    await vi.waitFor(() => expect(program.signals).toEqual([["ActionInvoked", id, "snooze"], ["NotificationClosed", id, closed_reason.closed_by_call]]));
    expect(heard).toEqual([
      { app_name: "X-Tasks", request: { notification: "show", spec: { id, title: "Due", body: "", silent: false, urgency: "critical", actions: ["Snooze"] } } },
      { app_name: "X-Tasks", request: { notification: "close", id } },
    ]);
    service?.close();
    program.leave();
  });

  it("outlives a signal and a call the bus library cannot read, with what it shows and its ids kept", async () => {
    const { sink, heard, user } = fake_shell();
    const service = await serve_notify_bus(sink, session_bus.address);
    const program = await notifying_program(session_bus.address);
    const older = await program.notify("Older", { actions: ["snooze", "Snooze"] });

    const signal = (destination: string) => new dbus.Message({ type: dbus.MessageType.SIGNAL, destination, path: "/", interface: "org.example.Any", member: "Any", signature: "v", body: [new dbus.Variant("u", 0)] });
    const first_owner = await program.owner_of(notifications_name);
    program.send_unreadable(signal(first_owner));
    await answers_again(program, first_owner);
    const second_owner = await program.owner_of(notifications_name);
    program.send_unreadable(program.notification("Unreadable", unreadable));
    await answers_again(program, second_owner);

    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("No FDs available"));
    const newer = await program.notify("Newer");
    expect(newer).not.toBe(older);
    expect(await program.notify("Older, again", { replaces_id: older, actions: ["snooze", "Snooze"] })).toBe(older);
    user({ notification: older, event: "action", index: 0 });
    user({ notification: older, event: "closed" });
    await vi.waitFor(() => expect(program.signals).toEqual([["ActionInvoked", older, "snooze"], ["NotificationClosed", older, closed_reason.dismissed]]));
    expect(heard.map(({ request }) => "notification" in request && request.notification)).toEqual(["show", "show", "show"]);
    service?.close();
    program.leave();
  });

  it("tells programs what the user did while the service was away", async () => {
    const { sink, user } = fake_shell();
    const service = await serve_notify_bus(sink, session_bus.address);
    const program = await notifying_program(session_bus.address);
    const ids = [await program.notify("One", { actions: ["snooze", "Snooze"] }), await program.notify("Two", { actions: ["snooze", "Snooze"] })];
    const answer = (id: number) => {
      user({ notification: id, event: "action", index: 0 });
      user({ notification: id, event: "closed" });
    };

    // One is answered as the name goes, the other once the worker is known to have ended.
    program.send_unreadable(program.notification("Unreadable", unreadable));
    await vi.waitFor(() => expect(program.owner_of(notifications_name)).rejects.toThrow(), { interval: 1 });
    answer(ids[0]!);
    await vi.waitFor(() => expect(console.error).toHaveBeenCalled(), { interval: 1 });
    answer(ids[1]!);

    await vi.waitFor(() => expect(program.signals).toHaveLength(4), { timeout: 5000 });
    expect(program.signals).toEqual(ids.flatMap((id) => [["ActionInvoked", id, "snooze"], ["NotificationClosed", id, closed_reason.dismissed]]));
    service?.close();
    program.leave();
  });

  it("answers a program with an error when the shell cannot be asked, and goes on", async () => {
    const { sink } = fake_shell();
    let failing = false;
    const service = await serve_notify_bus({
      request(...given) {
        if (failing) throw new Error("no app");
        sink.request(...given);
      },
    }, session_bus.address);
    const program = await notifying_program(session_bus.address);
    const id = await program.notify("Before");

    failing = true;
    await expect(program.notify("Unshown")).rejects.toThrow("could not show the notification: no app");
    await expect(program.close(id)).rejects.toThrow("could not close the notification: no app");
    failing = false;

    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("no app"));
    expect(await program.notify("After", { replaces_id: id })).toBe(id);
    service?.close();
    program.leave();
  });

  it("does nothing on a desktop that has a notification service", async () => {
    const other = await bus_program(session_bus.address);
    await other.bus.requestName(notifications_name, 0);

    expect(await serve_notify_bus(fake_shell().sink, session_bus.address)).toBeNull();

    expect(await other.owner_of(notifications_name)).toBe(other.name);
    expect(console.error).not.toHaveBeenCalled();
    other.leave();
  });

  it("asks again for a name another service took while it was gone", async () => {
    const service = await serve_notify_bus(fake_shell().sink, session_bus.address);
    const program = await notifying_program(session_bus.address);
    // The other service waits in line for the name, so it has it the moment X-DE's worker ends.
    const other = await bus_program(session_bus.address);
    await other.bus.requestName(notifications_name, 0);
    program.send_unreadable(program.notification("Unreadable", unreadable));
    await vi.waitFor(() => expect(console.error).toHaveBeenCalledWith(expect.stringContaining("another notification service has its name")), { timeout: 5000 });

    other.leave();

    await answers_again(program, other.name);
    expect(await program.notify("Due")).toBe(1);
    service?.close();
    program.leave();
  });

  it("serves once there is a bus, when there is none as X-DE starts", async () => {
    await session_bus.stop();
    const service = await serve_notify_bus(fake_shell().sink, session_bus.address);
    expect(service).not.toBeNull();

    await session_bus.start();

    const program = await notifying_program(session_bus.address);
    await vi.waitFor(async () => expect(await program.notify("Due")).toBe(1), { timeout: 5000 });
    service?.close();
    program.leave();
  });
});
