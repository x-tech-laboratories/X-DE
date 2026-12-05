// The launch hand-off: X-DE listens where WPE-Node's `wpe-node` command looks for a platform's app runner, so an app
// started from a desktop file, autostart or a terminal opens in X-DE's shared window host, its main code in a worker,
// while the command stands for it until it ends. Only apps the user trusts run as workers; any other app is left to run
// itself, as it would with no runner listening.

import { existsSync, mkdirSync, rmSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { dirname, join, resolve } from "node:path";

import type { AppLaunch } from "../apps.ts";
import type { RunningApp } from "../system.ts";

/** One request per connection, one JSON line each way, as WPE-Node's README sets out. */
export interface LaunchRequest {
  v: 1;
  /** A packaged app's launcher, or the app's folder or main file, as the `wpe-node` command takes them. */
  target: string;
  args: string[];
  cwd: string;
}

export type LaunchReply = { started: string } | { ended: number } | { running: true } | { error: string };

export interface LaunchRunner {
  /** The trusted app a target names, or null when the app should run itself. */
  find(target: string): AppLaunch | null;
  running(id: string): boolean;
  open(launch: AppLaunch): RunningApp;
}

export function launch_socket_path(environment: NodeJS.ProcessEnv): string | null {
  const runtime = environment.XDG_RUNTIME_DIR;
  return runtime ? join(runtime, "wpe-node", "launch.sock") : null;
}

function is_request(value: unknown): value is LaunchRequest {
  if (typeof value !== "object" || value === null) return false;
  const request = value as Record<string, unknown>;
  return (
    request.v === 1 &&
    typeof request.target === "string" &&
    typeof request.cwd === "string" &&
    Array.isArray(request.args) &&
    request.args.every((arg) => typeof arg === "string")
  );
}

/** Answers one launcher: runs a trusted app and reports its end, or leaves the app to run itself. */
export function answer(socket: Socket, line: string, runner: LaunchRunner): void {
  const reply = (message: LaunchReply) => socket.write(`${JSON.stringify(message)}\n`);
  let request: unknown;
  try {
    request = JSON.parse(line);
  } catch {
    request = null;
  }
  if (!is_request(request)) {
    reply({ error: "X-DE could not read the launch request." });
    socket.end();
    return;
  }
  const launch = runner.find(resolve(request.cwd, request.target));
  // Closing before an answer leaves the app to the launcher, which runs it in a process of its own.
  if (!launch) return void socket.end();
  // A second launch reaches the running app through the app's own single-instance lock, as on any desktop.
  if (runner.running(launch.id)) {
    reply({ running: true });
    socket.end();
    return;
  }
  let app: RunningApp;
  try {
    app = runner.open({ ...launch, args: [...launch.args, ...request.args] });
  } catch (error) {
    reply({ error: error instanceof Error ? error.message : String(error) });
    socket.end();
    return;
  }
  reply({ started: app.id });
  void app.ended.then((code) => {
    if (socket.destroyed) return;
    reply({ ended: code });
    socket.end();
  });
}

/** Whether another app runner already answers at the path; a socket file it left behind refuses the connection. */
function answered(path: string): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect(path);
    socket.once("connect", () => {
      socket.destroy();
      done(true);
    });
    socket.once("error", () => done(false));
  });
}

export interface LaunchServer {
  /** Stops taking launches; launchers already answered keep waiting for their apps to end. */
  close(): void;
}

/** Listens for launchers at the path, unless another app runner already does; then it resolves to null. */
export async function serve_launches(path: string, runner: LaunchRunner): Promise<LaunchServer | null> {
  if (existsSync(path)) {
    if (await answered(path)) return null;
    rmSync(path, { force: true });
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const server: Server = createServer((socket) => {
    socket.setEncoding("utf8");
    socket.on("error", () => undefined);
    let buffer = "";
    const read = (chunk: string) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline < 0) return;
      socket.off("data", read);
      answer(socket, buffer.slice(0, newline), runner);
    };
    socket.on("data", read);
  });
  await new Promise<void>((listening, failed) => {
    server.once("error", failed);
    server.listen(path, () => listening());
  });
  return {
    close: () => {
      server.close();
      rmSync(path, { force: true });
    },
  };
}
