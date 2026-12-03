# Lib

## Overview
The package's single shared helper module. It exists so every component under `../ui/` imports its class-name joiner from one local path rather than naming the `@durable-agents/ui-primitives` package at each call site. The module is a pure re-export: it owns no behavior, types or defaults of its own, and a change here is a change to the shared primitive's `cn` contract.

There is exactly one source file here and no test beside it: a forwarding export has no local behavior for a unit test to pin, and the joined class names are exercised through the components that render them.

## Interface
- `cn.ts`: exports `cn`, the class-name joiner that `@durable-agents/ui-primitives` provides; this file forwards it unchanged and adds no wrapper.
- Consumers import it as `{ cn }` from this directory in the UI components, for example `chat-accordion.tsx` and `chat-panel.tsx`, which build their conditional class lists with `cn(...)`.
- No subdirectories and no other exports.

## Invariants
- None

## Side Effects
- None

## Verification
- Run: `pnpm --filter @durable-agents/client-chat test`
