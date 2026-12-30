import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

export interface ScriptRun {
  status: number | null;
  output: string;
  // Each stand-in's calls, one line of arguments each.
  calls: (program: string) => string[];
}

// Runs a copy of a script beside stand-ins for the programs and the scripts it calls, which write their calls down.
export function run_with_stand_ins(
  script: string,
  script_arguments: string[],
  { programs, beside = {}, environment = {} }: { programs: Record<string, string>; beside?: Record<string, string>; environment?: Record<string, string> },
): ScriptRun {
  const folder = mkdtempSync(join(tmpdir(), "x-de-script-"));
  const copy = join(folder, "scripts", basename(script));
  const calls_folder = join(folder, "calls");
  mkdirSync(calls_folder);

  const write_program = (path: string, source: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `#!/usr/bin/env bash\necho "$*" >> "$CALLS_FOLDER/${basename(path)}"\n${source}\n`);
    chmodSync(path, 0o755);
  };
  for (const [name, source] of Object.entries(programs)) write_program(join(folder, "bin", name), source);
  for (const [name, source] of Object.entries(beside)) write_program(join(folder, "scripts", name), source);
  mkdirSync(dirname(copy), { recursive: true });
  copyFileSync(script, copy);

  const { status, stdout, stderr } = spawnSync(copy, script_arguments, {
    encoding: "utf8",
    env: { ...process.env, PATH: `${join(folder, "bin")}:${process.env["PATH"]}`, CALLS_FOLDER: calls_folder, FOLDER: folder, ...environment },
  });
  const calls = (program: string) => {
    const file = join(calls_folder, program);
    return existsSync(file) ? readFileSync(file, "utf8").trimEnd().split("\n") : [];
  };
  return { status, output: stdout + stderr, calls };
}
