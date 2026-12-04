#!/usr/bin/env bash
# Opens X-apps one at a time on X-WebView, standalone, and records each process's memory (PSS) and each page's load
# times. Closes only what it started. Usage: bash -s -- app1 app2 ... (names without -desktop)
set -uo pipefail

export XDG_RUNTIME_DIR=/run/user/$(id -u)
export WAYLAND_DISPLAY=wayland-0
export DBUS_SESSION_BUS_ADDRESS=unix:path=$XDG_RUNTIME_DIR/bus
export X_WEBVIEW_TIMING=1

out=$HOME/.cache/x-de-baseline/$(date +%Y%m%d-%H%M%S)
mkdir -p "$out"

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
snapshot "baseline" >> "$out/report.txt"

for app in "$@"; do
  log="$out/$app.log"
  start=$(date +%s.%N)
  setsid "$app-desktop" > "$log" 2>&1 < /dev/null &
  loaded=""
  for _ in $(seq 1 240); do
    if grep -q "page clock" "$log"; then loaded=$(date +%s.%N); break; fi
    sleep 0.5
  done
  if [ -n "$loaded" ]; then
    echo "## $app: page clock seen $(echo "$loaded - $start" | bc) s after launch (the clock prints 3 s after load)" >> "$out/report.txt"
  else
    echo "## $app: no page clock within 120 s" >> "$out/report.txt"
  fi
  grep -E "launcher started|window host ready|page clock" "$log" >> "$out/report.txt"
  sleep 20
  snapshot "after opening $app" >> "$out/report.txt"
done

# Close only what this run started, gently first.
started=""
for p in $(related); do
  case " $before " in *" $p "*) ;; *) started="$started $p" ;; esac
done
[ -n "$started" ] && kill $started 2>/dev/null
sleep 5
for p in $started; do kill -0 "$p" 2>/dev/null && kill -9 "$p" 2>/dev/null; done
echo "## closed:$started" >> "$out/report.txt"
snapshot "after closing" >> "$out/report.txt"

cat "$out/report.txt"
echo "report saved at $out/report.txt"
