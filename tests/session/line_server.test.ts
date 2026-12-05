import { chmodSync, mkdirSync, mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { private_folder, serve_lines } from "../../src/session/line_server.ts";

describe("private_folder", () => {
  it("closes the user's folder to everyone else, and refuses another user's", () => {
    const folder = join(mkdtempSync(join(tmpdir(), "x-de-folder-")), "wpe-node");
    mkdirSync(folder, { mode: 0o755 });
    chmodSync(folder, 0o755);
    expect(private_folder(folder)).toBe(true);
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    // One made fresh is the user's alone from the start.
    const fresh = join(folder, "fresh");
    expect(private_folder(fresh)).toBe(true);
    expect(statSync(fresh).mode & 0o777).toBe(0o700);
    const someone_else = (process.getuid?.() ?? 0) + 1;
    expect(private_folder(folder, someone_else)).toBe(false);
  });
});

describe("serve_lines", () => {
  it("lets only the user reach its socket, and will not listen in another user's folder", async () => {
    const folder = join(mkdtempSync(join(tmpdir(), "x-de-lines-")), "runtime");
    const path = join(folder, "launch.sock");
    const server = await serve_lines(path, (socket) => socket.end());
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    server?.close();
    // Root may enter any folder, so the refusal is checked with a folder no user owns: the root of the file system.
    if (process.getuid?.() !== 0) await expect(serve_lines("/launch.sock", () => undefined)).rejects.toThrow("belongs to another user");
  });
});
