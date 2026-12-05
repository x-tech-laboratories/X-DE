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
        lines: 97,
        statements: 96,
        functions: 96,
        branches: 87,
      },
    },
  },
});
