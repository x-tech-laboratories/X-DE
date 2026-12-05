// The system process's end of the window manager's control socket: the windows and workspaces as they change, the
// commands meant for the shell, and a way to send commands. It keeps trying until the window manager is listening, and
// again if the window manager restarts, so X-DE and its window manager may start in either order.

import { createConnection, type Socket } from "node:net";

import type { WmView } from "../wm/control.ts";

export interface WmLinkEvents {
  view(view: WmView): void;
  shell(command: string): void;
  /** The link reached the window manager, the first time or after it restarted, which forgets what it was told. */
  connected?(): void;
  /** A command the window manager refused, such as one naming a window that has gone. */
  error?(message: string): void;
}

export interface WmLink {
  send(command: string): void;
  close(): void;
}

export function link_window_manager(path: string, events: WmLinkEvents, retry_ms = 500): WmLink {
  let socket: Socket | null = null;
  let closed = false;
  let timer: NodeJS.Timeout | null = null;

  const connect = () => {
    timer = null;
    if (closed) return;
    const attempt = createConnection(path);
    let pending = "";
    attempt.on("connect", () => {
      socket = attempt;
      events.connected?.();
    });
    attempt.on("data", (data) => {
      pending += data.toString("utf8");
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines.filter((text) => text.trim())) {
        const message = JSON.parse(line) as WmView | { shell: string } | { error: string };
        if ("shell" in message) events.shell(message.shell);
        else if ("error" in message) events.error?.(message.error);
        else events.view(message);
      }
    });
    // A refused or lost connection is tried again; close comes after error, so it alone schedules the retry.
    attempt.on("error", () => undefined);
    attempt.on("close", () => {
      if (socket === attempt) socket = null;
      if (!closed && !timer) timer = setTimeout(connect, retry_ms);
    });
  };
  connect();

  return {
    send(command) {
      socket?.write(`${command}\n`);
    },
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      socket?.destroy();
    },
  };
}
