// Every test runs with its own config folder, so nothing a test saves, such as the shell's settings or the trusted
// apps, reaches the user's real ~/.config.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "x-de-config-"));
// Nor do they read or change the computer's volume, backlight, network or Bluetooth, or list its installed apps.
process.env.X_DE_QUICK_SETTINGS = "off";
const no_apps = mkdtempSync(join(tmpdir(), "x-de-data-"));
process.env.XDG_DATA_HOME = no_apps;
process.env.XDG_DATA_DIRS = no_apps;
