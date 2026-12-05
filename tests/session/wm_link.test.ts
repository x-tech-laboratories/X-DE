import { mkdtempSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { link_window_manager } from "../../src/session/wm_link.ts";
import type { WmView } from "../../src/wm/control.ts";

const until = async (test: () => boolean) => {
  while (!test()) await new Promise((resolve) => setTimeout(resolve, 5));
};

describe("link_window_manager", () => {
  it("waits for the window manager, then hears its views and shell commands and sends it commands", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "x-de-link-")), "wm.sock");
    const views: WmView[] = [];
    const shell: string[] = [];
    const errors: string[] = [];
    let connections = 0;
    const link = link_window_manager(path, { view: (view) => views.push(view), shell: (command) => shell.push(command), error: (message) => errors.push(message), connected: () => connections++ }, 10);
    // Nothing listens yet; the link keeps trying.
    await new Promise((resolve) => setTimeout(resolve, 30));
    link.send("dropped while not connected");

    const received: string[] = [];
    let client: Socket | null = null;
    const server = createServer((socket) => {
      client = socket;
      socket.on("data", (data) => received.push(...data.toString().split("\n").filter(Boolean)));
      socket.write(`${JSON.stringify({ device: "desktop", workspace: 1, workspaces: [1, 2], tiling: [], focused: null, windows: [] })}\n{"shell":"lau`);
      socket.write(`ncher"}\n{"error":"no window 4"}\n`);
    });
    server.listen(path);
    await until(() => views.length === 1 && shell.length === 1 && errors.length === 1);
    expect(shell).toEqual(["launcher"]);
    expect(errors).toEqual(["no window 4"]);
    link.send("focus 3");
    await until(() => received.length === 1);
    expect(received).toEqual(["focus 3"]);

    // The window manager restarting is followed.
    (client as Socket | null)?.destroy();
    await until(() => views.length === 2);
    // Each connection is told, so what the window manager forgot can be said again.
    expect(connections).toBe(2);
    link.close();
    server.close();
  });

  it("drops refusals when no one listens for them, and stops trying once closed", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "x-de-link-")), "wm.sock");
    const views: WmView[] = [];
    const server = createServer((socket) => {
      socket.write(`{"error":"no window 9"}\n${JSON.stringify({ device: "desktop", workspace: 1, workspaces: [1], tiling: [], focused: null, windows: [] })}\n`);
    });
    server.listen(path);
    const link = link_window_manager(path, { view: (view) => views.push(view), shell: () => undefined }, 10);
    await until(() => views.length === 1);
    link.close();
    server.close();

    // Closed while waiting to try again: the pending try is cancelled.
    const missing = join(mkdtempSync(join(tmpdir(), "x-de-link-")), "wm.sock");
    const waiting = link_window_manager(missing, { view: () => undefined, shell: () => undefined }, 10);
    await new Promise((resolve) => setTimeout(resolve, 25));
    waiting.close();
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
});
