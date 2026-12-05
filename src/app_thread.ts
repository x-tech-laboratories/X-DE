// A worker's entry: links the app to the shared window host through its port, then starts the app as the wpe-node command would.

import type { MessagePort } from "node:worker_threads";
import { workerData } from "node:worker_threads";

import { run_app } from "wpe-node/cli";
import { use_backend } from "wpe-node/runtime";
import { worker_backend } from "wpe-node/worker";

const { port, args } = workerData as { port: MessagePort; args: string[] };

use_backend(worker_backend(port));
await run_app(args);
