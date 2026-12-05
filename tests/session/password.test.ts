import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { check_password, find_helper } from "../../src/session/password.ts";

// A stand-in for PAM's unix_chkpwd: it takes the user and "nonull", reads the password up to a NUL, and exits 0 only
// for "right" asked by "sam".
function fake_helper(): string {
  const folder = mkdtempSync(join(tmpdir(), "x-de-chkpwd-"));
  const path = join(folder, "unix_chkpwd");
  writeFileSync(
    path,
    `#!${process.execPath}
let input = "";
process.stdin.on("data", (data) => (input += data));
process.stdin.on("end", () => {
  const [user, nonull] = process.argv.slice(2);
  process.exit(user === "sam" && nonull === "nonull" && input === "right\\0" ? 0 : 7);
});
`,
  );
  chmodSync(path, 0o755);
  return path;
}

describe("check_password", () => {
  const helper = fake_helper();
  const options = { helper, user: "sam", wrong_delay_ms: 0 };

  it("asks PAM's helper, giving it the password on its input", async () => {
    await expect(check_password("right", options)).resolves.toBe(true);
    await expect(check_password("wrong", options)).resolves.toBe(false);
    await expect(check_password("right", { ...options, user: "someone" })).resolves.toBe(false);
  });

  it("never takes an empty password, nor one with no helper to check it", async () => {
    await expect(check_password("", options)).resolves.toBe(false);
    await expect(check_password("right", { ...options, helper: null })).resolves.toBe(false);
    await expect(check_password("right", { ...options, helper: "/no/such/unix_chkpwd" })).resolves.toBe(false);
  });

  it("makes a wrong password wait", async () => {
    const started = Date.now();
    await check_password("wrong", { ...options, wrong_delay_ms: 50 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(45);
  });

  it("finds the helper in the first place it is", () => {
    expect(find_helper(["/no/such/unix_chkpwd", helper])).toBe(helper);
    expect(find_helper(["/no/such/unix_chkpwd"])).toBeNull();
    expect(typeof (find_helper() ?? "")).toBe("string");
  });
});
