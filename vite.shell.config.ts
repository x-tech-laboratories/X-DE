// The shell's pages: `npm run shell` serves the preview, which draws every part on a stand-in system, and
// `npm run build:shell` also builds surface.html, the page each of the shell's layer surfaces loads on X-DE.

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  root: "shell",
  base: "./",
  plugins: [react()],
  build: {
    outDir: "../dist/pages",
    emptyOutDir: true,
    rollupOptions: { input: { preview: "shell/index.html", surface: "shell/surface.html", glass: "shell/glass.html" } },
  },
  server: { port: 3990 },
});
