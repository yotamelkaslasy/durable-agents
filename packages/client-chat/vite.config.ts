import { defineConfig } from "vite-plus";

// Source exports, not `vp pack`. The conversation surface is React + CSS modules, so the
// suite is jsdom. Per-file isolation stays on: these tests own stores and module mocks.
export default defineConfig({
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
});
