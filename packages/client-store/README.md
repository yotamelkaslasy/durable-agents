# @durable-agents/client-store

## Overview

The client UI-store factory, the browser-storage seam and the dependency-light UI stores: chat view, transcript disclosure, the two trajectory preferences, the right-rail request and the per-session rail layout. Stores hold browser-local UI state only — server facts stay on the Chord view (`SessionView`/`Directory`) — and no store mirrors host data.

## Interface

- Package exports (`package.json:exports["."]` → `src/index.ts`): `createAppStore`/`AppStoreInitializer`; the storage seam `persistOnChange`, `readStoredJson`, `writeStoredJson`, `removeStoredKey`, `removeStoredKeys`, `storedKeysWithPrefix`; and the stores with only contracts/self dependencies — `useChatViewStore`, `useTranscriptDisclosureStore`, `useTrajectoryDurationStore`, `useTrajectoryJsonWrappingStore`, `useRightRailRequestStore`, `useRailLayoutStore` — with their storage-key constants and helpers (`src/index.ts:1-44`). See [the source contract](./src/README.md).
- `createAppStore` accepts per-feature store initializers (`AppStoreInitializer`) supplied by feature packages; the initializer returns the complete state, actions included (`src/create-app-store.ts:20-30`).
- `vite.config.ts`: source exports, not `vp pack`; a jsdom Vitest project over `src/**/*.test.ts` with `./vitest.setup.ts` as setup, because the stores persist to `localStorage` (`vite.config.ts:1-11`).
- `vitest.setup.ts`: `afterEach(cleanup)` from `@testing-library/react` (`vitest.setup.ts:1-4`).
- Runtime dependency: `zustand`; React is a peer (`package.json`).

## Invariants

- Browser-local `localStorage` keys only — `da-chat-view`, `da-trajectory-duration`, `da-trajectory-json-wrapping` and `da.rail.v1.<sessionId>`; there is no `settings.json` and no host settings read (`src/store-storage.ts:10-17`, `src/chat-view-store.ts:14`).
- A store never mirrors `SessionView` or `Directory` — those stay Chord data; a feature-bound store lives beside its feature package (for example the composer-drafts store in `client-chat`), not here (`src/create-app-store.ts:1-15`, `src/index.ts:1-9`).
- No whole-store persistence: the factory installs devtools only (enabled in development), and a persisted store writes its own narrow snapshot through the storage seam and hydrates from an effect after paint behind `hasHydrated` (`src/create-app-store.ts:10-30`).
- Preference storage access is guarded: absent or unreadable storage, a private window or a full quota degrades to memory instead of throwing into a click handler; a legacy `{ state, version }` envelope is unwrapped on preference read (`src/store-storage.ts:1-90`).
- Hydration never resets a live write: unreadable storage leaves the current value alone (`src/chat-view-store.ts:hydrate`, `src/trajectory-duration-store.ts:hydrate`).
- Rail eviction order is total and bounded: strictly increasing `savedAt`, the newest 20 sessions kept, oldest evicted first with key ties, and the session just written never evicted by its own cap pass (`src/rail-layout-store.ts:129-184`).
- The right-rail request is an interaction and not state: never persisted, never replayed, and consumed with a read-and-clear (`src/right-rail-request.ts:1-67`).
- Transcript disclosure is per-tab memory only and deliberately not persisted; a reload starts collapsed (`src/transcript-disclosure-store.ts:1-33`).

## Side Effects

- Reads, writes and removes the browser keys above through `localStorage`, removing evicted keys (`src/store-storage.ts:64-90`, `src/rail-layout-store.ts:155-160`).
- Mutates module-level counters — `lastStamp` in the rail store and `nextRequestId` in the request store — and calls `Date.now()` for rail stamps (`src/rail-layout-store.ts:60-89`, `src/right-rail-request.ts:50`).
- Subscribes each store using `persistOnChange` to its own changes at module load; devtools instrumentation is installed only in development (`src/store-storage.ts:98-121`, `src/create-app-store.ts:29`).
- Recovery-sensitive consumers opt into `readStoredJsonChecked`, `writeStoredJsonChecked` and `removeStoredKeyChecked`, with mode `local` or `session`. Checked reads distinguish absence from corrupt/inaccessible records; writes/removals acknowledge exact immediate readback. Failure returns a stable code and the key, never success through a silent memory fallback. This is not a promise against later eviction, tab closure or other writes. Existing best-effort preference helpers are unchanged.
- No network, socket, timer or host call exists in this package (`src/index.ts:1-9`).

## Verification

- Run: `pnpm --filter @durable-agents/client-store test`
