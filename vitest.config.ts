import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { coverage_ratchet } from "@x-tech-laboratories/x-app/config/vitest";

export default defineConfig({
  plugins: [react()],
  test: {
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
    setupFiles: ["tests/setup.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts", "shell/**/*.ts", "shell/**/*.tsx"],
      // Worker and page entries only hand over to code tested on its own; the preview is a tool.
      exclude: ["shell/preview/**", "shell/surface/main.tsx", "src/app_thread.ts", "src/launcher_counts_thread.ts", "src/notify_bus_thread.ts", "src/session/shell_thread.ts"],
      thresholds: {
        autoUpdate: coverage_ratchet,
        lines: 98,
        statements: 97,
        functions: 97,
        branches: 89,
      },
    },
  },
});
