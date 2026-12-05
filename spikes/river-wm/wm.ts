// A first X-DE window manager for river, to try river-window-management-v1 from TypeScript: workspaces, a master-and-stack
// tiling layout, floating windows moved with the pointer, focus, and key bindings. Run by river: `river -c "node wm.ts"`.
//
// Keys use WM_MOD as the modifier (mod4, Super, by default; run nested inside another desktop with WM_MOD=mod1 for Alt):
//   mod+1..4 workspace · mod+shift+1..4 move the window there · mod+f float or tile · mod+j/k focus next/previous
//   mod+Return a terminal · mod+q close · mod+shift+e leave · mod+left drag moves a floating window
// The same commands come as lines on $XDG_RUNTIME_DIR/x-de-wm.sock (`workspace 2`, `float`, `focus next`, `spawn foot`,
// `close`, `move 3`, `state`), so a test can drive it; every change is logged as a JSON line on standard output.

import { spawn } from "node:child_process";
import { existsSync, unlinkSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

import { Connection, type WlObject } from "./wayland.ts";

const protocols = (process.env.WM_PROTOCOLS ?? "").split(":").filter(Boolean);
const wayland_xml = process.env.WAYLAND_XML ?? "";
const connection = new Connection([wayland_xml, ...protocols]);
const log = (event: string, data: object = {}) => console.log(JSON.stringify({ event, ...data }));

interface Window {
  object: WlObject;
  node: WlObject;
  id: number;
  app_id: string;
  title: string;
  workspace: number;
  floating: boolean;
  /** Where the window goes and the size proposed to it. */
  x: number;
  y: number;
  width: number;
  height: number;
  placed: boolean;
}

interface Output {
  object: WlObject;
  x: number;
  y: number;
  width: number;
  height: number;
  area: { x: number; y: number; width: number; height: number } | null;
}

const windows: Window[] = [];
const outputs: Output[] = [];
let seat: WlObject | null = null;
let focused: Window | null = null;
let workspace = 1;
let manager: WlObject | null = null;
let layer_shell: WlObject | null = null;
let xkb: WlObject | null = null;
let moving: Window | null = null;
const mod_names: Record<string, number> = { shift: 1, ctrl: 4, mod1: 8, mod4: 64 };
const mod = mod_names[process.env.WM_MOD ?? "mod4"] ?? 64;
const gap = 6;

// ---------------------------------------------------------------------------------------------------------------------
// Policy: where windows go. Plain functions over plain data, as X-DE's real window manager would keep them.

function area(): { x: number; y: number; width: number; height: number } {
  const output = outputs[0];
  if (!output) return { x: 0, y: 0, width: 1280, height: 720 };
  return output.area ?? { x: output.x, y: output.y, width: output.width, height: output.height };
}

/** Master and stack: the first tiled window takes the left part, the rest share the right column. */
function tile(): void {
  const space = area();
  const tiled = windows.filter((window) => window.workspace === workspace && !window.floating);
  const [master, ...stack] = tiled;
  if (!master) return;
  const inner = { x: space.x + gap, y: space.y + gap, width: space.width - gap * 2, height: space.height - gap * 2 };
  const master_width = stack.length === 0 ? inner.width : Math.round(inner.width * 0.55);
  Object.assign(master, { x: inner.x, y: inner.y, width: master_width, height: inner.height });
  const column_x = inner.x + master_width + gap;
  const column_width = inner.width - master_width - gap;
  const each = stack.length ? Math.floor((inner.height - gap * (stack.length - 1)) / stack.length) : 0;
  stack.forEach((window, index) => Object.assign(window, { x: column_x, y: inner.y + index * (each + gap), width: column_width, height: each }));
}

function visible(): Window[] {
  return windows.filter((window) => window.workspace === workspace);
}

function focus_step(step: number): void {
  const shown = visible();
  if (shown.length === 0) return;
  const at = focused ? shown.indexOf(focused) : -1;
  focused = shown[(at + step + shown.length) % shown.length] ?? null;
}

function run(command: string): void {
  const [verb, argument] = command.trim().split(/\s+/);
  if (verb === "workspace") {
    workspace = Number(argument) || 1;
    focused = visible().at(-1) ?? null;
  } else if (verb === "move" && focused) {
    focused.workspace = Number(argument) || 1;
    focused = visible().at(-1) ?? null;
  } else if (verb === "float" && focused) {
    focused.floating = !focused.floating;
    if (focused.floating) {
      const space = area();
      Object.assign(focused, { width: Math.round(space.width / 2), height: Math.round(space.height / 2) });
      Object.assign(focused, { x: space.x + (space.width - focused.width) / 2, y: space.y + (space.height - focused.height) / 2 });
    }
  } else if (verb === "focus") {
    focus_step(argument === "previous" ? -1 : 1);
  } else if (verb === "close") {
    focused?.object.send("close");
  } else if (verb === "spawn") {
    spawn(argument ?? "foot", { stdio: "ignore", detached: true }).unref();
  } else if (verb === "exit") {
    manager?.send("exit_session");
  } else if (verb !== "state") {
    log("unknown_command", { command });
    return;
  }
  log("command", { command });
  manager?.send("manage_dirty");
}

// ---------------------------------------------------------------------------------------------------------------------
// The manage and render sequences

function manage(): void {
  tile();
  for (const window of windows) {
    if (!window.placed && window.floating) {
      window.placed = true;
    }
    window.object.send("propose_dimensions", Math.max(1, Math.round(window.width)), Math.max(1, Math.round(window.height)));
    window.object.send("set_tiled", window.floating ? 0 : 1 | 2 | 4 | 8);
  }
  if (seat) {
    if (focused && focused.workspace === workspace) seat.send("focus_window", focused.object);
    else seat.send("clear_focus");
  }
  manager?.send("manage_finish");
}

function render(): void {
  const shown = visible();
  for (const window of windows) {
    if (window.workspace !== workspace) {
      window.object.send("hide");
      continue;
    }
    window.object.send("show");
    window.node.send("set_position", Math.round(window.x), Math.round(window.y));
    const border = window === focused ? [0x00, 0x88, 0xff] : [0x47, 0x55, 0x69];
    const full = 0xffffffff;
    window.object.send("set_borders", 1 | 2 | 4 | 8, 2, ...border.map((channel) => Math.round((channel / 255) * full)), full);
  }
  // Tiled windows at the bottom, floating ones above them, the focused one on top.
  for (const window of shown.filter((candidate) => !candidate.floating)) window.node.send("place_top");
  for (const window of shown.filter((candidate) => candidate.floating)) window.node.send("place_top");
  focused?.node.send("place_top");
  manager?.send("render_finish");
  log("render", {
    workspace,
    focused: focused?.app_id ?? null,
    windows: windows.map((w) => ({ id: w.id, app_id: w.app_id, workspace: w.workspace, floating: w.floating, x: Math.round(w.x), y: Math.round(w.y), width: Math.round(w.width), height: Math.round(w.height), shown: w.workspace === workspace })),
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Globals and events

let window_count = 0;

function adopt_window(object: WlObject): void {
  const node = object.send("get_node");
  if (!node) throw new Error("No node");
  const window: Window = { object, node, id: ++window_count, app_id: "", title: "", workspace, floating: false, x: 0, y: 0, width: 640, height: 480, placed: false };
  windows.push(window);
  focused = window;
  object.on("app_id", (app_id) => (window.app_id = app_id as string));
  object.on("title", (title) => (window.title = title as string));
  object.on("dimensions", (width, height) => {
    if (window.floating) Object.assign(window, { width, height });
  });
  object.on("closed", () => {
    windows.splice(windows.indexOf(window), 1);
    if (focused === window) focused = visible().at(-1) ?? null;
    node.send("destroy");
    object.send("destroy");
    log("closed", { id: window.id });
    manager?.send("manage_dirty");
  });
  object.on("pointer_move_requested", () => {
    if (!window.floating || !seat) return;
    moving = window;
    seat.send("op_start_pointer");
  });
  log("window", { id: window.id });
}

function adopt_output(object: WlObject): void {
  const output: Output = { object, x: 0, y: 0, width: 0, height: 0, area: null };
  outputs.push(output);
  object.on("position", (x, y) => Object.assign(output, { x, y }));
  object.on("dimensions", (width, height) => Object.assign(output, { width, height }));
  object.on("removed", () => outputs.splice(outputs.indexOf(output), 1));
  if (layer_shell) {
    const state = layer_shell.send("get_output", object);
    state?.on("non_exclusive_area", (x, y, width, height) => {
      output.area = { x: x as number, y: y as number, width: width as number, height: height as number };
      log("area", output.area);
      manager?.send("manage_dirty");
    });
  }
}

function adopt_seat(object: WlObject): void {
  seat = object;
  object.on("window_interaction", (window) => {
    focused = windows.find((candidate) => candidate.object === window) ?? focused;
    manager?.send("manage_dirty");
  });
  object.on("op_delta", (dx, dy) => {
    if (!moving) return;
    // op_delta is the total motion since the operation started.
    const start = (moving as Window & { start?: { x: number; y: number } }).start ?? { x: moving.x, y: moving.y };
    (moving as Window & { start?: { x: number; y: number } }).start = start;
    moving.x = start.x + (dx as number);
    moving.y = start.y + (dy as number);
    manager?.send("manage_dirty");
  });
  object.on("op_release", () => {
    if (moving) delete (moving as Window & { start?: unknown }).start;
    moving = null;
    seat?.send("op_end");
    manager?.send("manage_dirty");
  });
  // mod + left button drags a floating window.
  const drag = object.send("get_pointer_binding", 0x110, mod);
  drag?.on("pressed", () => {
    if (focused?.floating) {
      moving = focused;
      seat?.send("op_start_pointer");
    }
  });
  drag?.on("released", () => {});
  drag?.send("enable");
  bind_keys(object);
}

function bind_keys(seat_object: WlObject): void {
  if (!xkb) return;
  const key = (keysym: number, modifiers: number, command: string) => {
    const binding = xkb?.send("get_xkb_binding", seat_object, keysym, modifiers);
    binding?.on("pressed", () => run(command));
    binding?.on("released", () => {});
    binding?.on("stop_repeat", () => {});
    binding?.send("enable");
  };
  for (const n of [1, 2, 3, 4]) {
    key(0x30 + n, mod, `workspace ${n}`);
    // With shift held, the digit keys give their shifted symbols on most layouts.
    key([0x21, 0x40, 0x23, 0x24][n - 1] ?? 0, mod | 1, `move ${n}`);
  }
  key(0x66, mod, "float");
  key(0x6a, mod, "focus next");
  key(0x6b, mod, "focus previous");
  key(0xff0d, mod, "spawn foot");
  key(0x71, mod, "close");
  key(0x45, mod | 1, "exit");
}

const registry = connection.display.send("get_registry");
const wanted: Record<string, number> = { river_window_manager_v1: 6, river_layer_shell_v1: 1, river_xkb_bindings_v1: 3 };
const globals: [number, string, number][] = [];
registry?.on("global", (name, iface, version) => globals.push([name as number, iface as string, version as number]));
registry?.on("global_remove", () => {});

// Bind once the first batch of globals is in: the extension globals before the manager, so the manager's first
// outputs and seats can use them.
setTimeout(() => {
  const find = (iface: string) => globals.find(([, candidate]) => candidate === iface);
  for (const iface of ["river_layer_shell_v1", "river_xkb_bindings_v1"]) {
    const found = find(iface);
    if (!found) {
      log("missing", { iface });
      continue;
    }
    const object = connection.bind(registry as WlObject, found[0], iface, Math.min(found[2], wanted[iface] ?? 1));
    if (iface === "river_layer_shell_v1") layer_shell = object;
    else xkb = object;
  }
  const found = find("river_window_manager_v1");
  if (!found) {
    log("missing", { iface: "river_window_manager_v1" });
    process.exit(1);
  }
  manager = connection.bind(registry as WlObject, found[0], "river_window_manager_v1", Math.min(found[2], 6));
  manager.on("unavailable", () => {
    log("unavailable");
    process.exit(1);
  });
  manager.on("finished", () => process.exit(0));
  manager.on("manage_start", manage);
  manager.on("render_start", render);
  manager.on("session_locked", () => log("session_locked"));
  manager.on("session_unlocked", () => log("session_unlocked"));
  manager.on("window", (object) => adopt_window(object as WlObject));
  manager.on("output", (object) => adopt_output(object as WlObject));
  manager.on("seat", (object) => adopt_seat(object as WlObject));
  log("started", { modifier: process.env.WM_MOD ?? "mod4" });
  // Open a terminal at once, so the screen is never only black.
  if (process.env.WM_START) run(`spawn ${process.env.WM_START}`);
}, 100);

// A socket for commands, so a test can drive the window manager without a keyboard.
const control = join(process.env.XDG_RUNTIME_DIR ?? "/tmp", process.env.WM_SOCKET ?? "x-de-wm.sock");
if (existsSync(control)) unlinkSync(control);
createServer((client) => {
  client.on("data", (data) => {
    for (const line of data.toString().split("\n").filter(Boolean)) run(line);
    client.end();
  });
}).listen(control);
