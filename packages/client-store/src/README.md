# Client store sources

## Overview

The client's UI-state foundation. `create-app-store.ts` is the one zustand factory, `store-storage.ts` is the one guarded browser-storage seam, and the remaining modules are the stores whose only dependencies are this package and `@durable-agents/contracts`: chat view, transcript disclosure, the two trajectory preferences, the right-rail request and the per-session rail layout. Every store holds browser-local UI state only; host facts stay on the Chord view. `index.ts` is the barrel.

## Interface

- `create-app-store.ts`: `createAppStore(name, initializer)` and `AppStoreInitializer<T>`; the only middleware is devtools, enabled in development (`create-app-store.ts:20-30`).
- `store-storage.ts`: best-effort preference helpers `readStoredJson`, `storedKeysWithPrefix`, `writeStoredJson`, `removeStoredKey`, `removeStoredKeys`, `persistOnChange`; checked recovery helpers `readStoredJsonChecked`, `writeStoredJsonChecked`, `removeStoredKeyChecked` and their result types. Checked calls opt into `session` storage for tab-owned drafts; default mode remains `local` (`store-storage.ts:20-121`).
- `chat-view-store.ts`: `CHAT_VIEW_STORAGE_KEY` (`"da-chat-view"`), `useChatViewStore` (`view`, `hasHydrated`, `selectView`, `hydrate`).
- `transcript-disclosure-store.ts`: `useTranscriptDisclosureStore` (`openByKey`, `setRowOpen`, `clear`).
- `trajectory-duration-store.ts`: `TRAJECTORY_DURATION_STORAGE_KEY` (`"da-trajectory-duration"`), `useTrajectoryDurationStore` (`actualDuration`, `toggleActualDuration`, `hydrate`).
- `trajectory-json-wrapping-store.ts`: `TRAJECTORY_JSON_WRAPPING_STORAGE_KEY` (`"da-trajectory-json-wrapping"`), `useTrajectoryJsonWrappingStore` (`jsonWrapping`, `setJsonWrapping`, `hydrate`).
- `right-rail-request.ts`: `RIGHT_RAIL_TABS` (`["changes"]`), `RightRailTabId`, `RightRailTabRequest` (`tabId`, `requestId`), `useRightRailRequestStore`, `requestRightRailTab`, `consumeRightRailTabRequest`, `clearRightRailTabRequest`.
- `rail-layout-store.ts`: `RAIL_LAYOUT_STORAGE_PREFIX` (`"da.rail.v1."`), `RAIL_LAYOUT_SESSION_CAP` (20), `RailLayout` (`activeTabId`, `open`, `savedAt`), `useRailLayoutStore` (`saveLayout`, `hydrate`), `railActiveTabOf`.
- `index.ts`: the barrel (`index.ts:10-44`).

## Invariants

- The factory adds devtools only — no `persist` middleware: a persisted store writes its own narrow snapshot through `store-storage.ts` and hydrates from an effect after paint behind `hasHydrated`; the initializer returns the complete state, actions included (`create-app-store.ts:1-30`).
- Storage access is guarded throughout: an absent or unreadable key, unparseable JSON, a blocked `localStorage` or a refused/full quota reads as `null` and degrades to memory instead of throwing into a click handler; a legacy `{ state, version }` envelope is unwrapped on read and the next write stores the bare value (`store-storage.ts:10-90`).
- `persistOnChange` writes only when the encoded snapshot changed, and `isEmpty` removes the key instead of storing an empty payload; stores using it never write storage from an action (`store-storage.ts:92-121`, `chat-view-store.ts:47-52`).
- Hydration is non-destructive: absent or unreadable storage leaves the live value alone, so a choice made while hydration was in flight is not reset (`chat-view-store.ts:hydrate`, `trajectory-duration-store.ts:hydrate`).
- Rail layouts are per-session null-prototype records; an empty session id is not saved; an unreadable record is absent, not defaulted; a future `savedAt` is clamped to now, and a record written before `open` existed reads as closed (`rail-layout-store.ts:41-113`, `rail-layout-store.ts:saveLayout`).
- Rail stamps are strictly increasing and seeded from storage at hydration, so eviction order is total instead of leaning on enumeration order; the cap keeps the newest 20 sessions, evicting oldest `savedAt` first with ties by key, and `keepSessionId` is never evicted by its own write (`rail-layout-store.ts:nextStamp`, `rail-layout-store.ts:capLayouts`).
- The right-rail request is an interaction, not state: never persisted, never replayed after reload, `requestId` increments for every request, and `consume` is a read-and-clear (`right-rail-request.ts:38-67`).
- Transcript disclosure is memory only and deliberately not persisted; `setRowOpen` is the only writer, so no mount effect can race it (`transcript-disclosure-store.ts:1-33`).
- Checked persistence never silently downgrades to memory: malformed reads return `decode`, unavailable browser storage returns `unavailable-storage`, and write/remove acknowledgement requires exact immediate readback. Consumers own recovery policy; acknowledgement is not future retention or disk durability. Preference helpers retain their existing best-effort behavior.
- A store never mirrors `SessionView` or `Directory`: those stay Chord data, and a store tied to a feature module stays with that feature rather than here (`create-app-store.ts:1-15`, `index.ts:1-9`).

## Side Effects

- Reads, writes and removes browser `localStorage` keys `da-chat-view`, `da-trajectory-duration`, `da-trajectory-json-wrapping` and `da.rail.v1.<sessionId>` through the seam; evicted keys are removed (`store-storage.ts:20-90`, `rail-layout-store.ts:155-160`).
- Mutates two module-level counters — `lastStamp` for rail layouts and `nextRequestId` for rail requests — and calls `Date.now()` for rail stamps (`rail-layout-store.ts:60-89`, `right-rail-request.ts:50`).
- Subscribes each store using `persistOnChange` to its own changes at module load; devtools instrumentation is installed only when `import.meta.env.DEV` is true (`store-storage.ts:104-120`, `create-app-store.ts:29`).
- No network, socket, timer or host call exists in this directory (`index.ts:1-9`).

## Verification

- Run: `pnpm --filter @durable-agents/client-store test`
