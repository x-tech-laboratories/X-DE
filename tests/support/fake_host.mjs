#!/usr/bin/env node
// Stands in for WPE-Node's window host (wpe-node-host) in tests: serves many apps, each attached as a session whose messages are
// wrapped with its id, and logs every line it gets to FAKE_HOST_LOG.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const log_file = process.env.FAKE_HOST_LOG;
const write = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const display = { id: 1, bounds: { x: 0, y: 0, width: 720, height: 1440 }, work_area: { x: 0, y: 0, width: 720, height: 1400 }, scale_factor: 2, is_primary: true };
const ready = { type: "ready", displays: [display], system_dark: false };

write(ready);

createInterface({ input: process.stdin }).on("line", (line) => {
  if (log_file) appendFileSync(log_file, `${line}\n`);
  const parsed = JSON.parse(line);
  if (parsed.attach) return write({ app: parsed.attach.app, message: ready });
  if (!parsed.app) return;
  const send = (message) => write({ app: parsed.app, message });
  const message = parsed.message;
  if (message.type === "request") send({ type: "response", request_id: message.request_id, ok: true, result: null });
  if (message.type === "window" && message.command.kind === "load_url") {
    send({ type: "window_event", window_id: message.window_id, event: { kind: "did_finish_load", url: message.command.url } });
    send({ type: "window_event", window_id: message.window_id, event: { kind: "ready_to_show" } });
  }
});
