# Session References

## Overview
`@session:<id>` mention resolution for the host session: the composer's bare scheme token in the newest claimed user text becomes one bounded, untrusted snapshot of each cited session, committed as sourced context at the same request preparation that injects it. The module is ported from upstream's `packages/context/session-reference`; the local `da.context` entry and the `GenerationTask.beforeRequest` hook replace upstream's `agent/pre-step` decision (`resolver.ts:SessionReferenceResolver`). Installed before the time-context extension, the served order is claimed user message, referenced-sessions snapshot, then clock reading (`resolver.ts` header).

## Interface
- `SessionReferenceResolver` (`resolver.ts`) implements `SessionReferencePort` (`prepare`) and adds `listCandidates(targetSessionId, query, signal?)`. Options are `SessionReferenceResolverOptions` (runtime, context, catalog, identity, `listSessions`, `onReport`, `spill`, `now`).
- `createSessionReferenceExtension(port)` (`resolver.ts`) registers the `GenerationTask.beforeRequest` hook; committed entries carry `SESSION_REFERENCE_SOURCE = "session-reference"` and `SESSION_REFERENCE_PRODUCER = "host"`.
- `SESSION_MENTION_PREFIX = "@session:"`, `parseSessionMentions`, `normalizeReferences` (`mention.ts`); `rankSessionReferenceCandidates` (`candidates.ts`).
- `projectSessionConversation`, `retainReferencedSession`, `truncateWithNotice` (`projection.ts`) project and fit one snapshot into the byte budget.
- `MAX_REFERENCES = 3`, `DEFAULT_CANDIDATE_LIMIT = 50`, `DEFAULT_MAX_REFERENCE_BYTES = 65_536`, `referenceBudget(contextWindow)` (`config.ts`).
- `renderReferencePrompt` / `REFERENCE_WARNING` (`prompt.ts`), `renderReferenceTranscript` / `ReferenceSpill` (`spill.ts`), `stringifyTagSafeJson` (`serialization.ts`).

## Invariants
- One message cites at most 3 distinct sources: mentions are deduplicated in first-mention order, the requesting session is dropped, and excess mentions are ignored rather than rejected (`mention.ts:normalizeReferences`).
- `prepare` never throws: every failure is reported through `onReport` and leaves the request exactly as it was (`resolver.ts:prepare`).
- A retry reuses the committed snapshot after the cited entry byte for byte, matched by `citeEntryId` plus the normalized reference ids, so a recovered request never commits twice (`resolver.ts:findCommittedSnapshot`).
- Retention drops older non-checkpoint messages first and never the newest, then shortens the longest text with an exact head+tail omission marker; a checkpoint is never dropped while anything else remains (`projection.ts:retainReferencedSession`).
- A snapshot whose fixed rendered JSON cannot fit the budget leaves no partial snapshot and no commit; a mention naming no known session stays ordinary text (`resolver.ts:prepare`).
- Projection keeps only direct user text, assistant text and compaction checkpoints; tool results, reasoning and injected context are excluded, which stops a referenced session's own snapshots from propagating recursively (`projection.ts:projectSessionConversation`).
- Serialized snapshot JSON escapes every `<` as `\u003c`, so source data cannot close the `<referenced-sessions>` tag (`serialization.ts:stringifyTagSafeJson`).
- The per-source budget is `max(65_536, floor(contextWindow * 4 * 0.2))`; a missing, zero or non-finite context window answers the 64 KiB floor (`config.ts:referenceBudget`).

## Side Effects
- Commits one `SOURCED_CONTEXT_KIND` entry through `runtime.commit` / `tx.appendEntry` carrying `source`, `producer`, `timestamp`, `citeEntryId`, `key`, `budget` and per-reference retention stats (`resolver.ts:prepare`).
- Opens conversations through `runtime.conversation`, caching handles per internal id, and reads each session's committed context through `conversation.context` (`resolver.ts:#open`, `resolver.ts:prepare`).
- Writes a truncated preview's full projected transcript through `spill.saveText` in the host artifact store; a missing port answers `storage-not-configured` and a rejected save `save-failed` (`resolver.ts:#spillFullSnapshot`).
- Reads the host session list and the target session's stored model to resolve the context window (`resolver.ts:#targetBudget`).
- The generation hook appends the snapshot to the attempt's messages after the claimed user message, and appends nothing when the attempt already carries it (`resolver.ts:createSessionReferenceExtension`).
- The package never imports `host-tools`; the composition root supplies the artifact store over the same store `read_tool_output` reads (`spill.ts`).

## Verification
- Run: `pnpm --filter @durable-agents/host-session test`
