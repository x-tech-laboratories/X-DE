#!/usr/bin/env node
// Stands in for WPE-Node's window host (wpe-node-host) in tests: serves many apps, each attached as a session whose messages are
// wrapped with its id, and logs every line it gets to FAKE_HOST_LOG. With FAKE_HOST_TAP, an app's id, Glass's shell is
// tapped on that app's slide once its page has loaded. With FAKE_HOST_PAGE_DIES, an app's id, that app's page dies the first
// time it is shown, and the app is tapped again as soon as the shell is back. As on WPE's DRM display, there is one
// toplevel at a time with FAKE_HOST_TAP: a window shown while another has it gets none, logged as { refused }.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const log_file = process.env.FAKE_HOST_LOG;
const tapped = process.env.FAKE_HOST_TAP;
let dying = process.env.FAKE_HOST_PAGE_DIES;
let has_died = false;
let toplevel = null;
let calls_made = 0;
let shell_window = null;
const write = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const display = { id: 1, bounds: { x: 0, y: 0, width: 720, height: 1440 }, work_area: { x: 0, y: 0, width: 720, height: 1400 }, scale_factor: 2, is_primary: true };
const ready = { type: "ready", displays: [display], system_dark: false };

write(ready);

const log = (line) => log_file && appendFileSync(log_file, `${line}\n`);
const send_event = (app, window_id, event) => write({ app, message: { type: "window_event", window_id, event } });

// A tap on the app's slide, as the shell's page passes it on.
function tap() {
  for (const call of [["launch", [tapped]], ["pin", [tapped]]]) {
    write({ app: shell_window.app, message: { type: "ipc_invoke", window_id: shell_window.window_id, call_id: ++calls_made, channel: "x-de:call", payload: JSON.stringify(call), url: shell_window.url } });
  }
}

function show_or_hide(app, window_id, kind) {
  const name = `${app} ${window_id}`;
  if (kind === "hide" || kind === "close" || kind === "destroy") {
    if (toplevel === name) toplevel = null;
    return;
  }
  if (kind !== "show") return;
  if (toplevel !== null && toplevel !== name) return log(JSON.stringify({ refused: name }));
  toplevel = name;
  if (app === dying) {
    dying = null;
    has_died = true;
    send_event(app, window_id, { kind: "render_process_gone", reason: "crashed" });
  } else if (has_died && app === shell_window?.app) {
    has_died = false;
    tap();
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  log(line);
  const parsed = JSON.parse(line);
  if (parsed.attach) return write({ app: parsed.attach.app, message: ready });
  if (parsed.detach && toplevel?.startsWith(`${parsed.detach} `)) toplevel = null;
  if (!parsed.app) return;
  const send = (message) => write({ app: parsed.app, message });
  const message = parsed.message;
  if (message.type === "request") send({ type: "response", request_id: message.request_id, ok: true, result: null });
  if (tapped && message.type === "window") show_or_hide(parsed.app, message.window_id, message.command.kind);
  if (message.type === "window" && message.command.kind === "load_url") {
    send_event(parsed.app, message.window_id, { kind: "did_finish_load", url: message.command.url });
    send_event(parsed.app, message.window_id, { kind: "ready_to_show" });
    if (tapped && message.command.url.includes("surface=glass")) {
      shell_window = { app: parsed.app, window_id: message.window_id, url: message.command.url };
      tap();
    }
  }
});
