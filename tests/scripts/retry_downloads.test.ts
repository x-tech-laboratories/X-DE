import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("../../scripts/retry_downloads.sh", import.meta.url));

// Runs the script on a command that counts its runs and fails with `message` until it has run `failures` times.
function retry(message: string, failures: number): { status: number | null; output: string; runs: number } {
  const count_file = join(mkdtempSync(join(tmpdir(), "x-de-retry-")), "runs");
  const command = `echo run >> "$1"; [ "$(wc -l < "$1")" -gt ${failures} ] && echo built && exit 0; echo "$2" >&2; exit 7`;
  const { status, stdout } = spawnSync(script, ["bash", "-c", command, "command", count_file, message], {
    encoding: "utf8",
    env: { ...process.env, RETRY_ATTEMPTS: "3", RETRY_WAIT_IN_SECONDS: "0" },
  });
  return { status, output: stdout, runs: readFileSync(count_file, "utf8").trim().split("\n").length };
}

const download_error = "error: unable to download 'https://example.com/a.nar.zst': Timeout was reached";
const mirror_error = `a> error: cannot download a-1.0.tgz from any mirror
error: Cannot build '/nix/store/jni77v0dvxwklnzhndmc41k7l1qw0lq5-a-1.0.tgz.drv'.
       Reason: builder failed with exit code 1.`;
const compile_error = `error: Cannot build '/nix/store/gj8n8pmd57j4jpf3miqdizwd98fsmkms-x-de-0.1.0.drv'.
       Reason: builder failed with exit code 2.`;
const dependency_error = `error: Cannot build '/nix/store/rshj645n80m63rny0ijqgbdirxlbkix5-x-de-armv7l-linux-0.1.0.drv'.
       Reason: 1 dependency failed.`;

describe("retry_downloads.sh", () => {
  it("runs a command that works once, and passes its output on", () => {
    const { status, output, runs } = retry(download_error, 0);

    expect([status, output, runs]).toEqual([0, "built\n", 1]);
  });

  it("runs a command again after a failed download", () => {
    const { status, output, runs } = retry(download_error, 2);

    expect([status, runs]).toEqual([0, 3]);
    expect(output).toContain("built");
  });

  it("returns the command's own status once the attempts are used up", () => {
    const { status, output, runs } = retry(download_error, 9);

    expect([status, runs]).toEqual([7, 3]);
    expect(output).toContain(download_error);
  });

  it.each([
    ["a tarball no mirror gave", `${mirror_error}\n${dependency_error}`],
    ["a cache out of reach while only fetching", `${download_error}\n${compile_error.replace("builder failed with exit code 2.", "local builds are disabled (max-jobs = 0)")}`],
    ["what needed the lost download", `${download_error}\n${dependency_error}`],
  ])("runs a command again after %s", (_cause, message) => {
    const { status, runs } = retry(message, 1);

    expect([status, runs]).toEqual([0, 2]);
  });

  it.each([
    ["a failed compile", compile_error],
    ["a failed compile beside a failed download", `${download_error}\n${compile_error}\n${dependency_error}`],
    ["a failed compile beside a tarball no mirror gave", `${mirror_error}\n${compile_error}`],
    ["a hash mismatch beside a failed download", `${download_error}\nerror: hash mismatch in fixed-output derivation '/nix/store/a.drv':`],
    ["an error beside a download Nix recovered", "warning: unable to download 'https://example.com/a': timeout; retrying\nerror: attribute 'x' missing"],
  ])("does not repeat %s", (_cause, message) => {
    const { status, runs } = retry(message, 9);

    expect([status, runs]).toEqual([7, 1]);
  });
});
