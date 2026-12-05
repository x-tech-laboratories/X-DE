// A Unix socket that takes one JSON line per connection, as WPE-Node's launch socket and X-App's daemon runner both
// do: the session owns the socket unless another runner already answers there, and takes over one left behind.

import { existsSync, mkdirSync, rmSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { dirname } from "node:path";

export interface LineServer {
  /** Stops taking requests; connections already answered stay open until their answer is done. */
  close(): void;
}

/** Whether something answers at the path; a socket file left behind refuses the connection. */
export function answered(path: string): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect(path);
    socket.once("connect", () => {
      socket.destroy();
      done(true);
    });
    socket.once("error", () => done(false));
  });
}

/** Listens at the path and hands each connection's first line to `answer`, unless another server already answers
 *  there; then it resolves to null. */
export async function serve_lines(path: string, answer: (socket: Socket, line: string) => void): Promise<LineServer | null> {
  if (existsSync(path)) {
    if (await answered(path)) return null;
    rmSync(path, { force: true });
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const server: Server = createServer((socket) => {
    socket.setEncoding("utf8");
    socket.on("error", () => undefined);
    let buffer = "";
    const read = (chunk: string) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline < 0) return;
      socket.off("data", read);
      answer(socket, buffer.slice(0, newline));
    };
    socket.on("data", read);
  });
  await new Promise<void>((listening, failed) => {
    server.once("error", failed);
    server.listen(path, () => listening());
  });
  return {
    close: () => {
      server.close();
      rmSync(path, { force: true });
    },
  };
}
