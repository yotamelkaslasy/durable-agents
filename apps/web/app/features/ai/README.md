# AI Chat Feature

## Overview
The dashboard chat feature: the two app-owned bindings, the conversation composition seat and the skill-catalog hooks, plus the four subdirectories that own the page-state hooks, the chat surfaces, the time helpers and the workspace helpers. `conversation.tsx:ConversationSeat` is mounted once by the dashboard route (`routes/dashboard/route.tsx`), and `use-skill-catalog.ts:useSkillCatalog` / `useSkillPreview` are consumed by `routes/dashboard/chat/$sessionId.tsx:ChatSessionPage`. The route composes the `./hooks/` contracts over the `./ui/` surfaces; `./utils/` and `./workspaces/` are pure formatting and derivation leaves.

## Interface
- `ConversationSeat` wraps children in `ConversationProvider` with the app's one target roster `[CHAT_TARGET, TRAJECTORY_TARGET]` and the persisted `chat-view-store` selection (`conversation.tsx:ConversationSeat`).
- `useSkillCatalog(link, sessionId, menuOpen, runtimeReady)` returns `SkillCatalog.skills`, the open session's user-invocable skill rows for the composer's `/` menu (`use-skill-catalog.ts:useSkillCatalog`).
- `useSkillPreview(link, sessionId)` returns `SkillPreview` (open, skill, loading, error) plus `openSkill` and `setOpen` for the one definition dialog (`use-skill-catalog.ts:useSkillPreview`).
- `SkillReadLink` is the structural read seam (`loadSkills`, `loadSkillContent`) the hooks accept instead of importing the connection package (`use-skill-catalog.ts:SkillReadLink`).
- Subdirectories: [./hooks/README.md](./hooks/README.md) (page-state hooks over the Chord session handle), [./ui/README.md](./ui/README.md) (rail, header seats and pure UI models), [./utils/README.md](./utils/README.md) (time-zone and relative-age helpers), [./workspaces/README.md](./workspaces/README.md) (workspace label, path and git-change helpers).

## Invariants
- The app seam `app/client.tsx` stays the only module that imports the browser connection package: these hooks take structural link types that the provider's real client and the tests' fakes both satisfy (`use-skill-catalog.ts:SkillReadLink`, `hooks/use-session-references.ts:SessionReferencesLink`).
- `ConversationSeat` hydrates the stored target on mount so the server render and the first client render agree on the default target (`conversation.tsx:ConversationSeat`).
- The catalog reads on two triggers only, a session open with a ready runtime and each `/` menu open, single-flighted per session id; a read waits for the runtime so a cold link does not log a refused read, and a failed read keeps the last good rows and draws no error row (`use-skill-catalog.ts:useSkillCatalog`).
- Catalog rows are derived in render by comparing the read's session id with the open session, so a session switch needs no clearing write (`use-skill-catalog.ts:useSkillCatalog`).
- The catalog effects key on primitives (session id, whether a client exists, whether its runtime is ready), never on the client object's identity (`use-skill-catalog.ts:useSkillCatalog`).
- The preview read is last-click-wins and a close supersedes an in-flight read; a session switch or a lost socket derives the dialog closed in render (`use-skill-catalog.ts:useSkillPreview`).

## Side Effects
- Host reads over the connected client: `loadSkills(sessionId)` on a ready session open and `/` open, `loadSkillContent(sessionId, name)` on a chip click (`use-skill-catalog.ts:useSkillCatalog`, `use-skill-catalog.ts:useSkillPreview`).
- `ConversationSeat` hydrates `useChatViewStore` on mount (`conversation.tsx:ConversationSeat`).
- A failed catalog read is logged with `console.error` instead of surfacing a page error (`use-skill-catalog.ts:useSkillCatalog`).

## Verification
- Run: `pnpm --filter @durable-agents/web test`
