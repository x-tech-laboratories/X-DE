import { cpSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import type { AppLaunch } from "../../src/apps.ts";
import { launch_socket_path, serve_launches, type LaunchRunner } from "../../src/session/launches.ts";
import { session_apps, trusted_launch } from "../../src/session/session.ts";
import type { RunningApp } from "../../src/system.ts";

const report_app = fileURLToPath(new URL("../fixtures/report_app", import.meta.url));

/** What a launcher hears back for one line: every reply until the runner closes. */
function ask(path: string, line: string, { leave_after_start = false } = {}): Promise<unknown[]> {
  return new Promise((done, failed) => {
    const socket = connect(path);
    const replies: unknown[] = [];
    let buffer = "";
    socket.setEncoding("utf8");
    socket.on("error", failed);
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const reply = JSON.parse(buffer.slice(0, newline)) as Record<string, unknown>;
        buffer = buffer.slice(newline + 1);
        replies.push(reply);
        if (leave_after_start && "started" in reply) socket.destroy();
      }
    });
    socket.on("close", () => done(replies));
    socket.write(`${line}\n`);
  });
}

const app_launch = (id: string): AppLaunch => ({ id, name: id, app_path: `/apps/${id}`, args: [`/apps/${id}`], environment: {} });

/** A runner whose apps end when told to, recording what it opened. */
function fake_runner() {
  const opened: AppLaunch[] = [];
  const endings = new Map<string, (code: number) => void>();
  const runner: LaunchRunner = {
    find: (target) => (target.startsWith("/apps/") ? app_launch(target.slice("/apps/".length)) : null),
    running: (id) => id === "busy",
    open: (launch) => {
      if (launch.id === "broken") throw new Error("broken would not start");
      opened.push(launch);
      const ended = new Promise<number>((resolve) => endings.set(launch.id, resolve));
      const app: RunningApp = { id: launch.id, ended, send: () => undefined, stop: () => Promise.resolve() };
      return app;
    },
  };
  return { runner, opened, endings };
}

const request = (target: string, args: string[] = [], cwd = "/") => JSON.stringify({ v: 1, target, args, cwd });

describe("launch_socket_path", () => {
  it("is WPE-Node's launch socket in the runtime folder, and none without one", () => {
    expect(launch_socket_path({ XDG_RUNTIME_DIR: "/run/user/1000" })).toBe("/run/user/1000/wpe-node/launch.sock");
    expect(launch_socket_path({})).toBeNull();
  });
});

describe("serve_launches", () => {
  it("runs a trusted app, stands with the launcher until it ends, and leaves any other app to run itself", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "x-de-launch-")), "wpe-node", "launch.sock");
    const { runner, opened, endings } = fake_runner();
    const server = await serve_launches(path, runner);
    if (!server) throw new Error("not serving");

    // A trusted app runs with the launcher's arguments after its own, found from the launcher's folder.
    const replies = ask(path, request("notes", ["--new"], "/apps"));
    while (!endings.has("notes")) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(opened[0]?.args).toEqual(["/apps/notes", "--new"]);
    expect(opened[0]?.cwd).toBe("/apps");
    endings.get("notes")?.(3);
    expect(await replies).toEqual([{ started: "notes" }, { ended: 3 }]);

    // A launcher that leaves early hears nothing more when its app ends.
    expect(await ask(path, request("/apps/quiet"), { leave_after_start: true })).toEqual([{ started: "quiet" }]);
    endings.get("quiet")?.(0);

    expect(await ask(path, request("/elsewhere/app"))).toEqual([{ standalone: true }]);
    expect(await ask(path, request("/apps/busy"))).toEqual([{ running: true }]);
    expect(await ask(path, request("/apps/broken"))).toEqual([{ error: "broken would not start" }]);
    expect(await ask(path, "not json")).toEqual([{ error: "X-DE could not read the launch request." }]);
    expect(await ask(path, JSON.stringify({ v: 2, target: "x", args: [], cwd: "/" }))).toEqual([{ error: "X-DE could not read the launch request." }]);

    server.close();
    expect(existsSync(path)).toBe(false);
  });

  it("leaves the socket to another runner that answers there, and takes over one left behind", async () => {
    const folder = mkdtempSync(join(tmpdir(), "x-de-launch-"));
    const path = join(folder, "launch.sock");
    const other = createServer((socket) => socket.end());
    await new Promise<void>((listening) => other.listen(path, () => listening()));
    expect(await serve_launches(path, fake_runner().runner)).toBeNull();
    await new Promise<void>((closed) => other.close(() => closed()));

    writeFileSync(path, "");
    const server = await serve_launches(path, fake_runner().runner);
    expect(server).not.toBeNull();
    expect(await ask(path, request("/apps/busy"))).toEqual([{ running: true }]);
    server?.close();
  });
});

describe("trusted_launch", () => {
  it("trusts only the apps the session offers, at the place it offers them", () => {
    const { launches } = session_apps([report_app]);
    expect(trusted_launch(launches, report_app)?.id).toBe("report-app");
    const copy = join(mkdtempSync(join(tmpdir(), "x-de-copy-")), "report_app");
    cpSync(report_app, copy, { recursive: true });
    expect(trusted_launch(launches, copy)).toBeNull();
    expect(trusted_launch(launches, "/no/such/app")).toBeNull();
  });
});
