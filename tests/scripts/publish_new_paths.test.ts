import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { run_with_stand_ins } from "../support/stand_ins.ts";

const script = fileURLToPath(new URL("../../scripts/publish_new_paths.sh", import.meta.url));

// A store with one built target and one path cache.nixos.org has; a cache serves the target once it is published.
const programs = {
  nix: `case "$*" in
    *--derivation*) echo "$FOLDER/a.drv" ;;
    *--json*) echo "{\\"$FOLDER/new-x-de\\": {}, \\"$FOLDER/old-glibc\\": {}, \\"$FOLDER/src-source\\": {\\"ca\\": \\"fixed\\"}}" ;;
    eval*) echo "$FOLDER/new-x-de" ;;
  esac`,
  "nix-store": `touch "$FOLDER/new-x-de" "$FOLDER/old-glibc" "$FOLDER/src-source"
    printf '%s\\n' "$FOLDER/a.drv" "$FOLDER/new-x-de" "$FOLDER/old-glibc" "$FOLDER/src-source" "$FOLDER/not-built"`,
  curl: `case "$*" in
    *cache.nixos.org/old.narinfo) exit 0 ;;
    *X-DE*/new.narinfo) [ -e "$FOLDER/served" ] && exit 0 ;;
  esac
  exit 22`,
  sleep: "",
};
const publishes = { "publish_nix_cache.sh": 'touch "$FOLDER/served"' };

function publish(changed: { programs?: Record<string, string>; beside?: Record<string, string> } = {}) {
  return run_with_stand_ins(script, ["nix-cache-armv7l", ".#x-de"], {
    programs: { ...programs, ...changed.programs },
    beside: changed.beside ?? publishes,
  });
}

describe("publish_new_paths.sh", () => {
  it("publishes only what no cache has, and checks that the target is served", () => {
    const { status, output, calls } = publish();

    expect(status).toBe(0);
    expect(calls("publish_nix_cache.sh")).toEqual([expect.stringMatching(/^nix-cache-armv7l \S+\/new-x-de$/)]);
    expect(output).toContain("the caches serve every target built here");
  });

  it("waits while GitHub does not serve the new file yet", () => {
    const { status, calls } = publish({
      programs: { sleep: '[ "$(wc -l < "$CALLS_FOLDER/sleep")" -lt 3 ] || touch "$FOLDER/served"' },
      beside: { "publish_nix_cache.sh": "" },
    });

    expect(status).toBe(0);
    expect(calls("sleep")).toEqual(["30", "30", "30"]);
  });

  it("fails when the target never reaches a cache", () => {
    const { status, output } = publish({ beside: { "publish_nix_cache.sh": "" } });

    expect(status).toBe(1);
    expect(output).toMatch(/no cache serves: \S+\/new-x-de/);
  });

  it.each([
    ["the build closure", { "nix-store": "exit 1" }],
    ["the paths' details", { nix: `case "$*" in *--json*) exit 1 ;; *) echo "$FOLDER/a.drv" ;; esac` }],
  ])("fails when Nix cannot tell %s", (_subject, broken) => {
    const { status, calls } = publish({ programs: broken });

    expect(status).not.toBe(0);
    expect(calls("publish_nix_cache.sh")).toEqual([]);
  });

  it("leaves a target whose build failed to the workflow", () => {
    const { status, output } = publish({ programs: { nix: programs.nix.replace('eval*) echo "$FOLDER/new-x-de"', 'eval*) echo "$FOLDER/not-built"') } });

    expect(status).toBe(0);
    expect(output).toContain("no target was built here");
  });
});
