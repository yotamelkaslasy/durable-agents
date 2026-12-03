# shared/src

## Overview

The complete source of `@durable-agents/shared`: `index.ts` is the barrel and `error-message.ts` is the package's one implementation unit. It is the shared leaf that host and client code import; nothing here reads settings or depends on React or on either side of the process boundary.

## Interface

- `errorMessage(cause: unknown, fallback?: string): string` — `error-message.ts:errorMessage`.
- `index.ts` re-exports `errorMessage` only.

## Invariants

- An `Error` with a non-empty `message` wins; an empty message counts as no message (`cause instanceof Error && cause.message !== ""`) — `error-message.ts:errorMessage`.
- The caller explicit `fallback` is consulted before `String(cause)`; without one the path falls through to `String(cause)` — `error-message.ts:errorMessage`, exercised by `error-message.test.ts`.
- The implementation imports nothing: no host or client module, no React, nothing beyond that one helper — `error-message.ts`.
- The package reads no settings and exposes no extension point.

## Side Effects

- None

## Verification

- Run: `pnpm --filter @durable-agents/shared test`
