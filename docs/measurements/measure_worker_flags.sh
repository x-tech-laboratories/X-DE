#!/usr/bin/env bash
# Runs X-DE with three X-apps under each V8 setting, twice, and prints X-DE's Node PSS once every page has loaded.
set -uo pipefail
export XDG_RUNTIME_DIR=/run/user/$(id -u) WAYLAND_DISPLAY=wayland-0 DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/$(id -u)/bus X_WEBVIEW_TIMING=1
x_de=$HOME/.cache/x-de-run
launchers=(); for a in x-tasks x-fitness x-budget; do launchers+=("$(readlink -f "$(command -v $a-desktop)")"); done
x_webview=$(nix-store -qR "${launchers[0]}" | grep -E -- '-x-webview-[0-9.]+$' | head -1)/bin/x-webview
for setting in "default|" "semi1|--max-semi-space-size=1" "lite|--lite-mode" "jitless|--jitless"; do
  name=${setting%%|*}; flags=${setting#*|}
  for round in 1 2; do
    log=$(mktemp)
    XDE_V8_FLAGS="$flags" ELECTRON_RUN_AS_NODE=1 setsid "$x_webview" "$x_de/v8_flags.mjs" run "${launchers[@]}" > "$log" 2>&1 < /dev/null &
    for _ in $(seq 1 240); do [ "$(grep -c 'page clock' "$log")" -ge 3 ] && break; sleep 0.5; done
    sleep 15
    pid=$(pgrep -f "[x]-de-run/v8_flags.mjs" | head -1)
    pss=$(awk '/^Pss:/ {print int($2/1024)}' /proc/$pid/smaps_rollup 2>/dev/null)
    clocks=$(grep -c 'page clock' "$log"); first=$(grep -m1 'page clock' "$log" | grep -o '"first_paint":[0-9]*')
    echo "$name round $round: x-de node ${pss} MB, pages $clocks/3, $first"
    pkill -f "[x]-de-run/v8_flags.mjs"; sleep 3
    for p in $(pgrep -f "[x]-de-run/node_modules/@x-tech-laboratories/x-webview/dist/host/main.js"); do kill $p; done
    pkill -f "[x]-budget-desktop/out/main/daemon"; sleep 8; rm -f "$log"
  done
done
