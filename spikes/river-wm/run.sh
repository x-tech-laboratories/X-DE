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
  export WM_MOD=mod1
fi
exec "$river/bin/river" -no-xwayland -log-level error -c "node $here/wm.ts"
