import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { run_session, session_apps } from "../../src/session/session.ts";

const report_app = fileURLToPath(new URL("../fixtures/report_app", import.meta.url));
const fake_host = fileURLToPath(new URL("../support/fake_host.mjs", import.meta.url));

const until = async (test: () => boolean) => {
  while (!test()) await new Promise((resolve) => setTimeout(resolve, 10));
};
const host_lines = (log: string) => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>) : []);

describe("session_apps", () => {
  it("lists the apps a session offers by their package names, ready to start", () => {
    const { launches, apps } = session_apps([report_app]);
    expect(apps).toEqual([{ id: "report-app", name: "report-app", home: null, input: ["pointer", "keyboard"], system: false }]);
    expect(launches.get("report-app")?.app_path).toBe(report_app);
  });
});

describe("run_session", () => {
  it("runs the shell in the shared host, starts the apps the window manager asks for, and ends on a signal", async () => {
    const folder = mkdtempSync(join(tmpdir(), "x-de-session-"));
    const runtime = join(folder, "runtime");
    mkdirSync(join(runtime, "x-de"), { recursive: true });
    const log = join(folder, "host.log");
    // The window manager stands in here: once the shell connects, it asks for an app the shell has no window of.
    const server = createServer((socket) => {
      socket.write(`${JSON.stringify({ shell: "launch report-app" })}\n${JSON.stringify({ shell: "launch nothing-installed" })}\n${JSON.stringify({ shell: "launch report-app" })}\n`);
    });
    server.listen(join(runtime, "x-de", "wm.sock"));

    const saved = { runtime: process.env.XDG_RUNTIME_DIR, report: process.env.REPORT_FILE };
    process.env.XDG_RUNTIME_DIR = runtime;
    process.env.REPORT_FILE = join(folder, "%name.json");
    try {
      const ended = run_session([report_app], { host: fake_host, environment: { ...process.env, FAKE_HOST_LOG: log } });
      await until(() => existsSync(join(folder, "report-app.json")));
      const lines = host_lines(log);
      expect(lines).toContainEqual({ attach: { app: "x-de-shell", name: "X-DE shell" } });
      expect(lines).toContainEqual({ attach: { app: "report-app", name: "report-app" } });
      await until(() => host_lines(log).some((line) => line.app === "x-de-shell" && (line.message as { type?: string }).type === "create_window"));
      process.emit("SIGTERM");
      expect(await ended).toBe(1);
    } finally {
      process.env.XDG_RUNTIME_DIR = saved.runtime;
      if (saved.report === undefined) delete process.env.REPORT_FILE;
      else process.env.REPORT_FILE = saved.report;
      server.close();
    }
  });
});
