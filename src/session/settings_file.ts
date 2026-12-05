// The shell's settings, kept in $XDG_CONFIG_HOME/x-de/shell.json so they outlast the session. The shell reads them once
// as it starts and writes them after each change; a file that is missing or damaged reads as the defaults, and a write
// replaces the file whole, so a crash leaves the old settings or the new, never half of either.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { settings_from, type ShellSettings } from "../shell/settings.ts";

export function settings_path(environment: NodeJS.ProcessEnv): string {
  return join(environment.XDG_CONFIG_HOME || join(homedir(), ".config"), "x-de", "shell.json");
}

export class SettingsFile {
  readonly path: string;
  #written: string | null = null;

  constructor(path: string) {
    this.path = path;
  }

  /** The kept settings, laid over the defaults. */
  read(): ShellSettings {
    let text: string;
    try {
      text = readFileSync(this.path, "utf8");
    } catch {
      return settings_from(undefined);
    }
    try {
      const settings = settings_from(JSON.parse(text));
      this.#written = `${JSON.stringify(settings, null, 2)}\n`;
      return settings;
    } catch (error) {
      console.error(`[x-de shell] ${this.path} could not be read, so the shell starts on its default settings: ${error instanceof Error ? error.message : String(error)}`);
      return settings_from(undefined);
    }
  }

  /** Keeps the settings, unless they are what the file already holds. Failing to is said, and the session goes on. */
  write(settings: ShellSettings): void {
    const text = `${JSON.stringify(settings, null, 2)}\n`;
    if (text === this.#written) return;
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      const partial = `${this.path}.${process.pid}.tmp`;
      writeFileSync(partial, text);
      renameSync(partial, this.path);
      this.#written = text;
    } catch (error) {
      console.error(`[x-de shell] the settings could not be kept in ${this.path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
