# @durable-agents/web — the browser app

## Overview
The React Router framework-mode app and the repository's only browser client. It renders the dashboard,
chat and settings surfaces, reaching the Node host only over the localhost Chord WebSocket. `app/`
holds the sources; the package is private and ships no library export.

## Interface
- Package scripts (`package.json`): `dev`/`selfdev` = `react-router dev`, `build` = `react-router build`, `start` = `react-router-serve ./build/server/index.js`, `typecheck`, `test` = `vp test`, `check` = `vp check`.
- Exported surface: none — `package.json` declares no `exports` map; the workspace consumes the package through those scripts.
- Configuration: `react-router.config.ts` (runtime SSR on), `vite.config.ts` (React Router plugin, pinned dev port, Vitest config), `vitest.setup.ts` (jsdom isolation reset and no-op browser-API stubs).
- Code home: [./app/README.md](./app/README.md) (hydration entry, root shell, route table, theme and first-paint seams, components/features/lib/routes directories).

## Invariants
- The browser transport is the localhost Chord WebSocket only; there is no HTTP RPC and no SSE, and the app's one connection provider is `app/client.tsx:ClientProvider`.
- The dev server must stay on port 5173 and fail loudly: a busy port never slides to 5174 while the model-facing runtime context advertises 5173 (`apps/web/vite.config.ts:server` comment).
- The React Router Vite plugin must not load under Vitest — it throws "can't detect preamble" — so `vite.config.ts` passes an empty plugin list when `VITEST` is set (`apps/web/vite.config.ts:test`).
- One jsdom is reused per worker (`test.isolate: false`); `vitest.setup.ts` re-establishes isolation per file with `vi.resetModules()`, cleared local/session storage, RTL cleanup and a clipboard-property reset.
- `react-router.config.ts` sets `ssr: true` (runtime server rendering) and documents `false` as the static-SPA alternative (`react-router.config.ts`).
- jsdom gaps are answered honestly: no-op `ResizeObserver` and `getAnimations` stubs exist so base-ui's `ScrollArea` can run without faking layout (`vitest.setup.ts`).

## Side Effects
- `dev`/`selfdev` bind the Vite server to port 5173 with `strictPort` (`apps/web/vite.config.ts:server`); `start` binds `HOST=127.0.0.1`/`PORT=3000` and serves `./build/server/index.js` (`apps/web/package.json:scripts`).
- Test start clears `localStorage`/`sessionStorage`, runs RTL cleanup after each test and deletes the own `navigator.clipboard` property (`vitest.setup.ts`).

## Verification
- Run: `pnpm --filter @durable-agents/web test`
