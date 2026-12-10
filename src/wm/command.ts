// `x-de wm`: X-DE's window manager on its own, as river's init command (`river -c "x-de wm"`). Later X-DE's system
// process runs it beside the apps; on its own it lets the window manager be tried and checked first.

import { serve_control } from "./control.ts";
import { modifiers, WindowManager, default_bindings } from "./manager.ts";
import type { DeviceClass } from "./policy.ts";
import { RiverBackend } from "./river.ts";

export const wm_usage = "usage: x-de wm [--device desktop|phone|glass] [--modifier super|alt] [--tiling] [--log]";

export interface WmOptions {
  device: DeviceClass;
  modifier: number;
  tiling: boolean;
  log: boolean;
}

export function parse_wm_arguments(given: string[]): WmOptions {
  const options: WmOptions = { device: "desktop", modifier: modifiers.super, tiling: false, log: false };
  for (let index = 0; index < given.length; index++) {
    const flag = given[index];
    if (flag === "--tiling") options.tiling = true;
    else if (flag === "--log") options.log = true;
    else if (flag === "--device") {
      const device = given[++index];
      if (device !== "desktop" && device !== "phone" && device !== "glass") throw new Error(wm_usage);
      options.device = device;
    } else if (flag === "--modifier") {
      const name = given[++index];
      if (name !== "super" && name !== "alt") throw new Error(wm_usage);
      options.modifier = modifiers[name];
    } else throw new Error(wm_usage);
  }
  return options;
}

/** Starts the window manager on the river named by the environment; it runs until river ends the session. */
export function start_window_manager(options: WmOptions, backend?: RiverBackend): WindowManager {
  const log = options.log ? (event: string, data: object = {}) => console.log(JSON.stringify({ event, ...data })) : undefined;
  const on_failure = (error: Error) => {
    console.error(`x-de wm: ${error.message}`);
    process.exit(1);
  };
  const river = backend ?? new RiverBackend({ drag_modifier: options.modifier, borders: options.device === "desktop", park_pointer: options.device === "phone", on_failure, ...(log ? { log } : {}) });
  const bindings = options.device === "desktop" ? default_bindings(options.modifier) : [];
  const manager = new WindowManager(river, options.device, { tiling: options.tiling ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [], bindings, ...(log ? { log } : {}) });
  if (!backend) serve_control(manager);
  return manager;
}
