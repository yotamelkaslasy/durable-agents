import { defineConfig } from "vite-plus";

// Source exports, not `vp pack`. The page resolves these modules through its own Vite
// graph. The suite derives transcript rows from plain entry records, so it needs no DOM.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
