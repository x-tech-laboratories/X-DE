import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { answer_daemon_request, daemon_runner_path, DaemonRunner, type DaemonRunRequest } from "../src/daemons.ts";
import { serve_lines } from "../src/session/line_server.ts";

const daemon_app = fileURLToPath(new URL("./fixtures/daemon_app", import.meta.url));
const report_app = fileURLToPath(new URL("./fixtures/report_app", import.meta.url));

const until = async (test: () => boolean | Promise<boolean>) => {
  while (!(await test())) await new Promise((resolve) => setTimeout(resolve, 10));
};

/** What the test daemon answering on the socket says it was started with, or null when none answers. */
const ask = (socket_path: string) =>
  new Promise<{ script: string; args: string[]; note: string | null } | null>((done) => {
    const outgoing = request({ socketPath: socket_path, path: "/" }, (incoming) => {
      let text = "";
      incoming.setEncoding("utf8");
      incoming.on("data", (chunk: string) => (text += chunk));
      incoming.on("end", () => done(JSON.parse(text) as { script: string; args: string[]; note: string | null }));
    });
    outgoing.on("error", () => done(null));
    outgoing.end();
  });

const runners: DaemonRunner[] = [];
afterEach(async () => {
  await Promise.all(runners.splice(0).map((runner) => runner.stop()));
});

function setup() {
  const folder = mkdtempSync(join(tmpdir(), "x-de-daemons-"));
  const runner = new DaemonRunner(() => [daemon_app]);
  runners.push(runner);
  const socket_path = join(folder, "daemon.sock");
  const run = (script = "daemon.mjs", replace_other_build = false): DaemonRunRequest => ({
    v: 1,
    script: join(daemon_app, script),
    args: ["--quiet"],
    env: { SOCKET: socket_path, DAEMON_NOTE: "from the window" },
    socket_path,
    log_file: join(folder, "logs", "daemon.log"),
    replace_other_build,
  });
  return { folder, runner, socket_path, run };
}

describe("daemon_runner_path", () => {
  it("is in X-DE's runtime folder, and none without one", () => {
    expect(daemon_runner_path({ XDG_RUNTIME_DIR: "/run/user/1000" })).toBe("/run/user/1000/x-de/daemons.sock");
    expect(daemon_runner_path({})).toBeNull();
  });
});

describe("DaemonRunner", () => {
  it("trusts only scripts inside a trusted app's folder", () => {
    const { runner } = setup();
    expect(runner.trusts(join(daemon_app, "daemon.mjs"))).toBe(true);
    expect(runner.trusts(join(report_app, "main.mjs"))).toBe(false);
    expect(runner.trusts("daemon.mjs")).toBe(false);
    expect(runner.trusts(join(daemon_app, "missing.mjs"))).toBe(false);
    expect(new DaemonRunner(() => ["/no/such/folder"]).trusts(join(daemon_app, "daemon.mjs"))).toBe(false);
  });

  it("runs a trusted app's daemon as a worker, as Node would have run it, with its output in its log", async () => {
    const { runner, socket_path, run } = setup();
    expect(await runner.answer(run())).toEqual({ started: true });
    await until(async () => (await ask(socket_path)) !== null);
    expect(await ask(socket_path)).toEqual({ script: join(daemon_app, "daemon.mjs"), args: ["--quiet"], note: "from the window" });
    expect(runner.sockets).toEqual([socket_path]);
    await until(() => {
      try {
        return readFileSync(run().log_file, "utf8").includes("daemon answering");
      } catch {
        return false;
      }
    });

    // Asked again, the same build stays, and another build replaces it only when the window asks.
    expect(await runner.answer(run())).toEqual({ running: true });
    expect(await runner.answer(run("daemon.mjs", true))).toEqual({ running: true });
    expect(await runner.answer(run("daemon_next.mjs"))).toEqual({ running: true });
    expect(await runner.answer(run("daemon_next.mjs", true))).toEqual({ replaced: true });
    await until(async () => (await ask(socket_path))?.script === join(daemon_app, "daemon_next.mjs"));

    await runner.stop();
    expect(runner.sockets).toEqual([]);
    expect(await ask(socket_path)).toBeNull();
  });

  it("logs why a daemon failed as it started", async () => {
    const { runner, run } = setup();
    expect(await runner.answer(run("daemon_broken.mjs"))).toEqual({ started: true });
    // The worker writes its failure to the log a moment after it ends, so the test waits for the words themselves.
    await until(() => runner.sockets.length === 0);
    await until(() => existsSync(run().log_file) && readFileSync(run().log_file, "utf8").includes("no database given"));
    expect(readFileSync(run().log_file, "utf8")).toContain("no database given");
  });

  it("leaves to the window what it does not trust, and a daemon it did not start", async () => {
    const { runner, socket_path, run } = setup();
    expect(await runner.answer({ ...run(), script: join(report_app, "main.mjs") })).toEqual({ standalone: true });
    expect(await runner.answer({ ...run(), v: 2 })).toEqual({ error: "X-DE could not read the daemon request." });
    expect(await runner.answer({ ...run(), env: { SOCKET: 1 } })).toEqual({ error: "X-DE could not read the daemon request." });
    expect(await runner.answer(null)).toEqual({ error: "X-DE could not read the daemon request." });

    const other = createServer((socket) => socket.end());
    await new Promise<void>((listening) => other.listen(socket_path, () => listening()));
    expect(await runner.answer(run())).toEqual({ running: true });
    expect(await runner.answer(run("daemon.mjs", true))).toEqual({ standalone: true });
    await new Promise<void>((closed) => other.close(() => closed()));
  });

  it("answers a window over its socket, one line each way", async () => {
    const { folder, runner, run } = setup();
    const path = join(folder, "daemons.sock");
    const server = await serve_lines(path, (socket, line) => answer_daemon_request(socket, line, runner));
    const send = (line: string) =>
      new Promise<string>((done) => {
        const socket = connect(path);
        let text = "";
        socket.setEncoding("utf8");
        socket.on("data", (chunk: string) => (text += chunk));
        socket.on("close", () => done(text.trim()));
        socket.write(`${line}\n`);
      });
    expect(JSON.parse(await send("not json"))).toEqual({ error: "X-DE could not read the daemon request." });
    expect(JSON.parse(await send(JSON.stringify({ ...run(), script: join(report_app, "main.mjs") })))).toEqual({ standalone: true });
    server?.close();

    // A runner that fails says why rather than leaving the window waiting.
    const failing = await serve_lines(path, (socket, line) => answer_daemon_request(socket, line, { answer: () => Promise.reject(new Error("worker limit reached")) } as unknown as DaemonRunner));
    expect(JSON.parse(await send(JSON.stringify(run())))).toEqual({ error: "worker limit reached" });
    failing?.close();
  });
});
