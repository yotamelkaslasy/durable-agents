# @durable-agents/client-trajectory

## Overview
The trajectory surface UI and the Trajectory conversation target. The package exports one page component, the target definition the conversation panel mounts it through, and the target's registered id (`src/index.ts:1-3`). The render model it draws is derived elsewhere: `@durable-agents/client-transcript` turns the loaded transcript facts into records, ledger rows and the timeline model, while the host derives the underlying trajectory facts. The package owns no host and no transport imports.

## Interface
- Package export `@durable-agents/client-trajectory` (`package.json:exports["."]`): `ChatTrajectoryView`, `TRAJECTORY_TARGET` and `TRAJECTORY_VIEW_ID`. See [the source contract](./src/README.md) for the modules and props behind them.
- `TRAJECTORY_TARGET` is the registration seam: `{ id: TRAJECTORY_VIEW_ID, label: "Trajectory", order: 10, layout: "overlay", Pane: TrajectoryPane }` (`src/target.tsx:TRAJECTORY_TARGET`). The panel reads the layout from this definition, never from the id (`src/target.tsx:32-36`).
- The target is registered by the app: `apps/web/app/features/ai/conversation.tsx` passes `[CHAT_TARGET, TRAJECTORY_TARGET]` to the conversation target roster, whose registry is keyed by id, ordered by `order` then id, and rejects duplicate ids (`packages/client-conversation/src/registry.ts:ConversationTargetRegistry`).
- `src/ids.ts:TRAJECTORY_VIEW_ID` is `"trajectory"`; the view marks its root with it as `data-view-id` (`src/chat-trajectory-view.tsx:338-343`).
- `vite.config.ts`: source exports plus a jsdom Vitest project over `src/**/*.{test,spec}.{ts,tsx}` with `./vitest.setup.ts` (`vite.config.ts:1-10`). `vitest.setup.ts` calls `afterEach(cleanup)` (`vitest.setup.ts:1-4`).

## Invariants
- The render model and [source-based CONTEXT classification](../client-transcript/README.md#invariants) are owned by `client-transcript`; this package draws those records (`src/index.ts:1-3`).
- Sourced records use the existing Source tab and vocabulary label. Named source facts lead a disclosure of the full recorded source JSON; visible field values are whitespace-collapsed and bounded to 160 code points, with the inspector's string-wrapping preference preserved (`src/chat-trajectory-source-pane.tsx:ChatTrajectorySourcePane`). Records without matching facts render only their source JSON.
- The target's `layout: "overlay"` is what turns the composer seat into a measured overlay that owns its own scrollers instead of the in-flow Chat seat (`src/target.tsx:32-36`).
- A `ConversationTarget` id keys the roster and a duplicate throws at registry construction, so `TRAJECTORY_VIEW_ID` must stay unique among registered targets (`packages/client-conversation/src/registry.ts:ConversationTargetRegistry`).
- React is a peer dependency; the surface renders from source through the page's Vite graph, with no build emit (`package.json`).

## Side Effects
- Browser state and DOM only: the view writes its two persisted reader preferences through `client-store` (`src/chat-trajectory-view.tsx:useTrajectoryDurationStore`) and calls the panel's `onLoadEarlier` when the resident record window is exhausted (`src/chat-trajectory-view.tsx:requestEarlier`).
- No disk, socket or network access; the package imports no host or transport module (`src/index.ts:1-3`, `package.json`).

## Verification
- Run: `pnpm --filter @durable-agents/client-trajectory test`
