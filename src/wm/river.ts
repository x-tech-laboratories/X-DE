// The river back end: X-DE's window manager as river's, over river-window-management-v1. river sends what changed and
// starts a manage sequence; the back end asks the manager for a plan and answers with sizes and focus, then with
// positions, visibility and stacking in the render sequence that follows.

import type { Binding, BackendEvents, WindowBackend } from "./manager.ts";
import type { Plan } from "./policy.ts";
import { Connection, read_protocols, window_manager_protocols, type WlObject } from "./wayland.ts";

/** The edges river's set_tiled and set_borders take. */
const all_edges = 1 | 2 | 4 | 8;
/** river's window capabilities: maximise and fullscreen are handled; minimise hides the window. */
const capabilities = 2 | 4 | 8;
const left_button = 0x110;
const right_button = 0x111;

/** The focused window's border in Halon's accent, the rest in its slate; RGBA as 32-bit channels. */
const channel = (value: number) => Math.round((value / 255) * 0xffffffff);
const focused_border = [0x25, 0x63, 0xeb].map(channel);
const plain_border = [0x47, 0x55, 0x69].map(channel);

export interface RiverOptions {
  /** The modifier that, held with the left button, drags a floating window. */
  drag_modifier?: number;
  /** Draws a 2-pixel border round each window on the desktop; phones and Glass draw none. */
  borders?: boolean;
  connect?: () => Connection;
  log?: (event: string, data?: object) => void;
  /** On a phone the pointer waits past the screen's bottom-right corner, so river draws no arrow over a touch screen. */
  park_pointer?: boolean;
  /** Called when river's connection breaks or river reports a protocol error; the session cannot go on without it. */
  on_failure?: (error: Error) => void;
}

export class RiverBackend implements WindowBackend {
  private readonly options: RiverOptions;
  private connection: Connection | null = null;
  private manager: WlObject | null = null;
  private seat: WlObject | null = null;
  private layer_shell: WlObject | null = null;
  private xkb: WlObject | null = null;
  private readonly windows = new Map<number, { object: WlObject; node: WlObject; proposed: string; tiled: number | null; fullscreen: boolean | null; told: boolean }>();
  private readonly outputs: WlObject[] = [];
  private hovered: number | null = null;
  private readonly ids = new Map<WlObject, number>();
  private next_id = 1;
  private plan: Plan = { windows: [], order: [], focus: null };
  private events: BackendEvents | null = null;
  private get_plan: () => Plan = () => this.plan;
  private bindings: Binding[] = [];
  private locked = false;
  private in_sequence = false;
  private dirty = false;
  private version = 1;
  /** Where the pointer waits, once the first output's size is known; null once it has been sent there. */
  private corner: { x: number; y: number } | null = null;

  constructor(options: RiverOptions = {}) {
    this.options = options;
  }

  start(events: BackendEvents, plan: () => Plan, bindings: Binding[]): void {
    this.events = events;
    this.get_plan = plan;
    this.bindings = bindings;
    const connection = this.options.connect?.() ?? Connection.open(read_protocols(window_manager_protocols));
    this.connection = connection;
    connection.on_failure((error) => {
      this.log("error", { message: error.message });
      if (this.options.on_failure) this.options.on_failure(error);
      else throw error;
    });
    const registry = connection.display.send("get_registry");
    if (!registry) throw new Error("No registry");
    const globals: { name: number; iface: string; version: number }[] = [];
    registry.on("global", ((name: number, iface: string, version: number) => {
      globals.push({ name, iface, version });
      // The extensions are bound as they come, before the manager: river announces them first.
      if (iface === "river_layer_shell_v1") this.layer_shell = connection.bind(registry, name, iface, 1);
      if (iface === "river_xkb_bindings_v1") this.xkb = connection.bind(registry, name, iface, Math.min(version, 3));
      if (iface === "river_window_manager_v1") this.bind_manager(connection, registry, name, Math.min(version, 6));
    }) as never);
    registry.on("global_remove", (() => {}) as never);
  }

  update(): void {
    // A change while a sequence runs is picked up when it ends; otherwise river is asked for a new one.
    if (this.in_sequence) this.dirty = true;
    else this.manager?.send("manage_dirty");
  }

  close(id: number): void {
    this.windows.get(id)?.object.send("close");
  }

  start_move(id: number): void {
    if (!this.windows.has(id) || !this.seat) return;
    this.seat.send("op_start_pointer");
  }

  exit(): void {
    this.manager?.send("exit_session");
  }

  stop(): void {
    this.manager?.send("stop");
    this.connection?.close();
  }

  // -------------------------------------------------------------------------------------------------------------------

  private bind_manager(connection: Connection, registry: WlObject, name: number, version: number): void {
    const manager = connection.bind(registry, name, "river_window_manager_v1", version);
    this.manager = manager;
    this.version = version;
    manager.on("unavailable", (() => {
      throw new Error("river already has a window manager");
    }) as never);
    manager.on("finished", (() => connection.close()) as never);
    manager.on("manage_start", (() => this.manage()) as never);
    manager.on("render_start", (() => this.render()) as never);
    // While the session is locked, the key bindings do nothing: the lock screen alone takes the keyboard.
    manager.on("session_locked", (() => {
      this.locked = true;
      this.log("session_locked");
    }) as never);
    manager.on("session_unlocked", (() => {
      this.locked = false;
      this.log("session_unlocked");
    }) as never);
    manager.on("window", ((object: WlObject) => this.add_window(object)) as never);
    manager.on("output", ((object: WlObject) => this.add_output(object)) as never);
    manager.on("seat", ((object: WlObject) => this.add_seat(object)) as never);
    this.log("started", { version });
  }

  private add_window(object: WlObject): void {
    const id = this.next_id++;
    const node = object.send("get_node");
    if (!node) throw new Error("No node");
    this.windows.set(id, { object, node, proposed: "", tiled: null, fullscreen: null, told: false });
    this.ids.set(object, id);
    const events = this.events;
    if (!events) return;
    object.on("app_id", ((app_id: string) => events.app_id(id, app_id)) as never);
    object.on("title", ((title: string) => events.title(id, title)) as never);
    object.on("parent", ((parent: WlObject | null) => events.parent(id, parent ? (this.ids.get(parent) ?? null) : null)) as never);
    object.on("dimensions", ((width: number, height: number) => events.dimensions(id, width, height)) as never);
    object.on("fullscreen_requested", (() => events.fullscreen(id, true)) as never);
    object.on("exit_fullscreen_requested", (() => events.fullscreen(id, false)) as never);
    object.on("maximize_requested", (() => events.maximize(id, true)) as never);
    object.on("unmaximize_requested", (() => events.maximize(id, false)) as never);
    object.on("minimize_requested", (() => events.minimize(id)) as never);
    object.on("pointer_move_requested", (() => events.move_requested(id)) as never);
    object.on("pointer_resize_requested", ((_seat: WlObject, edges: number) => events.resize_requested(id, edges)) as never);
    object.on("closed", (() => {
      this.windows.delete(id);
      this.ids.delete(object);
      node.send("destroy");
      object.send("destroy");
      events.closed(id);
    }) as never);
    events.opened(id);
    this.log("window", { id });
  }

  private add_output(object: WlObject): void {
    this.outputs.push(object);
    object.on("removed", (() => this.outputs.splice(this.outputs.indexOf(object), 1)) as never);
    const rect = { x: 0, y: 0, width: 0, height: 0 };
    object.on("position", ((x: number, y: number) => Object.assign(rect, { x, y })) as never);
    object.on("dimensions", ((width: number, height: number) => {
      Object.assign(rect, { width, height });
      // river keeps a warp inside the outputs, so the far corner leaves only the arrow's tip on the screen.
      if (this.options.park_pointer && this.version >= 3 && this.outputs[0] === object) this.corner = { x: rect.x + rect.width, y: rect.y + rect.height };
      this.events?.output({ ...rect });
    }) as never);
    const state = this.layer_shell?.send("get_output", object);
    state?.on("non_exclusive_area", ((x: number, y: number, width: number, height: number) => this.events?.area({ x, y, width, height })) as never);
  }

  private add_seat(object: WlObject): void {
    this.seat = object;
    const events = this.events;
    object.on("window_interaction", ((window: WlObject | null) => {
      const id = window ? this.ids.get(window) : undefined;
      if (id !== undefined) events?.interaction(id);
    }) as never);
    object.on("pointer_enter", ((window: WlObject | null) => (this.hovered = window ? (this.ids.get(window) ?? null) : null)) as never);
    object.on("pointer_leave", (() => (this.hovered = null)) as never);
    object.on("op_delta", ((dx: number, dy: number) => events?.move_delta(dx, dy)) as never);
    object.on("op_release", (() => {
      object.send("op_end");
      events?.move_end();
    }) as never);
    const drag = object.send("get_pointer_binding", left_button, this.options.drag_modifier ?? 64);
    drag?.on("pressed", (() => {
      const target = this.hovered ?? this.plan.focus;
      if (target !== null) events?.move_requested(target);
    }) as never);
    drag?.send("enable");
    // mod + right button resizes from the bottom-right corner.
    const resize = object.send("get_pointer_binding", right_button, this.options.drag_modifier ?? 64);
    resize?.on("pressed", (() => {
      const target = this.hovered ?? this.plan.focus;
      if (target !== null) events?.resize_requested(target, 2 | 8);
    }) as never);
    resize?.send("enable");
    for (const binding of this.bindings) {
      const key = this.xkb?.send("get_xkb_binding", object, binding.keysym, binding.modifiers);
      key?.on("pressed", (() => !this.locked && events?.shortcut(binding.command)) as never);
      key?.send("enable");
    }
  }

  private manage(): void {
    this.in_sequence = true;
    this.plan = this.get_plan();
    // Only what changed is sent, since each of these makes the window draw again.
    for (const placement of this.plan.windows) {
      const window = this.windows.get(placement.id);
      if (!window) continue;
      if (!window.told) {
        window.object.send("set_capabilities", capabilities);
        window.object.send("use_csd");
        window.told = true;
      }
      if (placement.fullscreen !== window.fullscreen) {
        const output = this.outputs[0];
        if (placement.fullscreen && output) {
          window.object.send("fullscreen", output);
          window.object.send("inform_fullscreen");
        } else if (!placement.fullscreen && window.fullscreen) {
          window.object.send("exit_fullscreen");
          window.object.send("inform_not_fullscreen");
        }
        window.fullscreen = placement.fullscreen;
      }
      if (placement.fullscreen) continue; // river sizes a fullscreen window itself
      const size = `${Math.max(1, Math.round(placement.rect.width))}x${Math.max(1, Math.round(placement.rect.height))}`;
      if (size !== window.proposed) {
        const [width, height] = size.split("x").map(Number);
        window.object.send("propose_dimensions", width ?? 1, height ?? 1);
        window.proposed = size;
      }
      const tiled = placement.tiled ? all_edges : 0;
      if (tiled !== window.tiled) {
        window.object.send("set_tiled", tiled);
        window.tiled = tiled;
      }
    }
    const focus = this.plan.focus === null ? undefined : this.windows.get(this.plan.focus);
    if (focus) this.seat?.send("focus_window", focus.object);
    else this.seat?.send("clear_focus");
    if (this.corner && this.seat) {
      this.seat.send("pointer_warp", this.corner.x, this.corner.y);
      this.corner = null;
    }
    this.manager?.send("manage_finish");
    this.in_sequence = false;
  }

  private render(): void {
    this.in_sequence = true;
    for (const placement of this.plan.windows) {
      const window = this.windows.get(placement.id);
      if (!window) continue;
      if (!placement.shown) {
        window.object.send("hide");
        continue;
      }
      window.object.send("show");
      window.node.send("set_position", Math.round(placement.rect.x), Math.round(placement.rect.y));
      if (this.options.borders !== false && !placement.fullscreen) {
        const colour = placement.id === this.plan.focus ? focused_border : plain_border;
        window.object.send("set_borders", all_edges, 2, ...colour, 0xffffffff);
      }
    }
    for (const id of this.plan.order) this.windows.get(id)?.node.send("place_top");
    this.manager?.send("render_finish");
    this.in_sequence = false;
    this.log("render", { focus: this.plan.focus, order: this.plan.order });
    if (this.dirty) {
      this.dirty = false;
      this.manager?.send("manage_dirty");
    }
  }

  private log(event: string, data: object = {}): void {
    this.options.log?.(event, data);
  }
}
