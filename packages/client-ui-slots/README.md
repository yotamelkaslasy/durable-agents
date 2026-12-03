# @durable-agents/client-ui-slots

## Overview

The React-free typed slot registry for cross-package UI contributions. A consumer package declares the slots it renders by merging `SlotMap`; the declaration authorizes registration, and an undeclared key is a programming error. There is no plugin platform here — no chain cardinality, no owner-dispatched election, no store seats — so `register` returns its own unregister and the caller owns disposal.

## Interface

- Package exports (`package.json:exports["."]` → `src/index.ts`): `SlotRegistry`/`createSlotRegistry` and the types `SlotKind` (`single`/`list`/`keyed`), `SlotScope` (`root`/`session`), `SlotDeclaration`, `SlotEntry`, `SlotKey` and `SlotMap` (`src/index.ts:1-9`). See [the source contract](./src/README.md).
- The registry is the seam: consumers declare a slot's kind once and register `single`, `list` or `keyed` entries in order; `register` returns the unregister function for that entry (`src/registry.ts:55-106`).
- `vite.config.ts`: source exports, not `vp pack`; a Node-environment Vitest project over `src/**/*.test.ts`, because the registry is React-free and the suite needs no DOM (`vite.config.ts:1-9`).
- No runtime dependencies (`package.json`).

## Invariants

- Declaration is authorization: registering an undeclared key throws, and declaring one key twice throws (`src/registry.ts:60-83`).
- Cardinality is enforced: a `single` slot refuses a second entry; a `keyed` slot requires a non-empty key and refuses a duplicate key; a non-keyed slot refuses an entry key; duplicate entry ids throw (`src/registry.ts:84-99`).
- Ordering is `order` ascending with ties by `id`, never registration order; `entries` returns a copy so a caller cannot mutate the registry (`src/registry.ts:47-53`, `src/registry.ts:108-112`).
- `single()`/`keyed()` refuse a slot of another kind, and every accessor on an undeclared key throws (`src/registry.ts:109-128`).
- It is not a layout's own seat — a layout owns its explicit prop or render prop; the registry is only for a cross-package contribution (`src/registry.ts:1-13`).
- Its one production consumer is the keyed conversation-target roster; the module has no plugin lifetime, so every registration must be disposed by its caller (`src/registry.ts:10-12`, `src/registry.ts:102-105`).

## Side Effects

- Mutates the registry's in-memory declaration and entry maps when `declare`, `register` and the returned unregister run; nothing is persisted (`src/registry.ts:55-57`).
- No configuration or settings read, and no disk, network, DOM, timer or React access anywhere in the module (`src/registry.ts:1-13`).

## Verification

- Run: `pnpm --filter @durable-agents/client-ui-slots test`
