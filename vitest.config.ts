import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts", "shell/**/*.ts", "shell/**/*.tsx"],
      exclude: ["shell/preview/**"],
      thresholds: {
        autoUpdate: (new_threshold) => Math.floor(new_threshold),
        lines: 96,
        statements: 95,
        functions: 95,
        branches: 87,
      },
    },
  },
});
