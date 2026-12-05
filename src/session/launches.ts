// The launch hand-off: X-DE listens where WPE-Node's `wpe-node` command looks for a platform's app runner, so an app
// started from a desktop file, autostart or a terminal opens in X-DE's shared window host, its main code in a worker,
// while the command stands for it until it ends. Only apps the user trusts run as workers; any other app is left to run
// itself, as it would with no runner listening.

import type { Socket } from "node:net";
import { join, resolve } from "node:path";

import type { AppLaunch } from "../apps.ts";
import type { RunningApp } from "../system.ts";
import { serve_lines, type LineServer } from "./line_server.ts";

/** One request per connection, one JSON line each way, as WPE-Node's README sets out. */
export interface LaunchRequest {
  v: 1;
  /** A packaged app's launcher, or the app's folder or main file, as the `wpe-node` command takes them. */
  target: string;
  args: string[];
  cwd: string;
  /** The launcher's environment, which a handed-over app starts from; X-DE's own when the launcher sends none. */
  env?: Record<string, string>;
}

export type LaunchReply = { started: string } | { ended: number } | { running: true } | { standalone: true } | { error: string };

export interface LaunchRunner {
  /** The trusted app a target names, or null when the app should run itself. */
  find(target: string): AppLaunch | null;
  running(id: string): boolean;
  open(launch: AppLaunch): RunningApp;
  /** A launcher ran an app X-DE does not trust on its own; the runner may offer to trust it. */
  untrusted?(target: string): void;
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
    request.args.every((arg) => typeof arg === "string") &&
    (request.env === undefined || (typeof request.env === "object" && request.env !== null && Object.values(request.env).every((value) => typeof value === "string")))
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
  const target = resolve(request.cwd, request.target);
  const launch = runner.find(target);
  // An app it does not trust the launcher runs itself, in a process of its own.
  if (!launch) {
    reply({ standalone: true });
    socket.end();
    runner.untrusted?.(target);
    return;
  }
  // A second launch reaches the running app through the app's own single-instance lock, as on any desktop.
  if (runner.running(launch.id)) {
    reply({ running: true });
    socket.end();
    return;
  }
  let app: RunningApp;
  try {
    app = runner.open({ ...launch, args: [...launch.args, ...request.args], cwd: request.cwd, ...(request.env ? { launcher_environment: request.env } : {}) });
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

/** Listens for launchers at the path, unless another app runner already does; then it resolves to null. */
export function serve_launches(path: string, runner: LaunchRunner): Promise<LineServer | null> {
  return serve_lines(path, (socket, line) => answer(socket, line, runner));
}
