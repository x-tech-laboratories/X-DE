#!/usr/bin/env bash
# Runs river with X-DE's window manager (`x-de wm`) and a terminal in it, from nixpkgs.
#   scripts/river.sh nested [wm options]     river as a window in the desktop you are in; Alt is the modifier
#   scripts/river.sh headless [wm options]   river offscreen, for checks
# With --session, X-DE's shell runs too (`x-de session`, offering the app folders or launchers in X_DE_APPS), on
# WPE-Node's host from its flake unless WPE_NODE_HOST names one, and X-DE's shell module (module/) unless
# X_DE_SHELL_MODULE names one; run `npm run build:shell` first.
# The window manager logs to $XDG_RUNTIME_DIR/x-de-wm.log, and the session to $XDG_RUNTIME_DIR/x-de-session.log.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
river=$(nix build --no-link --print-out-paths nixpkgs#river.out | tail -1)
foot=$(nix build --no-link --print-out-paths nixpkgs#foot.out | tail -1)
export PATH="$foot/bin:$PATH"
mode=${1:-nested}
shift || true
session=""
wm_options=()
for option in "$@"; do
  if [ "$option" = --session ]; then session=1; else wm_options+=("$option"); fi
done
modifier=super
if [ "$mode" = headless ]; then
  # river draws with the GPU even offscreen, since it cannot take WPE's GPU buffers when drawing in software.
  export WLR_BACKENDS=headless WLR_RENDERER=gles2 WLR_HEADLESS_OUTPUTS=1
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
start="node $here/dist/cli.js wm --modifier $modifier --log ${wm_options[*]} > $log 2>&1 & sleep 0.5;"
if [ -n "$session" ]; then
  host=${WPE_NODE_HOST:-$(nix build --no-link --print-out-paths --accept-flake-config github:WPE-Node/wpe-node#host)/bin/wpe-node-host}
  # X-DE's shell module, built against the WPE-Node checkout beside X-DE, gives the shell's windows their roles.
  module=${X_DE_SHELL_MODULE:-$(nix build --impure --no-link --print-out-paths --accept-flake-config -f "$here/module/build.nix")/lib/wpe-node-host/libwpe-node-shell.so}
  start="$start WPE_NODE_HOST=$host X_DE_SHELL_MODULE=$module node $here/dist/cli.js session ${X_DE_APPS:-} > ${XDG_RUNTIME_DIR:-/tmp}/x-de-session.log 2>&1 &"
fi
exec "$river/bin/river" -no-xwayland -log-level error -c "$start foot"
