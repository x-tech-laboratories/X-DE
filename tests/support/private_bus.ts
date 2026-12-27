// A session bus of a test's own, so nothing reaches the desktop the tests run on, and a program on it that can also
// send a message dbus-next cannot read.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { open_session_bus } from "../../src/bus_worker.ts";

export const dbus = createRequire(import.meta.url)("dbus-next") as typeof import("dbus-next");

type BusMessage = InstanceType<typeof dbus.Message>;

/** A bus that can be stopped and started again at the same place. */
export function private_bus() {
  const folder = mkdtempSync(join(tmpdir(), "x-de-bus-"));
  const address = `unix:path=${join(folder, "bus")}`;
  let stop_daemon = async () => {};
  return {
    address,
    async start() {
      const daemon = spawn("dbus-daemon", ["--session", "--nofork", "--print-address=1", `--address=${address}`], { stdio: ["ignore", "pipe", "inherit"] });
      const ended = once(daemon, "exit");
      stop_daemon = async () => {
        daemon.kill();
        await ended;
      };
      await once(daemon.stdout, "data");
    },
    stop: () => stop_daemon(),
    async remove() {
      await stop_daemon();
      rmSync(folder, { recursive: true, force: true });
    },
  };
}

/** A program connected to the bus. */
export async function bus_program(address: string) {
  const { bus } = open_session_bus(address);
  bus.on("error", () => undefined);
  await once(bus, "connect");
  const { name, _connection: connection } = bus as unknown as { name: string; _connection: { stream: { write(data: Buffer): boolean } } };
  return {
    name,
    bus,
    owner_of: async (wanted: string) => {
      const reply = await bus.call(new dbus.Message({ destination: "org.freedesktop.DBus", path: "/", interface: "org.freedesktop.DBus", member: "GetNameOwner", signature: "s", body: [wanted] }));
      return String(reply?.body[0]);
    },
    /** Sends the message with its value of type u typed as a file descriptor, with none attached. */
    send_unreadable(message: BusMessage) {
      const write = connection.stream.write.bind(connection.stream);
      connection.stream.write = (data) => {
        const at = data.indexOf(Buffer.from([1, "u".charCodeAt(0), 0]));
        data[at + 1] = "h".charCodeAt(0);
        return write(data);
      };
      bus.send(message);
      connection.stream.write = write;
    },
    leave: () => bus.disconnect(),
  };
}
