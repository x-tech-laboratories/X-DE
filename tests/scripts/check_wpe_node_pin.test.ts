import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

const repository = fileURLToPath(new URL("../../", import.meta.url));

function read_lock(name: string) {
  return JSON.parse(readFileSync(join(repository, name), "utf8"));
}

const pinned_commit: string = read_lock("flake.lock").nodes["wpe-node"].locked.rev;
const package_version: string = read_lock("package-lock.json").packages["node_modules/wpe-node"].version;

// Runs the check against a copy of WPE-Node's source whose window host has the given version line.
function check(version_line: string) {
  const source = mkdtempSync(join(tmpdir(), "x-de-wpe-node-"));
  mkdirSync(join(source, pinned_commit, "nix"), { recursive: true });
  writeFileSync(join(source, pinned_commit, "nix", "host.nix"), `stdenv.mkDerivation {\n  ${version_line}\n}\n`);
  return spawnSync(join(repository, "scripts/check_wpe_node_pin.sh"), {
    encoding: "utf8",
    env: { ...process.env, WPE_NODE_SOURCE_URL: pathToFileURL(source).href },
  });
}

describe("check_wpe_node_pin.sh", () => {
  it("passes when the pinned host has the package's version", () => {
    expect(check(`version = "${package_version}";`).status).toBe(0);
  });

  it("fails when the pinned host has another version, and names both", () => {
    const { status, stderr } = check('version = "0.0.1";');

    expect(status).toBe(1);
    expect(stderr).toContain("window host is 0.0.1");
    expect(stderr).toContain(`wpe-node ${package_version}`);
  });

  it("fails when the host's version cannot be read", () => {
    expect(check("pname = \"wpe-node-host\";").status).toBe(1);
  });
});
