# Client UI slots sources

## Overview

The React-free typed slot registry. A consumer package declares the slots it renders by merging `SlotMap`, and that declaration is the authorization to register — an undeclared key is a programming error. `registry.ts` implements the `single`/`list`/`keyed` cardinalities, the `root`/`session` scopes and stable ordering; `index.ts` is the barrel. There is no plugin lifetime here: `register` returns its own unregister and the caller owns disposal.

## Interface

- `SlotMap` (empty by default, merged by consumer packages), `SlotKey` (`keyof SlotMap`), `SlotKind` (`single` | `list` | `keyed`), `SlotScope` (`root` | `session`), `SlotDeclaration` (`kind`, `scope`), and `SlotEntry<K>` (`id`, `owner`, `order?`, `key?`, `value: SlotMap[K]`) (`registry.ts:15-45`).
- `SlotRegistry`: `declare`, `declared`, `declaration`, `register`, `entries`, `single`, `keyed` (`registry.ts:55-129`).
- `createSlotRegistry()`: the factory the consumers build their own registry with (`registry.ts:131-133`).
- `index.ts`: the package's public barrel (`index.ts:1-9`).

## Invariants

- Declaration is authorization: `register` on an undeclared key throws, and a second `declare` of one key throws (`registry.ts:60-64`, `registry.ts:79-83`).
- Cardinality is enforced: a `single` slot refuses a second entry; a `keyed` slot requires a non-empty key and refuses a duplicate key; a non-keyed slot refuses any entry key; a duplicate entry id throws (`registry.ts:84-99`).
- Ordering is `order` ascending with ties falling back to `id.localeCompare`, never registration order (`registry.ts:byOrder`, `registry.ts:101`).
- `entries` returns a copy, so a caller cannot mutate the registry; `single` and `keyed` throw when the slot's kind is different (`registry.ts:108-128`).
- `register` returns the unregister function that removes exactly that entry; there is no plugin lifetime and no automatic disposal (`registry.ts:10-12`, `registry.ts:102-105`).
- `kind` and `scope` are metadata, not a lifetime: a `session` slot is declared by its surface, not torn down here (`registry.ts:27-33`).

## Side Effects

- Mutates the registry's in-memory `#declarations` and `#entries` maps on `declare`, `register` and the returned unregister; nothing is persisted (`registry.ts:56-57`).
- No disk, network, DOM, timer or React access: the module is plain TypeScript, so its suite needs no DOM (`registry.ts:1-13`, `vite.config.ts:1-8`).

## Verification

- Run: `pnpm --filter @durable-agents/client-ui-slots test`
