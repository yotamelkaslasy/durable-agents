# @durable-agents/ui-primitives

## Overview

The source React control components and CSS Modules that the web surfaces compose. It is a plain component library, not a product surface: feature surfaces and the app shell live in `apps/web` and `packages/client-*`, and the `--da-*` theme tokens it consumes are owned by `@durable-agents/ui-theme`.

## Interface

- Package `@durable-agents/ui-primitives` exports `.` -> `./src/index.ts` and `./highlight` -> `./src/markdown/highlight.ts`; both map `types` and `default` to the TypeScript source — `package.json`.
- `src/index.ts` plus `src/*.tsx`, `src/icons/` and `src/markdown/` own the source controls (`Button`, `Dialog`, `Select`, `Popover`, `DropdownMenu`, `Field`, ...), the icon set, `MarkdownText` and its shared `CodeToolbar`, `cn`, and the supporting helpers `writeClipboard`, `classifyFileType`/`FileTypeIcon`, `TerminalBlock`/`normalizeTerminalOutput`, and `JsonBlock`/`JsonTree`.
- Source contract: [src](./src/README.md); test configuration `vite.config.ts` and setup `vitest.setup.ts`.
- The package ships browser components: `package.json` peer-depends on `react` and `react-dom`.

## Invariants

- Source exports, not `vp pack`: controls ship CSS Modules that the page Vite build resolves from this package, so no packed bundle may split that graph — `vite.config.ts`.
- A plain component library with no registry or slot seam; it exposes no extension point.
- Owns no tokens — the `--da-*` tokens are `@durable-agents/ui-theme`; it reads no settings.
- Not a product surface: feature surfaces and the app shell live in `apps/web` and `packages/client-*`.
- Tests sit beside units as `src/**/*.{test,spec}.{ts,tsx}` and the suite reuses one jsdom per worker (`isolate: false`) — `vite.config.ts`.
- No file under `src` may import the retired `lucide-react` package at any depth — `src/icons/icon-boundary.test.ts` walks the whole source tree in every import shape.
- Theme tokens are the only styling seam: every top-level `src/*.module.css` consumes `--da-` tokens and no literal colour or raw `z-index` — `src/primitives.sheets.test.ts`.

## Side Effects

- Test-time only: `vitest.setup.ts` runs `afterEach(cleanup)` and replaces `HTMLCanvasElement.prototype.getContext` with a null-returning stub, so jsdom logs no unimplemented-API error and `PathLabel` exercises its fallback — `vitest.setup.ts`.
- No runtime entry point sits at the package root; runtime effects such as `data-input-modality` listeners, focus markers and clipboard writes live in `src/` and are listed in [src](./src/README.md).

## Verification

- Run: `pnpm --filter @durable-agents/ui-primitives test`
