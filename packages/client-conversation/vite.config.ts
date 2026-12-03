import { defineConfig } from "vite-plus";

// Source exports, not `vp pack`. The target registry is React-free data; the tabs are a
// jsdom surface, so one project carries both.
export default defineConfig({
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
});
