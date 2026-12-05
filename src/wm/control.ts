// The window manager's door for the shell: a Unix socket at $XDG_RUNTIME_DIR/x-de/wm.sock. Each client gets the
// windows and workspaces as a JSON line at once and after every change, and `{"shell": "launcher"}` lines for the
// commands meant for the shell, such as a key binding's `launcher` or `launch <app>` for an app `show` found no window
// of. Clients may send commands, one per line, such as `focus 3`, `send 3 2`, `workspace 2` or `show x-tasks`. X-DE's
// system process connects here for the shell's bridge.

import { mkdirSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { dirname, join } from "node:path";

import type { WindowManager } from "./manager.ts";
import type { WmState } from "./policy.ts";

/** What the shell sees of the window manager: the shapes its bridge works in. */
export interface WmView {
  device: string;
  workspace: number;
  /** Workspaces with windows, the current one, and the next empty one for the overview's "+". */
  workspaces: number[];
  tiling: number[];
  focused: number | null;
  /** Window ids from the bottom of the stack to the top, so the last is the one used most recently. */
  stack: number[];
  windows: { id: number; app_id: string; title: string; workspace: number; floating: boolean; minimized: boolean; fullscreen: boolean; maximized: boolean }[];
}

export function view_of(state: WmState): WmView {
  const used = new Set([state.workspace, ...state.windows.map((window) => window.workspace)]);
  const workspaces = [...used].sort((a, b) => a - b);
  return {
    device: state.device,
    workspace: state.workspace,
    workspaces: [...workspaces, Math.max(...workspaces) + 1],
    tiling: state.tiling,
    focused: state.focused,
    stack: state.stack,
    windows: state.windows.map(({ id, app_id, title, workspace, floating, minimized, fullscreen, maximized }) => ({ id, app_id, title, workspace, floating, minimized, fullscreen, maximized })),
  };
}

export function control_path(environment: NodeJS.ProcessEnv = process.env): string {
  return join(environment.XDG_RUNTIME_DIR ?? "/tmp", "x-de", "wm.sock");
}

/** Serves the window manager on `path`; the returned server closes it. */
export function serve_control(manager: WindowManager, path: string = control_path()): Server {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  rmSync(path, { force: true });
  const clients = new Set<Socket>();
  const send = (socket: Socket) => socket.write(`${JSON.stringify(view_of(manager.snapshot))}\n`);
  const stop_listening = manager.subscribe(() => {
    for (const client of clients) send(client);
  });
  const stop_hearing = manager.on_shell_command((command) => {
    for (const client of clients) client.write(`${JSON.stringify({ shell: command })}\n`);
  });
  const server = createServer((socket) => {
    clients.add(socket);
    send(socket);
    let pending = "";
    socket.on("data", (data) => {
      pending += data.toString("utf8");
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines.map((text) => text.trim()).filter(Boolean)) {
        try {
          manager.run(line);
        } catch (error) {
          socket.write(`${JSON.stringify({ error: (error as Error).message })}\n`);
        }
      }
    });
    socket.on("close", () => clients.delete(socket));
    socket.on("error", () => clients.delete(socket));
  });
  server.on("close", () => {
    stop_listening();
    stop_hearing();
  });
  server.listen(path);
  return server;
}
