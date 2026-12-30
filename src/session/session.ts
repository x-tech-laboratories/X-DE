// `x-de session`: X-DE's desktop on a compositor whose window manager is `x-de wm`. One window host holds the shell and
// every app; the shell runs in a worker like an app, and the apps it starts run in workers of their own.

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MessageChannel, Worker } from "node:worker_threads";

import { serve_port } from "wpe-node/worker";
import { SharedHost, type SpawnHostOptions } from "wpe-node/host";

import { resolve_app, type AppLaunch } from "../apps.ts";
import type { AppInfo, DeviceClass } from "../shell/bridge.ts";
import { System, type DesktopServices } from "../system.ts";
import { follow_launcher_counts } from "../launcher_counts.ts";
import { serve_notify_bus } from "../notify_bus.ts";
import type { DriverEvent } from "../driver/protocol.ts";
import { widgets_argument } from "@x-tech-laboratories/x-app/app/widget_windows";

import { AppWidgets, widget_offers_path, WidgetOffers } from "./app_widgets.ts";
import { follow_camera_button } from "./camera_button.ts";
import { GlassDisplay } from "./glass_display.ts";
import { launch_socket_path, serve_launches } from "./launches.ts";
import { serve_lines, type LineServer } from "./line_server.ts";
import { answer_daemon_request, DAEMON_RUNNER_VARIABLE, daemon_runner_path, DaemonRunner } from "../daemons.ts";
import { shell_files, type ShellNews, type ShellOptions, type ShellRequest } from "./shell_main.ts";
import { shell_app_id } from "./state.ts";
import { trust_client, trust_path, TrustOffers, TrustStore } from "./trust.ts";

const shell_thread = new URL(import.meta.url.endsWith(".ts") ? "./shell_thread.ts" : "./shell_thread.js", import.meta.url);
const shell_package = fileURLToPath(new URL("../../shell/surface", import.meta.url));

/** The apps a session offers, from their folders or launchers, and the apps the user trusts, as the shell lists them.
 *  On Glass an app the session was given counts as taking the touchpad, since it was chosen for that device. */
export function session_apps(targets: string[], trusted: AppLaunch[] = [], device?: DeviceClass): { launches: Map<string, AppLaunch>; apps: AppInfo[] } {
  const launches = new Map<string, AppLaunch>();
  for (const target of targets) {
    const launch = resolve_app(target);
    launches.set(launch.id, launch);
  }
  const chosen = new Set(launches.keys());
  for (const launch of trusted) if (!launches.has(launch.id)) launches.set(launch.id, launch);
  const apps = [...launches.values()].map((launch) => ({ id: launch.id, name: launch.name, home: null, input: ["pointer", "keyboard", ...(device === "glass" && chosen.has(launch.id) ? ["touchpad"] : [])], system: false, icon: app_icon(launch.app_path) }));
  return { launches, apps };
}

/** The icon an X-app ships, by X-App's app_icons: resources/icon.png in its folder, or beside a packaged app's
 *  resources; null when there is none, and the shell draws the X-Tech hexagon. */
export function app_icon(app_path: string): string | null {
  const folders = [app_path, dirname(app_path), join(app_path, "..", "..")];
  for (const folder of folders) {
    for (const name of ["resources/icon.png", "resources/icon.svg", "icon.png"]) {
      const path = join(folder, name);
      if (existsSync(path)) return path;
    }
  }
  return null;
}

/** The trusted app a launcher's target names: one the session offers or the user trusts, at the same place, so an app
 *  of the same name elsewhere runs itself. */
export function trusted_launch(launches: Map<string, AppLaunch>, target: string): AppLaunch | null {
  let launch: AppLaunch;
  try {
    launch = resolve_app(target);
  } catch {
    return null;
  }
  const trusted = launches.get(launch.id);
  return trusted && trusted.app_path === launch.app_path ? trusted : null;
}

/** A socket X-DE would not open, in a folder another user could reach: said, and left closed. */
function refused(error: unknown): undefined {
  console.error(`[x-de] ${error instanceof Error ? error.message : String(error)}`);
  return undefined;
}

/** Runs the shell and the apps it or a launcher starts until the shell ends. */
export async function run_session(targets: string[], host: SpawnHostOptions, store = new TrustStore(trust_path(process.env)), device?: DeviceClass, camera_button = follow_camera_button): Promise<number> {
  // The trusted apps are read again each time they matter, so an app trusted with `x-de trust` counts at once.
  const current = () => session_apps(targets, store.launches(), device);
  const { apps } = current();
  const shared = new SharedHost(host);
  // The trusted apps' daemons run as workers too, when their windows ask through X-App's start_daemon.
  const daemons = new DaemonRunner(() => [...current().launches.values()].map((launch) => launch.app_path));
  const daemon_socket = daemon_runner_path(process.env);
  const daemon_server = daemon_socket ? await serve_lines(daemon_socket, (socket, line) => answer_daemon_request(socket, line, daemons)).catch(refused) : null;
  if (daemon_socket && daemon_server === null) console.error(`[x-de] another daemon runner answers at ${daemon_socket}; apps start their own daemons`);
  // The apps' platform drivers reach the shell, which shows their notifications, tray items and counts, through this process.
  const replies = new Map<string, (event: DriverEvent) => void>();
  // Apps start only once the shell runs, so the shell is there for their first request.
  const tell_shell = (item: ShellNews) => shell.postMessage(item);
  // On Glass one window has the display at a time; elsewhere the compositor shows them all.
  const display = device === "glass" ? new GlassDisplay(shell_app_id, { returned: () => tell_shell({ home: true }), page_died: (app_id) => end_app(app_id) }) : null;
  const services: DesktopServices = {
    connect: (app_id, connection) => display?.connect(app_id, connection) ?? connection,
    request(app_id, request, reply) {
      replies.set(app_id, reply);
      tell_shell({ app_request: { app_id, request } });
    },
    message: (app_id, message) => app_widgets.message(app_id, message),
    ended(app_id) {
      replies.delete(app_id);
      app_widgets.ended(app_id);
      tell_shell({ app_ended: app_id });
    },
  };
  const system = new System(shared, daemon_server && daemon_socket ? { ...process.env, [DAEMON_RUNNER_VARIABLE]: daemon_socket } : process.env, services);

  // An app whose page died is ended, so its next launch starts it afresh; one asked for before it has ended waits for that.
  const ending = new Map<string, Promise<void>>();
  const end_app = (app_id: string) => {
    console.error(`[x-de] the page of ${app_id} died; the app is ended`);
    ending.set(app_id, system.end(app_id).finally(() => ending.delete(app_id)));
  };

  // The apps' widgets in the sidebar, drawn by windows of the apps' own.
  const widget_offers = new WidgetOffers(widget_offers_path(process.env));
  const tell_widgets = () => tell_shell({ app_widgets: widget_offers.for_sidebar(current().apps) });
  const app_widgets: AppWidgets = new AppWidgets({
    running: (app_id) => system.running.includes(app_id),
    send: (app_id, message) => system.send(app_id, message),
    start(app_id) {
      const launch = current().launches.get(app_id);
      if (launch) system.open({ ...launch, args: [...launch.args, widgets_argument] });
    },
    offered(app_id, offer) {
      widget_offers.set(app_id, offer);
      tell_widgets();
    },
  });

  const shell_connection = shared.connect(shell_app_id, "X-DE shell");
  const connection = display?.connect(shell_app_id, shell_connection) ?? shell_connection;
  const { port1, port2 } = new MessageChannel();
  serve_port(connection, port1);
  const options: ShellOptions = { apps, ...shell_files(), ...(device ? { device } : {}) };
  const shell = new Worker(shell_thread, {
    workerData: { port: port2, options },
    transferList: [port2],
    env: { ...process.env, WPE_NODE_APP_PATH: shell_package },
    name: shell_app_id,
  });
  shell.on("error", (error) => console.error("[x-de] the shell failed:", error));
  shell.on("message", (request: ShellRequest) => {
    if ("app_event" in request) {
      replies.get(request.app_event.app_id)?.(request.app_event.event);
      return;
    }
    if ("trust_answer" in request) {
      offers.answer(request.trust_answer.offer, request.trust_answer.trust);
      return;
    }
    if ("app_widgets" in request) return app_widgets.want(request.app_widgets);
    if ("untrust" in request) {
      // A running app keeps running in its worker until it ends; its next launch runs it on its own.
      if (store.remove(request.untrust)) trust_changed();
      return;
    }
    if ("home" in request) return display?.home();
    const launch = current().launches.get(request.launch);
    if (!launch) {
      if (display) tell_shell({ home: true });
      return console.error(`[x-de] no app named ${request.launch} to start`);
    }
    const start = () => {
      display?.open(launch.id);
      if (system.running.includes(launch.id)) app_widgets.open_app(launch.id);
      else system.open(launch);
    };
    const end = ending.get(launch.id);
    if (end) void end.then(start);
    else start();
  });

  // Programs that notify through the session bus, X-App's daemons among them, reach the shell the same way, each kept
  // apart from its app's window by a client name of its own.
  const app_named = (name: string) => current().apps.find((app) => app.id === name || app.name.toLowerCase() === name.toLowerCase())?.id ?? name;
  const notify_bus = await serve_notify_bus({
    request(app_name, request, reply) {
      const client = `bus:${app_name}`;
      replies.set(client, reply);
      tell_shell({ app_request: { app_id: app_named(app_name), request, client } });
    },
  });
  if (notify_bus === null) console.error("[x-de] another notification service runs on the session bus; programs' notifications go there");
  // The counts other programs put on their icons reach the shell as an app's own does, each kept under its sender.
  const launcher_counts = follow_launcher_counts(({ app_name, sender, count }) => {
    tell_shell({ app_request: { app_id: app_name, request: { badge: "set", count }, client: `count:${sender}/${app_name}` } });
  });
  // An app a launcher ran on its own, X-DE offers to trust; once trusted, the shell lists it and it runs inside X-DE.
  // Settings lists the trusted apps, and untrusting one there takes it out of the shell's apps.
  const trust_changed = () => {
    tell_shell({ apps: current().apps });
    tell_shell({ trusted: store.infos() });
    tell_widgets();
  };
  tell_shell({ trusted: store.infos() });
  tell_widgets();
  const offers = new TrustOffers(store, tell_shell, trust_changed);
  replies.set(trust_client, offers.event);
  const socket = launch_socket_path(process.env);
  const launch_server: LineServer | null | undefined = socket
    ? await serve_launches(socket, {
        find: (target) => trusted_launch(current().launches, target),
        running: (id) => system.running.includes(id),
        open: (launch) => system.open(launch),
        untrusted: (target) => offers.offer(target),
      }).catch(refused)
    : null;
  if (socket && launch_server === null) console.error(`[x-de] another app runner answers at ${socket}; launchers will not reach this session`);

  // The button reaches X-DE whatever window has the display, and leaves the app in it running.
  const home_button = display ? camera_button(() => display.home()) : null;

  const ended = new Promise<number>((resolve) => shell.once("exit", resolve));
  // The shell first stops the programs it follows the quick settings through, which outlive a worker ended at once.
  const stop = () => {
    tell_shell({ stop: true });
    setTimeout(() => void shell.terminate(), 200).unref();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    return await ended;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    home_button?.close();
    launch_server?.close();
    notify_bus?.close();
    launcher_counts.close();
    daemon_server?.close();
    connection.end();
    port1.close();
    await system.stop();
    await daemons.stop();
  }
}
