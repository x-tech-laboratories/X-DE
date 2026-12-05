// The shell's pages: `npm run shell` serves the preview, which draws every part on a stand-in system.

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  root: "shell",
  base: "./",
  plugins: [react()],
  build: { outDir: "../dist/shell", emptyOutDir: true },
  server: { port: 3990 },
});
