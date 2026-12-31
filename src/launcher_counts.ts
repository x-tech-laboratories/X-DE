// The counts programs on the session bus put on their icons, as com.canonical.Unity.LauncherEntry updates, which
// Electron, KDE and GNOME apps send. Each one goes to the shell as an app's own count does through the platform driver,
// and goes when the program that sent it leaves the bus. The bus is read in a worker (launcher_counts_thread.ts),
// since dbus-next throws outside any handler on some messages, which any program can send.

import { keep_bus_worker, open_session_bus } from "./bus_worker.ts";

type BusMessage = InstanceType<typeof import("dbus-next")["Message"]>;

/** The name a dock takes once it listens; programs already running send their counts again when it appears. */
export const dock_name = "com.canonical.Unity";
export const launcher_interface = "com.canonical.Unity.LauncherEntry";

const bus_name = "org.freedesktop.DBus";
const bus_path = "/org/freedesktop/DBus";

/** The most apps one program may count for, and the longest name of a desktop file. */
export const most_apps = 16;
const longest_name = 255;

/** One sender's count for one app; 0 takes it off. */
export interface LauncherCount {
  /** The app's desktop file without its ending, such as org.kde.kmail2. */
  app_name: string;
  sender: string;
  count: number;
}

export type CountSink = (count: LauncherCount) => void;

// ---------------------------------------------------------------------------------------------------------------------
// Reading an update

export interface LauncherUpdate {
  app_name: string;
  count?: number;
  visible?: boolean;
}

/** What an update says of an app's count; null for one that names no desktop file. An update may hold only what
 *  changed, and a count that is not a whole number from 0 up is left out. */
export function launcher_update(body: unknown[]): LauncherUpdate | null {
  const [address, properties] = body as [unknown, Record<string, { value: unknown }> | undefined];
  const app_name = typeof address === "string" ? /^application:\/\/([^/]+)\.desktop$/.exec(address)?.[1] : undefined;
  if (app_name === undefined || app_name.length > longest_name) return null;
  const value = properties?.count?.value;
  const count = typeof value === "bigint" || typeof value === "number" ? Number(value) : -1;
  const visible = properties?.["count-visible"]?.value;
  return {
    app_name,
    ...(Number.isSafeInteger(count) && count >= 0 ? { count } : {}),
    ...(typeof visible === "boolean" ? { visible } : {}),
  };
}

/** What each program on the bus last said of its apps' counts, telling the sink only when a count shown changes. */
export class SenderCounts {
  #senders = new Map<string, Map<string, { count: number; visible: boolean }>>();
  #sink: CountSink;

  constructor(sink: CountSink) {
    this.#sink = sink;
  }

  updated(sender: string, { app_name, ...change }: LauncherUpdate): void {
    const apps = this.#senders.get(sender) ?? new Map<string, { count: number; visible: boolean }>();
    const before = apps.get(app_name) ?? { count: 0, visible: false };
    if (!apps.has(app_name) && apps.size >= most_apps) return;
    const after = { ...before, ...change };
    apps.set(app_name, after);
    this.#senders.set(sender, apps);
    if (shown(after) !== shown(before)) this.#sink({ app_name, sender, count: shown(after) });
  }

  left(sender: string): void {
    for (const [app_name, entry] of this.#senders.get(sender) ?? []) if (shown(entry) > 0) this.#sink({ app_name, sender, count: 0 });
    this.#senders.delete(sender);
  }
}

const shown = (entry: { count: number; visible: boolean }) => (entry.visible ? entry.count : 0);

// ---------------------------------------------------------------------------------------------------------------------
// Pacing a program that sends many counts

/** The shortest time between two counts of one sender for one app. */
export const pace_in_milliseconds = 100;

/** Passes a count on at once after a quiet spell, and during a burst only the latest one at each step of the pace. */
export class PacedCounts {
  /** The counts passed on less than one step ago, by sender and app. */
  #recent = new Map<string, { sent: number; latest: LauncherCount; timer: NodeJS.Timeout }>();
  #sink: CountSink;

  constructor(sink: CountSink) {
    this.#sink = sink;
  }

  told(count: LauncherCount): void {
    const key = `${count.sender}/${count.app_name}`;
    const recent = this.#recent.get(key);
    if (recent) recent.latest = count;
    else this.#send(key, count);
  }

  /** Passes on what still waits for a sender that left the bus, and forgets the sender. */
  left(sender: string): void {
    for (const [key, { sent, latest, timer }] of this.#recent) {
      if (latest.sender !== sender) continue;
      clearTimeout(timer);
      this.#recent.delete(key);
      if (latest.count !== sent) this.#sink(latest);
    }
  }

  #send(key: string, count: LauncherCount): void {
    // The timer keeps no worker running whose bus went away.
    const timer = setTimeout(() => this.#step(key), pace_in_milliseconds).unref();
    this.#recent.set(key, { sent: count.count, latest: count, timer });
    this.#sink(count);
  }

  #step(key: string): void {
    const recent = this.#recent.get(key);
    this.#recent.delete(key);
    if (recent && recent.latest.count !== recent.sent) this.#send(key, recent.latest);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Listening on the bus, in the worker

/** Listens for programs' counts, and takes the dock's name so running programs send theirs again. Another dock may hold
 *  the name; the counts are heard all the same. */
export async function listen_for_counts(sink: CountSink, bus_address?: string): Promise<void> {
  const { dbus, bus } = open_session_bus(bus_address);
  const paced = new PacedCounts(sink);
  const counts = new SenderCounts((count) => paced.told(count));
  bus.on("message", (message: BusMessage) => {
    if (message.type !== dbus.MessageType.SIGNAL || !message.sender) return;
    if (message.interface === launcher_interface && message.member === "Update") {
      const update = launcher_update(message.body as unknown[]);
      if (update) counts.updated(message.sender, update);
    } else if (message.sender === bus_name && message.member === "NameOwnerChanged") {
      const sender = String(message.body[0]);
      counts.left(sender);
      paced.left(sender);
    }
  });

  const listen = (rule: string) => bus.call(new dbus.Message({ destination: bus_name, path: bus_path, interface: bus_name, member: "AddMatch", signature: "s", body: [rule] }));
  await listen(`type='signal',interface='${launcher_interface}',member='Update'`);
  // An empty third argument is a name with no new owner: its program left the bus.
  await listen(`type='signal',sender='${bus_name}',interface='${bus_name}',member='NameOwnerChanged',arg2=''`);
  await bus.requestName(dock_name, 0);
}

// ---------------------------------------------------------------------------------------------------------------------
// Keeping the worker running, in the system process

export interface FollowOptions {
  /** The bus to listen on; the session's unless given. */
  bus_address?: string;
  /** How long to wait before the first restart; each one after waits twice as long, up to five minutes. */
  first_delay_in_milliseconds?: number;
}

/** Hears programs' counts from a worker, and takes off every count it told of when it ends. */
export function follow_launcher_counts(sink: CountSink, { bus_address, first_delay_in_milliseconds = 1000 }: FollowOptions = {}): { close(): void } {
  const showing = new Map<string, LauncherCount>();
  const worker = keep_bus_worker<LauncherCount>({
    thread: "launcher_counts_thread",
    name: "launcher counts",
    ended_message: "icon counts from the session bus stopped, and start again soon",
    bus_address,
    first_delay_in_milliseconds,
    longest_delay_in_milliseconds: 5 * 60_000,
    heard(count) {
      const key = `${count.sender}/${count.app_name}`;
      if (count.count > 0) showing.set(key, count);
      else showing.delete(key);
      sink(count);
    },
    ended() {
      for (const count of showing.values()) sink({ ...count, count: 0 });
      showing.clear();
    },
  });
  return { close: () => worker.close() };
}
