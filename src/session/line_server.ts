// A Unix socket that takes one JSON line per connection, as WPE-Node's launch socket and X-App's daemon runner both
// do: the session owns the socket unless another runner already answers there, and takes over one left behind.

import { chmodSync, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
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

/** Makes sure only the user reaches sockets in the folder, since a launcher sends its whole environment: Node cannot
 *  ask a connection's peer who it is (SO_PEERCRED), so the folder must be the user's own and closed to everyone else.
 *  A folder of the user's that others could enter is closed; one that belongs to someone else is refused. */
export function private_folder(folder: string, uid = process.getuid?.()): boolean {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const status = statSync(folder);
  if (uid !== undefined && status.uid !== uid) return false;
  if ((status.mode & 0o077) !== 0) chmodSync(folder, 0o700);
  return true;
}

/** Listens at the path and hands each connection's first line to `answer`, unless another server already answers
 *  there; then it resolves to null. */
export async function serve_lines(path: string, answer: (socket: Socket, line: string) => void): Promise<LineServer | null> {
  if (existsSync(path)) {
    if (await answered(path)) return null;
    rmSync(path, { force: true });
  }
  if (!private_folder(dirname(path))) throw new Error(`${dirname(path)} belongs to another user; X-DE will not listen there`);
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
  chmodSync(path, 0o600);
  return {
    close: () => {
      server.close();
      rmSync(path, { force: true });
    },
  };
}
