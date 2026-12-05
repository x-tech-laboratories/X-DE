// Checks the user's account password for the lock screen, through PAM's own helper, unix_chkpwd: a small setuid
// program every Linux-PAM system ships, which checks the password of the user running it and no one else's. X-DE so
// reads no password file and needs no native code. The password goes to the helper on its standard input, never as an
// argument, and is not kept or logged.

import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { userInfo } from "node:os";

/** Where distributions put the helper; NixOS keeps its setuid copy among the wrappers. */
export const helper_places = ["/run/wrappers/bin/unix_chkpwd", "/usr/sbin/unix_chkpwd", "/usr/bin/unix_chkpwd", "/sbin/unix_chkpwd"];

/** The first helper that can be run, or null when the system has none. */
export function find_helper(places: string[] = helper_places): string | null {
  for (const place of places) {
    try {
      accessSync(place, constants.X_OK);
      return place;
    } catch {
      // Not here; the next place.
    }
  }
  return null;
}

export interface PasswordCheckOptions {
  /** The helper to run; by default the first of `helper_places` there is. */
  helper?: string | null;
  user?: string;
  /** How long a wrong password waits before it is answered, so guesses come slowly. */
  wrong_delay_ms?: number;
}

/** Whether `password` is the user's. An empty password is never right, and a missing helper answers false. */
export async function check_password(password: string, options: PasswordCheckOptions = {}): Promise<boolean> {
  const helper = options.helper === undefined ? find_helper() : options.helper;
  const right = password.length > 0 && helper !== null && (await run_helper(helper, options.user ?? userInfo().username, password));
  if (!right) await new Promise((resolve) => setTimeout(resolve, options.wrong_delay_ms ?? 1500));
  return right;
}

/** unix_chkpwd takes the user and "nonull", which refuses an empty password, reads the password up to a NUL, and exits
 *  0 when it is right. */
function run_helper(helper: string, user: string, password: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(helper, [user, "nonull"], { stdio: ["pipe", "ignore", "ignore"] });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
    child.stdin.on("error", () => undefined);
    child.stdin.end(`${password}\0`);
  });
}
