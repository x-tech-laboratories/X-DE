import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { SharedHost } from "wpe-node/host";
import { describe, expect, it } from "vitest";

import { resolve_app } from "../src/apps.ts";
import { host_options, main, run, session_arguments, usage } from "../src/cli.ts";
import type { DriverEvent, DriverRequest } from "../src/driver/protocol.ts";
import { System, type DesktopServices } from "../src/system.ts";

const fake_host = fileURLToPath(new URL("./support/fake_host.mjs", import.meta.url));
const report_app = fileURLToPath(new URL("./fixtures/report_app", import.meta.url));
const widget_app = fileURLToPath(new URL("./fixtures/widget_app", import.meta.url));
const notify_app = fileURLToPath(new URL("./fixtures/notify_app", import.meta.url));

// A copy of the report app under another name, so two can run side by side.
function app_named(name: string): string {
  const folder = mkdtempSync(join(tmpdir(), "x-de-app-"));
  cpSync(report_app, folder, { recursive: true });
  writeFileSync(join(folder, "package.json"), JSON.stringify({ name, version: "1.0.0", main: "main.mjs", type: "module" }));
  return folder;
}

function scratch(): { log: string; report: (name: string) => string } {
  const folder = mkdtempSync(join(tmpdir(), "x-de-run-"));
  return { log: join(folder, "host.log"), report: (name) => join(folder, `${name}.json`) };
}

function host_lines(log: string): unknown[] {
  return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
}

describe("System", () => {
  it("runs two apps' main code in workers, each in its own session of one host, and detaches each as it quits", async () => {
    const files = scratch();
    const shared = new SharedHost({ host: fake_host, environment: { ...process.env, FAKE_HOST_LOG: files.log } });
    await shared.ready;
    const system = new System(shared, { ...process.env, ELECTRON_RUN_AS_NODE: "1" });
    const apps = ["app-one", "app-two"].map((name) => ({ name, launch: resolve_app(app_named(name)) }));

    const running = apps.map(({ name, launch }) => {
      launch.environment.REPORT_FILE = files.report(name);
      return system.open(launch);
    });
    expect(system.running).toEqual(["app-one", "app-two"]);
    expect(await Promise.all(running.map((app) => app.ended))).toEqual([0, 0]);
    expect(system.running).toEqual([]);
    // Each detach reaches the host as its app ends, and the host logs it a moment later; stopping the host first races it.
    const detached = () => ["app-one", "app-two"].every((name) => host_lines(files.log).some((line) => JSON.stringify(line) === JSON.stringify({ detach: name })));
    for (let tries = 0; tries < 100 && !detached(); tries++) await new Promise((resolve) => setTimeout(resolve, 20));
    shared.stop();

    for (const { name, launch } of apps) {
      expect(JSON.parse(readFileSync(files.report(name), "utf8"))).toEqual({ name, in_worker: true, run_as_node: null, app_path: launch.app_path, daemon_runner: null, cwd: process.cwd(), launcher_note: null, title: null, stored_before: null });
    }
    const lines = host_lines(files.log);
    for (const name of ["app-one", "app-two"]) {
      expect(lines).toContainEqual({ attach: { app: name, name } });
      expect(lines).toContainEqual(expect.objectContaining({ app: name, message: expect.objectContaining({ type: "create_window" }) }));
      expect(lines).toContainEqual({ detach: name });
    }
  });

  it("refuses an app that is already running, and stops the ones that are", async () => {
    const files = scratch();
    const shared = new SharedHost({ host: fake_host, environment: { ...process.env, FAKE_HOST_LOG: files.log } });
    await shared.ready;
    const system = new System(shared, { ...process.env, REPORT_STAY: "1" });
    const launch = resolve_app(app_named("app-staying"));
    launch.environment.REPORT_FILE = files.report("app-staying");

    const app = system.open(launch);
    expect(() => system.open(launch)).toThrow("app-staying is already running.");
    while (!existsSync(files.report("app-staying"))) await new Promise((resolve) => setTimeout(resolve, 20));
    await app.stop();

    expect(await app.ended).toBe(1);
    expect(system.running).toEqual([]);
    // The detach is written to the host as the app ends; the host logs it a moment later, so wait for it before the
    // host stops, which otherwise races it.
    const detached = () => host_lines(files.log).some((line) => JSON.stringify(line) === JSON.stringify({ detach: "app-staying" }));
    for (let tries = 0; tries < 100 && !detached(); tries++) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(detached()).toBe(true);
    await system.stop();
  });
});

describe("x-de run", () => {
  it("runs every app given in one host until all have ended", async () => {
    const files = scratch();
    const folders = ["run-one", "run-two"].map(app_named);
    process.env.REPORT_FILE = files.report("%name");
    try {
      const code = await run(folders, { host: fake_host, environment: { ...process.env, FAKE_HOST_LOG: files.log } });
      expect(code).toBe(0);
    } finally {
      delete process.env.REPORT_FILE;
    }
    const attached = host_lines(files.log).filter((line) => typeof line === "object" && line !== null && "attach" in line);
    expect(attached).toHaveLength(2);
  });

  it("refuses no apps, the same app twice, and commands it does not know", async () => {
    await expect(run([])).rejects.toThrow(usage);
    await expect(run([report_app, report_app])).rejects.toThrow("Each app can run only once.");
    await expect(main(["dance"])).rejects.toThrow(usage);
  });

  it("sets the shared host up for the rendering mode asked for", () => {
    const options = host_options({ WPE_NODE_HOST: "/bin/wpe-node-host", WPE_NODE_RENDERING: "software" });
    expect(options.host).toBe("/bin/wpe-node-host");
    expect(options.environment).toMatchObject({ WPE_NODE_RENDERING: "software", LIBGL_ALWAYS_SOFTWARE: "1", WPE_NODE_APP_ID: "x-de" });
    expect(host_options({}).host).toBe("wpe-node-host");
    expect(host_options({}).module).toBeUndefined();
    expect(host_options({ X_DE_SHELL_MODULE: "/lib/shell.so" }).module).toBe("/lib/shell.so");
  });
});

describe("x-de run's start", () => {
  it("starts the apps before the window host is ready, and they still get their windows", async () => {
    const files = scratch();
    const slow_host = join(mkdtempSync(join(tmpdir(), "x-de-slow-")), "slow_host.mjs");
    // A host that takes a while before it answers anything, as a real one does while GTK and WebKit start.
    writeFileSync(slow_host, `#!/usr/bin/env node\nsetTimeout(() => import(${JSON.stringify(fake_host)}), 700);\n`, { mode: 0o755 });
    process.env.REPORT_FILE = files.report("%name");
    const started = Date.now();
    try {
      expect(await run([app_named("slow-one")], { host: slow_host, environment: { ...process.env, FAKE_HOST_LOG: files.log } })).toBe(0);
    } finally {
      delete process.env.REPORT_FILE;
    }
    expect(JSON.parse(readFileSync(files.report("slow-one"), "utf8")).in_worker).toBe(true);
    expect(Date.now() - started).toBeGreaterThan(700);
  });

  it("ends the apps and reports a window host that fails to start", async () => {
    const files = scratch();
    process.env.REPORT_FILE = files.report("%name");
    try {
      await expect(run([app_named("doomed-one")], { host: process.execPath, environment: process.env })).rejects.toThrow("shared window host stopped before it was ready");
    } finally {
      delete process.env.REPORT_FILE;
    }
  });

  it("gives an app's notifications, icon count and tray items to the desktop's services, and the user's answers back to the app", async () => {
    const files = scratch();
    const shared = new SharedHost({ host: fake_host, environment: { ...process.env, FAKE_HOST_LOG: files.log } });
    await shared.ready;
    const requests: DriverRequest[] = [];
    const ended: string[] = [];
    // The desktop answers as a user would: it shows the notification, presses its button, then opens the tray menu
    // and chooses Quit once the menu has come.
    const services: DesktopServices = {
      request(app_id, request, reply: (event: DriverEvent) => void) {
        expect(app_id).toBe("notify-app");
        requests.push(request);
        if ("notification" in request && request.notification === "show") {
          reply({ notification: request.spec.id, event: "shown" });
          reply({ notification: request.spec.id, event: "action", index: 0 });
          reply({ notification: request.spec.id, event: "closed" });
        }
        if ("tray" in request && request.tray !== "destroy" && request.spec.menu.length > 0) {
          reply({ tray: request.spec.id, event: "click" });
          reply({ tray: request.spec.id, event: "menu_click", item_id: request.spec.menu[0]?.id ?? 0 });
        }
      },
      ended: (app_id) => ended.push(app_id),
    };
    const system = new System(shared, process.env, services);
    const launch = resolve_app(notify_app);
    launch.environment.REPORT_FILE = files.report("notify-app");
    launch.environment.TRAY_ICON = join(notify_app, "package.json");

    expect(await system.open(launch).ended).toBe(0);
    shared.stop();
    expect(JSON.parse(readFileSync(files.report("notify-app"), "utf8"))).toEqual(["shown", "action 0", "closed", "tray click", "quit"]);
    expect(requests[0]).toMatchObject({ notification: "show", spec: { title: "Review X-DE docs", body: "Due at 22:00", actions: ["Snooze"] } });
    expect(requests).toContainEqual({ badge: "set", count: 3 });
    expect(requests).toContainEqual(expect.objectContaining({ tray: "update", spec: expect.objectContaining({ tooltip: "Notify app", menu: [expect.objectContaining({ label: "Quit" })] }) }));
    expect(ended).toEqual(["notify-app"]);
  });
});

describe("an app's own port to the desktop", () => {
  it("brings what the app offers to the desktop's services, and the windows wanted back to the app", async () => {
    const files = scratch();
    const shared = new SharedHost({ host: fake_host, environment: { ...process.env, FAKE_HOST_LOG: files.log } });
    await shared.ready;
    const heard: unknown[] = [];
    const services: DesktopServices = {
      request: () => undefined,
      ended: () => undefined,
      message(app_id, message) {
        heard.push([app_id, message]);
        system.send(app_id, { widget_windows: [] });
      },
    };
    const system: System = new System(shared, process.env, services);
    const launch = resolve_app(widget_app);
    launch.environment.REPORT_FILE = files.report("widget-app");

    expect(await system.open({ ...launch, args: [...launch.args, "--widgets"] }).ended).toBe(0);
    shared.stop();

    expect(heard).toEqual([["widget-app", { app_name: "Widget app", widgets_offered: [{ id: "today", name: "Today", sizes: ["fill"], places: ["sidebar"] }] }]]);
    expect(JSON.parse(readFileSync(files.report("widget-app"), "utf8"))).toEqual({ argv: ["--widgets"], message: { widget_windows: [] } });
    system.send("widget-app", { widget_windows: [] });
  });
});

describe("session_arguments", () => {
  it("takes the device's kind out of the apps", () => {
    expect(session_arguments(["/apps/one"])).toEqual({ targets: ["/apps/one"] });
    expect(session_arguments(["/apps/one", "--device", "glass", "/apps/two"])).toEqual({ device: "glass", targets: ["/apps/one", "/apps/two"] });
    expect(() => session_arguments(["--device", "watch"])).toThrow("--device takes desktop, phone or glass, not watch");
    expect(() => session_arguments(["--device"])).toThrow("not nothing");
  });
});
