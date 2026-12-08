#!/usr/bin/env node
// The x-de command. `x-de run <app>...` starts one window host and runs each app in it, its main code in a worker,
// until every app has ended. An app is an app folder or a packaged app's launcher. `x-de session [<app>...]` runs the
// desktop shell in that host, offering those apps, and `x-de wm` is the window manager river runs.

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { host_environment, rendering_mode, SharedHost, type SpawnHostOptions } from "wpe-node/host";

import { resolve_app } from "./apps.ts";
import type { DeviceClass } from "./shell/bridge.ts";
import { run_session } from "./session/session.ts";
import { trust_path, TrustStore } from "./session/trust.ts";
import { System } from "./system.ts";
import { parse_wm_arguments, start_window_manager, wm_usage } from "./wm/command.ts";

export const usage = [
  "usage: x-de run <app folder or packaged app launcher>...",
  "       x-de session [--device desktop|phone|glass] [<app folder or packaged app launcher>...]",
  "       x-de trust <app folder or packaged app launcher>",
  "       x-de untrust <app id>",
  "       x-de trusted",
  `       ${wm_usage.replace("usage: ", "")}`,
].join("\n");

// The shared host's own options: X-DE's environment, set up for the rendering mode WPE_NODE_RENDERING asks for.
export function host_options(environment: NodeJS.ProcessEnv): SpawnHostOptions {
  const module = environment.X_DE_SHELL_MODULE;
  return {
    host: environment.WPE_NODE_HOST ?? "wpe-node-host",
    environment: host_environment(environment, rendering_mode(environment.WPE_NODE_RENDERING), "x-de"),
    // X-DE's shell module, which gives the shell's windows their layer-shell and session-lock roles.
    ...(module ? { module } : {}),
  };
}

// Runs the apps in one host and settles with the highest exit code among them once all have ended.
export async function run(targets: string[], options: SpawnHostOptions = host_options(process.env)): Promise<number> {
  if (targets.length === 0) throw new Error(usage);
  const launches = targets.map(resolve_app);
  const ids = new Set(launches.map((launch) => launch.id));
  if (ids.size !== launches.length) throw new Error("Each app can run only once.");

  // Apps start while the window host does: each attach waits in the host's input until it reads it, so an app's own
  // startup overlaps the host's instead of following it.
  const shared = new SharedHost(options);
  const system = new System(shared);
  const stop = () => void system.stop();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    // A host that fails to start ends every app; the failure is what x-de reports, not how the apps ended.
    let host_failure: { error: unknown } | null = null;
    shared.ready.catch((error: unknown) => {
      host_failure = { error };
      void system.stop();
    });
    const codes = await Promise.all(launches.map((launch) => system.open(launch).ended));
    if (host_failure) throw (host_failure as { error: unknown }).error;
    return Math.max(0, ...codes);
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    shared.stop();
  }
}

// The apps X-DE trusts to run inside its own process, beside the ones a session offers.
export function trust_command(command: "trust" | "untrust" | "trusted", rest: string[], store: TrustStore, print: (line: string) => void = console.log): number {
  if (command === "trusted") {
    for (const app of store.list()) print(`${app.id}\t${app.target}`);
    return 0;
  }
  const [name] = rest;
  if (!name || rest.length !== 1) throw new Error(usage);
  if (command === "trust") {
    const launch = store.add(name);
    print(`${launch.name} now runs inside X-DE when launched.`);
    return 0;
  }
  if (store.remove(name)) {
    print(`${name} now runs on its own.`);
    return 0;
  }
  print(`${name} was not trusted.`);
  return 1;
}

export async function main(arguments_given: string[]): Promise<number> {
  const [command, ...rest] = arguments_given;
  if (command === "wm") {
    start_window_manager(parse_wm_arguments(rest));
    // The window manager runs until river ends the session and closes its connection.
    return new Promise<number>(() => {});
  }
  if (command === "session") {
    const { device, targets } = session_arguments(rest);
    return run_session(targets, host_options(process.env), undefined, device);
  }
  if (command === "trust" || command === "untrust" || command === "trusted") return trust_command(command, rest, new TrustStore(trust_path(process.env)));
  if (command !== "run") throw new Error(usage);
  return run(rest);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    },
  );
}

/** `x-de session`'s arguments: the device's kind, given with --device, and the apps to offer. */
export function session_arguments(rest: string[]): { device?: DeviceClass; targets: string[] } {
  const at = rest.indexOf("--device");
  if (at < 0) return { targets: rest };
  const device = rest[at + 1];
  if (device !== "desktop" && device !== "phone" && device !== "glass") throw new Error(`--device takes desktop, phone or glass, not ${device ?? "nothing"}`);
  return { device, targets: [...rest.slice(0, at), ...rest.slice(at + 2)] };
}
