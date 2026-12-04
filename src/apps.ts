// Finding an app to run and what its worker needs: an app folder, or a packaged app's launcher as X-WebView's wrap_app writes it.

import { existsSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import { find_app } from "@x-tech-laboratories/x-webview/cli";
import { read_app_info } from "@x-tech-laboratories/x-webview/runtime";

export interface AppLaunch {
  // The app's id in the shared window host, which also names where WebKit keeps its website data; the same name
  // X-WebView gives the app run alone, so the app keeps its data either way.
  id: string;
  name: string;
  app_path: string;
  // What the worker passes to x-webview's run_app, as the x-webview command would get them.
  args: string[];
  // Variables the worker sees on top of X-DE's own.
  environment: Record<string, string>;
}

// A packaged app is <package>/bin/<name>, with the app in <package>/lib/<name> and its prebuilt preloads in
// <package>/share/x-webview/preloads.
function packaged_layout(target: string): { app_path: string; launcher: string; preloads: string | null } | null {
  if (!existsSync(target) || !statSync(target).isFile() || basename(dirname(target)) !== "bin") return null;
  const root = dirname(dirname(target));
  const app_path = join(root, "lib", basename(target));
  if (!existsSync(join(app_path, "package.json"))) return null;
  const preloads = join(root, "share", "x-webview", "preloads");
  return { app_path, launcher: target, preloads: existsSync(preloads) ? preloads : null };
}

export function resolve_app(target: string): AppLaunch {
  const path = resolve(target);
  const packaged = packaged_layout(path);
  if (packaged) {
    const info = read_app_info(packaged.app_path);
    const environment: Record<string, string> = {
      X_WEBVIEW_PACKAGED_APP: packaged.app_path,
      X_WEBVIEW_APP_PATH: packaged.app_path,
      X_WEBVIEW_LAUNCHER: packaged.launcher,
    };
    if (packaged.preloads) environment.X_WEBVIEW_PRELOADS = packaged.preloads;
    return { id: info.name, name: info.name, app_path: packaged.app_path, args: [], environment };
  }
  const { app_path } = find_app(path);
  const info = read_app_info(app_path);
  return { id: info.name, name: info.name, app_path, args: [path], environment: { X_WEBVIEW_APP_PATH: app_path } };
}

// What a worker's process.env starts as: X-DE's own, less what only X-DE should see, plus the app's.
export function worker_environment(base: NodeJS.ProcessEnv, launch: AppLaunch): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) if (value !== undefined) environment[key] = value;
  // X-DE runs as plain Node through the x-webview command; an app seeing this would take itself for its own daemon.
  delete environment.ELECTRON_RUN_AS_NODE;
  // A packaged app run by X-DE has no launcher of its own unless its package gave one.
  delete environment.X_WEBVIEW_PACKAGED_APP;
  delete environment.X_WEBVIEW_PRELOADS;
  return { ...environment, ...launch.environment };
}
