// Finding an app to run and what its worker needs: an app folder, or a packaged app's launcher as WPE-Node's wrap_app writes it.

import { existsSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import { find_app } from "wpe-node/cli";
import { read_app_info } from "wpe-node/runtime";

export interface AppLaunch {
  // The app's id in the shared window host, which also names where WebKit keeps its website data; the same name
  // WPE-Node gives the app run alone, so the app keeps its data either way.
  id: string;
  name: string;
  app_path: string;
  // What the worker passes to wpe-node's run_app, as the wpe-node command would get them.
  args: string[];
  /** The folder the app was launched from, such as a launcher's; X-DE's own when unset. */
  cwd?: string;
  // Variables the worker sees on top of X-DE's own.
  environment: Record<string, string>;
  /** The environment of the launcher that handed the app over, which the worker starts from in place of X-DE's. */
  launcher_environment?: Record<string, string>;
}

/** What a worker takes from X-DE even when a launcher gave its own environment: where the session's display, bus and
 *  runtime folder are, and X-DE's daemon runner and window host settings. */
const session_variables = /^(XDG_RUNTIME_DIR|WAYLAND_DISPLAY|DISPLAY|DBUS_SESSION_BUS_ADDRESS|X_APP_DAEMON_RUNNER|WPE_NODE_.*)$/;

// A packaged app is <package>/bin/<name>, with the app in <package>/lib/<name> and its prebuilt preloads in
// <package>/share/wpe-node/preloads.
function packaged_layout(target: string): { app_path: string; launcher: string; preloads: string | null } | null {
  if (!existsSync(target) || !statSync(target).isFile() || basename(dirname(target)) !== "bin") return null;
  const root = dirname(dirname(target));
  const app_path = join(root, "lib", basename(target));
  if (!existsSync(join(app_path, "package.json"))) return null;
  const preloads = join(root, "share", "wpe-node", "preloads");
  return { app_path, launcher: target, preloads: existsSync(preloads) ? preloads : null };
}

export function resolve_app(target: string): AppLaunch {
  const path = resolve(target);
  const packaged = packaged_layout(path);
  if (packaged) {
    const info = read_app_info(packaged.app_path);
    const environment: Record<string, string> = {
      WPE_NODE_PACKAGED_APP: packaged.app_path,
      WPE_NODE_APP_PATH: packaged.app_path,
      WPE_NODE_LAUNCHER: packaged.launcher,
    };
    if (packaged.preloads) environment.WPE_NODE_PRELOADS = packaged.preloads;
    return { id: info.name, name: info.name, app_path: packaged.app_path, args: [], environment };
  }
  const { app_path } = find_app(path);
  const info = read_app_info(app_path);
  return { id: info.name, name: info.name, app_path, args: [path], environment: { WPE_NODE_APP_PATH: app_path } };
}

// What a worker's process.env starts as: X-DE's own, or the launcher's with the session's places from X-DE's, less what
// only X-DE should see, plus the app's.
export function worker_environment(base: NodeJS.ProcessEnv, launch: Pick<AppLaunch, "environment" | "launcher_environment">): Record<string, string> {
  const environment: Record<string, string> = {};
  if (launch.launcher_environment) {
    for (const [key, value] of Object.entries(launch.launcher_environment)) if (!session_variables.test(key)) environment[key] = value;
    for (const [key, value] of Object.entries(base)) if (value !== undefined && session_variables.test(key)) environment[key] = value;
  } else for (const [key, value] of Object.entries(base)) if (value !== undefined) environment[key] = value;
  // X-DE runs as plain Node through the wpe-node command; an app seeing this would take itself for its own daemon.
  delete environment.ELECTRON_RUN_AS_NODE;
  // A packaged app run by X-DE has no launcher of its own unless its package gave one.
  delete environment.WPE_NODE_PACKAGED_APP;
  delete environment.WPE_NODE_PRELOADS;
  return { ...environment, ...launch.environment };
}
