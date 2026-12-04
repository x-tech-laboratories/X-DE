// A worker's entry: links the app to the shared window host through its port, then starts the app as the x-webview command would.

import type { MessagePort } from "node:worker_threads";
import { workerData } from "node:worker_threads";

import { run_app } from "@x-tech-laboratories/x-webview/cli";
import { use_backend } from "@x-tech-laboratories/x-webview/runtime";
import { worker_backend } from "@x-tech-laboratories/x-webview/worker";

const { port, args } = workerData as { port: MessagePort; args: string[] };

use_backend(worker_backend(port));
await run_app(args);
