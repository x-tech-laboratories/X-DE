// Sets V8 flags before X-DE starts any worker, then runs X-DE's command as if called directly.
import { setFlagsFromString } from "node:v8";
import { join } from "node:path";
for (const flag of (process.env.XDE_V8_FLAGS ?? "").split(" ").filter(Boolean)) setFlagsFromString(flag);
const cli = join(import.meta.dirname, "dist", "cli.js");
process.argv = [process.argv[0], cli, ...process.argv.slice(2)];
await import(cli);
