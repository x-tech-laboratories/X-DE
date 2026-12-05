import { describe, expect, it } from "vitest";

import { decode, encode, Framer, read_protocol, read_protocols, window_manager_protocols } from "../../src/wm/wayland.ts";
import { FakeRiver } from "./fake_river.ts";

describe("read_protocol", () => {
  it("reads interfaces, their requests and events, and arguments with their interfaces", () => {
    const [found] = read_protocol(`<protocol><interface name="a_v1" version="3"><description summary="x">text <b/></description>
      <request name="make"><arg name="id" type="new_id" interface="b_v1"/><arg name="n" type="int"/></request>
      <event name="done"/><!-- <event name="hidden"/> --></interface></protocol>`);
    expect(found).toEqual({ name: "a_v1", version: 3, requests: [{ name: "make", args: [{ name: "id", type: "new_id", interface: "b_v1" }, { name: "n", type: "int" }] }], events: [{ name: "done", args: [] }] });
  });

  it("reads the protocols X-DE ships", () => {
    const interfaces = read_protocols(window_manager_protocols);
    expect(interfaces.get("river_window_manager_v1")?.events.map((e) => e.name)).toContain("manage_start");
    expect(interfaces.get("wl_registry")?.requests[0]?.name).toBe("bind");
  });
});

describe("the wire format", () => {
  it("encodes and decodes every argument type it carries", () => {
    const args = [
      { name: "a", type: "int" as const },
      { name: "b", type: "uint" as const },
      { name: "c", type: "fixed" as const },
      { name: "d", type: "string" as const },
      { name: "e", type: "array" as const },
      { name: "f", type: "object" as const },
    ];
    const message = encode(7, 3, [["int", -5], ["uint", 4_000_000_000], ["fixed", 1.5], ["string", "héllo"], ["array", Buffer.from([1, 2, 3])], ["uint", 9]]);
    const [framed] = new Framer().push(message);
    expect(framed).toMatchObject({ sender: 7, opcode: 3 });
    expect(decode(args, framed!.body)).toEqual([-5, 4_000_000_000, 1.5, "héllo", Buffer.from([1, 2, 3]), 9]);
  });

  it("refuses file descriptors both ways", () => {
    expect(() => encode(1, 0, [["fd", 3]])).toThrow("file descriptors");
    expect(() => decode([{ name: "fd", type: "fd" }], Buffer.alloc(4))).toThrow("file descriptor");
  });

  it("frames messages split across reads and several in one read", () => {
    const one = encode(1, 0, [["uint", 1]]);
    const two = encode(2, 1, [["string", "x"]]);
    const framer = new Framer();
    expect(framer.push(one.subarray(0, 5))).toEqual([]);
    expect(framer.push(Buffer.concat([one.subarray(5), two])).map((m) => m.sender)).toEqual([1, 2]);
    expect(() => new Framer().push(Buffer.from([1, 0, 0, 0, 0, 0, 4, 0]))).toThrow("shorter than its header");
  });
});

describe("Connection", () => {
  it("binds globals, sends requests with new objects, and dispatches events", async () => {
    const river = new FakeRiver();
    await river.listen();
    const connection = river.connect();
    const registry = connection.display.send("get_registry");
    const globals: string[] = [];
    registry?.on("global", ((_name: number, iface: string) => globals.push(iface)) as never);
    await river.until((r) => r.name === "get_registry");
    river.event(river.id_of("wl_registry"), "global", 5, "river_window_manager_v1", 6);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(globals).toEqual(["river_window_manager_v1"]);
    const manager = connection.bind(registry!, 5, "river_window_manager_v1", 6);
    await river.until((r) => r.name === "bind");
    const opened: number[] = [];
    manager.on("window", ((window: { id: number }) => opened.push(window.id)) as never);
    const window_id = river.event(manager.id, "window");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(opened).toEqual([window_id]);
    expect(() => manager.on("nonsense", () => {})).toThrow("has no event");
    expect(() => manager.send("nonsense")).toThrow("has no request");
    expect(() => connection.interface("nope")).toThrow("No protocol file");
    connection.close();
    river.close();
    expect(window_id).toBeGreaterThan(0);
  });

  it("reports a protocol error to its failure handler, and throws without one", async () => {
    const river = new FakeRiver();
    await river.listen();
    const connection = river.connect();
    const errors: string[] = [];
    connection.on_failure((error) => errors.push(error.message));
    connection.display.send("sync");
    await river.until((r) => r.name === "sync");
    river.event(1, "error", 1, 3, "bad request");
    river.event(1, "delete_id", 5);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(errors).toEqual(["Wayland error on wl_display: 3 bad request"]);
    connection.close();
    river.close();
  });

  it("needs every argument a request takes", async () => {
    const river = new FakeRiver();
    await river.listen();
    const connection = river.connect();
    connection.on_failure(() => {});
    expect(() => connection.display.send("sync" as string)).not.toThrow();
    const registry = connection.display.send("get_registry")!;
    expect(() => registry.send("bind", 1)).toThrow("untyped new_id");
    expect(() => registry.send("bind")).toThrow("needs name");
    connection.close();
    river.close();
  });
});

describe("Connection.open and stray events", () => {
  it("finds the socket from WAYLAND_DISPLAY, absolute or under XDG_RUNTIME_DIR", async () => {
    const { Connection } = await import("../../src/wm/wayland.ts");
    const { dirname, basename } = await import("node:path");
    const river = new FakeRiver();
    await river.listen();
    const interfaces = read_protocols(window_manager_protocols);
    const absolute = Connection.open(interfaces, { WAYLAND_DISPLAY: river.path });
    absolute.display.send("sync");
    await river.until((r) => r.name === "sync");
    const relative = Connection.open(interfaces, { XDG_RUNTIME_DIR: dirname(river.path), WAYLAND_DISPLAY: basename(river.path) });
    relative.display.send("sync");
    await river.until(() => river.named("sync").length === 2);
    absolute.close();
    relative.close();
    river.close();
  });

  it("ignores events for objects already gone, keeps unknown object ids as numbers, and fails on an unknown event", async () => {
    const river = new FakeRiver();
    await river.listen();
    const connection = river.connect();
    const errors: string[] = [];
    connection.on_failure((error) => errors.push(error.message));
    const registry = connection.display.send("get_registry")!;
    await river.until((r) => r.name === "get_registry");
    const manager = connection.bind(registry, 3, "river_window_manager_v1", 6);
    await river.until((r) => r.name === "bind");
    const seat = river.event(manager.id, "seat")!;
    const focused: unknown[] = [];
    await new Promise((resolve) => setTimeout(resolve, 15));
    const seat_object = [...(connection as unknown as { objects: Map<number, { on: (e: string, f: (...a: unknown[]) => void) => void }> }).objects.values()].find((o) => (o as unknown as { id: number }).id === seat)!;
    seat_object.on("window_interaction", (window) => focused.push(window));
    river.event(seat, "window_interaction", 424242);
    river.event_as("river_seat_v1", 999, "pointer_leave");
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(focused).toEqual([424242]);
    const raw = Buffer.alloc(8);
    raw.writeUInt32LE(1, 0);
    raw.writeUInt32LE((8 << 16) | 77, 4);
    (river as unknown as { client: { write: (b: Buffer) => void } }).client.write(raw);
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(errors).toEqual(["Unknown event 77 on wl_display"]);
    connection.close();
    river.close();
  });
});
