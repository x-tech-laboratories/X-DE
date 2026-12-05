#!/usr/bin/env bash
# Runs river with X-DE's window manager (`x-de wm`) and a terminal in it, from nixpkgs.
#   scripts/river.sh nested [wm options]     river as a window in the desktop you are in; Alt is the modifier
#   scripts/river.sh headless [wm options]   river offscreen, for checks
# The window manager logs to $XDG_RUNTIME_DIR/x-de-wm.log.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
river=$(nix build --no-link --print-out-paths nixpkgs#river.out | tail -1)
foot=$(nix build --no-link --print-out-paths nixpkgs#foot.out | tail -1)
export PATH="$foot/bin:$PATH"
mode=${1:-nested}
shift || true
modifier=super
if [ "$mode" = headless ]; then
  export WLR_BACKENDS=headless WLR_RENDERER=pixman WLR_HEADLESS_OUTPUTS=1
else
  modifier=alt
  cat >&2 <<HELP
river is starting as a window with a terminal in it. Click into it, then, with Alt:
  1..9 workspace   Shift+1..9 move the window there   t tile or float this workspace   f float this window
  j / k focus      h / l master narrower or wider   m maximise   q close   Shift+e leave
  drag with Alt and the left button to move a window, with the right button to resize it
HELP
fi
log="${XDG_RUNTIME_DIR:-/tmp}/x-de-wm.log"
exec "$river/bin/river" -no-xwayland -log-level error -c "node $here/dist/cli.js wm --modifier $modifier --log $* > $log 2>&1 & sleep 0.5; foot"
