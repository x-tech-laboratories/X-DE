import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { run_with_stand_ins } from "../support/stand_ins.ts";

const script = fileURLToPath(new URL("../../scripts/publish_nix_cache.sh", import.meta.url));

// Publishes one path with a `gh` that refuses the first `refusals` of the calls starting with `refused_command`.
function publish(refusals: number, refused_command = "release") {
  const folder = mkdtempSync(join(tmpdir(), "x-de-publish-"));
  const key_file = join(folder, "key");
  const built_path = join(folder, "new-x-de");
  writeFileSync(key_file, "test-1:not-a-key\n");
  // The script resolves the path it is given, which needs its folder to exist.
  writeFileSync(built_path, "");
  return run_with_stand_ins(script, ["nix-cache-armv7l", built_path], {
    programs: {
      nix: `case "$*" in *path-info*) echo '{"${built_path}": {"narHash": "h", "narSize": 1, "references": [], "signatures": ["test-1:s"]}}' ;; *) echo hash ;; esac`,
      zstd: "cat",
      gh: `case "$*" in "${refused_command}"*) [ "$(grep -c "^${refused_command}" "$CALLS_FOLDER/gh")" -gt ${refusals} ] ;; esac`,
      sleep: "",
    },
    environment: { NIX_CACHE_KEY_FILE: key_file },
  });
}

function commands(calls: string[]): string[] {
  return calls.map((call) => call.split(" ").slice(0, 2).join(" "));
}

describe("publish_nix_cache.sh", () => {
  it("uploads the archive before the narinfo that names it", () => {
    const { status, calls } = publish(0);

    expect(status).toBe(0);
    expect(commands(calls("gh"))).toEqual(["release view", "release upload", "release upload"]);
    expect(calls("gh")[1]).toContain("hash.nar.zst");
    expect(calls("gh")[2]).toContain("new.narinfo");
  });

  it("asks for the release again after a refusal", () => {
    const { status, calls } = publish(3);

    expect(status).toBe(0);
    expect(commands(calls("gh"))).toEqual(["release view", "release create", "release view", "release create", "release upload", "release upload"]);
    expect(calls("sleep")).toEqual(["60"]);
  });

  it("uploads a file again after a refusal", () => {
    const { status, calls } = publish(2, "release upload");

    expect(status).toBe(0);
    expect(commands(calls("gh"))).toEqual(["release view", ...Array(4).fill("release upload")]);
    expect(calls("gh")[3]).toContain("hash.nar.zst");
    expect(calls("gh")[4]).toContain("new.narinfo");
    expect(calls("sleep")).toEqual(["60", "120"]);
  });

  it.each(["release", "release upload"])("fails when GitHub keeps refusing `gh %s`", (refused_command) => {
    const { status, output, calls } = publish(1000, refused_command);

    expect(status).toBe(1);
    expect(output).toContain("refused (attempt 8), waiting");
    expect(output).not.toContain("published to");
    expect(calls("sleep")).toHaveLength(8);
  });
});
