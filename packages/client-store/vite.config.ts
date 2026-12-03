import { defineConfig } from "vite-plus";

// Source exports, not `vp pack`. The page resolves these modules through its own Vite
// graph; the suite runs in jsdom because the stores persist to `localStorage`.
export default defineConfig({
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.test.ts"],
  },
});
