import { defineConfig } from "vite-plus";

// Source exports, not `vp pack`. The page imports `./index.css` and its relative
// sheets. A packed `.mjs` would drop that stylesheet graph.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
