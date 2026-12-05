// The shell's worker: links it to the shared window host through its port, as every app's worker does, then runs the
// shell's main code. The shell's identity comes from its package in shell/surface, which WPE_NODE_APP_PATH names.

import type { MessagePort } from "node:worker_threads";
import { workerData } from "node:worker_threads";

import { use_backend } from "wpe-node/runtime";
import { worker_backend } from "wpe-node/worker";

import type { ShellOptions } from "./shell_main.ts";

const { port, options } = workerData as { port: MessagePort; options: ShellOptions };

use_backend(worker_backend(port));
const { run_shell } = await import("./shell_main.ts");
await run_shell(options);
