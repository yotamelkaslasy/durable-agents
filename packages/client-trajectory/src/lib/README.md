# client-trajectory/src/lib

## Overview
The trajectory surface's one class-name seam. The directory holds a single module, `cn.ts`, which re-exports the repo's shared `clsx` wrapper from `@durable-agents/ui-primitives` instead of implementing a local joiner. Keeping the import behind `./lib/cn.ts` gives the inspector, its content renderers and the ledger one identity for the helper rather than three deep imports into another package.

Nothing else belongs here: the directory exists so that one import specifier names the helper for this surface, and the consumers import it exactly as `./lib/cn.ts`.

## Interface
- `cn` — re-exported unchanged from `@durable-agents/ui-primitives` (`./cn.ts:cn`; defined at that package's `src/cn.ts:cn`), the helper that joins conditional class names through `clsx`.
- Consumers import it as `./lib/cn.ts` from `chat-trajectory-inspector.tsx`, `chat-trajectory-inspector-content.tsx` and `chat-trajectory-ledger.tsx`.
- No subdirectories and no `*.test.ts` in this directory; the consumers' suites cover the class composition.

## Invariants
- None

## Side Effects
- None

## Verification
- Run: `pnpm --filter @durable-agents/client-trajectory test`
