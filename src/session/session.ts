// `x-de session`: X-DE's desktop on a compositor whose window manager is `x-de wm`. One window host holds the shell and
// every app; the shell runs in a worker like an app, and the apps it starts run in workers of their own.

import { fileURLToPath } from "node:url";
import { MessageChannel, Worker } from "node:worker_threads";

import { serve_port } from "wpe-node/worker";
import { SharedHost, type SpawnHostOptions } from "wpe-node/host";

import { resolve_app, type AppLaunch } from "../apps.ts";
import type { AppInfo } from "../shell/bridge.ts";
import { System } from "../system.ts";
import { shell_files, type ShellOptions, type ShellRequest } from "./shell_main.ts";

const shell_thread = new URL(import.meta.url.endsWith(".ts") ? "./shell_thread.ts" : "./shell_thread.js", import.meta.url);
const shell_package = fileURLToPath(new URL("../../shell/surface", import.meta.url));

/** The apps a session offers, from their folders or launchers, as the shell lists them. */
export function session_apps(targets: string[]): { launches: Map<string, AppLaunch>; apps: AppInfo[] } {
  const launches = new Map<string, AppLaunch>();
  for (const target of targets) {
    const launch = resolve_app(target);
    launches.set(launch.id, launch);
  }
  const apps = [...launches.values()].map((launch) => ({ id: launch.id, name: launch.name, home: null, input: ["pointer", "keyboard"], system: false }));
  return { launches, apps };
}

/** Runs the shell and the apps it starts until the shell ends. */
export async function run_session(targets: string[], host: SpawnHostOptions): Promise<number> {
  const { launches, apps } = session_apps(targets);
  const shared = new SharedHost(host);
  const system = new System(shared);

  const connection = shared.connect("x-de-shell", "X-DE shell");
  const { port1, port2 } = new MessageChannel();
  serve_port(connection, port1);
  const options: ShellOptions = { apps, ...shell_files() };
  const shell = new Worker(shell_thread, {
    workerData: { port: port2, options },
    transferList: [port2],
    env: { ...process.env, WPE_NODE_APP_PATH: shell_package },
    name: "x-de-shell",
  });
  shell.on("error", (error) => console.error("[x-de] the shell failed:", error));
  shell.on("message", (request: ShellRequest) => {
    const launch = launches.get(request.launch);
    if (!launch) return console.error(`[x-de] no app named ${request.launch} to start`);
    if (system.running.includes(launch.id)) return;
    system.open(launch);
  });

  const ended = new Promise<number>((resolve) => shell.once("exit", resolve));
  const stop = () => void shell.terminate();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    return await ended;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    connection.end();
    port1.close();
    await system.stop();
  }
}
