// The worker that listens for programs' icon counts: whatever ends it, the system process goes on without it.

import { parentPort, workerData } from "node:worker_threads";

import { listen_for_counts } from "./launcher_counts.ts";

const { bus_address } = workerData as { bus_address?: string };

await listen_for_counts((count) => parentPort?.postMessage(count), bus_address);
