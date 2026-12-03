import { defineConfig } from "vite-plus";

// Source exports, not `vp pack`. The surface is React + CSS modules, so the suite is jsdom.
export default defineConfig({
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
});
