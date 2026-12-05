// A Wayland client in plain TypeScript: it reads protocol XML files and speaks the wire format over the compositor's
// socket. river's window management, layer shell and key binding protocols pass no file descriptors, so X-DE's window
// manager needs no native code; a message that would carry one throws.

import { readFileSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export type ArgType = "int" | "uint" | "fixed" | "string" | "object" | "new_id" | "array" | "fd";
export interface Arg {
  name: string;
  type: ArgType;
  interface?: string;
}
export interface Message {
  name: string;
  args: Arg[];
}
export interface Interface {
  name: string;
  version: number;
  requests: Message[];
  events: Message[];
}

/** The protocol files X-DE ships, beside `src` and `dist`. */
export const protocols_folder = fileURLToPath(new URL("../../protocols/", import.meta.url));

export const window_manager_protocols = ["wayland.xml", "river-window-management-v1.xml", "river-layer-shell-v1.xml", "river-xkb-bindings-v1.xml"].map(
  (file) => join(protocols_folder, file),
);

const attribute = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];

/** Reads a protocol file's interfaces. Only the tags the wire format needs are read; descriptions are dropped first. */
export function read_protocol(text: string): Interface[] {
  const plain = text.replace(/<description[\s\S]*?<\/description>/g, "").replace(/<!--[\s\S]*?-->/g, "");
  const interfaces: Interface[] = [];
  for (const block of plain.matchAll(/<interface ([^>]*)>([\s\S]*?)<\/interface>/g)) {
    const head = block[1] ?? "";
    const body = block[2] ?? "";
    const messages = (kind: string): Message[] =>
      [...body.matchAll(new RegExp(`<${kind} ([^>]*?)(?:/>|>([\\s\\S]*?)</${kind}>)`, "g"))].map((match) => ({
        name: attribute(match[1] ?? "", "name") ?? "",
        args: [...(match[2] ?? "").matchAll(/<arg ([^>]*?)\/?>/g)].map((arg) => {
          const found: Arg = { name: attribute(arg[1] ?? "", "name") ?? "", type: attribute(arg[1] ?? "", "type") as ArgType };
          const named = attribute(arg[1] ?? "", "interface");
          if (named) found.interface = named;
          return found;
        }),
      }));
    interfaces.push({ name: attribute(head, "name") ?? "", version: Number(attribute(head, "version") ?? 1), requests: messages("request"), events: messages("event") });
  }
  return interfaces;
}

export function read_protocols(paths: string[]): Map<string, Interface> {
  const interfaces = new Map<string, Interface>();
  for (const path of paths) for (const found of read_protocol(readFileSync(path, "utf8"))) interfaces.set(found.name, found);
  return interfaces;
}

/** One argument as it goes on the wire: its wire type and its value, objects and new objects given as ids. */
export type WireValue = [ArgType, number | string | Buffer];

export function encode(sender: number, opcode: number, values: WireValue[]): Buffer {
  const chunks: Buffer[] = [];
  for (const [type, value] of values) {
    if (type === "fd") throw new Error("This client passes no file descriptors");
    if (type === "string" || type === "array") {
      const bytes = type === "string" ? Buffer.from(`${value as string}\0`, "utf8") : (value as Buffer);
      const length = Buffer.alloc(4);
      length.writeUInt32LE(bytes.length);
      chunks.push(length, bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4));
      continue;
    }
    const word = Buffer.alloc(4);
    if (type === "int") word.writeInt32LE(value as number);
    else if (type === "fixed") word.writeInt32LE(Math.round((value as number) * 256));
    else word.writeUInt32LE(value as number);
    chunks.push(word);
  }
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(8);
  head.writeUInt32LE(sender, 0);
  head.writeUInt32LE(((body.length + 8) << 16) | opcode, 4);
  return Buffer.concat([head, body]);
}

/** Reads a message's arguments as numbers, strings and buffers; objects and new objects stay ids. */
export function decode(args: Arg[], body: Buffer): (number | string | Buffer)[] {
  let at = 0;
  return args.map((arg) => {
    if (arg.type === "fd") throw new Error(`A message passes a file descriptor (${arg.name})`);
    if (arg.type === "string" || arg.type === "array") {
      const length = body.readUInt32LE(at);
      const bytes = body.subarray(at + 4, at + 4 + length);
      at += 4 + length + ((4 - (length % 4)) % 4);
      return arg.type === "string" ? bytes.subarray(0, Math.max(0, length - 1)).toString("utf8") : Buffer.from(bytes);
    }
    const value = arg.type === "int" || arg.type === "fixed" ? body.readInt32LE(at) : body.readUInt32LE(at);
    at += 4;
    return arg.type === "fixed" ? value / 256 : value;
  });
}

/** Splits a stream into whole messages: sender, opcode and body. */
export class Framer {
  private pending = Buffer.alloc(0);

  push(data: Buffer): { sender: number; opcode: number; body: Buffer }[] {
    this.pending = Buffer.concat([this.pending, data]);
    const messages: { sender: number; opcode: number; body: Buffer }[] = [];
    while (this.pending.length >= 8) {
      const word = this.pending.readUInt32LE(4);
      const size = word >>> 16;
      if (size < 8) throw new Error("A message shorter than its header");
      if (this.pending.length < size) break;
      messages.push({ sender: this.pending.readUInt32LE(0), opcode: word & 0xffff, body: this.pending.subarray(8, size) });
      this.pending = this.pending.subarray(size);
    }
    return messages;
  }
}

export type Listener = (...args: never[]) => void;

export class WlObject {
  readonly listeners = new Map<string, Listener>();
  readonly connection: Connection;
  readonly id: number;
  readonly iface: Interface;

  constructor(connection: Connection, id: number, iface: Interface) {
    this.connection = connection;
    this.id = id;
    this.iface = iface;
  }

  /** Listens to an event. Arguments arrive as numbers, strings, buffers, objects (WlObject or null) and new objects. */
  on(event: string, listener: Listener): this {
    if (!this.iface.events.some((message) => message.name === event)) throw new Error(`${this.iface.name} has no event ${event}`);
    this.listeners.set(event, listener);
    return this;
  }

  /** Sends a request; returns the object a typed new_id argument makes. */
  send(request: string, ...args: (number | string | WlObject | null)[]): WlObject | undefined {
    return this.connection.send(this, request, args);
  }
}

export class Connection {
  readonly interfaces: Map<string, Interface>;
  readonly display: WlObject;
  private readonly objects = new Map<number, WlObject>();
  private readonly socket: Socket;
  private readonly framer = new Framer();
  private next_id = 2;
  private failure: ((error: Error) => void) | null = null;

  constructor(interfaces: Map<string, Interface>, socket: Socket) {
    this.interfaces = interfaces;
    this.socket = socket;
    this.display = new WlObject(this, 1, this.interface("wl_display"));
    this.objects.set(1, this.display);
    this.display.on("error", ((object: WlObject | number | null, code: number, message: string) => {
      const name = object instanceof WlObject ? object.iface.name : String(object);
      this.fail(new Error(`Wayland error on ${name}: ${code} ${message}`));
    }) as Listener);
    this.display.on("delete_id", ((id: number) => void this.objects.delete(id)) as Listener);
    socket.on("data", (data: Buffer) => {
      try {
        for (const message of this.framer.push(data)) this.dispatch(message.sender, message.opcode, message.body);
      } catch (error) {
        this.fail(error as Error);
      }
    });
    socket.on("error", (error) => this.fail(error));
  }

  /** Connects to the compositor named by the environment, as every Wayland client does. */
  static open(interfaces: Map<string, Interface>, environment: NodeJS.ProcessEnv = process.env): Connection {
    const display = environment.WAYLAND_DISPLAY ?? "wayland-0";
    const path = display.startsWith("/") ? display : join(environment.XDG_RUNTIME_DIR ?? "/tmp", display);
    return new Connection(interfaces, createConnection(path));
  }

  /** Where errors go: a protocol error from the compositor, a broken message or a lost socket. */
  on_failure(handler: (error: Error) => void): void {
    this.failure = handler;
  }

  interface(name: string): Interface {
    const found = this.interfaces.get(name);
    if (!found) throw new Error(`No protocol file defines ${name}`);
    return found;
  }

  /** Binds a global from the registry; wl_registry.bind's new_id carries its interface and version on the wire. */
  bind(registry: WlObject, name: number, iface: string, version: number): WlObject {
    const object = this.make(iface);
    this.socket.write(encode(registry.id, 0, [["uint", name], ["string", iface], ["uint", version], ["uint", object.id]]));
    return object;
  }

  send(target: WlObject, request: string, args: (number | string | WlObject | null)[]): WlObject | undefined {
    const opcode = target.iface.requests.findIndex((message) => message.name === request);
    const message = target.iface.requests[opcode];
    if (!message) throw new Error(`${target.iface.name} has no request ${request}`);
    let made: WlObject | undefined;
    let given = 0;
    const values = message.args.map((arg): WireValue => {
      if (arg.type === "new_id") {
        if (!arg.interface) throw new Error("An untyped new_id goes through bind");
        made = this.make(arg.interface);
        return ["uint", made.id];
      }
      const value = args[given++];
      if (arg.type === "object") return ["uint", value instanceof WlObject ? value.id : 0];
      if (value === undefined || value === null || value instanceof WlObject) throw new Error(`${target.iface.name}.${request} needs ${arg.name}`);
      return [arg.type, value];
    });
    this.socket.write(encode(target.id, opcode, values));
    return made;
  }

  close(): void {
    this.socket.end();
  }

  private make(iface: string): WlObject {
    const object = new WlObject(this, this.next_id++, this.interface(iface));
    this.objects.set(object.id, object);
    return object;
  }

  private dispatch(sender: number, opcode: number, body: Buffer): void {
    const target = this.objects.get(sender);
    if (!target) return; // an event for an object already gone
    const message = target.iface.events[opcode];
    if (!message) throw new Error(`Unknown event ${opcode} on ${target.iface.name}`);
    const values = decode(message.args, body).map((value, index) => {
      const arg = message.args[index];
      if (arg?.type === "new_id") {
        const made = new WlObject(this, value as number, this.interface(arg.interface ?? ""));
        this.objects.set(made.id, made);
        return made;
      }
      if (arg?.type === "object") return value === 0 ? null : (this.objects.get(value as number) ?? value);
      return value;
    });
    (target.listeners.get(message.name) as ((...args: unknown[]) => void) | undefined)?.(...values);
  }

  private fail(error: Error): void {
    if (this.failure) this.failure(error);
    else throw error;
  }
}
