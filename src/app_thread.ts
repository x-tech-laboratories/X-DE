// A worker's entry: links the app to the shared window host through its port, installs X-DE's platform driver when the
// system process gave a port for it, then starts the app as the wpe-node command would.

import type { MessagePort } from "node:worker_threads";
import { workerData } from "node:worker_threads";

import { run_app } from "wpe-node/cli";
import { use_backend, use_driver } from "wpe-node/runtime";
import { worker_backend } from "wpe-node/worker";

import { port_driver } from "./driver/app_driver.ts";

const { port, driver_port, args, cwd } = workerData as { port: MessagePort; driver_port?: MessagePort; args: string[]; cwd?: string };

use_backend(worker_backend(port));
if (driver_port) use_driver(port_driver(driver_port));
// An app handed over from a launcher sees the launcher's folder as its own, for its relative arguments.
await run_app(args, cwd ? { cwd } : {});
