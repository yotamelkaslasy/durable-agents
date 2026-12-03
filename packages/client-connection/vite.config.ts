import { defineConfig } from "vite-plus";

// Source exports, not `vp pack`. The page resolves these modules through its own
// Vite graph; the package test is Node-environment (the DOM socket is faked).
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
