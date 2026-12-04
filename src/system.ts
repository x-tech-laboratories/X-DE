// X-DE's system process: one window host shared by every app, and each app's main code in a worker of its own.

import { MessageChannel, Worker } from "node:worker_threads";

import type { SharedHost } from "@x-tech-laboratories/x-webview/host";
import { serve_port } from "@x-tech-laboratories/x-webview/worker";

import { worker_environment, type AppLaunch } from "./apps.ts";

// Run from source in tests the worker's entry is .ts, and built it is .js.
const app_thread = new URL(import.meta.url.endsWith(".ts") ? "./app_thread.ts" : "./app_thread.js", import.meta.url);

export interface RunningApp {
  readonly id: string;
  // Settles with the worker's exit code once the app has ended and left the window host.
  readonly ended: Promise<number>;
  stop(): Promise<void>;
}

export class System {
  #shared: SharedHost;
  #apps = new Map<string, RunningApp>();
  #environment: NodeJS.ProcessEnv;

  constructor(shared: SharedHost, environment: NodeJS.ProcessEnv = process.env) {
    this.#shared = shared;
    this.#environment = environment;
  }

  get running(): string[] {
    return [...this.#apps.keys()];
  }

  // Attaches the app to the shared host and starts its main code in a worker that reaches its session through a port.
  open(launch: AppLaunch): RunningApp {
    if (this.#apps.has(launch.id)) throw new Error(`${launch.name} is already running.`);
    const connection = this.#shared.connect(launch.id, launch.name);
    const { port1, port2 } = new MessageChannel();
    serve_port(connection, port1);

    const worker = new Worker(app_thread, {
      workerData: { port: port2, args: launch.args },
      transferList: [port2],
      env: worker_environment(this.#environment, launch),
      name: launch.id,
    });
    worker.on("error", (error) => console.error(`[x-de] ${launch.name} failed:`, error));

    const ended = new Promise<number>((resolve) => {
      worker.once("exit", (code) => {
        // An app that ended without quitting, or crashed, still leaves the host, so its windows close.
        connection.end();
        port1.close();
        this.#apps.delete(launch.id);
        resolve(code);
      });
    });
    const app: RunningApp = {
      id: launch.id,
      ended,
      stop: async () => {
        await worker.terminate();
        await ended;
      },
    };
    this.#apps.set(launch.id, app);
    return app;
  }

  // Ends every app, then the window host.
  async stop(): Promise<void> {
    await Promise.all([...this.#apps.values()].map((app) => app.stop()));
    this.#shared.stop();
  }
}
