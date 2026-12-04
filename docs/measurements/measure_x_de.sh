#!/usr/bin/env bash
# Runs X-apps in X-DE on the phone, one run each with the first app, the first two and all of them, and records each
# process's memory (PSS) and each page's load timings, as measure_standalone.sh does for the same apps run alone.
# X-DE runs as plain Node through the x-webview command the apps' packages use, which provides gjs and the libraries.
# Usage: bash -s -- <X-DE folder> app1 app2 ... (names without -desktop)
set -uo pipefail

export XDG_RUNTIME_DIR=/run/user/$(id -u)
export WAYLAND_DISPLAY=wayland-0
export DBUS_SESSION_BUS_ADDRESS=unix:path=$XDG_RUNTIME_DIR/bus
export X_WEBVIEW_TIMING=1

x_de=$1
shift
out=$HOME/.cache/x-de-measure/$(date +%Y%m%d-%H%M%S)
mkdir -p "$out"

launcher() { readlink -f "$(command -v "$1-desktop")"; }
x_webview=$(nix-store -qR "$(launcher "$1")" | grep -E -- '-x-webview-[0-9.]+$' | head -1)/bin/x-webview

related() { pgrep -f 'x-webview|/gjs|WebKitWebProcess|WebKitNetworkProcess' || true; }
pss_kb() { awk '/^Pss:/ {print $2}' "/proc/$1/smaps_rollup" 2>/dev/null || echo 0; }

snapshot() {
  echo "## $1 at $(date +%s) MemAvailable_kB=$(awk '/MemAvailable/ {print $2}' /proc/meminfo)"
  for p in $(related); do
    [ -r "/proc/$p/cmdline" ] || continue
    cmd=$(tr '\0' ' ' < "/proc/$p/cmdline" | sed 's|/nix/store/[a-z0-9]*-||g' | cut -c1-140)
    case "$cmd" in *pgrep*|*measure*) continue ;; esac
    printf 'pid=%s ppid=%s pss_kB=%s %s\n' "$p" "$(ps -o ppid= -p "$p" | tr -d ' ')" "$(pss_kb "$p")" "$cmd"
  done
}

before=$(related | tr '\n' ' ')
echo "already running: $before" > "$out/report.txt"
echo "x-webview command: $x_webview" >> "$out/report.txt"
snapshot "baseline" >> "$out/report.txt"

apps=("$@")
for count in $(seq 1 ${#apps[@]}); do
  chosen=("${apps[@]:0:$count}")
  launchers=()
  for app in "${chosen[@]}"; do launchers+=("$(launcher "$app")"); done
  log="$out/run-$count.log"
  start=$(date +%s%N)
  ELECTRON_RUN_AS_NODE=1 setsid "$x_webview" "$x_de/dist/cli.js" run "${launchers[@]}" > "$log" 2>&1 < /dev/null &
  loaded=""
  for _ in $(seq 1 360); do
    if [ "$(grep -c "page clock" "$log")" -ge "$count" ]; then loaded=$(date +%s%N); break; fi
    sleep 0.5
  done
  if [ -n "$loaded" ]; then
    echo "## run $count (${chosen[*]}): every page clock seen $(( (loaded - start) / 1000000 )) ms after launch (each clock prints 3 s after its load)" >> "$out/report.txt"
  else
    echo "## run $count (${chosen[*]}): not every page clock within 180 s" >> "$out/report.txt"
  fi
  grep -E "launcher started|starting the window host|window host ready|page clock|failed|Error" "$log" >> "$out/report.txt"
  sleep 20
  snapshot "run $count with ${chosen[*]} open" >> "$out/report.txt"

  # End this run's X-DE, gently first, and everything it started.
  started=""
  for p in $(related); do
    case " $before " in *" $p "*) ;; *) started="$started $p" ;; esac
  done
  [ -n "$started" ] && kill $started 2>/dev/null
  sleep 5
  for p in $started; do kill -0 "$p" 2>/dev/null && kill -9 "$p" 2>/dev/null; done
  echo "## run $count closed:$started" >> "$out/report.txt"
  sleep 10
done

snapshot "after closing" >> "$out/report.txt"
cat "$out/report.txt"
echo "report saved at $out/report.txt"
