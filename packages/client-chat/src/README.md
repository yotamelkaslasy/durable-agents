# Client Chat Sources

## Overview
The package's interface root: the public barrel `index.ts`, the `CHAT_TARGET` conversation target, the browser-local stores that remember the reader's drafts, prompts, scroll positions, outbox entries, parked queue rows, question drafts and work-details preferences, the null-prototype session-record helpers, and the CSS-module type declarations. Everything here is browser code, no file reads the host or transport, and the rendered surface lives under `./ui/`.

## Interface
- `index.ts`: the package's only export entry (`package.json:exports`), re-exporting the panel components, `CHAT_TARGET`, the composer model helpers, the attachment behavior hook, the stores and the chat-width codec.
- `target.tsx`: `CHAT_TARGET`, a `ConversationTarget` with `id: "chat"`, `label: "Chat"`, `order: 0` and `layout: "in-flow"`; its `Pane` forwards the provider's pane props to `ChatMessageList`.
- `session-record.ts`: `sessionRecord` and `copyRecord`, the null-prototype per-session record helpers the session-keyed stores build their state on.
- `chat-scroll-position-store.ts`: `useChatScrollPositionStore` and `TAIL_DISTANCE_PX` (48); one `da.chat.scroll.<sessionId>` key per session, capped at 20.
- `composer-drafts-store.ts`: `useComposerDraftsStore`; `da.chat.draft.<sessionId>` holds `{ text, at }`, cap 10 sessions and 32,000 characters, and attachments are memory only.
- `composer-history-store.ts`: `useComposerHistoryStore`; `da.chat.history.<sessionId>`, cap 20 prompts and 20 sessions.
- `composer-outbox-store.ts`: `useComposerOutboxStore` and `OutboxEntry`; `da.chat.outbox.<sessionId>`, one held entry per session, durable through dispatch and call failure until the matching host receipt.
- `composer-parked-store.ts`: `useComposerParkedStore` and `ParkedQueueRow`; memory only, with a `withdrawn` id set per session.
- `question-drafts-store.ts`: `useQuestionDraftsStore`, `QuestionDraft`, `EMPTY_QUESTION_DRAFT` and `questionDraftKey`; one versioned record key, cap 20.
- `work-details-store.ts`: `useWorkDetailsStore` and `WorkDetailsPreferences`; one `da.work-details` key holding mode, collapse timing and folded replies.
- `css-modules.d.ts`: ambient declarations for `*.module.css` and `katex/dist/katex.min.css`.
- Subdirectories: [composer](./composer/README.md) (command, attachment and mention model), [hooks](./hooks/README.md) (DOM-behavior hooks), [lib](./lib/README.md) (the `cn` re-export), [ui](./ui/README.md) (the rendered surface).

## Invariants
- All storage goes through `@durable-agents/client-store`'s seam; a store owns its key format, stamps and caps but never touches `localStorage` itself (`composer-drafts-store.ts`, `question-drafts-store.ts`).
- Hydration is an explicit action applied from an effect after paint, guarded by `hasHydrated`; the server and the first client render show the empty state, and a live write wins over stored data (`composer-drafts-store.ts:hydrate`, `composer-outbox-store.ts:hydrate`).
- Per-session maps are null-prototype records, so a session id such as `__proto__` becomes an own entry, and copies use `copyRecord` so the prototype is not lost (`session-record.ts:sessionRecord`).
- A draft past 32,000 characters stays live but is never written, and the draft LRU evicts the oldest stamp while removing the evicted session's key (`composer-drafts-store.ts:capNewestDrafts`).
- The outbox stays durable through dispatch and failure; `acknowledge` retires a matching pending or failed request only when the page observes the host admission receipt. A live dispatched entry permits the next prompt; a restored entry blocks replacement even when `sent: true`, and is never re-sent automatically. Retry preserves its request id; Dismiss or a replacement send is explicit (`composer-outbox-store.ts`).
- Parked rows are page-lifetime facts: memory only, one list per session, and ids this page's Stop withdrew are remembered so the dock cannot resurrect a withdrawn host row (`composer-parked-store.ts:park`).
- A scroll position is stored as distance from the tail, capped at 20 sessions, with oldest-stamp eviction removing the evicted keys (`chat-scroll-position-store.ts:capPositions`).
- A question draft is cleared when the pending question resolves, not when its card unmounts, so navigating away preserves the answer (`question-drafts-store.ts`, `./ui/use-question-draft.ts:useQuestionDraft`).
- A legacy mode-only work-details document reads its missing fields as defaults (`work-details-store.ts:storedPreferences`).

## Side Effects
- Reads and writes browser `localStorage` through the store seam for the six key families above, removing evicted and cleared keys (`composer-drafts-store.ts:clearAll`, `composer-outbox-store.ts:discard`).
- Hydration and every store write happen synchronously at their call site; the only scheduling is the caller's post-paint effect (`composer-drafts-store.ts:hydrate`).
- No direct network, socket, timer or DOM API call lives in this directory; rendering is delegated to the child contracts.

## Verification
- Run: `pnpm --filter @durable-agents/client-chat test`
