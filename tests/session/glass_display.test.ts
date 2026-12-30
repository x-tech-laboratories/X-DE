import type { HostConnection } from "wpe-node/host";
import { describe, expect, it } from "vitest";

import { GlassDisplay } from "../../src/session/glass_display.ts";

// ============================================================================
// Stand-ins
// ============================================================================

/** A window host that writes down what reaches it, app by app, and can send an app lines of its own. As on WPE's DRM
 *  display, there is one toplevel at a time, and a window shown while another has it fails the test. */
function make() {
  const received: string[] = [];
  const returns: string[] = [];
  const died: string[] = [];
  let toplevel: string | null = null;
  const display = new GlassDisplay("shell", { returned: () => returns.push("returned"), page_died: (app_id) => died.push(app_id) });

  const attach = (id: string) => {
    const listeners: ((line: string) => void)[] = [];
    const own: HostConnection = {
      write: (line) => {
        const message = JSON.parse(line) as { type: string; window_id?: number; command?: { kind: string } };
        const kind = message.command?.kind ?? "";
        const name = `${id} ${message.window_id}`;
        if (kind === "show") {
          if (toplevel !== null && toplevel !== name) throw new Error(`${name} was shown while ${toplevel} had the display`);
          toplevel = name;
        } else if (["hide", "close", "destroy"].includes(kind) && toplevel === name) toplevel = null;
        received.push(`${id} ${message.window_id ?? message.type} ${kind}`.trim());
      },
      end: () => {
        if (toplevel?.startsWith(`${id} `)) toplevel = null;
        received.push(`${id} ended`);
      },
      on_line: (listener) => void listeners.push(listener),
      on_close: (listener) => listener(0, null),
      on_error: (listener) => listener(new Error("lost")),
    };
    const connection = display.connect(id, own);
    return {
      connection,
      order: (window_id: number, kind: string, extra: object = {}) => connection.write(`${JSON.stringify({ type: "window", window_id, command: { kind, ...extra } })}\n`),
      hear: (message: object) => listeners.forEach((listener) => listener(JSON.stringify(message))),
      /** The host closed the window, or its page died; a closed one has left the display by itself. */
      lose: (window_id: number, kind: "closed" | "render_process_gone") => {
        if (kind === "closed" && toplevel === `${id} ${window_id}`) toplevel = null;
        listeners.forEach((listener) => listener(JSON.stringify({ type: "window_event", window_id, event: { kind } })));
      },
    };
  };
  /** What reached the host since the last call. */
  const news = () => received.splice(0);
  return { display, attach, news, returns, died };
}

// ============================================================================
// Tests
// ============================================================================

describe("GlassDisplay", () => {
  it("hides the shell before it shows the app opened, once that app has a window", () => {
    const { display, attach, news } = make();
    const shell = attach("shell");
    shell.order(1, "show");
    expect(news()).toEqual(["shell 1 show"]);

    display.open("x-pad");
    const pad = attach("x-pad");
    pad.order(1, "load_url");
    expect(news()).toEqual(["x-pad 1 load_url"]);

    pad.order(1, "show");
    expect(news()).toEqual(["shell 1 hide", "x-pad 1 show"]);
  });

  it("gives the shell the display back with the app still running, and shows the app at once the next time", () => {
    const { display, attach, news, returns } = make();
    const shell = attach("shell");
    const pad = attach("x-pad");
    shell.order(1, "show");
    display.open("x-pad");
    pad.order(1, "show");
    news();

    display.home();
    expect(news()).toEqual(["x-pad 1 hide", "shell 1 show"]);
    expect(returns).toHaveLength(1);
    display.home();
    expect(news()).toEqual([]);
    expect(returns).toHaveLength(1);

    display.open("x-pad");
    expect(news()).toEqual(["shell 1 hide", "x-pad 1 show"]);
  });

  it("keeps back a window an app shows while it does not have the display, until the app is opened", () => {
    const { display, attach, news } = make();
    const shell = attach("shell");
    const pad = attach("x-pad");
    shell.order(1, "show");
    news();

    // Let go again before its window was ready.
    display.open("x-pad");
    display.home();
    pad.order(1, "show");
    pad.order(1, "focus");
    expect(news()).toEqual([]);

    display.open("x-pad");
    expect(news()).toEqual(["shell 1 hide", "x-pad 1 show"]);
  });

  it("hides one app for the next, and passes on what an app asks of the window already on the display", () => {
    const { display, attach, news } = make();
    const shell = attach("shell");
    const pad = attach("x-pad");
    const tasks = attach("x-tasks");
    shell.order(1, "show");
    pad.order(1, "show");
    tasks.order(1, "show");
    display.open("x-pad");
    news();

    pad.order(1, "restore");
    expect(news()).toEqual(["x-pad 1 restore"]);
    display.open("x-tasks");
    expect(news()).toEqual(["x-pad 1 hide", "x-tasks 1 show"]);
  });

  it("shows an app's newest window alone, and the one under it when that closes or hides", () => {
    const { display, attach, news, returns } = make();
    const shell = attach("shell");
    const pad = attach("x-pad");
    shell.order(1, "show");
    display.open("x-pad");
    pad.order(1, "show");
    news();

    pad.order(2, "show");
    expect(news()).toEqual(["x-pad 1 hide", "x-pad 2 show"]);
    pad.order(2, "hide");
    expect(news()).toEqual(["x-pad 2 hide", "x-pad 1 show"]);
    pad.order(2, "show");
    pad.order(1, "destroy");
    expect(news()).toEqual(["x-pad 1 hide", "x-pad 2 show", "x-pad 1 destroy"]);
    expect(returns).toHaveLength(0);
  });

  it("goes back to the shell when the app closes its last window, the host closes it, or the app ends", () => {
    const { display, attach, news, returns } = make();
    const shell = attach("shell");
    const pad = attach("x-pad");
    shell.order(1, "show");
    display.open("x-pad");
    pad.order(1, "show");
    news();

    pad.order(1, "destroy");
    expect(news()).toEqual(["x-pad 1 hide", "shell 1 show", "x-pad 1 destroy"]);
    expect(returns).toHaveLength(1);

    display.open("x-pad");
    pad.order(2, "show");
    news();
    pad.lose(2, "closed");
    expect(news()).toEqual(["shell 1 show"]);
    expect(returns).toHaveLength(2);

    display.open("x-pad");
    pad.order(3, "show");
    news();
    pad.connection.write(`${JSON.stringify({ type: "quit" })}\n`);
    pad.order(3, "destroy");
    pad.connection.end();
    expect(news()).toEqual(["x-pad 3 hide", "shell 1 show", "x-pad quit", "x-pad 3 destroy", "x-pad ended"]);
    expect(returns).toHaveLength(3);
  });

  it("goes back to the shell when an app ends before it had a window, and not for a window never shown", () => {
    const { display, attach, news, returns } = make();
    const shell = attach("shell");
    const pad = attach("x-pad");
    shell.order(1, "show");
    display.open("x-pad");
    pad.order(9, "destroy");
    expect(returns).toHaveLength(0);
    news();

    pad.connection.end();
    expect(news()).toEqual(["x-pad ended"]);
    expect(returns).toHaveLength(1);
  });

  it("hides the window of an app that ends without a word, as when it crashes, before it leaves", () => {
    const { display, attach, news, returns } = make();
    const shell = attach("shell");
    const pad = attach("x-pad");
    shell.order(1, "show");
    display.open("x-pad");
    pad.order(1, "show");
    news();
    pad.connection.end();
    expect(news()).toEqual(["x-pad 1 hide", "shell 1 show", "x-pad ended"]);
    expect(returns).toHaveLength(1);
  });

  it("keeps an app on the display when a message of its own only holds something of the type quit", () => {
    const { display, attach, news, returns } = make();
    const shell = attach("shell");
    const pad = attach("x-pad");
    shell.order(1, "show");
    display.open("x-pad");
    pad.order(1, "show");
    news();
    pad.connection.write(`${JSON.stringify({ type: "request", request: { kind: "shell", request: { type: "quit" } } })}\n`);
    expect(news()).toEqual(["x-pad request"]);
    expect(returns).toHaveLength(0);

    display.home();
    display.open("x-pad");
    expect(news()).toEqual(["x-pad 1 hide", "shell 1 show", "shell 1 hide", "x-pad 1 show"]);
  });

  it("returns to the shell's window that fills the display, whichever of the shell's was in front last", () => {
    const { display, attach, news } = make();
    const shell = attach("shell");
    const create = (window_id: number, settings: object) => shell.connection.write(`${JSON.stringify({ type: "create_window", window_id, settings })}\n`);
    create(1, { title: "X-DE glass", fullscreen: true });
    shell.order(1, "show");
    create(2, { title: "Settings" });
    shell.order(2, "show");
    // Brought forward and sent back again, it is no longer the window shown first.
    shell.order(1, "focus");
    shell.order(2, "focus");
    news();
    display.home();
    expect(news()).toEqual(["shell 2 hide", "shell 1 show"]);
  });

  it("takes the display back from an app whose page died, asks once for its end, and shows nothing more of it", () => {
    const { display, attach, news, returns, died } = make();
    const shell = attach("shell");
    const pad = attach("x-pad");
    shell.order(1, "show");
    display.open("x-pad");
    pad.order(1, "show");
    news();

    pad.lose(1, "render_process_gone");
    expect(news()).toEqual(["x-pad 1 hide", "shell 1 show"]);
    expect(returns).toHaveLength(1);
    expect(died).toEqual(["x-pad"]);

    pad.lose(1, "render_process_gone");
    pad.order(1, "show");
    pad.connection.end();
    expect(news()).toEqual(["x-pad ended"]);
    expect(died).toEqual(["x-pad"]);
    expect(returns).toHaveLength(1);
  });

  it("leaves the display as it is when the page of an app not on it dies, and when the shell's does", () => {
    const { display, attach, news, returns, died } = make();
    const shell = attach("shell");
    const pad = attach("x-pad");
    const tasks = attach("x-tasks");
    shell.order(1, "show");
    tasks.order(1, "show");
    display.open("x-pad");
    pad.order(1, "show");
    news();

    tasks.lose(1, "render_process_gone");
    shell.lose(1, "render_process_gone");
    expect(news()).toEqual([]);
    expect(returns).toHaveLength(0);
    expect(died).toEqual(["x-tasks"]);
  });

  it("passes every other line on, whatever its text says", () => {
    const { attach, news } = make();
    const pad = attach("x-pad");
    pad.order(1, "send", { payload: JSON.stringify({ kind: "show" }) });
    pad.connection.write(`${JSON.stringify({ type: "request", request: { kind: "show" } })}\n`);
    pad.hear({ type: "notification_event", id: 1, kind: "closed" });
    expect(news()).toEqual(["x-pad 1 send", "x-pad request"]);

    // The host closing or failing is the app's to hear.
    const heard: unknown[] = [];
    pad.connection.on_close((code) => heard.push(code));
    pad.connection.on_error((error) => heard.push(error.message));
    pad.connection.on_line((line) => heard.push(line));
    pad.hear({ type: "displays" });
    expect(heard).toEqual([0, "lost", '{"type":"displays"}']);
  });
});
