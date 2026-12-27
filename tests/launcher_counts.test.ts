import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dock_name, follow_launcher_counts, launcher_interface, launcher_update, listen_for_counts, most_apps, node_socket_address, SenderCounts, type LauncherCount } from "../src/launcher_counts.ts";

const dbus = createRequire(import.meta.url)("dbus-next") as typeof import("dbus-next");

// ---------------------------------------------------------------------------------------------------------------------
// A session bus of the test's own, so nothing reaches the desktop the tests run on

let folder: string;
let daemon: ChildProcess;
let address: string;

async function start_bus() {
  daemon = spawn("dbus-daemon", ["--session", "--nofork", "--print-address=1", `--address=unix:path=${join(folder, "bus")}`], { stdio: ["ignore", "pipe", "inherit"] });
  address = await new Promise<string>((resolve) => daemon.stdout?.once("data", (data: Buffer) => resolve(data.toString().trim())));
}

async function stop_bus() {
  const ended = once(daemon, "exit");
  daemon.kill();
  await ended;
}

const count = (value: number) => new dbus.Variant("x", BigInt(value));
const visible = (value: boolean) => new dbus.Variant("b", value);

/** A program on the bus that puts counts on its icon. */
async function program() {
  const bus = dbus.sessionBus({ busAddress: node_socket_address(address) });
  bus.on("error", () => undefined);
  await new Promise<void>((resolve) => bus.once("connect", () => resolve()));
  const { name, _connection: connection } = bus as unknown as { name: string; _connection: { stream: { write(data: Buffer): boolean } } };
  const update = (app: string, properties: Record<string, unknown>) => bus.send(dbus.Message.newSignal("/com/canonical/unity/launcherentry", launcher_interface, "Update", "sa{sv}", [app, properties]));
  return {
    name,
    update,
    call_update: (destination: string) => bus.call(new dbus.Message({ destination, path: "/", interface: launcher_interface, member: "Update", signature: "sa{sv}", body: ["application://mail.desktop", { count: count(9), "count-visible": visible(true) }] })),
    owner_of: async (wanted: string) => {
      const reply = await bus.call(new dbus.Message({ destination: "org.freedesktop.DBus", path: "/", interface: "org.freedesktop.DBus", member: "GetNameOwner", signature: "s", body: [wanted] }));
      return String(reply?.body[0]);
    },
    /** Sends a count typed as a file descriptor with none attached, by changing the type in the bytes sent. */
    send_unreadable: () => {
      const write = connection.stream.write.bind(connection.stream);
      connection.stream.write = (data) => {
        const at = data.indexOf(Buffer.from([1, "u".charCodeAt(0), 0]));
        data[at + 1] = "h".charCodeAt(0);
        return write(data);
      };
      update("application://mail.desktop", { count: new dbus.Variant("u", 0) });
      connection.stream.write = write;
    },
    leave: () => bus.disconnect(),
  };
}

/** What the system process hears from the worker, by the count alone. */
function follow() {
  const heard: LauncherCount[] = [];
  const counts = follow_launcher_counts((told) => heard.push(told), { bus_address: address, first_delay_in_milliseconds: 20 });
  return { heard, close: () => counts.close() };
}

const listening = async (asker: Awaited<ReturnType<typeof program>>) => vi.waitFor(() => asker.owner_of(dock_name), { timeout: 5000 });
const values = (heard: LauncherCount[]) => heard.map((told) => told.count);

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "x-de-bus-"));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await start_bus();
});

afterEach(async () => {
  if (daemon.exitCode === null && daemon.signalCode === null) await stop_bus();
  rmSync(folder, { recursive: true, force: true });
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

describe("node_socket_address", () => {
  it("names a bus's path as a socket, and leaves other addresses", () => {
    expect(node_socket_address("unix:path=/run/user/1000/bus,guid=12;unix:guid=3,path=/tmp/bus")).toBe("unix:socket=/run/user/1000/bus,guid=12;unix:guid=3,socket=/tmp/bus");
    expect(node_socket_address("unix:abstract=/tmp/bus,guid=12")).toBe("unix:socket=\0/tmp/bus,guid=12");
    expect(node_socket_address("unixexec:path=/bin/bus")).toBe("unixexec:path=/bin/bus");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Listening

describe("listen_for_counts", () => {
  it("hears signals alone, and takes a program's count off when it leaves the bus", async () => {
    const heard: LauncherCount[] = [];
    await listen_for_counts((told) => heard.push(told), address);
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

  it("takes every count off when the bus ends, and listens again once there is one", async () => {
    const { heard, close } = follow();
    const mail = await program();
    await listening(mail);
    mail.update("application://mail.desktop", { count: count(4), "count-visible": visible(true) });
    mail.update("application://chat.desktop", { count: count(2), "count-visible": visible(true) });
    await vi.waitFor(() => expect(values(heard)).toEqual([4, 2]));

    await stop_bus();
    await vi.waitFor(() => expect(values(heard)).toEqual([4, 2, 0, 0]), { timeout: 5000 });

    await start_bus();
    const later = await program();
    await listening(later);
    close();
    later.leave();
  });
});
