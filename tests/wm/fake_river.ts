// A river stand-in for tests: a Unix socket server that speaks the same protocol files, records every request the
// window manager sends, and sends the events a test asks for.

import { mkdtempSync } from "node:fs";
import { createServer, createConnection, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Connection, decode, encode, Framer, read_protocols, window_manager_protocols, type Interface, type WireValue } from "../../src/wm/wayland.ts";

export interface Request {
  iface: string;
  id: number;
  name: string;
  args: (number | string | Buffer)[];
}

export class FakeRiver {
  readonly interfaces = read_protocols(window_manager_protocols);
  readonly requests: Request[] = [];
  readonly path = join(mkdtempSync(join(tmpdir(), "x-de-river-")), "wayland-test");
  private readonly server: Server;
  private client: Socket | null = null;
  private readonly kinds = new Map<number, string>([[1, "wl_display"]]);
  private next_server_id = 0xff000000;
  private waiting: (() => void)[] = [];

  constructor() {
    this.server = createServer((socket) => {
      this.client = socket;
      const framer = new Framer();
      socket.on("data", (data) => {
        for (const message of framer.push(data)) this.receive(message.sender, message.opcode, message.body);
        for (const resolve of this.waiting.splice(0)) resolve();
      });
    });
  }

  listen(): Promise<void> {
    return new Promise((resolve) => this.server.listen(this.path, resolve));
  }

  connect(): Connection {
    return new Connection(read_protocols(window_manager_protocols), createConnection(this.path));
  }

  close(): void {
    this.client?.destroy();
    this.server.close();
  }

  /** The id the client gave the first object of an interface it bound or made. */
  id_of(iface: string, nth = 0): number {
    const ids = [...this.kinds].filter(([, kind]) => kind === iface).map(([id]) => id);
    const id = ids[nth];
    if (id === undefined) throw new Error(`No ${iface} object`);
    return id;
  }

  /** Sends an event; a new_id argument makes a new server object of its interface, whose id is returned. */
  event(object: number, name: string, ...args: (number | string)[]): number | undefined {
    return this.event_as(this.kinds.get(object) ?? "", object, name, ...args);
  }

  /** Sends an event as if from an object of `kind`, whether or not the client knows the object. */
  event_as(kind: string, object: number, name: string, ...args: (number | string)[]): number | undefined {
    const iface = this.iface(kind);
    const opcode = iface.events.findIndex((event) => event.name === name);
    const message = iface.events[opcode];
    if (!message) throw new Error(`${iface.name} has no event ${name}`);
    let made: number | undefined;
    let given = 0;
    const values = message.args.map((arg): WireValue => {
      if (arg.type === "new_id") {
        made = this.next_server_id++;
        this.kinds.set(made, arg.interface ?? "");
        return ["uint", made];
      }
      const value = args[given++] ?? 0;
      return [arg.type === "object" ? "uint" : arg.type, value];
    });
    this.client?.write(encode(object, opcode, values));
    return made;
  }

  /** Waits until a request matching `test` has arrived. */
  async until(test: (request: Request) => boolean): Promise<Request> {
    for (;;) {
      const found = this.requests.find(test);
      if (found) return found;
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
  }

  named(name: string): Request[] {
    return this.requests.filter((request) => request.name === name);
  }

  private iface(name: string): Interface {
    const found = this.interfaces.get(name);
    if (!found) throw new Error(`No interface ${name}`);
    return found;
  }

  private receive(sender: number, opcode: number, body: Buffer): void {
    const kind = this.kinds.get(sender) ?? "";
    if (kind === "wl_registry" && opcode === 0) {
      const [name, iface, version, id] = decode([{ name: "name", type: "uint" }, { name: "interface", type: "string" }, { name: "version", type: "uint" }, { name: "id", type: "uint" }], body);
      this.kinds.set(id as number, iface as string);
      this.requests.push({ iface: kind, id: sender, name: "bind", args: [name as number, iface as string, version as number, id as number] });
      return;
    }
    const message = this.iface(kind).requests[opcode];
    if (!message) throw new Error(`Unknown request ${opcode} on ${kind}`);
    const args = decode(message.args, body);
    message.args.forEach((arg, index) => {
      if (arg.type === "new_id" && arg.interface) this.kinds.set(args[index] as number, arg.interface);
    });
    this.requests.push({ iface: kind, id: sender, name: message.name, args });
  }
}
