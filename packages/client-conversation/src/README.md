# Client conversation sources

## Overview

The conversation-target Definition and its composition seat: a `ConversationTarget` is data (`id`, `label`, `order`, `layout`, `Pane`) plus the host facts its pane receives, and consumers register targets instead of branching the panel on a hard-coded view id. `registry.ts` stores the roster in a keyed slot registry, `context.tsx` exposes it through a controlled React context, and `conversation-tabs.tsx` draws the header strip. Nothing here talks to the transport or reads a setting; `index.ts` is the barrel.

## Interface

- `types.ts`: `ConversationTarget` (`id`, `label`, `order?`, `layout`, `Pane`), `ConversationTargetLayout` (`in-flow` | `overlay`), and `ConversationPaneProps` — the committed facts a pane renders (`entries`, `running`, `loadingHistory`, `usage`, `turnOffset`, …) (`types.ts:27-103`).
- `registry.ts`: `ConversationTargetRegistry` (`list`, `get`, `resolve`), `DEFAULT_CONVERSATION_TARGET_ID` (`"chat"`), and the `SlotMap` merge declaring `"conversation.targets"` as a `keyed`/`session` slot (`registry.ts:5-37`).
- `context.tsx`: `ConversationProvider`, `useConversation`, `useConversationTargets`, `useActiveConversationTarget`, `useSelectConversationTarget` (`context.tsx:22-61`).
- `conversation-tabs.tsx`: `ConversationTabs`, the `role="tablist"` strip marked by `data-chat-view-tabs` and styled from `conversation-tabs.module.css` (`conversation-tabs.tsx:8-34`).
- `css-modules.d.ts`: the ambient `*.module.css` declaration; under Vitest the map may be empty and tests assert behaviour, not class names (`css-modules.d.ts:1-5`).
- `index.ts`: the package's public barrel (`index.ts:1-14`).

## Invariants

- The provider is controlled: the app owns the stored preference, the provider only maps `selectedId` through the registry, and there is no module-level registry singleton; one registry is built per `targets` array inside `useMemo` (`context.tsx:ConversationProvider`).
- The registry declares `"conversation.targets"` before registering; a duplicate target id throws at construction, and any ordering is the slot registry's `order`-then-`id`, never registration order (`registry.ts:24-38`).
- `resolve` reads the stored selection in this order: a registered id, else `"chat"`, else the list's first target only when the roster has no declared default, else `undefined`; a roster that has the default never falls back to registration order (`registry.ts:55-61`).
- Hooks degrade outside the seat: `useConversation` is `null`, `useConversationTargets` is the empty list, `useActiveConversationTarget` is `undefined`, and selecting is a no-op (`context.tsx:42-61`).
- `ConversationTabs` renders `null` with fewer than two targets — one target is no choice — and marks the active tab with `aria-selected` (`conversation-tabs.tsx:16-28`).
- A pane renders only `ConversationPaneProps` facts and draws the absent state of anything it cannot get; it never invents a clock, count or row, and the panel chooses layout by `layout` metadata, not by target id (`types.ts:19-89`).

## Side Effects

- React context reads/writes only: the provider writes a memoized context value, and the tabs write a click through `select` (`context.tsx:33-38`, `conversation-tabs.tsx:27`).
- Registers entries into an in-memory `SlotRegistry` created by the provider's `useMemo`; that registry is the only mutated state (`context.tsx:33`, `registry.ts:27-37`).
- No network, socket, storage, settings or timer access; the CSS-module import is compiled by the bundler (`conversation-tabs.tsx:6`, `css-modules.d.ts:1-5`).

## Verification

- Run: `pnpm --filter @durable-agents/client-conversation test`
