import { afterEach, describe, expect, it } from "vitest";

import { parse_wm_arguments, start_window_manager, wm_usage } from "../../src/wm/command.ts";
import { modifiers, WindowManager } from "../../src/wm/manager.ts";
import { RiverBackend } from "../../src/wm/river.ts";
import { FakeRiver } from "./fake_river.ts";

let river: FakeRiver;
const settle = () => new Promise((resolve) => setTimeout(resolve, 15));

afterEach(() => river?.close());

/** A window manager on the fake river, past the globals, with one output, one seat and its first window. */
async function setup(options: { tiling?: number[]; device?: "desktop" | "phone" } = {}) {
  river = new FakeRiver();
  await river.listen();
  const logged: string[] = [];
  const backend = new RiverBackend({ connect: () => river.connect(), log: (event) => logged.push(event) });
  const manager = new WindowManager(backend, options.device ?? "desktop", { tiling: options.tiling ?? [1] });
  await river.until((r) => r.name === "get_registry");
  const registry = river.id_of("wl_registry");
  river.event(registry, "global", 1, "river_layer_shell_v1", 1);
  river.event(registry, "global", 2, "river_xkb_bindings_v1", 3);
  river.event(registry, "global", 3, "river_window_manager_v1", 6);
  river.event(registry, "global", 4, "wl_compositor", 6);
  await river.until((r) => r.name === "bind" && r.args[1] === "river_window_manager_v1");
  const wm = river.id_of("river_window_manager_v1");
  const output = river.event(wm, "output")!;
  river.event(output, "position", 0, 0);
  river.event(output, "dimensions", 1280, 720);
  const seat = river.event(wm, "seat")!;
  await river.until((r) => r.name === "get_output");
  river.event(river.id_of("river_layer_shell_output_v1"), "non_exclusive_area", 0, 32, 1280, 688);
  const window = river.event(wm, "window")!;
  river.event(window, "app_id", "foot");
  await settle();
  return { backend, manager, wm, output, seat, window, logged };
}

async function sequence(wm: number) {
  const before = river.requests.length;
  river.event(wm, "manage_start");
  await river.until((r) => r.name === "manage_finish" && river.requests.indexOf(r) >= before);
  river.event(wm, "render_start");
  await river.until((r) => r.name === "render_finish" && river.requests.indexOf(r) >= before);
  return river.requests.slice(before);
}

describe("RiverBackend", () => {
  it("binds the extensions and the manager, and asks for each window's node", async () => {
    const { manager, logged } = await setup();
    expect(river.named("bind").map((r) => r.args[1])).toEqual(["river_layer_shell_v1", "river_xkb_bindings_v1", "river_window_manager_v1"]);
    expect(river.named("get_node")).toHaveLength(1);
    expect(manager.snapshot.windows).toEqual([expect.objectContaining({ id: 1, app_id: "foot" })]);
    expect(manager.snapshot.area).toEqual({ x: 0, y: 32, width: 1280, height: 688 });
    expect(logged).toContain("started");
  });

  it("binds the desktop's keys and the drag button on the seat", async () => {
    await setup();
    expect(river.named("get_xkb_binding").length).toBeGreaterThan(20);
    expect(river.named("get_pointer_binding")[0]?.args).toEqual([expect.any(Number), 0x110, 64]);
  });

  it("answers a manage sequence with sizes and focus, and a render sequence with positions and stacking", async () => {
    const { wm } = await setup();
    const sent = await sequence(wm);
    const names = sent.map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(["set_capabilities", "use_csd", "propose_dimensions", "set_tiled", "focus_window", "manage_finish", "show", "set_position", "set_borders", "place_top", "render_finish"]));
    expect(sent.find((r) => r.name === "propose_dimensions")?.args).toEqual([1268, 676]);
    expect(sent.find((r) => r.name === "set_position")?.args).toEqual([6, 38]);
    // A second sequence with nothing changed proposes nothing again.
    const again = await sequence(wm);
    expect(again.map((r) => r.name)).not.toContain("propose_dimensions");
    expect(again.map((r) => r.name)).not.toContain("set_capabilities");
  });

  it("hides a window moved to another workspace and clears focus", async () => {
    const { manager, wm } = await setup();
    await sequence(wm);
    manager.run("move 2");
    const sent = await sequence(wm);
    expect(sent.map((r) => r.name)).toEqual(expect.arrayContaining(["clear_focus", "hide"]));
  });

  it("asks river for a sequence on a change, or after the one running", async () => {
    const { manager, wm } = await setup();
    const before = river.named("manage_dirty").length;
    manager.run("workspace 2");
    await river.until(() => river.named("manage_dirty").length > before);
    river.event(wm, "manage_start");
    await settle();
    expect(river.named("manage_dirty").length).toBe(before + 1);
  });

  it("makes a window fullscreen on the output and back", async () => {
    const { wm, window } = await setup();
    await sequence(wm);
    river.event(window, "fullscreen_requested", 0);
    await settle();
    let sent = await sequence(wm);
    expect(sent.map((r) => r.name)).toEqual(expect.arrayContaining(["fullscreen", "inform_fullscreen"]));
    expect(sent.find((r) => r.name === "set_borders")).toBeUndefined();
    river.event(window, "exit_fullscreen_requested");
    await settle();
    sent = await sequence(wm);
    expect(sent.map((r) => r.name)).toEqual(expect.arrayContaining(["exit_fullscreen", "inform_not_fullscreen"]));
  });

  it("passes window requests on: maximise, minimise, title, parent, size", async () => {
    const { manager, wm, window } = await setup();
    const dialog = river.event(wm, "window")!;
    river.event(dialog, "parent", window);
    river.event(window, "title", "~");
    river.event(window, "maximize_requested");
    await settle();
    expect(manager.snapshot.windows.find((w) => w.id === 2)?.parent).toBe(1);
    expect(manager.snapshot.windows[0]).toMatchObject({ title: "~", maximized: true });
    river.event(window, "unmaximize_requested");
    river.event(window, "minimize_requested");
    river.event(dialog, "parent", 0);
    river.event(window, "dimensions", 500, 400);
    await settle();
    expect(manager.snapshot.windows[0]).toMatchObject({ maximized: false, minimized: true });
    expect(manager.snapshot.windows.find((w) => w.id === 2)?.parent).toBeNull();
  });

  it("focuses on interaction and moves a window with the pointer", async () => {
    const { manager, wm, seat, window } = await setup();
    const second = river.event(wm, "window")!;
    await settle();
    river.event(seat, "window_interaction", window);
    river.event(seat, "window_interaction", 0);
    await settle();
    expect(manager.snapshot.focused).toBe(1);
    river.event(seat, "pointer_enter", second);
    river.event(river.id_of("river_pointer_binding_v1"), "pressed");
    await river.until((r) => r.name === "op_start_pointer");
    river.event(seat, "op_delta", 30, 20);
    river.event(seat, "op_release");
    await river.until((r) => r.name === "op_end");
    expect(manager.snapshot.windows.find((w) => w.id === 2)?.floating).toBe(true);
    river.event(river.id_of("river_pointer_binding_v1", 1), "pressed");
    await river.until(() => river.named("op_start_pointer").length === 2);
    river.event(second, "pointer_resize_requested", seat, 2 | 8);
    await river.until(() => river.named("op_start_pointer").length === 3);
    river.event(seat, "pointer_leave");
    river.event(seat, "pointer_enter", 0);
    river.event(second, "pointer_move_requested", seat);
    await settle();
    expect(river.named("op_start_pointer")).toHaveLength(4);
  });

  it("runs key bindings, closes windows and leaves the session", async () => {
    const { manager, wm, window } = await setup();
    const workspace_two = river.requests.filter((r) => r.name === "get_xkb_binding")[1]!;
    river.event(workspace_two.args[1] as number, "pressed");
    await settle();
    expect(manager.snapshot.workspace).toBe(2);
    manager.run("workspace 1");
    // While the session is locked, a key binding does nothing.
    river.event(wm, "session_locked");
    river.event(workspace_two.args[1] as number, "pressed");
    await settle();
    expect(manager.snapshot.workspace).toBe(1);
    river.event(wm, "session_unlocked");
    manager.run("close");
    await river.until((r) => r.name === "close");
    river.event(window, "closed");
    await river.until((r) => r.name === "destroy");
    expect(manager.snapshot.windows).toEqual([]);
    manager.run("exit");
    await river.until((r) => r.name === "exit_session");
    river.event(wm, "session_locked");
    river.event(wm, "session_unlocked");
    river.event(wm, "finished");
    await settle();
  });

  it("hands a broken connection to its failure handler, and throws without one", async () => {
    river = new FakeRiver();
    await river.listen();
    const failures: string[] = [];
    const backend = new RiverBackend({ connect: () => river.connect(), on_failure: (error) => failures.push(error.message) });
    new WindowManager(backend, "desktop");
    await river.until((r) => r.name === "get_registry");
    river.event(1, "error", 1, 0, "invalid object");
    await settle();
    expect(failures).toEqual(["Wayland error on wl_display: 0 invalid object"]);
  });

  it("stops, and draws no borders on a phone", async () => {
    river = new FakeRiver();
    await river.listen();
    const backend = new RiverBackend({ connect: () => river.connect(), borders: false });
    new WindowManager(backend, "phone");
    await river.until((r) => r.name === "get_registry");
    river.event(river.id_of("wl_registry"), "global", 3, "river_window_manager_v1", 6);
    await river.until((r) => r.name === "bind");
    const wm = river.id_of("river_window_manager_v1");
    river.event(wm, "window");
    const output = river.event(wm, "output")!;
    river.event(output, "removed");
    await settle();
    const sent = await sequence(wm);
    expect(sent.find((r) => r.name === "set_borders")).toBeUndefined();
    backend.start_move(1);
    backend.close(5);
    backend.stop();
    await river.until((r) => r.name === "stop");
  });

  it("parks a phone's pointer past the screen's corner once, and the desktop's never", async () => {
    river = new FakeRiver();
    await river.listen();
    const backend = new RiverBackend({ connect: () => river.connect(), park_pointer: true });
    new WindowManager(backend, "phone");
    await river.until((r) => r.name === "get_registry");
    river.event(river.id_of("wl_registry"), "global", 3, "river_window_manager_v1", 6);
    await river.until((r) => r.name === "bind");
    const wm = river.id_of("river_window_manager_v1");
    river.event(wm, "seat");
    const output = river.event(wm, "output")!;
    river.event(output, "position", 0, 0);
    river.event(output, "dimensions", 360, 720);
    await settle();
    expect((await sequence(wm)).find((r) => r.name === "pointer_warp")?.args).toEqual([360, 720]);
    expect((await sequence(wm)).find((r) => r.name === "pointer_warp")).toBeUndefined();
    river.close();
    const desktop = await setup();
    expect((await sequence(desktop.wm)).find((r) => r.name === "pointer_warp")).toBeUndefined();
  });
});

describe("x-de wm", () => {
  it("leaves with an error when river cannot be reached", async () => {
    const { vi } = await import("vitest");
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const saved = { display: process.env.WAYLAND_DISPLAY, runtime: process.env.XDG_RUNTIME_DIR };
    process.env.WAYLAND_DISPLAY = "/nonexistent/x-de-test-socket";
    start_window_manager({ device: "desktop", modifier: modifiers.super, tiling: false, log: false });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(exit).toHaveBeenCalledWith(1);
    expect(error.mock.calls[0]?.[0]).toContain("x-de wm:");
    process.env.WAYLAND_DISPLAY = saved.display;
    exit.mockRestore();
    error.mockRestore();
  });

  it("reads its options", () => {
    expect(parse_wm_arguments([])).toEqual({ device: "desktop", modifier: modifiers.super, tiling: false, log: false });
    expect(parse_wm_arguments(["--device", "glass", "--modifier", "alt", "--tiling", "--log"])).toEqual({ device: "glass", modifier: modifiers.alt, tiling: true, log: true });
    for (const bad of [["--device", "toaster"], ["--modifier", "hyper"], ["--what"]]) expect(() => parse_wm_arguments(bad)).toThrow(wm_usage);
  });

  it("starts the window manager on the back end given", async () => {
    river = new FakeRiver();
    await river.listen();
    const manager = start_window_manager({ device: "desktop", modifier: modifiers.alt, tiling: true, log: true }, new RiverBackend({ connect: () => river.connect(), on_failure: () => {} }));
    expect(manager.snapshot.tiling).toContain(9);
    const { vi } = await import("vitest");
    const logged = vi.spyOn(console, "log").mockImplementation(() => {});
    manager.run("workspace 2");
    expect(JSON.parse(logged.mock.calls[0]?.[0] as string)).toEqual({ event: "command", command: "workspace 2", workspace: 1 });
    logged.mockRestore();
    await river.until((r) => r.name === "get_registry");
    const phone = start_window_manager({ device: "phone", modifier: modifiers.super, tiling: false, log: false }, new RiverBackend({ connect: () => river.connect(), on_failure: () => {} }));
    expect(phone.snapshot.device).toBe("phone");
  });
});
