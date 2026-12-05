// A Wayland client in plain TypeScript: reads protocol XML files and speaks the wire format over the compositor's
// socket. Enough for river's window manager protocols, which pass no file descriptors; a message carrying one throws.

import { readFileSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { join } from "node:path";

type ArgType = "int" | "uint" | "fixed" | "string" | "object" | "new_id" | "array" | "fd";
interface Arg { name: string; type: ArgType; interface?: string }
interface Message { name: string; args: Arg[] }
interface Interface { name: string; version: number; requests: Message[]; events: Message[] }

const attr = (tag: string, name: string) => new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1];

/** Reads the interfaces of a protocol file. A regular expression reads the few tags it needs; descriptions are skipped. */
export function read_protocol(path: string): Interface[] {
  const text = readFileSync(path, "utf8").replace(/<description[\s\S]*?<\/description>/g, "").replace(/<!--[\s\S]*?-->/g, "");
  const interfaces: Interface[] = [];
  for (const block of text.matchAll(/<interface ([^>]*)>([\s\S]*?)<\/interface>/g)) {
    const head = block[1] ?? "";
    const body = block[2] ?? "";
    const messages = (kind: string) =>
      [...body.matchAll(new RegExp(`<${kind} ([^>]*?)(?:/>|>([\\s\\S]*?)</${kind}>)`, "g"))].map((m) => ({
        name: attr(m[1] ?? "", "name") ?? "",
        args: [...(m[2] ?? "").matchAll(/<arg ([^>]*?)\/?>/g)].map((a) => ({
          name: attr(a[1] ?? "", "name") ?? "",
          type: attr(a[1] ?? "", "type") as ArgType,
          interface: attr(a[1] ?? "", "interface"),
        })),
      }));
    interfaces.push({ name: attr(head, "name") ?? "", version: Number(attr(head, "version") ?? 1), requests: messages("request"), events: messages("event") });
  }
  return interfaces;
}

type Listener = (...args: unknown[]) => void;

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

  on(event: string, listener: Listener): this {
    if (!this.iface.events.some((message) => message.name === event)) throw new Error(`${this.iface.name} has no event ${event}`);
    this.listeners.set(event, listener);
    return this;
  }

  /** Sends a request; returns the object a new_id argument makes, if any. */
  send(request: string, ...args: unknown[]): WlObject | undefined {
    return this.connection.send(this, request, args);
  }
}

export class Connection {
  private readonly socket: Socket;
  private readonly interfaces = new Map<string, Interface>();
  private readonly objects = new Map<number, WlObject>();
  private next_id = 2;
  private pending = Buffer.alloc(0);
  readonly display: WlObject;

  constructor(protocols: string[], socket_path = join(process.env.XDG_RUNTIME_DIR ?? "/tmp", process.env.WAYLAND_DISPLAY ?? "wayland-0")) {
    for (const path of protocols) for (const iface of read_protocol(path)) this.interfaces.set(iface.name, iface);
    this.display = new WlObject(this, 1, this.interface("wl_display"));
    this.objects.set(1, this.display);
    this.display.on("error", (object, code, message) => {
      throw new Error(`Wayland error on ${(object as WlObject | undefined)?.iface.name ?? object}: ${code} ${message}`);
    });
    this.display.on("delete_id", (id) => this.objects.delete(id as number));
    this.socket = createConnection(socket_path);
    this.socket.on("data", (data) => this.receive(data));
  }

  interface(name: string): Interface {
    const found = this.interfaces.get(name);
    if (!found) throw new Error(`No protocol file defines ${name}`);
    return found;
  }

  /** Binds a global from the registry by interface name, at no higher a version than asked. */
  bind(registry: WlObject, name: number, iface: string, version: number): WlObject {
    const object = new WlObject(this, this.next_id++, this.interface(iface));
    this.objects.set(object.id, object);
    this.write(registry, 0, [
      ["uint", name],
      ["string", iface],
      ["uint", version],
      ["uint", object.id],
    ]);
    return object;
  }

  send(target: WlObject, request: string, args: unknown[]): WlObject | undefined {
    const opcode = target.iface.requests.findIndex((message) => message.name === request);
    const message = target.iface.requests[opcode];
    if (!message) throw new Error(`${target.iface.name} has no request ${request}`);
    let made: WlObject | undefined;
    let given = 0;
    const parts: [ArgType, unknown][] = message.args.map((arg) => {
      if (arg.type === "new_id") {
        if (!arg.interface) throw new Error("Use bind for an untyped new_id");
        made = new WlObject(this, this.next_id++, this.interface(arg.interface));
        this.objects.set(made.id, made);
        return ["uint", made.id];
      }
      const value = args[given++];
      if (arg.type === "object") return ["uint", value === null || value === undefined ? 0 : (value as WlObject).id];
      if (arg.type === "fd") throw new Error("This client passes no file descriptors");
      return [arg.type, value];
    });
    this.write(target, opcode, parts);
    return made;
  }

  private write(target: WlObject, opcode: number, parts: [ArgType, unknown][]): void {
    const chunks: Buffer[] = [];
    for (const [type, value] of parts) {
      if (type === "string") {
        const bytes = Buffer.from(`${value as string}\0`, "utf8");
        const length = Buffer.alloc(4);
        length.writeUInt32LE(bytes.length);
        chunks.push(length, bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4));
      } else {
        const word = Buffer.alloc(4);
        if (type === "int") word.writeInt32LE(value as number);
        else if (type === "fixed") word.writeInt32LE(Math.round((value as number) * 256));
        else word.writeUInt32LE(value as number);
        chunks.push(word);
      }
    }
    const body = Buffer.concat(chunks);
    const head = Buffer.alloc(8);
    head.writeUInt32LE(target.id, 0);
    head.writeUInt32LE(((body.length + 8) << 16) | opcode, 4);
    this.socket.write(Buffer.concat([head, body]));
  }

  private receive(data: Buffer): void {
    this.pending = Buffer.concat([this.pending, data]);
    while (this.pending.length >= 8) {
      const id = this.pending.readUInt32LE(0);
      const word = this.pending.readUInt32LE(4);
      const size = word >>> 16;
      if (this.pending.length < size) return;
      const body = this.pending.subarray(8, size);
      this.pending = this.pending.subarray(size);
      this.dispatch(id, word & 0xffff, body);
    }
  }

  private dispatch(id: number, opcode: number, body: Buffer): void {
    const target = this.objects.get(id);
    if (!target) return; // an event for an object already destroyed
    const message = target.iface.events[opcode];
    if (!message) throw new Error(`Unknown event ${opcode} on ${target.iface.name}`);
    let at = 0;
    const values = message.args.map((arg) => {
      if (arg.type === "fd") throw new Error(`${target.iface.name}.${message.name} passes a file descriptor`);
      if (arg.type === "string" || arg.type === "array") {
        const length = body.readUInt32LE(at);
        const bytes = body.subarray(at + 4, at + 4 + length);
        at += 4 + length + ((4 - (length % 4)) % 4);
        return arg.type === "string" ? bytes.subarray(0, Math.max(0, length - 1)).toString("utf8") : bytes;
      }
      const raw = arg.type === "int" ? body.readInt32LE(at) : body.readUInt32LE(at);
      at += 4;
      if (arg.type === "fixed") return raw / 256;
      if (arg.type === "new_id") {
        const made = new WlObject(this, raw, this.interface(arg.interface ?? ""));
        this.objects.set(raw, made);
        return made;
      }
      if (arg.type === "object") return raw === 0 ? null : this.objects.get(raw) ?? raw;
      return raw;
    });
    target.listeners.get(message.name)?.(...values);
  }
}
