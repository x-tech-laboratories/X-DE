// X-DE's daemon runner: an X-App app's window asks it, through X-App's start_daemon, to run the app's daemon, which then
// runs as a worker of the system process, as the app's own main code does, instead of a Node process of its own. Only
// the apps the user trusts get the runner's socket, and only a daemon inside one of their folders runs here; anything
// else is left to the window, which starts it as it would on any desktop. A daemon keeps running when its window
// closes, as a daemon of its own would, until the session ends.

import { createWriteStream, mkdirSync, realpathSync } from "node:fs";
import type { Socket } from "node:net";
import { dirname, isAbsolute, join, sep } from "node:path";
import { Worker } from "node:worker_threads";

import { daemon_build_id, is_answering } from "@x-tech-laboratories/x-app/local_daemon";

import { worker_environment } from "./apps.ts";

/** The variable X-App's start_daemon reads the runner's socket from. */
export const DAEMON_RUNNER_VARIABLE = "X_APP_DAEMON_RUNNER";

/** One request per connection, one JSON line each way, as X-App's ask_daemon_runner sends it. */
export interface DaemonRunRequest {
  v: 1;
  script: string;
  args: string[];
  env: Record<string, string>;
  socket_path: string;
  log_file: string;
  replace_other_build: boolean;
}

export type DaemonRunReply = { started: true } | { replaced: true } | { running: true } | { standalone: true } | { error: string };

export function daemon_runner_path(environment: NodeJS.ProcessEnv): string | null {
  const runtime = environment.XDG_RUNTIME_DIR;
  return runtime ? join(runtime, "x-de", "daemons.sock") : null;
}

// Run from source in tests the worker's entry is .ts, and built it is .js.
const daemon_thread = new URL(import.meta.url.endsWith(".ts") ? "./daemon_thread.ts" : "./daemon_thread.js", import.meta.url);

function is_request(value: unknown): value is DaemonRunRequest {
  if (typeof value !== "object" || value === null) return false;
  const request = value as Record<string, unknown>;
  const strings = (list: unknown) => Array.isArray(list) && list.every((item) => typeof item === "string");
  const env = request.env;
  return (
    request.v === 1 &&
    typeof request.script === "string" &&
    typeof request.socket_path === "string" &&
    typeof request.log_file === "string" &&
    typeof request.replace_other_build === "boolean" &&
    strings(request.args) &&
    typeof env === "object" &&
    env !== null &&
    Object.values(env).every((item) => typeof item === "string")
  );
}

function real(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

interface RunningDaemon {
  worker: Worker;
  build: string | null;
  ended: Promise<void>;
}

export class DaemonRunner {
  #folders: () => string[];
  #environment: NodeJS.ProcessEnv;
  /** The daemons this runner started, by the socket each answers on. */
  #running = new Map<string, RunningDaemon>();

  /** `folders` names the trusted apps' folders, as they are now. */
  constructor(folders: () => string[], environment: NodeJS.ProcessEnv = process.env) {
    this.#folders = folders;
    this.#environment = environment;
  }

  get sockets(): string[] {
    return [...this.#running.keys()];
  }

  /** Whether the script lies in a trusted app's folder. */
  trusts(script: string): boolean {
    const found = isAbsolute(script) ? real(script) : null;
    if (!found) return false;
    return this.#folders().some((folder) => {
      const root = real(folder);
      return root !== null && found.startsWith(root + sep);
    });
  }

  async answer(request: unknown): Promise<DaemonRunReply> {
    if (!is_request(request)) return { error: "X-DE could not read the daemon request." };
    if (!this.trusts(request.script)) return { standalone: true };
    const build = daemon_build_id(request.script);
    const ours = this.#running.get(request.socket_path);
    if (ours) {
      if (!request.replace_other_build || ours.build === build) return { running: true };
      await this.#stop(request.socket_path, ours);
      this.#start(request, build);
      return { replaced: true };
    }
    // A daemon this runner did not start, such as one from before the session, is the window's to replace.
    if (await is_answering(request.socket_path)) return request.replace_other_build ? { standalone: true } : { running: true };
    this.#start(request, build);
    return { started: true };
  }

  #start(request: DaemonRunRequest, build: string | null): void {
    mkdirSync(dirname(request.log_file), { recursive: true });
    const log = createWriteStream(request.log_file, { flags: "a" });
    const worker = new Worker(daemon_thread, {
      workerData: { script: request.script, args: request.args },
      env: { ...worker_environment(this.#environment, { environment: {} }), ...request.env },
      stdout: true,
      stderr: true,
      name: `daemon ${request.socket_path}`,
    });
    worker.stdout.pipe(log, { end: false });
    worker.stderr.pipe(log, { end: false });
    worker.on("error", (error) => log.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`));
    const ended = new Promise<void>((done) => {
      worker.once("exit", () => {
        if (this.#running.get(request.socket_path)?.worker === worker) this.#running.delete(request.socket_path);
        log.end();
        done();
      });
    });
    this.#running.set(request.socket_path, { worker, build, ended });
  }

  async #stop(socket_path: string, daemon: RunningDaemon): Promise<void> {
    this.#running.delete(socket_path);
    await daemon.worker.terminate();
    await daemon.ended;
  }

  /** Ends every daemon it started. */
  async stop(): Promise<void> {
    await Promise.all([...this.#running].map(([socket_path, daemon]) => this.#stop(socket_path, daemon)));
  }
}

/** Answers one window's request on its connection. */
export function answer_daemon_request(socket: Socket, line: string, runner: DaemonRunner): void {
  let request: unknown;
  try {
    request = JSON.parse(line);
  } catch {
    request = null;
  }
  void runner.answer(request).then(
    (reply) => socket.end(`${JSON.stringify(reply)}\n`),
    (error: unknown) => socket.end(`${JSON.stringify({ error: error instanceof Error ? error.message : String(error) })}\n`),
  );
}
