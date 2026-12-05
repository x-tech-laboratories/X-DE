import { mkdtempSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { control_path, serve_control, view_of, type WmView } from "../../src/wm/control.ts";
import { WindowManager, type WindowBackend } from "../../src/wm/manager.ts";
import { initial_state } from "../../src/wm/policy.ts";

const backend = (): WindowBackend & { events?: Parameters<WindowBackend["start"]>[0] } => {
  const fake: WindowBackend & { events?: Parameters<WindowBackend["start"]>[0] } = {
    start(events) {
      fake.events = events;
    },
    update() {},
    close() {},
    start_move() {},
    exit() {},
    stop() {},
  };
  return fake;
};

describe("view_of", () => {
  it("lists the workspaces in use, the current one, and the next empty one", () => {
    const state = { ...initial_state("desktop", { x: 0, y: 0, width: 100, height: 100 }), workspace: 2 };
    expect(view_of(state).workspaces).toEqual([2, 3]);
    const view = view_of({ ...state, windows: [{ id: 1, app_id: "a", title: "t", workspace: 5, floating: false, float_rect: null, parent: null, fullscreen: false, maximized: false, minimized: false }] });
    expect(view.workspaces).toEqual([2, 5, 6]);
    expect(view.windows[0]).toEqual({ id: 1, app_id: "a", title: "t", workspace: 5, floating: false, minimized: false, fullscreen: false, maximized: false });
  });

  it("puts the socket in the runtime folder", () => {
    expect(control_path({ XDG_RUNTIME_DIR: "/run/user/7" })).toBe("/run/user/7/x-de/wm.sock");
    expect(control_path({})).toBe("/tmp/x-de/wm.sock");
  });
});

describe("serve_control", () => {
  it("sends the state at once and after each change, and runs the commands it is sent", async () => {
    const fake = backend();
    const manager = new WindowManager(fake, "desktop");
    const path = join(mkdtempSync(join(tmpdir(), "x-de-wm-")), "x-de", "wm.sock");
    const server = serve_control(manager, path);
    await new Promise((resolve) => server.once("listening", resolve));
    const views: (WmView | { error: string } | { shell: string })[] = [];
    const client = createConnection(path);
    let pending = "";
    client.on("data", (data) => {
      pending += data.toString();
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      views.push(...lines.map((line) => JSON.parse(line)));
    });
    const until = async (test: () => boolean) => {
      while (!test()) await new Promise((resolve) => setTimeout(resolve, 5));
    };
    await until(() => views.length === 1);
    expect(views[0]).toMatchObject({ workspace: 1, windows: [] });
    fake.events?.opened(1);
    await until(() => views.length === 2);
    client.write("workspace 2\nnonsense\n");
    await until(() => views.some((view) => "error" in view));
    expect(manager.snapshot.workspace).toBe(2);
    expect(views.find((view) => "error" in view)).toEqual({ error: "Unknown window manager command: nonsense" });
    // A command meant for the shell, such as a key binding's, reaches every client as a line of its own.
    client.write("shell launcher\nshow x-tasks\n");
    await until(() => views.filter((view) => "shell" in view).length === 2);
    expect(views.filter((view) => "shell" in view)).toEqual([{ shell: "launcher" }, { shell: "launch x-tasks" }]);
    client.destroy();
    await new Promise((resolve) => setTimeout(resolve, 10));
    fake.events?.opened(2);
    server.close();
  });
});
