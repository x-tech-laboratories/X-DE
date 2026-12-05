// The next build of the daemon for X-DE's tests, the same but for this line.
import { createServer } from "node:http";

const started = { script: process.argv[1], args: process.argv.slice(2), note: process.env.DAEMON_NOTE ?? null };
createServer((_, response) => response.end(JSON.stringify(started))).listen(process.env.SOCKET, () => console.log("daemon answering"));
