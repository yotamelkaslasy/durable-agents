# chat — the chat index and session pages

## Overview
`/dashboard/chat` and `/dashboard/chat/:sessionId`. The index owns the blank New Session state: it
picks a registry workspace (or browses for a folder, creating the workspace first) and creates the
session, while a bare `/dashboard/chat` redirects into the newest listed session
(`index.tsx:ChatIndexPage`). The session page composes the chat panel from the app's session hooks
(`$sessionId.tsx:ChatSessionPage`).

## Interface
- `index.tsx:NEW_SESSION_PARAM` — the `new` query parameter the New Session action carries; `index.tsx:newestSession` picks the newest row explicitly by `createdAt` and id.
- `index.tsx:ChatIndexPage` — default export; the `?new=1` blank state with the workspace chip and directory picker.
- `$sessionId.tsx:ChatSessionPage` — default export; the open session's transcript, composer, actions, skills and chrome, with `ChatWorktreeOption` in the empty hero's existing `heroAccessory` seat. The page hands host-produced stopped-input facts and explicit page/resubmit callbacks to `ChatPanel`, and labels retained views stale until the current generation's frame arrives.
- [The session hooks](../../../features/ai/hooks/README.md) own the view, worktree offer, submit, commands, chrome, receipt retirement and reference resolver.

## Invariants
- `/dashboard/chat` without `?new=1` redirects to the newest session; the explicit New Session action carries `?new=1` so it is never redirected away (`index.tsx:ChatIndexPage` header comment).
- The blank state draws only after both `listed` and `workspacesListed`; the redirect must not race the session list (`index.tsx:ChatIndexPage`).
- No session exists outside the registry: the workspace is chosen first, and a folder outside the registry becomes a workspace row before the session (`index.tsx:chooseFolder`).
- A branch is a normal fork at one committed entry; a refusal stays on the page's error line and never replaces the transcript (`$sessionId.tsx:branchAtEntry`).
- The worktree offer receives only the listed summary row matching `view.sessionId`; an unlisted or pre-open frame is absent. The route passes checked intent to submit and `view.submission` to the outbox, without another host read (`$sessionId.tsx:ChatSessionPage`).
- Every Stop bumps `stopEpoch` so a resume walk stops where the reader halted it (`$sessionId.tsx:ChatSessionPage`).

## Side Effects
- The index calls `link.browseDirectory`, `createWorkspace` and `createSession` over the Chord link, then `navigate(..., { replace: true })` to the created or newest session (`index.tsx:ChatIndexPage`).
- The session page calls `forkSession` then navigates to the child on branch, and publishes the session's chrome facts to the shell context (`$sessionId.tsx:ChatSessionPage`).

## Verification
- Run: `pnpm --filter @durable-agents/web test`
