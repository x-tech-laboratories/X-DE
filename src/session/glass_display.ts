// Glass's display shows one window at a time, with no compositor to switch them. Every app's lines to the window host
// pass here, so the window on the display is always hidden before the next one is shown, and an app that shows a window
// while another has the display waits for its turn.

import type { HostConnection } from "wpe-node/host";

/** One app's line to the window host, or the shell's, with the windows it wants shown, the one on top last. */
interface Client {
  connection: HostConnection;
  windows: number[];
  /** Its page died and it is being ended, so it shows nothing more. */
  is_ending: boolean;
}

export interface GlassDisplayEvents {
  /** The shell has the display back from an app. */
  returned(): void;
  /** An app's page died, leaving a window that draws nothing and hears nothing, so the app is to be ended. */
  page_died(app_id: string): void;
}

const showing = new Set(["show", "focus", "restore"]);
/** Finds the few lines that matter here, so the rest pass without being read. Quotes inside a message's own text are
 *  escaped, so no text matches. */
const showing_or_leaving = /"kind":"(?:show|focus|restore|hide|close|destroy)"/;
const gone = /"kind":"(?:closed|render_process_gone)"/;
const creating = /"type":"create_window"/;
const quitting = /"type":"quit"/;

function window_command(line: string): { window_id: number; kind: string } | null {
  if (!showing_or_leaving.test(line)) return null;
  const message = JSON.parse(line) as { type?: string; window_id?: number; command?: { kind: string } };
  if (message.type !== "window" || message.window_id === undefined || !message.command) return null;
  return { window_id: message.window_id, kind: message.command.kind };
}

function window_event(line: string): { window_id: number; kind: string } | null {
  if (!gone.test(line)) return null;
  const message = JSON.parse(line) as { type?: string; window_id?: number; event?: { kind: string } };
  if (message.type !== "window_event" || message.window_id === undefined || !message.event) return null;
  return { window_id: message.window_id, kind: message.event.kind };
}

/** The window a line makes filling the display, as the shell's own is and its Settings is not; null for any other. */
function fullscreen_window(line: string): number | null {
  if (!creating.test(line)) return null;
  const message = JSON.parse(line) as { type?: string; window_id?: number; settings?: { fullscreen?: boolean } };
  return message.type === "create_window" && message.settings?.fullscreen ? (message.window_id ?? null) : null;
}

/** Whether a line is the app's last word to the window host, which closes its windows at once. */
function is_quit(line: string): boolean {
  return quitting.test(line) && (JSON.parse(line) as { type?: string }).type === "quit";
}

export class GlassDisplay {
  readonly #shell_id: string;
  readonly #events: GlassDisplayEvents;
  /** The shell's window that fills the display with the slideshow. */
  #home_window: number | null = null;
  #clients = new Map<string, Client>();
  /** Whose turn it is: the shell's, or the opened app's. */
  #holder: string;
  /** The window on the display. */
  #shown: { client: Client; window_id: number } | null = null;

  constructor(shell_id: string, events: GlassDisplayEvents) {
    this.#shell_id = shell_id;
    this.#holder = shell_id;
    this.#events = events;
  }

  /** The connection an app, or the shell, uses in place of its own to the window host. */
  connect(id: string, connection: HostConnection): HostConnection {
    const client: Client = { connection, windows: [], is_ending: false };
    this.#clients.set(id, client);
    connection.on_line((line) => {
      const event = window_event(line);
      if (event?.kind === "render_process_gone") this.#page_died(id, client);
      else if (event?.kind === "closed") {
        if (this.#is_shown(client, event.window_id)) this.#shown = null;
        this.#lower(id, client, event.window_id);
      }
    });
    return {
      write: (line) => this.#write(id, client, line),
      end: () => {
        this.#leave(id, client);
        connection.end();
      },
      on_line: (listener) => connection.on_line(listener),
      on_close: (listener) => connection.on_close(listener),
      on_error: (listener) => connection.on_error(listener),
    };
  }

  /** Gives an app the display. The shell stays on it until the app has a window to show. */
  open(app_id: string): void {
    this.#holder = app_id;
    this.#settle();
  }

  /** Gives the shell the display back, showing the slideshow. The app keeps running, its windows hidden. */
  home(): void {
    const shell = this.#clients.get(this.#shell_id);
    if (shell && this.#home_window !== null && shell.windows.includes(this.#home_window)) shell.windows = [this.#home_window];
    const was_away = this.#holder !== this.#shell_id;
    this.#holder = this.#shell_id;
    this.#settle();
    if (was_away) this.#events.returned();
  }

  #write(id: string, client: Client, line: string): void {
    if (is_quit(line)) this.#leave(id, client);
    if (id === this.#shell_id) this.#home_window = fullscreen_window(line) ?? this.#home_window;
    const command = window_command(line);
    if (!command) return client.connection.write(line);
    if (showing.has(command.kind)) {
      if (client.is_ending) return;
      const already_shown = this.#is_shown(client, command.window_id);
      client.windows = [...client.windows.filter((window_id) => window_id !== command.window_id), command.window_id];
      if (already_shown) client.connection.write(line);
      this.#settle();
      return;
    }
    if (command.kind === "hide") {
      client.connection.write(line);
      if (this.#is_shown(client, command.window_id)) this.#shown = null;
      this.#lower(id, client, command.window_id);
      return;
    }
    // The next window is shown before this one closes, which leaves the risk of closing the one on the display (wpe-node#51).
    this.#lower(id, client, command.window_id);
    client.connection.write(line);
    if (this.#is_shown(client, command.window_id)) this.#shown = null;
  }

  /** A window goes: the app's window under it comes up, and after the app's last one, the shell. */
  #lower(id: string, client: Client, window_id: number): void {
    if (!client.windows.includes(window_id)) return;
    client.windows = client.windows.filter((other) => other !== window_id);
    if (client.windows.length === 0 && id === this.#holder && id !== this.#shell_id) this.home();
    else this.#settle();
  }

  /** An app's page died: the shell takes the display back from it, and the app is ended, its window hidden. */
  #page_died(id: string, client: Client): void {
    if (id === this.#shell_id || client.is_ending) return;
    client.is_ending = true;
    client.windows = [];
    if (id === this.#holder) this.home();
    this.#events.page_died(id);
  }

  /** An app is ending, and its windows with it: the next window is shown first. */
  #leave(id: string, client: Client): void {
    if (this.#clients.get(id) !== client) return;
    this.#clients.delete(id);
    client.windows = [];
    if (id === this.#holder) this.home();
    if (this.#shown?.client === client) this.#shown = null;
  }

  #is_shown(client: Client, window_id: number): boolean {
    return this.#shown?.client === client && this.#shown.window_id === window_id;
  }

  /** Puts the window whose turn it is on the display: the holder's top one, or the shell's while the holder has none. */
  #settle(): void {
    const holder = this.#clients.get(this.#holder);
    const client = holder && holder.windows.length > 0 ? holder : this.#clients.get(this.#shell_id);
    const window_id = client?.windows.at(-1);
    if (!client || window_id === undefined || this.#is_shown(client, window_id)) return;
    if (this.#shown) command_window(this.#shown.client, this.#shown.window_id, "hide");
    command_window(client, window_id, "show");
    this.#shown = { client, window_id };
  }
}

function command_window(client: Client, window_id: number, kind: "show" | "hide"): void {
  client.connection.write(`${JSON.stringify({ type: "window", window_id, command: { kind } })}\n`);
}
