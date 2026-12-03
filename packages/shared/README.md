# @durable-agents/shared

## Overview

A dependency-free, React-free leaf of the monorepo: the utilities shared by host and client code. It currently owns one helper, `errorMessage`, the one canonical unknown-to-string message extractor, and deliberately reads no settings and carries no host or client dependency.

## Interface

- Package `@durable-agents/shared`; `exports["."]` maps `types` and `default` to `./src/index.ts` — `package.json`.
- `errorMessage(cause, fallback?)` is the only exported symbol, re-exported through `src/index.ts` from `src/error-message.ts`.
- Source contract: [src](./src/README.md).

## Invariants

- An `Error` with a non-empty message supplies the result; the caller fallback comes next; `String(cause)` is last — `src/error-message.ts:errorMessage`.
- No host or client imports, no React: the implementation imports nothing and is safe on either side of the process boundary — `src/error-message.ts`, `src/index.ts`.
- Reads no settings; there is no configuration surface to configure.
- Exposes no extension point: no registry, hook or slot.
- Tests sit beside the unit as `src/error-message.test.ts`; `package.json` runs them with `vpx --test "src/**/*.test.ts"`.

## Side Effects

- None

## Verification

- Run: `pnpm --filter @durable-agents/shared test`
