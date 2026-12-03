# Small UI fixes with two larger follow-ups

* **Author:** Yotam Elkaslasy
* **Date:** 2026-11-18
* **Status:** anchored input for the lens review (not a design record). Factual corrections
  established by the review are in the brief; this file is kept as the reviewed target.

## Problem

Five reports came from the maintainer's own use of the web client. Each is a small surface; only two need a shared contract or a dependency decision. Everything below was read in the working tree at `dsh-91e97e7d-a579` except the job evidence, which was replayed from the committed session log.

1. **Leaf header switcher status.** On a subagent conversation's page (a *leaf*), the header switcher's sibling catalog keeps showing stale activity while the lead and those siblings exchange messages, including follow-ups to agents that already finished, and when a new sibling is created. The menu renders `useClient().sessions`, the one live roster; no exercised test proves that a status change reaches an open catalog. AD2-C5 on the roadmap already asks for an exercised test and a screenshot of this header surface.
2. **Decision-card flicker.** Approving an approval card or answering a question card makes the card unmount, show the composer, come back once, and then leave again. The cards own their in-flight lock locally and clear it when the caller's promise settles. The removal itself is a host frame, so a card that leaves once and returns means the page received a frame that still carried the request after a frame that did not.
3. **A failed job with no output.** The trajectory and notice for `job-058c0a32-123` read `failed`, `Command exited with code 1`, `Output: (no output)`. The committed session log records the command: `vp check > .phase-d-check.log 2>&1 && vp run test > .phase-d-tests.log 2>&1 && vp run build > .phase-d-build.log 2>&1`. Every stream was redirected to a file, so the job's ring was empty by construction and the notice is honest. This report asks for a disposition, not a capture fix. R-J6-E remains a different, real gap: a restarted host cannot disclose a settled job's bytes.
4. **A forked subagent's trajectory.** A `subagent_fork` child's trajectory shows the lead's completed turns above the child's own work. The child is a pi-durable fork and `conversation.entries()` is documented as fork-aware, so the child's transcript legitimately contains the lead's turns up to the fork seed. `SessionView` carries no fork boundary or inherited marker, so the client cannot tell inherited records from the child's own. Desired behaviour: the subagent trajectory shows only the child's own work.
5. **Run Code readability.** The Run Code row's `In` program is model-written TypeScript. The card gained a toolbar, line numbers and a wrap toggle, but the source is not formatted: long statements wrap mid-line, and the maintainer's reference row breaks after each tool call. The maintainer leans toward formatting the program and accepts that a formatter is a runtime dependency decision; a smart no-dependency alternative is still on the table.

## Anchored hypothesis

The five split into one small-fixes branch and one design record. The branch fixes the two interaction defects (live status in the leaf catalog, a decision card that leaves exactly once) and closes the job-output question as correct behaviour, each with a regression test that fails before the fix. The larger two need a design record because they change shared facts: the wire must name the fork boundary before the trajectory can show only the child's work, and formatting the Run Code program needs either an approved runtime formatter or a documented presentation rule. The branch lands first, because it is behaviour restoration; the design record follows before either contract or dependency change.

## Terms used here

* **Leaf**: a subagent conversation opened on its own chat page, the deepest crumb in the header lineage.
* **Roster**: the host's one session list (`SessionSummary[]`), carried to the page by `local.sessions` and read through `useClient().sessions`.
* **Switcher**: the current crumb's sibling catalog, `ChatSubagentSwitcher`; its rows are the parent's direct subagent children.
* **Fork**: a pi-durable conversation created from a visible entry of another conversation; its transcript history is fork-aware. `subagent_fork` creates one; `subagent` spawns a fresh child.
* **Decision card**: the composer-seat card for a pending plan review, question or tool approval.
* **Frame**: one `SessionView` published by the host and delivered to the page over Chord.
* **Run Code**: the `codemode` tool row. Its `In` surface is the TypeScript program from the call's `code` argument.

## Evidence in the tree

* **Leaf switcher.** `ChatSubagentSwitcher` and `ChatSubagents` both index `useClient().sessions` by parent (`apps/web/app/features/ai/ui/chat-subagent-switcher.tsx`, `chat-subagents.tsx`, `subagent-catalog.ts`). The rows read `SessionSummary.runStatus` through `activityOf`, and the roster is fed by the gateway's followed session list (`packages/host-gateway/src/gateway.ts`, `feeds.ts`). The host raises the roster hint from status writes, run start and settle, and child creation (`packages/host-session/src/submit.ts`, `run-supervisor.ts`, `apps/backend/src/subagents.ts`). The switcher test mocks a static roster, and the header-title test mocks the client, so no current test moves a status under an open catalog. The summary memo's write-through path is `apps/backend/src/view/cache.ts` (`rememberStatus`, `summarySource`) and `packages/host-session/src/lifecycle.ts` (`listSessionSummaries`).
* **Decision cards.** The seat elects one family (`packages/client-chat/src/ui/chat-composer-seat.tsx`); the approval and question cards set a local `busy` flag and clear it in `finally` (`chat-approval-card.tsx`, `chat-question-card.tsx`). The approval test asserts that both buttons re-enable once the caller's promise settles. The host publishes decision changes through `decisions.publish` (`packages/host-interaction/src/decisions.ts`, `packages/host-tools/src/approval-sequence.ts`, `ask-user-question.ts`), which reaches the page through `presentation.refreshSession` and the session-view feed (`apps/backend/src/view/feed.ts`). That feed has two publish paths: the generation-gated watch `emit` path and the ungated `registerRefresh` path.
* **Job output.** `apps/backend/src/job-notices.ts` inlines an output only when it is complete, non-lossy and at most 2 KiB, otherwise it writes a pointer. The job's ring is fed by the producer's stream (`packages/host-jobs/src/tracking.ts`), and a redirection inside the command writes no bytes to that stream. R-J6-E covers restart loss; `job-058c0a32-123` is not that case.
* **Forked trajectory.** `subagent_fork` maps to `FORK_PROVIDER` and seeds the child at `lastCompletedEntry` (`packages/host-subagent/src/providers.ts`, `manager.ts`); the host forks the parent conversation and resets the inherited documents (`apps/backend/src/subagents.ts`). `SessionView.entries` is documented as the committed log the host has loaded (`packages/contracts/src/session/index.ts`); the split only adds `parentId`/`origin`, with no fork boundary. `packages/client-trajectory` derives records from that loaded transcript, so inherited lead turns become the trajectory's own records.
* **Run Code.** `packages/client-tools/src/chat-tool-call-body.tsx` renders the program through `HighlightedBlock` with line numbers and a wrap toggle (wrapped by default); the styles are in `chat-tool-call-body.module.css`. The program comes from `codeModeProgram` in `packages/client-chat/src/ui/chat-tool-call-row.tsx`. The repo pins `oxfmt` in the workspace catalog as tooling; it is not a runtime dependency today.

## Scope

**The small-fixes branch.** One branch, separate commits, no contract or dependency change:

* The leaf switcher shows the live roster status. First prove where the stale value comes from with a test that moves a child from running to completed (and adds a sibling) under an open catalog; fix the host hint or the popover render at the owner the test names; add the exercised test and screenshot AD2-C5 asks for.
* A decision card leaves exactly once. First capture the frame sequence in a reproduction; then make the removal single-exit (the host publishes one definitive frame, or the client ignores a frame that repaints a request it already answered) and treat a successful answer as final in the card's lock. Add a regression test over the seat with a real roster/frame sequence.
* Close the "no output" question with the evidence above. No code change. If the maintainer wants a UX cue, name the smallest honest one (for example, the row's own `Result:` line is already the fact; do not invent a log path the host does not know).

**The design record.** One design for the two larger decisions:

* A durable fork boundary the page can read, and the trajectory rule that follows from it (show only the child's work; keep or mark inherited turns in the chat transcript). Options: a new `SessionView` fork fact (source session, cut entry, inherited count), per-entry inherited provenance, or a host-trimmed window for subagent forks. The design must pick one and state the chat behaviour for each.
* The Run Code formatting decision: a lazy client formatter as a new runtime dependency (user-gated), a host-side format at present time, or a no-dependency presentation and prompt-guidance rule. The design must state the dependency cost, the fallback path for very large programs, and an acceptance test. Formatting is display-only and must not change the committed arguments.

## Non-goals

* Rebuilding the transcript, moving session data into loaders, a second feed or a second transport.
* Hiding inherited turns from a forked child's *chat* transcript without an explicit decision; the fork's inherited context is a product feature.
* A general code formatter for Markdown fences, diffs, tool output or the trajectory's raw JSON. This is the Run Code program only.
* New runtime dependencies, a different formatter toolchain, or a fork of Pi without the maintainer's decision.
* Reopening R-J6-E (restart output retention); this report is not that gap.
* A file-length or formatting sweep.

## Questions the lenses should stress

* Is one branch with separate commits the right unit, or do the leaf-status and card-flicker fixes need independent verification because they touch different owners?
* Where is the leaf-status bug really: the host roster hint coverage for the observed transitions, the summary memo, the gateway feed, or the open popover's render? What failing test proves it before the fix?
* Is the card's repaint a real frame-order race between the watch `emit` path and the `registerRefresh` path, a re-seeded client view, or a purely local remount? What is the smallest fix that guarantees a resolved request cannot repaint?
* Where should the fork boundary live so the trajectory can filter without inventing data, and what does the chat transcript do with the inherited prefix? Is a per-entry marker more honest than a boundary id?
* Is a runtime formatter justified for display, or can the same readable result come from presentation plus model guidance at no dependency cost? What does the DSH-style "line break after each tool call" actually require: formatting the source, or rendering the recorded calls as rows?
* What is each fix's acceptance evidence: test names, a frame-sequence capture, a screenshot, AD2-C5/AD2-C6 triggers, and `pnpm verify`?

## Sources

Absolute paths; read the target first and only what this lens needs.

* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/concepts_small_ui_fixes_problem.md` (this file)
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/docs/architecture.md`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/docs/roadmap.md`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/docs/designs/README.md`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/apps/web/app/client.tsx`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/apps/web/app/features/ai/ui/chat-subagent-switcher.tsx`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/apps/web/app/features/ai/ui/chat-subagent-switcher.test.tsx`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/apps/web/app/features/ai/ui/chat-subagents.tsx`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/apps/web/app/features/ai/ui/subagent-catalog.ts`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/apps/web/app/features/ai/ui/subagent-tree-level.tsx`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/apps/web/app/features/ai/ui/chat-header-title.tsx`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/packages/client-chat/src/ui/chat-composer-seat.tsx`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/packages/client-chat/src/ui/chat-approval-card.tsx`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/packages/client-chat/src/ui/chat-question-card.tsx`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/packages/client-chat/src/ui/chat-composer-stack.tsx`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/apps/web/app/features/ai/hooks/use-session-commands.ts`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/packages/host-gateway/src/gateway.ts`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/packages/host-gateway/src/feeds.ts`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/apps/backend/src/view/feed.ts`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/apps/backend/src/view/presentation.ts`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/apps/backend/src/view/cache.ts`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/packages/host-interaction/src/decisions.ts`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/packages/host-tools/src/approval-sequence.ts`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/packages/host-tools/src/ask-user-question.ts`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/apps/backend/src/job-notices.ts`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/packages/host-jobs/src/tracking.ts`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/packages/host-subagent/src/providers.ts`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/apps/backend/src/subagents.ts`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/packages/contracts/src/session/index.ts`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/packages/client-tools/src/chat-tool-call-body.tsx`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/packages/client-tools/src/chat-tool-call-body.module.css`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/packages/client-chat/src/ui/chat-tool-call-row.tsx`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/packages/client-trajectory/src/chat-trajectory-view.tsx`
* `/home/you/Projects/durable-agents/.agents/worktrees/dsh-91e97e7d-a579/packages/client-transcript/src/trajectory-record.ts`
* `/home/you/Projects/deepseek-harness/` (the reference harness checkout named in `docs/reference/dsh/`)
