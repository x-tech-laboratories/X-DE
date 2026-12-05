// X-DE's window manager: the state of every window and the commands that change it. It decides through `place` and
// reaches the compositor only through a WindowBackend, so river is one back end and another can follow.

import { first_float_rect, initial_state, on_workspace, place, type DeviceClass, type Plan, type Rect, type WmState, type WmWindow } from "./policy.ts";

/** What a back end tells the window manager. Window ids are the back end's, stable for a window's life. */
export interface BackendEvents {
  opened(id: number): void;
  closed(id: number): void;
  app_id(id: number, app_id: string): void;
  title(id: number, title: string): void;
  parent(id: number, parent: number | null): void;
  /** The size the window took, which may differ from the one proposed. */
  dimensions(id: number, width: number, height: number): void;
  output(rect: Rect): void;
  /** The area left after layer-shell surfaces keep their space. */
  area(rect: Rect): void;
  /** The user clicked or touched a window. */
  interaction(id: number): void;
  fullscreen(id: number, on: boolean): void;
  maximize(id: number, on: boolean): void;
  minimize(id: number): void;
  /** The window asked to be moved by the pointer, from its own title bar. */
  move_requested(id: number): void;
  /** The window asked to be resized from the given edges (river's edge bits), from its own border. */
  resize_requested(id: number, edges: number): void;
  /** A key binding the window manager asked for was pressed. */
  shortcut(name: string): void;
  /** The pointer moved during a move or resize started by the window manager, in total since it began. */
  move_delta(dx: number, dy: number): void;
  move_end(): void;
}

export interface WindowBackend {
  start(events: BackendEvents, plan: () => Plan, bindings: Binding[]): void;
  /** Asks for a manage sequence soon, after the window manager's state changed. */
  update(): void;
  close(id: number): void;
  /** Starts a pointer move of a window; the back end answers with move_delta and move_end. */
  start_move(id: number): void;
  /** Ends the session: river and every window close. */
  exit(): void;
  stop(): void;
}

/** A key binding: an xkb keysym, river's modifier bits, and the command it runs. */
export interface Binding {
  keysym: number;
  modifiers: number;
  command: string;
}

export const modifiers = { shift: 1, ctrl: 4, alt: 8, super: 64 } as const;

const digit_keysyms = [0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39];
// With Shift held the digit keys give their shifted symbols; these are a US layout's.
const shifted_digit_keysyms = [0x21, 0x40, 0x23, 0x24, 0x25, 0x5e, 0x26, 0x2a, 0x28];

/** The desktop's key bindings, all on one modifier; the shell's own (launcher, overview) are among them. */
export function default_bindings(modifier: number = modifiers.super): Binding[] {
  return [
    ...digit_keysyms.map((keysym, index) => ({ keysym, modifiers: modifier, command: `workspace ${index + 1}` })),
    ...shifted_digit_keysyms.map((keysym, index) => ({ keysym, modifiers: modifier | modifiers.shift, command: `move ${index + 1}` })),
    { keysym: 0x66, modifiers: modifier, command: "float" }, // f
    { keysym: 0x74, modifiers: modifier, command: "tiling" }, // t
    { keysym: 0x6a, modifiers: modifier, command: "focus next" }, // j
    { keysym: 0x6b, modifiers: modifier, command: "focus previous" }, // k
    { keysym: 0x71, modifiers: modifier, command: "close" }, // q
    { keysym: 0x6d, modifiers: modifier, command: "maximize" }, // m
    { keysym: 0x68, modifiers: modifier, command: "master shrink" }, // h
    { keysym: 0x6c, modifiers: modifier, command: "master grow" }, // l
    { keysym: 0x61, modifiers: modifier, command: "shell launcher" }, // a
    { keysym: 0x73, modifiers: modifier, command: "shell widgets" }, // s
    { keysym: 0xff09, modifiers: modifiers.alt, command: "shell switcher" }, // Alt+Tab
    { keysym: 0xff1b, modifiers: modifier, command: "shell lock" }, // Escape
    { keysym: 0x45, modifiers: modifier | modifiers.shift, command: "exit" }, // Shift+e gives E
  ];
}

/** A window's rectangle after dragging the given edges (top 1, bottom 2, left 4, right 8) by dx and dy, no smaller
 *  than 120 by 80. */
export function resized(start: Rect, edges: number, dx: number, dy: number): Rect {
  const min_width = 120;
  const min_height = 80;
  let { x, y, width, height } = start;
  if (edges & 8) width = Math.max(min_width, start.width + dx);
  if (edges & 2) height = Math.max(min_height, start.height + dy);
  if (edges & 4) {
    width = Math.max(min_width, start.width - dx);
    x = start.x + start.width - width;
  }
  if (edges & 1) {
    height = Math.max(min_height, start.height - dy);
    y = start.y + start.height - height;
  }
  return { x, y, width, height };
}

export type ManagerListener = (state: WmState) => void;

type Edge = "left" | "right" | "top" | "bottom";

export class WindowManager {
  private state: WmState;
  private readonly backend: WindowBackend;
  private readonly listeners = new Set<ManagerListener>();
  private readonly shell_commands = new Set<(command: string) => void>();
  private moving: { id: number; start: Rect; edges: number } | null = null;
  /** The area river leaves after the layer-shell surfaces' space, before the shell's own reservations. */
  private river_area: Rect | null = null;
  /** Strips the shell keeps clear of windows itself, by edge, such as the widget sidebar's: a surface that ignores the
   *  others' space, so it always runs from the bar to the screen's foot, whatever order river keeps the zones in. */
  private reserved: Record<Edge, number> = { left: 0, right: 0, top: 0, bottom: 0 };
  private readonly log: (event: string, data?: object) => void;

  constructor(backend: WindowBackend, device: DeviceClass, options: { tiling?: number[]; bindings?: Binding[]; log?: (event: string, data?: object) => void } = {}) {
    this.backend = backend;
    this.log = options.log ?? (() => {});
    this.state = { ...initial_state(device, { x: 0, y: 0, width: 1280, height: 720 }), tiling: options.tiling ?? [] };
    backend.start(this.events(), () => place(this.state), options.bindings ?? (device === "desktop" ? default_bindings() : []));
  }

  get snapshot(): WmState {
    return this.state;
  }

  /** Calls `listener` with the new state after every change. */
  subscribe(listener: ManagerListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Hears the commands meant for the shell, such as `launcher` and `switcher`, from key bindings. */
  on_shell_command(listener: (command: string) => void): () => void {
    this.shell_commands.add(listener);
    return () => this.shell_commands.delete(listener);
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Commands, from key bindings, the shell or a test

  /** Runs a command. Without an id the focused window is meant; `focus 3`, `close 3`, `minimize 3` and `send 3 2`
   *  name a window, as the shell does. */
  run(command: string): void {
    const [verb, argument, third] = command.trim().split(/\s+/);
    const number = Number(argument);
    this.log("command", { command, workspace: this.state.workspace });
    switch (verb) {
      case "workspace":
        return this.switch_workspace(number);
      case "move":
        if (this.state.focused !== null) this.move_to_workspace(this.state.focused, number);
        return;
      case "float":
        if (this.state.focused !== null) this.toggle_floating(this.state.focused);
        return;
      case "tiling":
        return this.toggle_tiling(this.state.workspace);
      case "focus":
        if (argument === "next" || argument === "previous") return this.focus_step(argument === "previous" ? -1 : 1);
        return this.focus(number);
      case "close": {
        const id = argument ? number : this.state.focused;
        if (id !== null && this.window(id)) this.backend.close(id);
        return;
      }
      case "minimize":
        return this.minimize(argument ? number : (this.state.focused ?? -1));
      case "send":
        return this.move_to_workspace(number, Number(third));
      case "show":
        return this.show_app(argument ?? "");
      case "master":
        return this.change({ master_share: Math.min(0.8, Math.max(0.2, this.state.master_share + (argument === "grow" ? 0.05 : -0.05))) });
      case "maximize":
        if (this.state.focused !== null) this.set_maximized(this.state.focused, !this.window(this.state.focused)?.maximized);
        return;
      case "exit":
        return this.backend.exit();
      case "reserve": {
        // `reserve right 280` keeps a strip of the right edge clear of windows; 0 gives it back.
        if (!(argument === "left" || argument === "right" || argument === "top" || argument === "bottom")) throw new Error(`Unknown edge: ${argument}`);
        this.reserved = { ...this.reserved, [argument]: Math.max(0, Number(third) || 0) };
        return this.change({ area: this.usable() });
      }
      case "shell":
        for (const listener of this.shell_commands) listener(argument ?? "");
        return;
      default:
        throw new Error(`Unknown window manager command: ${command}`);
    }
  }

  switch_workspace(workspace: number): void {
    if (!Number.isInteger(workspace) || workspace < 1) return;
    const focused = [...this.state.stack].reverse().find((id) => this.window(id)?.workspace === workspace && !this.window(id)?.minimized) ?? null;
    this.change({ workspace, focused });
  }

  move_to_workspace(id: number, workspace: number): void {
    if (!Number.isInteger(workspace) || workspace < 1) return;
    this.edit(id, { workspace });
    if (this.state.focused === id && workspace !== this.state.workspace) this.change({ focused: this.top_of(this.state.workspace) });
  }

  focus(id: number): void {
    const window = this.window(id);
    if (!window) return;
    if (window.minimized) this.edit(id, { minimized: false });
    this.change({ focused: id, workspace: window.workspace, stack: [...this.state.stack.filter((other) => other !== id), id] });
  }

  /** Brings an app's window raised last to the front; with none, asks the shell to start the app. */
  show_app(app_id: string): void {
    const id = [...this.state.stack].reverse().find((candidate) => this.window(candidate)?.app_id === app_id);
    if (id !== undefined) return this.focus(id);
    for (const listener of this.shell_commands) listener(`launch ${app_id}`);
  }

  focus_step(step: number): void {
    const shown = on_workspace(this.state);
    if (shown.length === 0) return;
    const at = shown.findIndex((window) => window.id === this.state.focused);
    const next = shown[(at + step + shown.length) % shown.length];
    if (next) this.focus(next.id);
  }

  toggle_floating(id: number): void {
    const window = this.window(id);
    if (!window) return;
    const floating = !window.floating;
    const float_rect = floating ? (window.float_rect ?? first_float_rect(this.state.area, id)) : window.float_rect;
    this.edit(id, { floating, float_rect });
  }

  toggle_tiling(workspace: number): void {
    const tiling = this.state.tiling.includes(workspace) ? this.state.tiling.filter((other) => other !== workspace) : [...this.state.tiling, workspace];
    this.change({ tiling });
  }

  set_device(device: DeviceClass): void {
    this.change({ device, gap: device === "desktop" ? 6 : 0 });
  }

  set_maximized(id: number, maximized: boolean): void {
    this.edit(id, { maximized });
  }

  minimize(id: number): void {
    if (!this.window(id)) return;
    this.edit(id, { minimized: true });
    if (this.state.focused === id) this.change({ focused: this.top_of(this.state.workspace) });
  }

  close(id: number): void {
    this.backend.close(id);
  }

  // -------------------------------------------------------------------------------------------------------------------

  private events(): BackendEvents {
    return {
      opened: (id) => {
        const window: WmWindow = { id, app_id: "", title: "", workspace: this.state.workspace, floating: false, float_rect: null, parent: null, fullscreen: false, maximized: false, minimized: false };
        this.change({ windows: [...this.state.windows, window], focused: id, stack: [...this.state.stack, id] });
      },
      closed: (id) => {
        const windows = this.state.windows.filter((window) => window.id !== id).map((window) => (window.parent === id ? { ...window, parent: null } : window));
        const stack = this.state.stack.filter((other) => other !== id);
        this.state = { ...this.state, windows, stack };
        this.change({ focused: this.state.focused === id ? this.top_of(this.state.workspace) : this.state.focused });
      },
      app_id: (id, app_id) => this.edit(id, { app_id }),
      title: (id, title) => this.edit(id, { title }),
      parent: (id, parent) => {
        const window = this.window(id);
        const parent_window = parent === null ? undefined : this.window(parent);
        this.edit(id, { parent, workspace: parent_window?.workspace ?? window?.workspace ?? this.state.workspace });
      },
      dimensions: (id, width, height) => {
        // A floating window keeps the size it took; a tiled one is told its size again on the next sequence.
        const window = this.window(id);
        if (window?.float_rect && (window.float_rect.width !== width || window.float_rect.height !== height)) {
          this.edit(id, { float_rect: { ...window.float_rect, width, height } }, false);
        }
      },
      output: (rect) => {
        this.river_area = rect;
        this.change({ output: rect, area: this.usable() });
      },
      area: (rect) => {
        this.river_area = rect;
        this.change({ area: this.usable() });
      },
      interaction: (id) => this.focus(id),
      fullscreen: (id, on) => this.edit(id, { fullscreen: on }),
      maximize: (id, on) => this.set_maximized(id, on),
      minimize: (id) => this.minimize(id),
      move_requested: (id) => this.start_move(id),
      resize_requested: (id, edges) => this.start_move(id, edges),
      shortcut: (name) => this.run(name),
      move_delta: (dx, dy) => {
        if (!this.moving) return;
        const { id, start, edges } = this.moving;
        this.edit(id, { float_rect: edges === 0 ? { ...start, x: start.x + dx, y: start.y + dy } : resized(start, edges, dx, dy) });
      },
      move_end: () => {
        this.moving = null;
      },
    };
  }

  /** Moves a window with the pointer, or resizes it from `edges`; a tiled window starts floating where it was. */
  start_move(id: number, edges = 0): void {
    const window = this.window(id);
    if (!window || this.state.device !== "desktop") return;
    const current = place(this.state).windows.find((placement) => placement.id === id)?.rect ?? first_float_rect(this.state.area, id);
    if (!window.float_rect || !window.floating) this.edit(id, { floating: true, float_rect: window.float_rect ?? current, maximized: false });
    this.moving = { id, start: this.window(id)?.float_rect ?? current, edges };
    this.backend.start_move(id);
  }

  /** River's area less the strips the shell reserved; the output's whole area before river says. */
  private usable(): Rect {
    const area = this.river_area ?? this.state.output;
    const { left, right, top, bottom } = this.reserved;
    return { x: area.x + left, y: area.y + top, width: Math.max(1, area.width - left - right), height: Math.max(1, area.height - top - bottom) };
  }

  private window(id: number): WmWindow | undefined {
    return this.state.windows.find((window) => window.id === id);
  }

  private top_of(workspace: number): number | null {
    return [...this.state.stack].reverse().find((id) => this.window(id)?.workspace === workspace && !this.window(id)?.minimized) ?? null;
  }

  private edit(id: number, part: Partial<WmWindow>, notify = true): void {
    if (!this.window(id)) return;
    this.state = { ...this.state, windows: this.state.windows.map((window) => (window.id === id ? { ...window, ...part } : window)) };
    if (notify) this.changed();
  }

  private change(part: Partial<WmState>): void {
    this.state = { ...this.state, ...part };
    this.changed();
  }

  private changed(): void {
    this.backend.update();
    for (const listener of this.listeners) listener(this.state);
  }
}
