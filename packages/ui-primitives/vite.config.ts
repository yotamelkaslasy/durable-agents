import { defineConfig } from "vite-plus";

// Source exports, not `vp pack`. Controls ship CSS modules that the page's Vite
// build resolves from this package. Packing them would split that graph.
export default defineConfig({
  test: {
    environment: "jsdom",
    // Reuse one jsdom per worker instead of creating it per test file: the suite has 17
    // files and environment start-up was roughly half of its duration. RTL cleanup runs
    // after each test; the residual is module-level state (named in the test-suite note).
    isolate: false,
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
});
