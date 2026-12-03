# @durable-agents/client-conversation

## Overview

The conversation-target Definition, registry, provider and header tabs. A target is data plus a `Pane`, so a new conversation view is a registered target in this registry rather than a branch in the panel; the app composes the roster once (`ConversationSeat`), the host still derives the pane facts, and a target never invents one. The package maps the app-owned stored preference to a target and draws the choice.

## Interface

- Package exports (`package.json:exports["."]` → `src/index.ts`): `ConversationTargetRegistry`, `DEFAULT_CONVERSATION_TARGET_ID`, `ConversationProvider`, `useConversation`, `useConversationTargets`, `useActiveConversationTarget`, `useSelectConversationTarget`, `ConversationTabs`, and the types `ConversationPaneProps`, `ConversationTarget`, `ConversationTargetLayout` (`src/index.ts:1-14`). See [the source contract](./src/README.md).
- Consumers register a `ConversationTarget` (`id`, `label`, `order`, `layout`, `Pane`) in the keyed `conversation.targets` slot; `ChatPanel` renders the active target's `Pane` and `ConversationTabs` renders the header strip (`src/registry.ts:5-12`, `src/types.ts:96-103`).
- `vite.config.ts`: source exports, not `vp pack`; a jsdom Vitest project over `src/**/*.{test,spec}.{ts,tsx}` with `./vitest.setup.ts` as setup (`vite.config.ts:1-11`).
- `vitest.setup.ts`: `afterEach(cleanup)` from `@testing-library/react`, so no test starts with a mounted tree (`vitest.setup.ts:1-4`).
- Runtime dependencies: `@durable-agents/client-transcript`, `@durable-agents/client-ui-slots` and `@durable-agents/contracts`; React is a peer (`package.json`).

## Invariants

- A new conversation view is a target in this registry, not a branch in the panel, and the target's `layout` metadata (`in-flow`/`overlay`) is what the panel may branch on — never a hard-coded target id (`src/types.ts:19-27`).
- The provider is controlled: the app owns the stored preference (`client-store`'s `chat-view-store`), the provider only maps it through the registry, and no module-level registry singleton exists (`src/context.tsx:17-39`).
- A stored preference that names no registered target resolves to the declared default `"chat"`, never to whichever target registered first; resolution falls to the first target only when the roster has no default (`src/registry.ts:14-61`).
- Duplicate target ids throw at construction, and ordering is the slot registry's `order`-then-`id` (`src/registry.ts:20-38`).
- A pane renders only the `ConversationPaneProps` facts and draws nothing for what it cannot get: it never invents a clock, count or row (`src/types.ts:29-89`).
- With fewer than two registered targets there is no real choice, so `ConversationTabs` renders nothing (`src/conversation-tabs.tsx:8-16`).
- Reads no settings and persists nothing; hooks outside the seat degrade instead of throwing (`src/context.tsx:41-61`).

## Side Effects

- Registers targets into an in-memory slot registry created when the provider mounts; that registry is the package's only mutated state (`src/context.tsx:33`, `src/registry.ts:24-38`).
- Renders React elements and CSS-module classes; no network, socket, storage, settings or timer access (`src/conversation-tabs.tsx:18-33`).
- The stored preference lives with the app's store and is hydrated by the app on mount, not here (`src/context.tsx:17-21`).

## Verification

- Run: `pnpm --filter @durable-agents/client-conversation test`
