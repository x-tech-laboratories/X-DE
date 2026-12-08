#!/usr/bin/env bash
# Builds X-DE's Glass shell as an app WPE-Node runs by itself, on the stand-in system, into dist/glass-demo:
#   scripts/glass-demo.sh           then, on Glass:   WPE_DISPLAY=wpe-display-drm wpe-node glass-demo
# The shell fills the display, the touchpad drives it, and the apps and their data are the stand-in's. It is the first
# thing X-DE shows on a real Glass, before `x-de session` runs there.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
out="$here/dist/glass-demo"
cd "$here"
npx vite build -c vite.shell.config.ts --outDir "$out/pages" --emptyOutDir
cat > "$out/package.json" <<'JSON'
{ "name": "x-de-glass-demo", "version": "0.1.0", "main": "main.mjs", "type": "module" }
JSON
cat > "$out/main.mjs" <<'JS'
// One window filling Glass's display, showing X-DE's Glass shell on the stand-in system.
import { app, BrowserWindow } from "electron";

app.whenReady().then(() => {
  const window = new BrowserWindow({ width: 640, height: 360, fullscreen: true, backgroundColor: "#000000" });
  // X_DE_GLASS_LOG=1 logs the touchpad to the console.
  void window.loadFile("pages/glass.html", process.env.X_DE_GLASS_LOG ? { search: "log" } : {});
});
JS
echo "built $out"
