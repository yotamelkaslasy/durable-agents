import { defineConfig } from "vite-plus";

// Source exports, not `vp pack`. The page resolves these modules through its own Vite graph.
// The suite runs in jsdom because the moved cards render React and read their own sheets.
export default defineConfig({
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
});
