import { reactRouter } from "@react-router/dev/vite";
import { defineConfig, lazyPlugins } from "vite-plus";

// Vitest transforms the component tests with plain esbuild; the React Router
// plugin only has meaning for the dev server and the build, and it throws
// "can't detect preamble" when loaded under Vitest.
const test = Boolean(process.env.VITEST);

export default defineConfig({
  // `lazyPlugins` returns undefined while Vite+ resolves config metadata;
  // the empty fallback keeps `plugins` a PluginOption[] under exactOptionalPropertyTypes.
  plugins: test ? [] : (lazyPlugins(() => [reactRouter()]) ?? []),
  server: {
    // The model-facing Web GUI URL is configuration (`DURABLE_AGENTS_WEB_URL`, else the run
    // mode's origin), so the dev server must bind the origin that configuration names. A busy
    // port fails loudly instead of sliding to 5174 while the runtime context advertises 5173.
    port: 5173,
    strictPort: true,
    // The UI packages are consumed from source outside apps/web.
    fs: {
      allow: ["../.."],
    },
  },
  test: {
    environment: "jsdom",
    // jsdom start-up is the suite's largest single cost: with the default isolation it
    // was created once per test file (83 times, ~55 s aggregate). Reuse it across files
    // in a worker instead. The setup file resets the module graph and web storage per
    // file, and RTL cleanup runs after every test; other global mutation is the residual
    // risk named in the test-suite Agent Note.
    isolate: false,
    setupFiles: ["./vitest.setup.ts"],
    include: ["app/**/*.{test,spec}.{ts,tsx}"],
  },
});
