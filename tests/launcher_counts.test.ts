import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dock_name, follow_launcher_counts, launcher_interface, launcher_update, listen_for_counts, most_apps, pace_in_milliseconds, PacedCounts, SenderCounts, type LauncherCount } from "../src/launcher_counts.ts";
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

describe("PacedCounts", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function paced() {
    const heard: LauncherCount[] = [];
    const counts = new PacedCounts((told) => heard.push(told));
    const tell = (value: number, app_name = "mail", sender = ":1.1") => counts.told({ app_name, sender, count: value });
    return { heard, counts, tell };
  }

  it("passes a first count on at once, and then the latest one at each step of a burst", () => {
    const { heard, tell } = paced();

    tell(1);
    expect(values(heard)).toEqual([1]);

    for (let value = 2; value <= 25; value++) {
      vi.advanceTimersByTime(pace_in_milliseconds / 10);
      tell(value);
    }
    expect(values(heard)).toEqual([1, 10, 20]);

    vi.advanceTimersByTime(pace_in_milliseconds);
    expect(values(heard)).toEqual([1, 10, 20, 25]);

    vi.advanceTimersByTime(pace_in_milliseconds);
    expect(vi.getTimerCount()).toBe(0);
    tell(26);
    expect(values(heard)).toEqual([1, 10, 20, 25, 26]);
  });

  it("sends nothing when a burst ends at the count last sent", () => {
    const { heard, tell } = paced();

    tell(4);
    tell(5);
    tell(4);
    vi.advanceTimersByTime(pace_in_milliseconds * 3);

    expect(values(heard)).toEqual([4]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("paces each sender and app on its own", () => {
    const { heard, tell } = paced();

    tell(1);
    tell(2);
    tell(3, "chat");
    tell(4, "mail", ":1.2");

    expect(values(heard)).toEqual([1, 3, 4]);
  });

  it("ends at 0 at once when a sender leaves during a burst, with nothing after, and leaves the others alone", () => {
    const { heard, counts, tell } = paced();
    tell(1);
    tell(2);
    tell(7, "mail", ":1.2");
    tell(8, "mail", ":1.2");

    tell(0);
    counts.left(":1.1");

    expect(values(heard)).toEqual([1, 7, 0]);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(pace_in_milliseconds * 3);
    expect(values(heard)).toEqual([1, 7, 0, 8]);
  });

  it("takes no count off that was never sent when its sender leaves", () => {
    const { heard, counts, tell } = paced();
    tell(4);
    tell(0);
    vi.advanceTimersByTime(pace_in_milliseconds);
    tell(5);

    tell(0);
    counts.left(":1.1");
    vi.advanceTimersByTime(pace_in_milliseconds * 3);

    expect(values(heard)).toEqual([4, 0]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Listening

describe("listen_for_counts", () => {
  it("ends a burst at 0 when the program leaves the bus, with nothing after", async () => {
    const heard: LauncherCount[] = [];
    await listen_for_counts((told) => heard.push(told), session_bus.address);
    const mail = await program();

    for (let value = 1; value <= 50; value++) mail.update("application://mail.desktop", { count: count(value), "count-visible": visible(true) });
    await vi.waitFor(() => expect(values(heard)).toContain(50));
    for (let value = 51; value <= 100; value++) mail.update("application://mail.desktop", { count: count(value), "count-visible": visible(true) });
    await mail.owner_of(dock_name);
    mail.leave();

    await vi.waitFor(() => expect(values(heard).at(-1)).toBe(0));
    await new Promise((resolve) => setTimeout(resolve, pace_in_milliseconds * 3));
    expect(values(heard).at(-1)).toBe(0);
    expect(values(heard).filter((value) => value === 0)).toHaveLength(1);
    expect(heard.length).toBeLessThan(10);
  });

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
  it("hears a burst from the worker at the pace, and its last count in the end", async () => {
    const { heard, close } = follow();
    const mail = await program();
    await listening(mail);

    const started = performance.now();
    for (let value = 1; value <= 100; value++) {
      mail.update("application://mail.desktop", { count: count(value), "count-visible": visible(true) });
      await new Promise((resolve) => setTimeout(resolve, 3));
    }
    await vi.waitFor(() => expect(values(heard).at(-1)).toBe(100));
    const steps = (performance.now() - started) / pace_in_milliseconds;

    expect(heard[0]).toEqual({ app_name: "mail", sender: mail.name, count: 1 });
    expect(heard.length).toBeGreaterThan(2);
    expect(heard.length).toBeLessThanOrEqual(steps + 2);

    close();
    mail.leave();
  });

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
