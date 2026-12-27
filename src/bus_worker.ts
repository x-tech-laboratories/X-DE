// A listener on the session bus in a worker of its own, started again whenever it ends. dbus-next throws outside any
// handler on some messages, which any program on the bus can send, so X-DE's system process never reads the bus itself.

import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";

type DbusNext = typeof import("dbus-next");

// ---------------------------------------------------------------------------------------------------------------------
// Opening the bus, in the worker

/** Has dbus-next open the bus with Node's own sockets: its native addon is not safe to load in a worker. */
export const node_socket_address = (address: string) => address.replaceAll(/(unix:(?:[^;]*,)?)path=/g, "$1socket=").replaceAll(/(unix:(?:[^;]*,)?)abstract=/g, "$1socket=\0");

/** The bus at the address, or the session's. An error on it is left unheard, so it ends the worker this runs in, and so
 *  does the bus going away, which leaves the worker nothing to wait for. */
export function open_session_bus(bus_address = process.env.DBUS_SESSION_BUS_ADDRESS) {
  if (!bus_address) throw new Error("there is no session bus: DBUS_SESSION_BUS_ADDRESS is not set");
  const dbus = createRequire(import.meta.url)("dbus-next") as DbusNext;
  return { dbus, bus: dbus.sessionBus({ busAddress: node_socket_address(bus_address) }) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Keeping the worker running, in the system process

/** What a bus worker's entry reads from its workerData. */
export interface BusWorkerData {
  /** The bus to listen on; the session's unless given. */
  bus_address?: string;
}

export interface BusWorkerOptions<Heard> extends BusWorkerData {
  /** The worker's entry beside this file, without its ending. */
  thread: string;
  name: string;
  /** What the log says when the worker ended, before the reason. */
  ended_message: string;
  /** How long to wait before the first restart; each one after waits twice as long, up to the longest. */
  first_delay_in_milliseconds: number;
  longest_delay_in_milliseconds: number;
  /** Hears the worker; what it throws is logged, and goes no further. */
  heard(message: Heard): void;
  /** The worker ended by itself, and starts again after the delay. */
  ended?(): void;
}

export interface BusWorker<Told> {
  /** Sends the worker a message; one sent while there is no worker, or as it ends, is lost. */
  tell(message: Told): void;
  close(): void;
}

/** Runs the worker until it is closed. When the worker ends, as on a message dbus-next cannot read or a bus that went
 *  away, it starts again after a delay; a worker that ran for longer than the longest delay starts the delays over. */
export function keep_bus_worker<Heard, Told = never>(options: BusWorkerOptions<Heard>): BusWorker<Told> {
  const { thread, name, bus_address, first_delay_in_milliseconds, longest_delay_in_milliseconds } = options;
  // Run from source in tests the worker's entry is .ts, and built it is .js.
  const entry = new URL(`./${thread}${import.meta.url.endsWith(".ts") ? ".ts" : ".js"}`, import.meta.url);
  const workerData: BusWorkerData = { bus_address };
  let delay = first_delay_in_milliseconds;
  let last_reason = "";
  let closed = false;
  let worker: Worker;
  let restart: NodeJS.Timeout | undefined;

  // A message from the bus must not end the system process through what is done with it.
  const logged = (action: () => void) => {
    try {
      action();
    } catch (error) {
      console.error(`[x-de] the ${name} worker's message could not be handled:`, error);
    }
  };

  const start = () => {
    const started = Date.now();
    let reason = "the session bus went away or could not be reached";
    worker = new Worker(entry, { workerData, name });
    worker.on("message", (message: Heard) => {
      if (!closed) logged(() => options.heard(message));
    });
    worker.on("error", (error: unknown) => (reason = error instanceof Error ? error.message : String(error)));
    worker.once("exit", () => {
      if (closed) return;
      // The same reason again, such as a computer with no session bus, is said once.
      if (reason !== last_reason) console.error(`[x-de] ${options.ended_message}: ${reason}`);
      last_reason = reason;
      if (Date.now() - started > longest_delay_in_milliseconds) delay = first_delay_in_milliseconds;
      restart = setTimeout(start, delay).unref();
      delay = Math.min(delay * 2, longest_delay_in_milliseconds);
      logged(() => options.ended?.());
    });
  };
  start();

  return {
    tell: (message) => worker.postMessage(message),
    close() {
      closed = true;
      clearTimeout(restart);
      void worker.terminate();
    },
  };
}
