import { defineConfig } from "vite-plus";

// Source exports, not `vp pack`. The registry is React-free, so the suite needs no DOM.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
