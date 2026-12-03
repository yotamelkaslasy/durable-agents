# AI Session Hooks

## Overview
The page-state hooks behind the chat session route. `routes/dashboard/chat/$sessionId.tsx:ChatSessionPage` composes all seven: the view frame first, then the worktree offer, chrome publish, commands, submit, outbox notice and reference resolver. The hooks that read the host take the connected client as a structural type instead of importing the browser connection package, so `app/client.tsx` stays the only module that imports it (`use-session-view.ts:SessionViewLink`, `use-session-references.ts:SessionReferencesLink`). The hooks own the page's effects and render-time adjustments; the route only renders the facts they return.

## Interface
- `useSessionView` - the open session's `SessionView` frame plus page-local `pendingSends`, `transcriptSubmit` and the earlier-page request; returns `loadingEarlier`/`onLoadEarlier`. `EMPTY_SESSION_VIEW` is the one pre-open frame identity (`use-session-view.ts:EMPTY_SESSION_VIEW`).
- `useSessionWorktree` - the empty session hero's view-only offer and session-local checked intent; absent facts never permit creation (`use-session-worktree.ts:useSessionWorktree`).
- `useSessionCommands` - every host write that is not a prompt submit; returns `SessionCommands` (`runCompact`, `runGoal`, `reportGoal`, `onStop`, `onContinue`, `onUpdateQueue`, `onSelectThinking`, `onSelectModel`, `onSelectPermissionPreset`, `onSetPlanMode`, `onApprove`, `onDeny`, `onReviewPlan`, `onDiscussPlan`, `onAnswerQuestion`) (`use-session-commands.ts:SessionCommands`).
- `useSessionSubmit` - the lazy model-catalog read (`refreshModels`, `onOpenModels`) and the composer write path (`onDraftChange`, `onCommandPick`, `onSubmit`, `onResumeParked`, `onRetryOutbox`) (`use-session-submit.ts:SessionSubmitState`).
- `useSessionChromePublish` - publishes the frame's title, workspace, git, jobs and todos facts plus the `onStopJob`/`onReadJobOutput` paths into the shell chrome seat (`use-session-chrome-publish.ts:SessionChromePublishOptions`).
- `useComposerOutbox` - the send journal's one unconfirmed entry as a retry/dismiss notice for the composer chrome (`use-composer-outbox.ts:useComposerOutbox`).
- `useSessionReferences` - the `@` menu resolver: a quoted token reads files only, otherwise files, then subagents, then other sessions (`use-session-references.ts:useSessionReferences`).
- No child directories; the contracts it depends on are [../utils/README.md](../utils/README.md) and [../ui/README.md](../ui/README.md).

## Invariants
- A session switch clears page state in the render that first sees the new id, not in an effect: frame, error line, earlier request and echoes all reset there (`use-session-view.ts:useSessionView`).
- An echo is only an admission the host has not re-presented: it survives only while `view.running` and only for ids absent from the frame's queue, and it is dropped when the run settles (`use-session-view.ts:useSessionView`).
- `acknowledgeRun` is fire-and-forget and runs once per opened session id; a refused ack must not paint the page error line (`use-session-view.ts:useSessionView`).
- Stop captures the queued rows synchronously before the first `await`, and only an `ok` abort may clear echoes or park rows (`use-session-commands.ts:onStop`).
- A prompt send journals its words before `beforeSend` clears the composer; dispatch keeps that durable copy until a host receipt retires it (`use-session-submit.ts:sendPrompt`).
- Retry discards the old slot and reuses its request id without checkout intent; the host deduplicates admission. A refused send restores the draft only into an empty box while its entry is still held (`use-session-submit.ts:onRetryOutbox`).
- The outbox restores only an entry marked `restored`, at most once per request id, and never over a non-empty draft. Its retirement effect is the only successful acknowledgement: a matching `SessionView.submission` retires the live/restored/failed entry and clears only matching draft text; a late call result cannot resurrect it (`use-composer-outbox.ts:useComposerOutbox`, `use-session-submit.ts:sendPrompt`).
- The worktree checkbox resets when readiness is lost or the session identity changes, including when Router reuses the page; slash commands clear only the draft (`use-session-worktree.ts:useSessionWorktree`).

## Side Effects
- Chord session-handle calls: `submit`, `abort`, `compact`, `goalCommand`, `continueRun`, `updateQueue`, `setThinking`, `setModel`, `setPermission`, `setPlanMode`, `approve`, `deny`, `reviewPlan`, `answerQuestion`, `acknowledgeRun`, `cancelJob`, `jobOutput` (`use-session-commands.ts`, `use-session-submit.ts`, `use-session-view.ts`, `use-session-chrome-publish.ts`).
- Client stores: `useComposerOutboxStore` hydrate/journal/dispatch/acknowledge/fail/discard, `useComposerDraftsStore.setText`, `useComposerParkedStore.park`/`removeRow`, `useComposerHistoryStore.record` (`use-composer-outbox.ts`, `use-session-commands.ts`, `use-session-submit.ts`).
- The wire submit carries `clientTimeZone()` from `../utils/client-time-zone.ts:clientTimeZone` (`use-session-submit.ts:sendPrompt`).
- Refusals land on the page error line or a sonner toast, and the chrome publish clears to `null` on unmount (`use-session-chrome-publish.ts:useSessionChromePublish`).

- `use-session-recovered-inputs.ts:useSessionRecoveredInputs` keeps one bounded host-projected stopped-input page, resets it on live window/session/generation changes, fences late answers, and resubmits only an archive id after an explicit click; a receipt does not optimistically remove a row.
- `use-session-view.ts:useSessionView` retains the last frame through runtime loss and labels it stale until the current generation publishes a new frame; generation-bound subscriptions, earlier-page reads and acknowledgement are gated by readiness.

## Verification
- Run: `pnpm --filter @durable-agents/web test`
