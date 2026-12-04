#!/usr/bin/env bash
# Runs two apps with `x-de run` in one real window host, on a private Xvfb display and D-Bus so nothing reaches the
# desktop, and prints whether both loaded in workers with their website data kept apart. Run after `npm run build`.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
display=":$(( 100 + RANDOM % 800 ))"
scratch=$(mktemp -d)

Xvfb "$display" -screen 0 1280x800x24 -nolisten tcp &
xvfb_pid=$!
trap 'kill $xvfb_pid 2>/dev/null || true; rm -rf "$scratch"' EXIT
sleep 1

# Two copies of the test app under different names.
for name in smoke-one smoke-two; do
    cp -r "$root/tests/fixtures/report_app" "$scratch/$name"
    printf '{ "name": "%s", "version": "1.0.0", "main": "main.mjs", "type": "module" }\n' "$name" > "$scratch/$name/package.json"
done

# gjs and the GTK 3 and WebKitGTK typelibs from nixpkgs, as X-WebView's Nix wrapper provides them.
packages=$(nix build --no-link --print-out-paths nixpkgs#gjs nixpkgs#webkitgtk_4_1)
typelib_folders=""
for path in $(nix-store -qR $packages); do
    if [ -d "$path/lib/girepository-1.0" ]; then typelib_folders="$typelib_folders:$path/lib/girepository-1.0"; fi
done

DISPLAY="$display" GDK_BACKEND=x11 WAYLAND_DISPLAY="" XDG_DATA_HOME="$scratch/data" XDG_CACHE_HOME="$scratch/cache" \
    GI_TYPELIB_PATH="${typelib_folders#:}" X_WEBVIEW_GJS="$(echo "$packages" | grep gjs | head -1)/bin/gjs" \
    REPORT_FILE="$scratch/%name.json" \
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
