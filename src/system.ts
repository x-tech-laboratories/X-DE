// X-DE's system process: one window host shared by every app, and each app's main code in a worker of its own.

import { MessageChannel, Worker } from "node:worker_threads";

import type { HostConnection, SharedHost } from "wpe-node/host";
import { serve_port } from "wpe-node/worker";

import { worker_environment, type AppLaunch } from "./apps.ts";
import type { DriverEvent, DriverRequest } from "./driver/protocol.ts";

// Run from source in tests the worker's entry is .ts, and built it is .js.
const app_thread = new URL(import.meta.url.endsWith(".ts") ? "./app_thread.ts" : "./app_thread.js", import.meta.url);

export interface RunningApp {
  readonly id: string;
  // Settles with the worker's exit code once the app has ended and left the window host.
  readonly ended: Promise<number>;
  /** Sends the app's main code a message over its worker's port. */
  send(message: unknown): void;
  stop(): Promise<void>;
}

/** What answers the apps' platform driver: their notifications, tray items and icons' counts. */
export interface DesktopServices {
  /** Stands between an app and the window host, giving the connection the app uses in place of its own. */
  connect?(app_id: string, connection: HostConnection): HostConnection;
  /** One request from an app; `reply` sends an event back to it while it runs. */
  request(app_id: string, request: DriverRequest, reply: (event: DriverEvent) => void): void;
  /** The app ended: whatever it showed that cannot outlive it goes. */
  ended(app_id: string): void;
  /** What the app's own main code told the desktop over its worker's port, such as the widgets it offers. */
  message?(app_id: string, message: unknown): void;
}

export class System {
  #shared: SharedHost;
  #apps = new Map<string, RunningApp>();
  #environment: NodeJS.ProcessEnv;
  #services: DesktopServices | null;

  constructor(shared: SharedHost, environment: NodeJS.ProcessEnv = process.env, services: DesktopServices | null = null) {
    this.#shared = shared;
    this.#environment = environment;
    this.#services = services;
  }

  get running(): string[] {
    return [...this.#apps.keys()];
  }

  // Attaches the app to the shared host and starts its main code in a worker that reaches its session through a port.
  open(launch: AppLaunch): RunningApp {
    if (this.#apps.has(launch.id)) throw new Error(`${launch.name} is already running.`);
    const services = this.#services;
    const own_connection = this.#shared.connect(launch.id, launch.name);
    const connection = services?.connect?.(launch.id, own_connection) ?? own_connection;
    const { port1, port2 } = new MessageChannel();
    serve_port(connection, port1);
    // The app's platform driver reaches the desktop's services over a port of its own.
    const driver = services ? new MessageChannel() : null;
    if (services && driver) {
      const reply = (event: DriverEvent) => driver.port1.postMessage(event);
      driver.port1.on("message", (request: DriverRequest) => services.request(launch.id, request, reply));
    }

    const worker = new Worker(app_thread, {
      workerData: { port: port2, driver_port: driver?.port2, args: launch.args, cwd: launch.cwd },
      transferList: driver ? [port2, driver.port2] : [port2],
      env: worker_environment(this.#environment, launch),
      name: launch.id,
    });
    if (services?.message) worker.on("message", (message: unknown) => services.message?.(launch.id, message));
    worker.on("error", (error) => console.error(`[x-de] ${launch.name} failed:`, error));

    const ended = new Promise<number>((resolve) => {
      worker.once("exit", (code) => {
        // An app that ended without quitting, or crashed, still leaves the host, so its windows close.
        connection.end();
        port1.close();
        driver?.port1.close();
        this.#apps.delete(launch.id);
        services?.ended(launch.id);
        resolve(code);
      });
    });
    const app: RunningApp = {
      id: launch.id,
      ended,
      send: (message) => worker.postMessage(message),
      stop: async () => {
        await worker.terminate();
        await ended;
      },
    };
    this.#apps.set(launch.id, app);
    return app;
  }

  send(app_id: string, message: unknown): void {
    this.#apps.get(app_id)?.send(message);
  }

  /** Ends one app, settling once it has left the window host. */
  async end(app_id: string): Promise<void> {
    await this.#apps.get(app_id)?.stop();
  }

  // Ends every app, then the window host.
  async stop(): Promise<void> {
    await Promise.all([...this.#apps.values()].map((app) => app.stop()));
    this.#shared.stop();
  }
}
