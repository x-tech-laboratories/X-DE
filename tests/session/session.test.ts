import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { resolve_app } from "../../src/apps.ts";
import { app_icon, run_session, session_apps } from "../../src/session/session.ts";
import { TrustStore } from "../../src/session/trust.ts";

// The session's notification service never reaches the desktop the tests run on: its bus is one that is not there.
process.env.DBUS_SESSION_BUS_ADDRESS = `unix:path=${join(tmpdir(), "x-de-no-bus", "bus")}`;
// Nor do the apps the user trusts: the sessions here read a configuration folder of their own.
process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "x-de-config-"));

const report_app = fileURLToPath(new URL("../fixtures/report_app", import.meta.url));
const widget_app = fileURLToPath(new URL("../fixtures/widget_app", import.meta.url));
const notify_app = fileURLToPath(new URL("../fixtures/notify_app", import.meta.url));
const fake_host = fileURLToPath(new URL("../support/fake_host.mjs", import.meta.url));

const until = async (test: () => boolean) => {
  while (!test()) await new Promise((resolve) => setTimeout(resolve, 10));
};
/** Hands an app to the session's launch socket as the wpe-node command would, and collects the replies. */
const hand_over = (path: string, target: string, env?: Record<string, string>) =>
  new Promise<unknown[]>((done) => {
    const socket = connect(path);
    const replies: unknown[] = [];
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => replies.push(...chunk.trim().split("\n").map((line) => JSON.parse(line) as unknown)));
    socket.on("close", () => done(replies));
    socket.write(`${JSON.stringify({ v: 1, target, args: [], cwd: "/", ...(env ? { env } : {}) })}\n`);
  });
const host_lines = (log: string) => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>) : []);

/** What showed and hid on the display, app by app, in the order the window host heard it. */
const shows_and_hides = (log: string) =>
  host_lines(log)
    .map((line) => ({ app: line.app, kind: (line.message as { command?: { kind: string } } | undefined)?.command?.kind }))
    .filter(({ kind }) => kind === "show" || kind === "hide")
    .map(({ app, kind }) => `${String(app)} ${kind}`);
/** Windows shown while another had the display, which WPE's DRM display gives nothing to draw on. */
const refused_windows = (log: string) => host_lines(log).filter((line) => "refused" in line);

describe("session_apps", () => {
  it("lists the apps a session offers by their package names, ready to start", () => {
    const { launches, apps } = session_apps([report_app]);
    expect(apps).toEqual([{ id: "report-app", name: "report-app", home: null, input: ["pointer", "keyboard"], system: false, icon: null }]);
    expect(launches.get("report-app")?.app_path).toBe(report_app);
  });

  it("on Glass alone counts the apps it was given as taking the touchpad, and not one that is only trusted", () => {
    const trusted = [resolve_app(report_app), resolve_app(notify_app)];
    const inputs = (device?: "glass" | "phone" | "desktop") => Object.fromEntries(session_apps([report_app], trusted, device).apps.map((app) => [app.id, app.input]));
    const usual = ["pointer", "keyboard"];
    expect(inputs("glass")).toEqual({ "report-app": [...usual, "touchpad"], "notify-app": usual });
    for (const device of ["phone", "desktop", undefined] as const) expect(inputs(device)).toEqual({ "report-app": usual, "notify-app": usual });
  });

  it("finds the icon an X-app ships in its resources folder", () => {
    const folder = mkdtempSync(join(tmpdir(), "x-de-icon-"));
    mkdirSync(join(folder, "resources"));
    writeFileSync(join(folder, "resources", "icon.png"), "");
    expect(app_icon(folder)).toBe(join(folder, "resources", "icon.png"));
    expect(app_icon(join(folder, "nowhere"))).toBe(join(folder, "resources", "icon.png"));
    expect(app_icon(report_app)).toBeNull();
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
      // A daemon outside the trusted apps' folders is left to the window that asked, sent here in two pieces.
      const daemon_reply = await new Promise<string>((done) => {
        const socket = connect(join(runtime, "x-de", "daemons.sock"));
        let text = "";
        socket.setEncoding("utf8");
        socket.on("data", (chunk: string) => (text += chunk));
        socket.on("close", () => done(text.trim()));
        const line = JSON.stringify({ v: 1, script: fake_host, args: [], env: {}, socket_path: join(folder, "d.sock"), log_file: join(folder, "d.log"), replace_other_build: false });
        socket.write(line.slice(0, 10));
        setTimeout(() => socket.write(`${line.slice(10)}\n`), 20);
      });
      expect(JSON.parse(daemon_reply)).toEqual({ standalone: true });
      // A trusted app's window is told where to ask for its daemon to run.
      expect((JSON.parse(readFileSync(join(folder, "report-app.json"), "utf8")) as { daemon_runner: string }).daemon_runner).toBe(join(runtime, "x-de", "daemons.sock"));
      const lines = host_lines(log);
      expect(lines).toContainEqual({ attach: { app: "x-de-shell", name: "X-DE shell" } });
      expect(lines).toContainEqual({ attach: { app: "report-app", name: "report-app" } });
      await until(() => host_lines(log).some((line) => line.app === "x-de-shell" && (line.message as { type?: string }).type === "create_window"));
      // Once it has quit, the wpe-node command hands it over again and stands for it until it ends.
      let replies: unknown[] = [];
      while (!replies.some((reply) => typeof reply === "object" && reply !== null && "started" in reply)) replies = await hand_over(join(runtime, "wpe-node", "launch.sock"), report_app);
      expect(replies).toEqual([{ started: "report-app" }, { ended: 0 }]);
      // It ran in the launcher's folder.
      expect((JSON.parse(readFileSync(join(folder, "report-app.json"), "utf8")) as { cwd: string }).cwd).toBe("/");
      process.emit("SIGTERM");
      expect(await ended).toBe(1);
    } finally {
      process.env.XDG_RUNTIME_DIR = saved.runtime;
      if (saved.report === undefined) delete process.env.REPORT_FILE;
      else process.env.REPORT_FILE = saved.report;
      server.close();
    }
  });

  it("on Glass hides the shell before the app tapped shows, and the camera button shows the shell again, the app still running", async () => {
    const folder = mkdtempSync(join(tmpdir(), "x-de-session-"));
    const runtime = join(folder, "runtime");
    mkdirSync(runtime);
    const log = join(folder, "host.log");
    const saved = { runtime: process.env.XDG_RUNTIME_DIR, report: process.env.REPORT_FILE, stay: process.env.REPORT_STAY };
    process.env.XDG_RUNTIME_DIR = runtime;
    process.env.REPORT_FILE = join(folder, "%name.json");
    process.env.REPORT_STAY = "1";
    const shown = () => shows_and_hides(log);
    try {
      const environment = { ...process.env, FAKE_HOST_LOG: log, FAKE_HOST_TAP: "report-app" };
      let press = () => undefined as void;
      let closed = false;
      const camera_button = (pressed: () => void) => {
        press = pressed;
        return { close: () => void (closed = true) };
      };
      const ended = run_session([report_app], { host: fake_host, environment }, undefined, "glass", camera_button);
      await until(() => shown().length >= 3);
      // The shell's page is told the app takes the touchpad, so its slide shows.
      await until(() => host_lines(log).some((line) => (line.message as { command?: { payload?: string } } | undefined)?.command?.payload?.includes('"input":["pointer","keyboard","touchpad"]')));
      expect(shown()).toEqual(["x-de-shell show", "x-de-shell hide", "report-app show"]);

      press();
      await until(() => shown().length >= 5);
      expect(shown().slice(3)).toEqual(["report-app hide", "x-de-shell show"]);
      expect(host_lines(log)).not.toContainEqual({ detach: "report-app" });
      expect(refused_windows(log)).toEqual([]);

      process.emit("SIGTERM");
      await ended;
      expect(closed).toBe(true);
    } finally {
      process.env.XDG_RUNTIME_DIR = saved.runtime;
      for (const [key, value] of [["REPORT_FILE", saved.report], ["REPORT_STAY", saved.stay]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("on Glass ends an app whose page dies, the shell back on the display first, and starts it afresh at the next tap", async () => {
    const folder = mkdtempSync(join(tmpdir(), "x-de-session-"));
    const runtime = join(folder, "runtime");
    mkdirSync(runtime);
    const log = join(folder, "host.log");
    const saved = { runtime: process.env.XDG_RUNTIME_DIR, report: process.env.REPORT_FILE, stay: process.env.REPORT_STAY };
    process.env.XDG_RUNTIME_DIR = runtime;
    process.env.REPORT_FILE = join(folder, "%name.json");
    process.env.REPORT_STAY = "1";
    const errors: string[] = [];
    const error = console.error;
    console.error = (...parts: unknown[]) => void errors.push(parts.join(" "));
    try {
      const environment = { ...process.env, FAKE_HOST_LOG: log, FAKE_HOST_TAP: "report-app", FAKE_HOST_PAGE_DIES: "report-app" };
      const ended = run_session([report_app], { host: fake_host, environment }, undefined, "glass", () => ({ close: () => undefined }));
      await until(() => shows_and_hides(log).length >= 7);
      const first = ["x-de-shell show", "x-de-shell hide", "report-app show"];
      expect(shows_and_hides(log)).toEqual([...first, "report-app hide", ...first]);
      expect(refused_windows(log)).toEqual([]);

      // The dead app left after its window was hidden and the shell's shown, and came back as a new one.
      const steps = host_lines(log).map((line) => {
        const attach = (line.attach as { app: string } | undefined)?.app;
        if (attach) return `${attach} attach`;
        if (line.detach) return `${String(line.detach)} detach`;
        return `${String(line.app)} ${String((line.message as { command?: { kind: string } } | undefined)?.command?.kind)}`;
      });
      const left = steps.indexOf("report-app detach");
      expect(left).toBeGreaterThan(steps.lastIndexOf("x-de-shell show"));
      expect(steps.indexOf("report-app attach", left)).toBeGreaterThan(left);
      expect(errors.join("\n")).toContain("the page of report-app died");
      process.emit("SIGTERM");
      await ended;
    } finally {
      console.error = error;
      process.env.XDG_RUNTIME_DIR = saved.runtime;
      for (const [key, value] of [["REPORT_FILE", saved.report], ["REPORT_STAY", saved.stay]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("on Glass keeps the shell on the display when the app tapped is not one the session has", async () => {
    const folder = mkdtempSync(join(tmpdir(), "x-de-session-"));
    const runtime = join(folder, "runtime");
    mkdirSync(runtime);
    const log = join(folder, "host.log");
    const saved = process.env.XDG_RUNTIME_DIR;
    process.env.XDG_RUNTIME_DIR = runtime;
    const errors: string[] = [];
    const error = console.error;
    console.error = (...parts: unknown[]) => void errors.push(parts.join(" "));
    try {
      const environment = { ...process.env, FAKE_HOST_LOG: log, FAKE_HOST_TAP: "nothing-installed" };
      const ended = run_session([report_app], { host: fake_host, environment }, undefined, "glass", () => ({ close: () => undefined }));
      await until(() => errors.some((line) => line.includes("no app named nothing-installed to start")));
      // The page hears of the pin and then of its end.
      const last_state = () =>
        host_lines(log)
          .map((line) => (line.message as { command?: { payload?: string } } | undefined)?.command?.payload ?? "")
          .filter((payload) => payload.includes('"pinned":'))
          .at(-1) ?? "";
      await until(() => last_state().includes('"pinned":null'));
      expect(host_lines(log).some((line) => (line.message as { command?: { kind: string } } | undefined)?.command?.kind === "hide")).toBe(false);
      process.emit("SIGTERM");
      await ended;
    } finally {
      console.error = error;
      process.env.XDG_RUNTIME_DIR = saved;
    }
  });

  it("keeps the widgets an app says it offers, and asks an app already running to open its own window", async () => {
    const folder = mkdtempSync(join(tmpdir(), "x-de-session-"));
    const runtime = join(folder, "runtime");
    mkdirSync(join(runtime, "x-de"), { recursive: true });
    const server = createServer((socket) => void socket.write(`${JSON.stringify({ shell: "launch widget-app" })}\n${JSON.stringify({ shell: "launch widget-app" })}\n`));
    server.listen(join(runtime, "x-de", "wm.sock"));
    const saved = { runtime: process.env.XDG_RUNTIME_DIR, report: process.env.REPORT_FILE };
    const report = join(folder, "widget.json");
    process.env.XDG_RUNTIME_DIR = runtime;
    process.env.REPORT_FILE = report;
    try {
      const ended = run_session([widget_app], { host: fake_host, environment: { ...process.env, FAKE_HOST_LOG: join(folder, "host.log") } });
      await until(() => existsSync(report) && readFileSync(report, "utf8") !== "");
      expect(JSON.parse(readFileSync(report, "utf8"))).toMatchObject({ message: { open_app: true } });
      expect(JSON.parse(readFileSync(join(process.env.XDG_CONFIG_HOME!, "x-de", "app_widgets.json"), "utf8"))).toMatchObject({ "widget-app": { name: "Widget app", widgets: [{ id: "today" }] } });
      process.emit("SIGTERM");
      await ended;
    } finally {
      process.env.XDG_RUNTIME_DIR = saved.runtime;
      if (saved.report === undefined) delete process.env.REPORT_FILE;
      else process.env.REPORT_FILE = saved.report;
      server.close();
    }
  });

  it("leaves the launch and daemon sockets to runners already answering there", async () => {
    const folder = mkdtempSync(join(tmpdir(), "x-de-session-"));
    const runtime = join(folder, "runtime");
    mkdirSync(join(runtime, "x-de"), { recursive: true });
    mkdirSync(join(runtime, "wpe-node"), { recursive: true });
    const others = [join(runtime, "wpe-node", "launch.sock"), join(runtime, "x-de", "daemons.sock")].map((path) => {
      const other = createServer((socket) => socket.end());
      other.listen(path);
      return other;
    });
    const saved = process.env.XDG_RUNTIME_DIR;
    process.env.XDG_RUNTIME_DIR = runtime;
    const errors: string[] = [];
    const error = console.error;
    console.error = (...parts: unknown[]) => void errors.push(parts.join(" "));
    try {
      const ended = run_session([report_app], { host: fake_host, environment: { ...process.env, FAKE_HOST_LOG: join(folder, "host.log") } });
      await until(() => errors.some((error) => error.includes("another app runner answers")) && errors.some((error) => error.includes("another daemon runner answers")));
      expect(errors.join("\n")).toContain("another app runner answers");
      expect(errors.join("\n")).toContain("another daemon runner answers");
      process.emit("SIGTERM");
      await ended;
    } finally {
      console.error = error;
      process.env.XDG_RUNTIME_DIR = saved;
      for (const other of others) other.close();
    }
  });

  it("opens no socket where another user could reach it", async () => {
    if (process.getuid?.() === 0) return;
    const folder = mkdtempSync(join(tmpdir(), "x-de-session-"));
    const saved = process.env.XDG_RUNTIME_DIR;
    // A runtime folder the user cannot make: neither the launch socket nor the daemon runner opens.
    process.env.XDG_RUNTIME_DIR = "/x-de-no-runtime";
    const errors: string[] = [];
    const error = console.error;
    console.error = (...parts: unknown[]) => void errors.push(parts.join(" "));
    try {
      const ended = run_session([report_app], { host: fake_host, environment: { ...process.env, FAKE_HOST_LOG: join(folder, "host.log") } }, new TrustStore(join(folder, "trusted.json")));
      await until(() => errors.filter((line) => line.includes("/x-de-no-runtime")).length >= 2);
      expect(errors.join("\n")).not.toContain("another app runner answers");
      process.emit("SIGTERM");
      await ended;
    } finally {
      console.error = error;
      process.env.XDG_RUNTIME_DIR = saved;
    }
  });

  it("runs an app the user trusts in the launcher's environment, and leaves any other to run itself", async () => {
    const folder = mkdtempSync(join(tmpdir(), "x-de-session-"));
    const runtime = join(folder, "runtime");
    mkdirSync(join(runtime, "x-de"), { recursive: true });
    const server = createServer(() => undefined);
    server.listen(join(runtime, "x-de", "wm.sock"));
    const store = new TrustStore(join(folder, "config", "trusted.json"));
    store.add(report_app);
    const saved = process.env.XDG_RUNTIME_DIR;
    process.env.XDG_RUNTIME_DIR = runtime;
    try {
      // The session offers no apps; the trusted one is offered all the same.
      const ended = run_session([], { host: fake_host, environment: { ...process.env, FAKE_HOST_LOG: join(folder, "host.log") } }, store);
      const socket = join(runtime, "wpe-node", "launch.sock");
      await until(() => existsSync(socket));
      // The launcher's own variables reach the app; where the session's display, bus and runners are stays X-DE's.
      const env = { REPORT_FILE: join(folder, "%name.json"), LAUNCHER_NOTE: "from the launcher", X_APP_DAEMON_RUNNER: "/not/x-de" };
      let replies: unknown[] = [];
      while (!replies.some((reply) => typeof reply === "object" && reply !== null && "started" in reply)) replies = await hand_over(socket, report_app, env);
      expect(replies).toEqual([{ started: "report-app" }, { ended: 0 }]);
      const report = JSON.parse(readFileSync(join(folder, "report-app.json"), "utf8")) as { launcher_note: string; daemon_runner: string };
      expect(report.launcher_note).toBe("from the launcher");
      expect(report.daemon_runner).toBe(join(runtime, "x-de", "daemons.sock"));
      // An app it does not trust runs itself; the shell is asked whether to trust it.
      expect(await hand_over(socket, notify_app)).toEqual([{ standalone: true }]);
      process.emit("SIGTERM");
      await ended;
    } finally {
      process.env.XDG_RUNTIME_DIR = saved;
      server.close();
    }
  });

  it("passes an app's notifications to the shell, and the shell's answers back to the app", async () => {
    const folder = mkdtempSync(join(tmpdir(), "x-de-session-"));
    const runtime = join(folder, "runtime");
    mkdirSync(join(runtime, "x-de"), { recursive: true });
    const report = join(folder, "notify.json");
    const server = createServer((socket) => socket.write(`${JSON.stringify({ shell: "launch notify-app" })}\n`));
    server.listen(join(runtime, "x-de", "wm.sock"));
    const saved = { runtime: process.env.XDG_RUNTIME_DIR, report: process.env.REPORT_FILE, icon: process.env.TRAY_ICON };
    process.env.XDG_RUNTIME_DIR = runtime;
    process.env.REPORT_FILE = report;
    process.env.TRAY_ICON = join(notify_app, "package.json");
    try {
      const ended = run_session([notify_app], { host: fake_host, environment: { ...process.env, FAKE_HOST_LOG: join(folder, "host.log") } });
      // The shell showed the notification and said so, through this process, to the app.
      await until(() => existsSync(report) && readFileSync(report, "utf8").includes("shown"));
      process.emit("SIGTERM");
      await ended;
    } finally {
      process.env.XDG_RUNTIME_DIR = saved.runtime;
      for (const [key, value] of [["REPORT_FILE", saved.report], ["TRAY_ICON", saved.icon]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      server.close();
    }
  });

  it("shows notifications and icon counts programs send on the session bus, and tells them when a notification closes", async () => {
    const folder = mkdtempSync(join(tmpdir(), "x-de-session-"));
    const runtime = join(folder, "runtime");
    mkdirSync(join(runtime, "x-de"), { recursive: true });
    const server = createServer(() => undefined);
    server.listen(join(runtime, "x-de", "wm.sock"));
    const daemon = spawn("dbus-daemon", ["--session", "--nofork", "--print-address=1", `--address=unix:path=${join(folder, "bus")}`], { stdio: ["ignore", "pipe", "inherit"] });
    const address = await new Promise<string>((resolve) => daemon.stdout?.once("data", (data: Buffer) => resolve(data.toString().trim())));
    const saved = { runtime: process.env.XDG_RUNTIME_DIR, bus: process.env.DBUS_SESSION_BUS_ADDRESS };
    process.env.XDG_RUNTIME_DIR = runtime;
    process.env.DBUS_SESSION_BUS_ADDRESS = address;
    const dbus = createRequire(import.meta.url)("dbus-next") as typeof import("dbus-next");
    const client = dbus.sessionBus({ busAddress: address });
    try {
      const ended = run_session([report_app], { host: fake_host, environment: { ...process.env, FAKE_HOST_LOG: join(folder, "host.log") } });
      const owned = async (name: string) => (await (await client.getProxyObject("org.freedesktop.DBus", "/org/freedesktop/DBus")).getInterface("org.freedesktop.DBus").NameHasOwner!(name)) as boolean;
      while (!((await owned("org.freedesktop.Notifications")) && (await owned("com.canonical.Unity")))) await new Promise((resolve) => setTimeout(resolve, 20));
      const notifications = (await client.getProxyObject("org.freedesktop.Notifications", "/org/freedesktop/Notifications")).getInterface("org.freedesktop.Notifications");
      const closed: number[] = [];
      notifications.on("NotificationClosed", (id: number) => closed.push(id));
      const id = (await notifications.Notify!("report-app", 0, "", "Backup finished", "All checked", [], {}, -1)) as number;
      // The sender closes it; the shell takes it away and says so, and the bus tells the sender.
      await notifications.CloseNotification!(id);
      await until(() => closed.includes(id));
      // A program's count reaches the shell's pages.
      client.send(dbus.Message.newSignal("/", "com.canonical.Unity.LauncherEntry", "Update", "sa{sv}", ["application://report-app.desktop", { count: new dbus.Variant("x", BigInt(4)), "count-visible": new dbus.Variant("b", true) }]));
      await until(() => host_lines(join(folder, "host.log")).some((line) => (line.message as { command?: { payload?: string } } | undefined)?.command?.payload?.includes('"counts":[{"app_id":"report-app","count":4}]')));
      process.emit("SIGTERM");
      await ended;
    } finally {
      client.disconnect();
      daemon.kill();
      process.env.XDG_RUNTIME_DIR = saved.runtime;
      process.env.DBUS_SESSION_BUS_ADDRESS = saved.bus;
      server.close();
    }
  });
});
