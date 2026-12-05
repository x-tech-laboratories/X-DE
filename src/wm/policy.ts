// Where windows go: plain functions over plain data, so every rule is tested without a compositor. The window manager
// keeps a WmState and asks `place` for a plan each time river starts a manage sequence. See docs/architecture.md,
// Windows.

export type DeviceClass = "desktop" | "phone" | "glass";
export type WorkspaceMode = "floating" | "tiling";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WmWindow {
  id: number;
  app_id: string;
  title: string;
  workspace: number;
  /** Floating on a tiling workspace; every window on a floating workspace floats whatever this says. */
  floating: boolean;
  /** Where the window floats, once it has floated. */
  float_rect: Rect | null;
  /** The window this one is a dialog of. */
  parent: number | null;
  fullscreen: boolean;
  maximized: boolean;
  minimized: boolean;
}

export interface WmState {
  device: DeviceClass;
  /** Every window, in the order they opened. */
  windows: WmWindow[];
  /** Window ids from bottom to top, as they were last raised. */
  stack: number[];
  workspace: number;
  /** Workspaces that tile; any other floats. */
  tiling: number[];
  focused: number | null;
  /** The output's area left after the bar, dock and other layer-shell surfaces keep their space. */
  area: Rect;
  /** The whole output, for fullscreen windows. */
  output: Rect;
  gap: number;
  /** The master window's part of the width on a tiling workspace. */
  master_share: number;
}

export interface Placement {
  id: number;
  shown: boolean;
  rect: Rect;
  /** Told to the window so it can square its corners: tiled windows touch their neighbours. */
  tiled: boolean;
  fullscreen: boolean;
}

export interface Plan {
  windows: Placement[];
  /** Shown window ids, bottom to top. */
  order: number[];
  focus: number | null;
}

export function initial_state(device: DeviceClass, output: Rect): WmState {
  return { device, windows: [], stack: [], workspace: 1, tiling: [], focused: null, area: output, output, gap: device === "desktop" ? 6 : 0, master_share: 0.55 };
}

export const mode_of = (state: WmState, workspace: number): WorkspaceMode => (state.tiling.includes(workspace) ? "tiling" : "floating");

/** Whether the window floats where it is: dialogs always do, and every window on a floating workspace. */
export function floats(state: WmState, window: WmWindow): boolean {
  return window.parent !== null || window.floating || mode_of(state, window.workspace) === "floating";
}

/** The windows of the workspace showing that are not minimised. */
export function on_workspace(state: WmState): WmWindow[] {
  return state.windows.filter((window) => window.workspace === state.workspace && !window.minimized);
}

/** Master and stack: the first window takes the left part, the rest share the right column. */
export function master_stack(count: number, area: Rect, gap: number, master_share = 0.55): Rect[] {
  if (count === 0) return [];
  const inner = { x: area.x + gap, y: area.y + gap, width: area.width - gap * 2, height: area.height - gap * 2 };
  if (count === 1) return [inner];
  const master_width = Math.round(inner.width * master_share);
  const column = { x: inner.x + master_width + gap, width: inner.width - master_width - gap };
  const rest = count - 1;
  const each = Math.floor((inner.height - gap * (rest - 1)) / rest);
  return [
    { x: inner.x, y: inner.y, width: master_width, height: inner.height },
    ...Array.from({ length: rest }, (_, index) => ({
      x: column.x,
      y: inner.y + index * (each + gap),
      width: column.width,
      // The last window takes what rounding left.
      height: index === rest - 1 ? inner.height - index * (each + gap) : each,
    })),
  ];
}

/** Where a window floats the first time: two-thirds of the area, centred, each new one stepped down and right. */
export function first_float_rect(area: Rect, index: number): Rect {
  const width = Math.round((area.width * 2) / 3);
  const height = Math.round((area.height * 2) / 3);
  const step = (index % 6) * 32;
  return { x: area.x + Math.round((area.width - width) / 2) + step - 80, y: area.y + Math.round((area.height - height) / 2) + step - 80, width, height };
}

/** A dialog sits centred over its parent, at half its parent's size or the area's, whichever is known. */
export function dialog_rect(parent: Rect, area: Rect): Rect {
  const width = Math.min(Math.round(parent.width * 0.6), area.width);
  const height = Math.min(Math.round(parent.height * 0.6), area.height);
  return { x: parent.x + Math.round((parent.width - width) / 2), y: parent.y + Math.round((parent.height - height) / 2), width, height };
}

/** The window shown on a phone or Glass: the focused one, else the one raised last. */
export function front(state: WmState): WmWindow | undefined {
  const candidates = on_workspace(state).filter((window) => window.parent === null);
  const focused = candidates.find((window) => window.id === state.focused);
  if (focused) return focused;
  for (const id of [...state.stack].reverse()) {
    const found = candidates.find((window) => window.id === id);
    if (found) return found;
  }
  return candidates.at(-1);
}

export function place(state: WmState): Plan {
  const placements = new Map<number, Placement>();
  const hidden = (window: WmWindow): Placement => ({ id: window.id, shown: false, rect: window.float_rect ?? state.area, tiled: false, fullscreen: window.fullscreen });
  for (const window of state.windows) placements.set(window.id, hidden(window));
  const visible = on_workspace(state);

  if (state.device === "desktop") {
    const tiled = visible.filter((window) => !floats(state, window) && !window.fullscreen);
    master_stack(tiled.length, state.area, state.gap, state.master_share).forEach((rect, index) => {
      const window = tiled[index];
      if (window) placements.set(window.id, { id: window.id, shown: true, rect, tiled: true, fullscreen: false });
    });
    visible
      .filter((window) => floats(state, window) && !window.fullscreen)
      .forEach((window) => {
        const parent = window.parent === null ? undefined : placements.get(window.parent);
        const rect = window.maximized
          ? state.area
          : (window.float_rect ?? (parent ? dialog_rect(parent.rect, state.area) : first_float_rect(state.area, window.id)));
        placements.set(window.id, { id: window.id, shown: true, rect, tiled: window.maximized, fullscreen: false });
      });
  } else {
    // A phone and Glass show one app at a time, filling the area; its dialogs float over it.
    const shown = front(state);
    if (shown) {
      placements.set(shown.id, { id: shown.id, shown: true, rect: state.area, tiled: true, fullscreen: false });
      for (const dialog of visible.filter((window) => window.parent === shown.id)) {
        placements.set(dialog.id, { id: dialog.id, shown: true, rect: dialog.float_rect ?? dialog_rect(state.area, state.area), tiled: false, fullscreen: false });
      }
    }
  }

  for (const window of visible.filter((candidate) => candidate.fullscreen)) {
    const current = placements.get(window.id);
    if (state.device === "desktop" || current?.shown) placements.set(window.id, { id: window.id, shown: true, rect: state.output, tiled: false, fullscreen: true });
  }

  const shown_ids = new Set([...placements.values()].filter((placement) => placement.shown).map((placement) => placement.id));
  const raised = (id: number) => state.stack.indexOf(id);
  const layer = (id: number): number => {
    const window = state.windows.find((candidate) => candidate.id === id);
    if (!window) return 0;
    if (window.fullscreen) return 3;
    if (window.parent !== null) return 2;
    return placements.get(id)?.tiled && !window.maximized ? 0 : 1;
  };
  const order = [...shown_ids].sort((a, b) => layer(a) - layer(b) || raised(a) - raised(b));

  let focus = state.focused !== null && shown_ids.has(state.focused) ? state.focused : null;
  if (focus === null) focus = order.at(-1) ?? null;
  // A dialog over the focused window takes the focus, as it would have it in any desktop.
  const dialog = order.filter((id) => state.windows.find((window) => window.id === id)?.parent === focus).at(-1);
  if (dialog !== undefined) focus = dialog;

  return { windows: [...placements.values()], order, focus };
}
