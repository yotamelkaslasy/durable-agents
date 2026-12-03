# host-session/src

## Overview
The host-side session lifecycle implementation over the process's one pi-durable harness: session creation and listing, submit/settle, the durable session documents (title, run status, message/turn times, request timings/options/retries, fork seed, command rows), the run observer, and the runtime-context owner that admits instructions, skill catalog, memory snapshots and time readings. The package imports no Chord and no storage backend: the composition root passes every port in `definition.ts` (`SessionContext`, `SessionRuntime`, `SessionIdentity`, `SessionStorageAdmin`, `SessionPublisher`, `SessionViewReader`).

## Interface
- `HostSession` (`provider.ts`) implements `SessionLifecycle` (`definition.ts`); it is constructed from `HostSessionOptions` and adds `listSessionReferences(id, query, signal?)` and `sessionReferenceExtension()`.
- `HostConversationContext` (`conversation-context.ts`) owns sourced-context admission; `TimeContext` / `createTimeContextExtension` (`time-context.ts`) commits the request-preparation clock reading.
- `RunSupervisor` (`run-supervisor.ts`), `submitText` (`submit.ts`), `continueConversation` (`continue.ts`), `createCompactionFallbackExtension` (`compaction-fallback.ts`).
- Documents: `commands.ts` (the `da.command` family) / `command-rows.ts` (`readCommandRows`, `compactSession`), `instruction-policy.ts` (`da.instruction-policy` v1, absent inherits, invalid present fails typed, forks start non-omitting), `session-status.ts`, `message-times.ts`, `turn-times.ts`, `request-timings.ts`, `request-retries.ts`, `fork.ts`, `title.ts`, `provider-title.ts`, `skill-invocation.ts`.
- Listing and reads: `lifecycle.ts` (`listSessionSummaries`, `pageSessionSummaries`, `createSession`, `renameSession`, `abortSession`, `readSessionModel`, cursor helpers), `search.ts`, `lineage.ts`, `usage.ts`, `liveness.ts`.
- `agent.ts` (`newSessionAgent`, `toolNamesAllowedBy`) builds the one creation change, including the recorded thinking level; its default and the fork continuation are [the package README](../README.md#invariants).
- Context producers: `admission.ts` (`SOURCED_CONTEXT_KIND`, `SourcedContextWriter`), `instructions-context.ts`, `runtime-context.ts`, `skill-catalog-context.ts`, `memory-context.ts`, `agent-identity.ts`, `working-directory.ts`, `web-surface.ts`; `time-reading.ts` is the pure derivation copy.
- `storage-recovery.ts` owns the Session-scoped `da.storage-recovery` checkpoint, exact log-only `da.storage-recovery-draft` archive, read-only admission validation and committed done-write notice verification. `recovered-inputs.ts` builds a generation-local bounded metadata index and pages stopped drafts; it re-reads full archived payloads only for explicit resubmission.
- `errors.ts` holds the typed refusals (e.g. `UnknownSessionError`, `AttachmentLimitError`, `RecoveredInputError`, `StorageRecoveryCorruptError`, `RecoveryNoticeError`).
- Child: [./session-references/README.md](./session-references/README.md) — mention resolution and the bounded snapshot.
- The child identity states the messaging rule only conditionally: a read-only child (a
  definition-started reviewer) carries no `send_message` or `list_agents`, so the text must not
  claim those tools exist (`./agent-identity.ts:messagingLine`).

## Invariants
- Every model-visible sourced context is committed as the one `SOURCED_CONTEXT_KIND = "da.context"` entry kind; the typed `source`/`producer` live in the entry's `data`, never in a new kind (`admission.ts:SOURCED_CONTEXT_KIND`).
- Sourced-context writes go through Pi write submission, never a direct commit: idle appends and settles immediately, live queues and is placed at the next step boundary; the request id hashes source, form, text and visible surface so the same write in the same surface is idempotent (`admission.ts:SourcedContextWriter`).
- Required context is admitted only at request admission, in model order instructions baseline (unless durable instruction policy omits it), skill catalog, runtime snapshot, then the user entry; the time reading is the exception, committed at request preparation after the human entry it precedes (`conversation-context.ts:HostConversationContext`).
- A malformed wire id is refused before the harness sees it, and a missing conversation is the host's own typed error (`lifecycle.ts:conversationId`, `lifecycle.ts:requireConversation`).
- A hard delete claims every conversation first, waits for admitted submits, then tombstones and purges the whole lineage leaf-first (`provider.ts:delete`, `lineage.ts:lineageDeleteOrder`).
- `RunSupervisor` owns only runs this host did not admit; a run already live when the process opened, and its successor tasks, are never claimed, and writes are chained per conversation (`run-supervisor.ts:RunSupervisor`).
- The submit settle owns its status write once, shared by the caller's wait and the background waiter a cancelled caller leaves behind (`submit.ts` header).
- `hasLiveRun` answers from `pi.live`, not from the durable `da.session-status` a crash can leave stale (`liveness.ts:hasLiveRun`).
- Recovery notice admission uses a checkpoint-owned request id and timestamp instead of the ordinary surface hash and current time; verification reads the committed receipt and exact entry. A retained input's original image bytes and custom entry are re-read at resubmission rather than cached in page projections.

## Side Effects
- Commits durable entries and documents through the injected runtime: `da.storage-recovery`, `da.storage-recovery-draft`, `da.context`, `da.time-context`, `da.title`, `da.title-request`, `da.session-status`, `da.instruction-policy`, `da.message-times`, `da.turn-times`, `da.request-timings`, `da.request-options`, `da.request-retry`, `da.fork`, `da.command`, `da.skill-invocation` (`title.ts`, `session-status.ts`, `message-times.ts`, `turn-times.ts`, `request-timings.ts`, `request-retries.ts`, `fork.ts`, `commands.ts`, `skill-invocation.ts`, `time-context.ts`).
- Submits, aborts and continues runs on conversations opened through `runtime.conversation` (`submit.ts`, `lifecycle.ts`, `continue.ts`).
- Publishes presentation hooks after writes: title, commands, status, usage total at settle and repair, message times, turn times, feed refreshes, and the optional `flushJournal` durability barrier (`definition.ts:SessionPublisher`).
- Exposes the Pi extensions the composition root installs: the session-reference request-preparation hook, the time-context generation hook and the deterministic compaction fallback (`provider.ts:sessionReferenceExtension`, `time-context.ts:createTimeContextExtension`, `compaction-fallback.ts:createCompactionFallbackExtension`).
- Writes no settings, environment or filesystem state of its own; auxiliary model calls arrive through the injected `TitleGenerator` port (`provider-title.ts`).

## Verification
- Run: `pnpm --filter @durable-agents/host-session test`
