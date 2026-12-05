import { describe, expect, it, vi } from "vitest";

import { default_bindings, modifiers, WindowManager, type BackendEvents, type Binding, type WindowBackend } from "../../src/wm/manager.ts";
import { place, type Plan } from "../../src/wm/policy.ts";

class FakeBackend implements WindowBackend {
  events!: BackendEvents;
  plan!: () => Plan;
  bindings: Binding[] = [];
  updates = 0;
  closed: number[] = [];
  moves: number[] = [];
  exited = false;
  stopped = false;
  start(events: BackendEvents, plan: () => Plan, bindings: Binding[]) {
    this.events = events;
    this.plan = plan;
    this.bindings = bindings;
  }
  update() {
    this.updates++;
  }
  close(id: number) {
    this.closed.push(id);
  }
  start_move(id: number) {
    this.moves.push(id);
  }
  exit() {
    this.exited = true;
  }
  stop() {
    this.stopped = true;
  }
}

function setup(device: "desktop" | "phone" | "glass" = "desktop", tiling: number[] = [1]) {
  const backend = new FakeBackend();
  const manager = new WindowManager(backend, device, { tiling });
  backend.events.output({ x: 0, y: 0, width: 1280, height: 720 });
  backend.events.area({ x: 0, y: 32, width: 1280, height: 688 });
  return { backend, manager, events: backend.events };
}

describe("WindowManager reservations", () => {
  it("keeps a strip the shell reserves clear of windows, on top of river's own area, and gives it back", () => {
    const { manager, events } = setup();
    manager.run("reserve right 280");
    expect(manager.snapshot.area).toEqual({ x: 0, y: 32, width: 1000, height: 688 });
    // River's area changing keeps the reservation.
    events.area({ x: 0, y: 32, width: 1280, height: 620 });
    expect(manager.snapshot.area).toEqual({ x: 0, y: 32, width: 1000, height: 620 });
    manager.run("reserve left 48");
    manager.run("reserve top 10");
    manager.run("reserve bottom 10");
    expect(manager.snapshot.area).toEqual({ x: 48, y: 42, width: 952, height: 600 });
    manager.run("reserve right 0");
    manager.run("reserve left nonsense");
    manager.run("reserve top 0");
    manager.run("reserve bottom 0");
    expect(manager.snapshot.area).toEqual({ x: 0, y: 32, width: 1280, height: 620 });
    expect(() => manager.run("reserve middle 5")).toThrow("Unknown edge: middle");
    // Before river says its area, the output's is used.
    const fresh = new WindowManager(new FakeBackend(), "desktop", { tiling: [1] });
    fresh.run("reserve right 100");
    expect(fresh.snapshot.area.width).toBeGreaterThan(0);
  });
});

describe("WindowManager", () => {
  it("binds the desktop's keys and none on a phone", () => {
    expect(setup().backend.bindings).toEqual(default_bindings());
    expect(setup("phone").backend.bindings).toEqual([]);
    expect(default_bindings(modifiers.alt).find((b) => b.command === "workspace 1")?.modifiers).toBe(modifiers.alt);
  });

  it("opens windows on the workspace showing, focused and raised, and asks for an update", () => {
    const { backend, manager, events } = setup();
    events.opened(1);
    events.app_id(1, "foot");
    events.title(1, "~");
    events.opened(2);
    expect(manager.snapshot.windows.map((w) => [w.id, w.workspace, w.app_id])).toEqual([[1, 1, "foot"], [2, 1, ""]]);
    expect(manager.snapshot.focused).toBe(2);
    expect(manager.snapshot.stack).toEqual([1, 2]);
    expect(backend.updates).toBeGreaterThan(0);
    expect(place(manager.snapshot).windows.every((p) => p.tiled)).toBe(true);
  });

  it("switches workspaces and moves windows between them", () => {
    const { manager, events } = setup();
    events.opened(1);
    events.opened(2);
    manager.run("move 2");
    expect(manager.snapshot.windows.find((w) => w.id === 2)?.workspace).toBe(2);
    expect(manager.snapshot.focused).toBe(1);
    manager.run("workspace 2");
    expect(manager.snapshot).toMatchObject({ workspace: 2, focused: 2 });
    manager.run("workspace 3");
    expect(manager.snapshot).toMatchObject({ workspace: 3, focused: null });
    manager.run("workspace 0");
    manager.run("move -1");
    expect(manager.snapshot.workspace).toBe(3);
  });

  it("floats the focused window and toggles a workspace between tiling and floating", () => {
    const { manager, events } = setup();
    events.opened(1);
    manager.run("float");
    expect(manager.snapshot.windows[0]).toMatchObject({ floating: true });
    expect(manager.snapshot.windows[0]?.float_rect).not.toBeNull();
    manager.run("float");
    expect(manager.snapshot.windows[0]?.floating).toBe(false);
    manager.run("tiling");
    expect(manager.snapshot.tiling).toEqual([]);
    manager.run("tiling");
    expect(manager.snapshot.tiling).toEqual([1]);
  });

  it("steps focus through the workspace, raising each", () => {
    const { manager, events } = setup();
    events.opened(1);
    events.opened(2);
    events.opened(3);
    manager.run("focus next");
    expect(manager.snapshot.focused).toBe(1);
    expect(manager.snapshot.stack.at(-1)).toBe(1);
    manager.run("focus previous");
    expect(manager.snapshot.focused).toBe(3);
    manager.run("workspace 4");
    manager.run("focus next");
    expect(manager.snapshot.focused).toBeNull();
  });

  it("closes, maximises, exits and passes shell commands on", () => {
    const { backend, manager, events } = setup();
    const shell = vi.fn();
    const stop = manager.on_shell_command(shell);
    manager.run("close");
    events.opened(1);
    manager.run("close");
    manager.close(1);
    expect(backend.closed).toEqual([1, 1]);
    manager.run("maximize");
    expect(manager.snapshot.windows[0]?.maximized).toBe(true);
    manager.run("shell launcher");
    expect(shell).toHaveBeenCalledWith("launcher");
    stop();
    manager.run("shell overview");
    expect(shell).toHaveBeenCalledOnce();
    manager.run("exit");
    expect(backend.exited).toBe(true);
    expect(() => manager.run("dance")).toThrow("Unknown window manager command");
  });

  it("does nothing to the focused window when there is none", () => {
    const { manager } = setup();
    for (const command of ["move 2", "float", "maximize"]) manager.run(command);
    expect(manager.snapshot.windows).toEqual([]);
  });

  it("follows a window closing: focus falls to the window below, dialogs lose their parent", () => {
    const { manager, events } = setup();
    events.opened(1);
    events.opened(2);
    events.parent(2, 1);
    events.closed(1);
    expect(manager.snapshot.windows).toEqual([expect.objectContaining({ id: 2, parent: null })]);
    expect(manager.snapshot.focused).toBe(2);
    events.closed(2);
    expect(manager.snapshot.focused).toBeNull();
  });

  it("puts a dialog on its parent's workspace", () => {
    const { manager, events } = setup();
    events.opened(1);
    manager.run("move 3");
    events.opened(2);
    events.parent(2, 1);
    expect(manager.snapshot.windows.find((w) => w.id === 2)?.workspace).toBe(3);
    events.parent(2, null);
    expect(manager.snapshot.windows.find((w) => w.id === 2)?.parent).toBeNull();
  });

  it("focuses on interaction, unminimising and following the window to its workspace", () => {
    const { manager, events } = setup();
    events.opened(1);
    events.minimize(1);
    expect(manager.snapshot.windows[0]?.minimized).toBe(true);
    expect(manager.snapshot.focused).toBeNull();
    events.interaction(1);
    expect(manager.snapshot).toMatchObject({ focused: 1 });
    expect(manager.snapshot.windows[0]?.minimized).toBe(false);
    events.interaction(99);
    expect(manager.snapshot.focused).toBe(1);
  });

  it("takes fullscreen and maximise requests from windows", () => {
    const { manager, events } = setup();
    events.opened(1);
    events.fullscreen(1, true);
    expect(manager.snapshot.windows[0]?.fullscreen).toBe(true);
    events.fullscreen(1, false);
    events.maximize(1, true);
    expect(manager.snapshot.windows[0]).toMatchObject({ fullscreen: false, maximized: true });
  });

  it("moves a window with the pointer, floating a tiled one where it was", () => {
    const { backend, manager, events } = setup();
    events.opened(1);
    const before = place(manager.snapshot).windows[0]!.rect;
    events.move_requested(1);
    expect(backend.moves).toEqual([1]);
    expect(manager.snapshot.windows[0]).toMatchObject({ floating: true, float_rect: before });
    events.move_delta(40, -10);
    expect(manager.snapshot.windows[0]?.float_rect).toMatchObject({ x: before.x + 40, y: before.y - 10 });
    events.move_end();
    events.move_delta(500, 500);
    expect(manager.snapshot.windows[0]?.float_rect?.x).toBe(before.x + 40);
    events.move_requested(99);
    expect(backend.moves).toEqual([1]);
  });

  it("does not move windows on a phone", () => {
    const { backend, events } = setup("phone");
    events.opened(1);
    events.move_requested(1);
    expect(backend.moves).toEqual([]);
  });

  it("keeps the size a floating window took", () => {
    const { manager, events } = setup("desktop", []);
    events.opened(1);
    manager.toggle_floating(1);
    manager.toggle_floating(1);
    events.dimensions(1, 333, 222);
    expect(manager.snapshot.windows[0]?.float_rect).toMatchObject({ width: 333, height: 222 });
    events.dimensions(1, 333, 222);
    events.dimensions(99, 1, 1);
    manager.toggle_floating(99);
  });

  it("tells listeners of changes until they stop, and changes device", () => {
    const { manager, events } = setup();
    const heard = vi.fn();
    const stop = manager.subscribe(heard);
    events.opened(1);
    manager.set_device("glass");
    expect(manager.snapshot).toMatchObject({ device: "glass", gap: 0 });
    manager.set_device("desktop");
    expect(manager.snapshot.gap).toBe(6);
    stop();
    events.opened(2);
    expect(heard).toHaveBeenCalledTimes(3);
  });

  it("runs bound shortcuts as commands", () => {
    const { manager, events } = setup();
    events.shortcut("workspace 5");
    expect(manager.snapshot.workspace).toBe(5);
  });
});

describe("more of the window manager", () => {
  it("resizes from each edge, never below its smallest size", async () => {
    const { resized } = await import("../../src/wm/manager.ts");
    const start = { x: 100, y: 100, width: 400, height: 300 };
    expect(resized(start, 2 | 8, 50, 20)).toEqual({ x: 100, y: 100, width: 450, height: 320 });
    expect(resized(start, 1 | 4, 50, 20)).toEqual({ x: 150, y: 120, width: 350, height: 280 });
    expect(resized(start, 4, 1000, 0)).toEqual({ x: 380, y: 100, width: 120, height: 300 });
    expect(resized(start, 1, 0, 1000).height).toBe(80);
  });

  it("resizes a window with the pointer", () => {
    const { backend, manager, events } = setup();
    events.opened(1);
    const before = place(manager.snapshot).windows[0]!.rect;
    events.resize_requested(1, 2 | 8);
    expect(backend.moves).toEqual([1]);
    events.move_delta(30, 40);
    expect(manager.snapshot.windows[0]?.float_rect).toEqual({ ...before, width: before.width + 30, height: before.height + 40 });
  });

  it("grows and shrinks the master area within bounds", () => {
    const { manager } = setup();
    manager.run("master grow");
    expect(manager.snapshot.master_share).toBeCloseTo(0.6);
    for (let i = 0; i < 20; i++) manager.run("master shrink");
    expect(manager.snapshot.master_share).toBe(0.2);
    for (let i = 0; i < 20; i++) manager.run("master grow");
    expect(manager.snapshot.master_share).toBe(0.8);
  });

  it("acts on windows by id, as the shell does", () => {
    const { backend, manager, events } = setup();
    events.opened(1);
    events.opened(2);
    manager.run("focus 1");
    expect(manager.snapshot.focused).toBe(1);
    manager.run("send 2 3");
    expect(manager.snapshot.windows.find((w) => w.id === 2)?.workspace).toBe(3);
    manager.run("minimize 1");
    expect(manager.snapshot.windows[0]?.minimized).toBe(true);
    manager.run("minimize 99");
    manager.run("close 2");
    manager.run("close 99");
    expect(backend.closed).toEqual([2]);
  });

  it("shows an app's window, or asks the shell to start it", () => {
    const { manager, events } = setup();
    const shell = vi.fn();
    manager.on_shell_command(shell);
    events.opened(1);
    events.app_id(1, "x-tasks");
    events.opened(2);
    manager.run("show x-tasks");
    expect(manager.snapshot.focused).toBe(1);
    manager.run("show x-fitness");
    expect(shell).toHaveBeenCalledWith("launch x-fitness");
  });

  it("logs each command with the workspace it ran on", () => {
    const backend = new FakeBackend();
    const log = vi.fn();
    const manager = new WindowManager(backend, "desktop", { log });
    manager.run("workspace 2");
    expect(log).toHaveBeenCalledWith("command", { command: "workspace 2", workspace: 1 });
  });
});
