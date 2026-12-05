import { describe, expect, it } from "vitest";

import { dialog_rect, first_float_rect, floats, front, initial_state, master_stack, place, type WmState, type WmWindow } from "../../src/wm/policy.ts";

const area = { x: 0, y: 30, width: 1280, height: 690 };
const output = { x: 0, y: 0, width: 1280, height: 720 };

function window(id: number, part: Partial<WmWindow> = {}): WmWindow {
  return { id, app_id: `app${id}`, title: "", workspace: 1, floating: false, float_rect: null, parent: null, fullscreen: false, maximized: false, minimized: false, ...part };
}

function state(part: Partial<WmState> = {}): WmState {
  return { ...initial_state("desktop", output), area, ...part };
}

const shown = (s: WmState) => place(s).windows.filter((p) => p.shown).map((p) => p.id);
const rect_of = (s: WmState, id: number) => place(s).windows.find((p) => p.id === id)?.rect;

describe("master_stack", () => {
  it("gives one window the whole area inside the gap", () => {
    expect(master_stack(1, area, 6)).toEqual([{ x: 6, y: 36, width: 1268, height: 678 }]);
  });
  it("splits the master from a column the rest share, the last taking what rounding leaves", () => {
    const rects = master_stack(4, area, 6);
    expect(rects[0]).toEqual({ x: 6, y: 36, width: 697, height: 678 });
    expect(rects.slice(1).map((r) => r.x)).toEqual([709, 709, 709]);
    const last = rects[3]!;
    expect(last.y + last.height).toBe(36 + 678);
  });
  it("gives nothing for no windows", () => expect(master_stack(0, area, 6)).toEqual([]));
});

describe("the desktop", () => {
  it("floats every window on a floating workspace, stepping each new one", () => {
    const s = state({ windows: [window(1), window(2)], stack: [1, 2] });
    expect(floats(s, s.windows[0]!)).toBe(true);
    expect(rect_of(s, 1)).toEqual(first_float_rect(area, 1));
    expect(rect_of(s, 2)?.x).toBe((first_float_rect(area, 1).x) + 32);
    expect(place(s).order).toEqual([1, 2]);
  });

  it("tiles a tiling workspace, floating windows above the tiled ones", () => {
    const s = state({ tiling: [1], windows: [window(1), window(2, { floating: true, float_rect: { x: 100, y: 100, width: 300, height: 200 } }), window(3)], stack: [2, 1, 3], focused: 3 });
    const plan = place(s);
    expect(plan.windows.find((p) => p.id === 1)).toMatchObject({ tiled: true, rect: { x: 6, width: 697 } });
    expect(plan.windows.find((p) => p.id === 3)).toMatchObject({ tiled: true, rect: { x: 709 } });
    expect(plan.windows.find((p) => p.id === 2)).toMatchObject({ tiled: false, rect: { x: 100, y: 100 } });
    expect(plan.order).toEqual([1, 3, 2]);
    expect(plan.focus).toBe(3);
  });

  it("hides other workspaces' windows and minimised ones", () => {
    const s = state({ windows: [window(1), window(2, { workspace: 2 }), window(3, { minimized: true })], stack: [1, 2, 3] });
    expect(shown(s)).toEqual([1]);
  });

  it("fills the area with a maximised window and the whole output with a fullscreen one, on top", () => {
    const s = state({ windows: [window(1, { maximized: true }), window(2, { fullscreen: true }), window(3)], stack: [2, 1, 3] });
    const plan = place(s);
    expect(plan.windows.find((p) => p.id === 1)?.rect).toEqual(area);
    expect(plan.windows.find((p) => p.id === 2)).toMatchObject({ rect: output, fullscreen: true });
    expect(plan.order.at(-1)).toBe(2);
  });

  it("floats a dialog over its parent and gives it the focus", () => {
    const s = state({ tiling: [1], windows: [window(1), window(2, { parent: 1 })], stack: [1, 2], focused: 1 });
    const plan = place(s);
    const parent = plan.windows.find((p) => p.id === 1)!.rect;
    expect(plan.windows.find((p) => p.id === 2)?.rect).toEqual(dialog_rect(parent, area));
    expect(plan.focus).toBe(2);
    expect(plan.order).toEqual([1, 2]);
  });

  it("focuses the top window when the focused one is not showing", () => {
    const s = state({ windows: [window(1), window(2, { workspace: 2 })], stack: [1, 2], focused: 2 });
    expect(place(s).focus).toBe(1);
    expect(place(state()).focus).toBeNull();
  });

  it("keeps a dialog inside the area", () => {
    expect(dialog_rect({ x: 0, y: 0, width: 4000, height: 4000 }, area)).toMatchObject({ width: 1280, height: 690 });
  });
});

describe("a phone and Glass", () => {
  for (const device of ["phone", "glass"] as const) {
    it(`shows one window on the ${device}, filling the area, with its dialog`, () => {
      const s = { ...state({ windows: [window(1), window(2), window(3, { parent: 2 })], stack: [1, 2, 3], focused: 2 }), device };
      const plan = place(s);
      expect(shown(s)).toEqual([2, 3]);
      expect(plan.windows.find((p) => p.id === 2)).toMatchObject({ rect: area, tiled: true });
      expect(plan.focus).toBe(3);
    });
  }

  it("shows the window raised last when none is focused, and the last opened with no stack", () => {
    const s = { ...state({ windows: [window(1), window(2)], stack: [2, 1] }), device: "phone" as const };
    expect(front(s)?.id).toBe(1);
    expect(front({ ...s, stack: [] })?.id).toBe(2);
    expect(shown({ ...s, windows: [] })).toEqual([]);
  });

  it("lets the shown window go fullscreen, and no other", () => {
    const s = { ...state({ windows: [window(1, { fullscreen: true }), window(2, { fullscreen: true })], stack: [1, 2], focused: 2 }), device: "glass" as const };
    expect(shown(s)).toEqual([2]);
    expect(place(s).windows.find((p) => p.id === 2)?.fullscreen).toBe(true);
  });
});
