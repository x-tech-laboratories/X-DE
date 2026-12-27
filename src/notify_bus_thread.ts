// The worker that serves notifications on the session bus: whatever ends it, the system process goes on without it.

import { parentPort, workerData } from "node:worker_threads";

import type { BusWorkerData } from "./bus_worker.ts";
import { answer_programs } from "./notify_bus.ts";

const { bus_address } = workerData as BusWorkerData;

const hear = await answer_programs((message) => parentPort?.postMessage(message), bus_address);
parentPort?.on("message", hear);
// Only the bus keeps the worker running, so it ends when the bus goes away.
parentPort?.unref();
