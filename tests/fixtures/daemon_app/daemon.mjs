// A daemon for X-DE's tests: answers on the socket it is given with what it was started with, and says so in its log.
import { createServer } from "node:http";

const started = { script: process.argv[1], args: process.argv.slice(2), note: process.env.DAEMON_NOTE ?? null };
createServer((_, response) => response.end(JSON.stringify(started))).listen(process.env.SOCKET, () => console.log("daemon answering"));
