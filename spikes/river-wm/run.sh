#!/usr/bin/env bash
# Runs river with the test window manager. `run.sh headless` draws offscreen (for tests); `run.sh nested` opens river
# as a window inside the desktop you are in, with Alt as the window manager's modifier.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
river=$(nix build --no-link --print-out-paths nixpkgs#river.out | tail -1)
foot=$(nix build --no-link --print-out-paths nixpkgs#foot.out | tail -1)
scanner=$(nix build --no-link --print-out-paths nixpkgs#wayland-scanner.out | tail -1)
export WAYLAND_XML="$scanner/share/wayland/wayland.xml"
p="$river/share/river-protocols/stable"
export WM_PROTOCOLS="$p/river-window-management-v1.xml:$p/river-layer-shell-v1.xml:$p/river-xkb-bindings-v1.xml"
export PATH="$foot/bin:$PATH"
mode=${1:-nested}
if [ "$mode" = headless ]; then
  export WLR_BACKENDS=headless WLR_RENDERER=pixman WLR_HEADLESS_OUTPUTS=1
  export WM_MOD=mod4
else
  export WM_MOD=mod1 WM_START=foot
fi
log="${XDG_RUNTIME_DIR:-/tmp}/x-de-wm.log"
if [ "$mode" != headless ]; then
  cat >&2 <<HELP
river is starting as a window, with a terminal open in it. Click into the window first, then:
  Alt+Return  a terminal          Alt+1..4        a workspace
  Alt+f       float or tile       Alt+Shift+1..4  move the window there
  Alt+j / k   focus next / prev   Alt+drag        move a floating window
  Alt+q       close               Alt+Shift+e     leave
The window manager logs to $log
HELP
fi
exec "$river/bin/river" -no-xwayland -log-level error -c "node $here/wm.ts > $log 2>&1"
