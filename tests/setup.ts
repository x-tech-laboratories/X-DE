// Every test runs with its own config folder, so nothing a test saves, such as the shell's settings or the trusted
// apps, reaches the user's real ~/.config.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "x-de-config-"));
