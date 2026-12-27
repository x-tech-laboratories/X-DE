import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dock_name, follow_launcher_counts, launcher_interface, launcher_update, listen_for_counts, most_apps, SenderCounts, type LauncherCount } from "../src/launcher_counts.ts";
import { bus_program, dbus, private_bus } from "./support/private_bus.ts";

// ---------------------------------------------------------------------------------------------------------------------
// A session bus of the test's own, and a program on it

let session_bus: ReturnType<typeof private_bus>;

const count = (value: number) => new dbus.Variant("x", BigInt(value));
const visible = (value: boolean) => new dbus.Variant("b", value);

/** A program on the bus that puts counts on its icon. */
async function program() {
  const connected = await bus_program(session_bus.address);
  const update_of = (app: string, properties: Record<string, unknown>) => dbus.Message.newSignal("/com/canonical/unity/launcherentry", launcher_interface, "Update", "sa{sv}", [app, properties]);
  return {
    ...connected,
    update: (app: string, properties: Record<string, unknown>) => connected.bus.send(update_of(app, properties)),
    call_update: (destination: string) => connected.bus.call(new dbus.Message({ destination, path: "/", interface: launcher_interface, member: "Update", signature: "sa{sv}", body: ["application://mail.desktop", { count: count(9), "count-visible": visible(true) }] })),
    send_unreadable: () => connected.send_unreadable(update_of("application://mail.desktop", { count: new dbus.Variant("u", 0) })),
  };
}

/** What the system process hears from the worker, by the count alone. */
function follow() {
  const heard: LauncherCount[] = [];
  const counts = follow_launcher_counts((told) => heard.push(told), { bus_address: session_bus.address, first_delay_in_milliseconds: 20 });
  return { heard, close: () => counts.close() };
}

const listening = async (asker: Awaited<ReturnType<typeof program>>) => vi.waitFor(() => asker.owner_of(dock_name), { timeout: 5000 });
const values = (heard: LauncherCount[]) => heard.map((told) => told.count);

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
// Reading updates

describe("launcher_update", () => {
  it("reads the app and what changed of its count, and nothing from an update that names no desktop file", () => {
    expect(launcher_update(["application://org.kde.kmail2.desktop", { count: count(4), "count-visible": visible(true) }])).toEqual({ app_name: "org.kde.kmail2", count: 4, visible: true });
    expect(launcher_update(["application://mail.desktop"])).toEqual({ app_name: "mail" });
    for (const body of [[], [7, {}], ["mail.desktop", {}], ["application:///usr/share/mail.desktop", {}], [`application://${"m".repeat(256)}.desktop`, {}]]) expect(launcher_update(body)).toBeNull();
  });

  it("takes only whole, safe numbers from 0 up", () => {
    for (const value of [-2, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, 2n ** 60n, "4", null]) {
      expect(launcher_update(["application://mail.desktop", { count: { value }, "count-visible": { value: 1 } }])).toEqual({ app_name: "mail" });
    }
  });
});

describe("SenderCounts", () => {
  it("tells of a count only when the one shown changes", () => {
    const heard: LauncherCount[] = [];
    const counts = new SenderCounts((told) => heard.push(told));

    counts.updated(":1.1", { app_name: "mail", count: 4 });
    counts.updated(":1.1", { app_name: "mail", visible: true });
    counts.updated(":1.1", { app_name: "mail" });
    counts.updated(":1.1", { app_name: "mail", count: 4, visible: true });
    counts.updated(":1.1", { app_name: "mail", visible: false });
    counts.left(":1.1");
    counts.left(":1.2");

    expect(heard).toEqual([{ app_name: "mail", sender: ":1.1", count: 4 }, { app_name: "mail", sender: ":1.1", count: 0 }]);
  });

  it("hears one program for only so many apps", () => {
    const heard: LauncherCount[] = [];
    const counts = new SenderCounts((told) => heard.push(told));

    for (let index = 0; index < most_apps + 5; index++) counts.updated(":1.1", { app_name: `app-${index}`, count: 1, visible: true });
    counts.updated(":1.1", { app_name: "app-0", count: 2 });

    expect(heard).toHaveLength(most_apps + 1);
    expect(heard.at(-1)).toMatchObject({ app_name: "app-0", count: 2 });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Listening

describe("listen_for_counts", () => {
  it("hears signals alone, and takes a program's count off when it leaves the bus", async () => {
    const heard: LauncherCount[] = [];
    await listen_for_counts((told) => heard.push(told), session_bus.address);
    const mail = await program();

    await expect(mail.call_update(await mail.owner_of(dock_name))).rejects.toThrow();
    mail.update("mail.desktop", { count: count(9), "count-visible": visible(true) });
    mail.update("application://mail.desktop", { count: count(4), "count-visible": visible(true) });
    mail.update("application://mail.desktop", { progress: new dbus.Variant("d", 0.5) });
    await vi.waitFor(() => expect(heard).toHaveLength(1));
    mail.leave();

    await vi.waitFor(() => expect(heard).toEqual([{ app_name: "mail", sender: mail.name, count: 4 }, { app_name: "mail", sender: mail.name, count: 0 }]));
  });
});

describe("follow_launcher_counts", () => {
  it("outlives a message the bus library cannot read: the counts go, and are heard again after a restart", async () => {
    const { heard, close } = follow();
    const mail = await program();
    const other = await program();
    const first = await listening(mail);
    mail.update("application://mail.desktop", { count: count(4), "count-visible": visible(true) });
    await vi.waitFor(() => expect(values(heard)).toEqual([4]));

    other.send_unreadable();

    await vi.waitFor(() => expect(values(heard)).toEqual([4, 0]), { timeout: 5000 });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("No FDs available"));
    await vi.waitFor(async () => expect(await listening(mail)).not.toBe(first), { timeout: 5000 });
    mail.update("application://mail.desktop", { count: count(5), "count-visible": visible(true) });
    await vi.waitFor(() => expect(values(heard)).toEqual([4, 0, 5]));

    close();
    mail.leave();
    other.leave();
  });

  it("outlives a sink that fails, as a count comes and as it goes", async () => {
    const heard: number[] = [];
    const counts = follow_launcher_counts((told) => {
      heard.push(told.count);
      if (told.count !== 5) throw new Error("no shell");
    }, { bus_address: session_bus.address, first_delay_in_milliseconds: 20 });
    const mail = await program();
    const first = await listening(mail);

    mail.update("application://mail.desktop", { count: count(4), "count-visible": visible(true) });
    await vi.waitFor(() => expect(heard).toEqual([4]));
    mail.send_unreadable();
    await vi.waitFor(async () => expect(await listening(mail)).not.toBe(first), { timeout: 5000 });
    mail.update("application://mail.desktop", { count: count(5), "count-visible": visible(true) });

    await vi.waitFor(() => expect(heard).toEqual([4, 0, 5]));
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("launcher counts"), expect.objectContaining({ message: "no shell" }));
    counts.close();
    mail.leave();
  });

  it("takes every count off when the bus ends, and listens again once there is one", async () => {
    const { heard, close } = follow();
    const mail = await program();
    await listening(mail);
    mail.update("application://mail.desktop", { count: count(4), "count-visible": visible(true) });
    mail.update("application://chat.desktop", { count: count(2), "count-visible": visible(true) });
    await vi.waitFor(() => expect(values(heard)).toEqual([4, 2]));

    await session_bus.stop();
    await vi.waitFor(() => expect(values(heard)).toEqual([4, 2, 0, 0]), { timeout: 5000 });

    await session_bus.start();
    const later = await program();
    await listening(later);
    close();
    later.leave();
  });
});
