import { defineConfig } from "vite-plus";

export default defineConfig({
  // Workspace Vitest configs do not inherit this file, so root `vp test` names every
  // package that has one. A config omitted here can still be collected, but with
  // defaults (no jsdom for a React suite). The node:test packages (backend, host-*)
  // have no Vitest config and are reached only by the root `test` task's `vpx` runs
  // (`vp run test`); `vp test` is the Vitest half of the suite, not all of it.
  test: {
    projects: [
      "apps/web/vite.config.ts",
      "packages/client-chat/vite.config.ts",
      "packages/client-connection/vite.config.ts",
      "packages/client-conversation/vite.config.ts",
      "packages/client-store/vite.config.ts",
      "packages/client-tools/vite.config.ts",
      "packages/client-trajectory/vite.config.ts",
      "packages/client-transcript/vite.config.ts",
      "packages/client-ui-slots/vite.config.ts",
      "packages/ui-primitives/vite.config.ts",
      "packages/ui-theme/vite.config.ts",
    ],
  },
  // Script caching stays off, task caching stays on. A cache-enabled script runs
  // under Vite Task's filesystem tracer, which re-injects itself into every
  // descendant through `LD_PRELOAD`; the backend confines shell commands with
  // bubblewrap, and a traced command aborts inside the read-only probe profile
  // before it runs, so the host reports the runner unusable. `start` and `dev`
  // are scripts: the app and everything it spawns must run without that tracer.
  // `build` and `test` are tasks: they keep their caches, and their recursive
  // pnpm runs need the exclusions below before a cache entry can save. Scripts
  // have no per-task cache config, so this is the only split available.
  run: {
    cache: { scripts: false, tasks: true },
    tasks: {
      build: {
        // `run` is explicit so knip's Vite+ plugin resolves the script name
        // instead of reporting "build" as an unlisted binary in this file.
        command: "pnpm -r --if-present run build",
        cache: {
          input: [
            { auto: true },
            // pnpm 12 reads and rewrites its recursive-run state under this dir
            // while `pnpm -r` runs. Auto-tracking sees those files read and
            // written, which drops every cache save ("the task read and wrote").
            "!node_modules/.pnpm-task-run-state-v1/**",
            // pnpm writes workspace state through temp files in node_modules;
            // Vite Task already ignores the final state file, not the temp.
            "!node_modules/.tmp*",
            // The web build output the SSR/client phases stat inside this same
            // run. It stays auto-tracked as an output (restored on a hit); it
            // must not become an input.
            "!apps/web/build/**",
          ],
          output: [
            { auto: true },
            "!node_modules/.pnpm-task-run-state-v1/**",
            "!node_modules/.tmp*",
          ],
        },
      },
      test: {
        // Split into two independently cached subtasks: the root node:test
        // files, then each member's test script through pnpm.
        command: ["vpx --test scripts/*.test.ts", "pnpm -r --if-present run test"],
        cache: {
          input: [
            { auto: true },
            // pnpm 12's recursive-run state/temp files (same churn as `build`
            // above) and the nested `vp test` runs' Vitest cache/result temp
            // files under each member's node_modules are rewritten while the
            // tests run; reading them as inputs would always invalidate.
            "!node_modules/.pnpm-task-run-state-v1/**",
            "!node_modules/.tmp*",
            "!**/node_modules/.vite/**",
            "!**/node_modules/.vitest-cache/**",
          ],
          // Tests produce no restorable artifacts, and auto output tracking
          // would archive whatever a local test happened to write.
          output: [],
        },
      },
    },
  },
  // Staged checks stay the old pre-commit policy: lint staged TS only.
  // Formatting and typecheck are not part of that hook.
  staged: {
    "*.{ts,tsx}": "vp lint --fix",
  },
  fmt: {
    printWidth: 100,
    singleQuote: false,
    semi: true,
    tabWidth: 2,
    trailingComma: "all",
    endOfLine: "lf",
    ignorePatterns: [
      "pnpm-lock.yaml",
      "**/*.md",
      "packages/ui-theme/src/**/*.css",
      "packages/ui-primitives/src/**/*.module.css",
      // Mnemon document index is rewritten by the mnemon tool on every access
      // and is not repo-authored source, so its formatting cannot be kept
      // stable across pushes. Excluded so `vp check` (which runs `vp fmt
      // --check`) stops failing on every commit.
      ".mnemon/documents/index.json",
      // Vendored Agent Skill assets: bundles a skill ships (browser drivers,
      // screenshot UMDs, font indexes), not source this repo authors. They are
      // minified third-party output and no rule here was written for them.
      ".agents/skills/**",
      // Vendored EGM bundle: upstream text, JSON and assets, not authored here.
      ".agents/egm/**",
    ],
  },
  lint: {
    plugins: ["react", "typescript", "import"],
    categories: {
      correctness: "error",
    },
    // Same reason as the `fmt` entry: a skill's bundled scripts are not this
    // repo's source, and linting them reports a hundred findings nobody owns.
    // The vendored EGM bundle is upstream text and assets for the same reason.
    ignorePatterns: [".agents/skills/**", ".agents/egm/**"],
    rules: {
      "no-unused-vars": "error",
      "react/rules-of-hooks": "error",
      "react/exhaustive-deps": "error",
      "typescript/no-floating-promises": "off",
      "vite-plus/prefer-vite-plus-imports": "error",
    },
    overrides: [
      {
        files: ["apps/web/**/*.{ts,tsx}"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: [
                {
                  name: "@durable-agents/backend",
                  message: "the page does not import the host",
                },
              ],
              patterns: [
                {
                  group: ["**/apps/backend/**"],
                  message: "the page does not import the host",
                },
              ],
            },
          ],
        },
      },
      {
        files: ["packages/**/*.{ts,tsx}"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: [
                {
                  name: "@durable-agents/backend",
                  message: "packages must not import apps",
                },
                {
                  name: "@durable-agents/web",
                  message: "packages must not import apps",
                },
              ],
              patterns: [
                {
                  group: ["**/apps/**"],
                  message: "packages must not import apps",
                },
              ],
            },
          ],
        },
      },
      {
        files: ["packages/ui-primitives/src/markdown/**/*.{ts,tsx}"],
        rules: {
          "react/refs": "off",
        },
      },
      {
        files: ["packages/ui-theme/**/*.{ts,tsx}"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: [
                {
                  name: "react",
                  message: "ui-theme must not import React",
                },
                {
                  name: "react-dom",
                  message: "ui-theme must not import React",
                },
                {
                  name: "@durable-agents/backend",
                  message: "packages must not import apps",
                },
                {
                  name: "@durable-agents/web",
                  message: "packages must not import apps",
                },
              ],
              patterns: [
                {
                  group: ["**/apps/**"],
                  message: "packages must not import apps",
                },
              ],
            },
          ],
        },
      },
    ],
    options: {
      typeAware: true,
      typeCheck: true,
    },
    jsPlugins: [
      {
        name: "vite-plus",
        specifier: "vite-plus/oxlint-plugin",
      },
    ],
  },
});
