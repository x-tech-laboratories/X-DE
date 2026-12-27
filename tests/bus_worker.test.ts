import { afterEach, describe, expect, it, vi } from "vitest";

import { node_socket_address, open_session_bus } from "../src/bus_worker.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("node_socket_address", () => {
  it("names a bus's path as a socket, and leaves other addresses", () => {
    expect(node_socket_address("unix:path=/run/user/1000/bus,guid=12;unix:guid=3,path=/tmp/bus")).toBe("unix:socket=/run/user/1000/bus,guid=12;unix:guid=3,socket=/tmp/bus");
    expect(node_socket_address("unix:abstract=/tmp/bus,guid=12")).toBe("unix:socket=\0/tmp/bus,guid=12");
    expect(node_socket_address("unixexec:path=/bin/bus")).toBe("unixexec:path=/bin/bus");
  });
});

describe("open_session_bus", () => {
  it("says so when the session names no bus", () => {
    vi.stubEnv("DBUS_SESSION_BUS_ADDRESS", undefined);

    expect(() => open_session_bus()).toThrow("there is no session bus");
  });
});
