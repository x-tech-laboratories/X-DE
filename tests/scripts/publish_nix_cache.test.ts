import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { run_with_stand_ins } from "../support/stand_ins.ts";

const script = fileURLToPath(new URL("../../scripts/publish_nix_cache.sh", import.meta.url));

// Publishes one path with a `gh` whose first `refusals` calls fail, as they do while GitHub is out of reach.
function publish(refusals: number) {
  const key_file = join(mkdtempSync(join(tmpdir(), "x-de-key-")), "key");
  writeFileSync(key_file, "test-1:not-a-key\n");
  return run_with_stand_ins(script, ["nix-cache-armv7l", "/nix/store/new-x-de"], {
    programs: {
      nix: `case "$*" in *path-info*) echo '{"/nix/store/new-x-de": {"narHash": "h", "narSize": 1, "references": [], "signatures": ["test-1:s"]}}' ;; *) echo hash ;; esac`,
      zstd: "cat",
      gh: `[ "$(wc -l < "$CALLS_FOLDER/gh")" -gt ${refusals} ]`,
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

  it("asks for the release and uploads again after a refusal", () => {
    const { status, calls } = publish(3);

    expect(status).toBe(0);
    expect(commands(calls("gh"))).toEqual(["release view", "release create", "release view", "release create", "release upload", "release upload"]);
    expect(calls("sleep")).toEqual(["60"]);
  });

  it("fails when GitHub stays out of reach", () => {
    expect(publish(1000).status).toBe(1);
  });
});
