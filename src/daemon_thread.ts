// A daemon worker's entry: runs the app's daemon script as Node would have run it, with the script as argv[1], which
// X-App reads to record the daemon's build.

import { workerData } from "node:worker_threads";
import { pathToFileURL } from "node:url";

const { script, args } = workerData as { script: string; args: string[] };

process.argv.splice(1, process.argv.length - 1, script, ...args);
await import(pathToFileURL(script).href);
