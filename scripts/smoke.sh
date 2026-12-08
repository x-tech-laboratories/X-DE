#!/usr/bin/env bash
# Runs two apps with `x-de run` in one real WPE-Node window host, on WPE's headless display and a private D-Bus so
# nothing reaches the desktop, and prints whether both loaded in workers with their website data kept apart. Run after
# `npm run build`. The host is the one X-DE's flake pins unless WPE_NODE_HOST names one.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

# Two copies of the test app under different names.
for name in smoke-one smoke-two; do
    cp -r "$root/tests/fixtures/report_app" "$scratch/$name"
    printf '{ "name": "%s", "version": "1.0.0", "main": "main.mjs", "type": "module" }\n' "$name" > "$scratch/$name/package.json"
done

host=${WPE_NODE_HOST:-$(nix build --no-link --print-out-paths --accept-flake-config "$(dirname "$0")/..#wpe-node-host")/bin/wpe-node-host}

WPE_DISPLAY=wpe-display-headless XDG_DATA_HOME="$scratch/data" XDG_CACHE_HOME="$scratch/cache" GIO_USE_VFS=local \
    WPE_NODE_HOST="$host" REPORT_FILE="$scratch/%name.json" \
    dbus-run-session -- timeout 60 node "$root/dist/cli.js" run "$scratch/smoke-one" "$scratch/smoke-two"

node -e '
const { readFileSync, existsSync } = require("node:fs");
const [scratch] = process.argv.slice(1);
const reports = ["smoke-one", "smoke-two"].map((name) => JSON.parse(readFileSync(`${scratch}/${name}.json`, "utf8")));
const folders = ["smoke-one", "smoke-two"].map((name) => existsSync(`${scratch}/data/${name}`));
const passed = reports.every((report) => report.in_worker && report.title === "X-DE report" && report.stored_before === null) && folders.every(Boolean);
console.log(JSON.stringify({ passed, reports, data_folders: folders }));
process.exit(passed ? 0 : 1);
' "$scratch"
