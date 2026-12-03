# DSH model, context and compaction

How deepseek-harness (DSH) assembles a request, measures it, streams it and compacts it, and what of that
this repository does not do. Citations are repo-relative to the DSH checkout unless they name `da:`. Read
[README](./README.md) first for the surveyed revision.

The short version: this is the most saturated area of the survey. Our prompt registry, token meter and
compaction surface were ported from these same pages, and the remaining deltas are three behaviours around a
model's edges — an overflow, a model switch, and a failed `/compact`.

## 1. The request prefix and what stays stable

A model call is a fully assembled `GenerateOptions`, but the loop builds it from logged state: the rendered
prompt is **derived history, not a request field**. The prompt is the `system/message` at surface node 0 plus
any later system node an `in-history` route appended (`docs/subsystems/llm-streaming.md:799,803`); tools travel
in the `request/header` envelope in authoritative order.

Stable across turns: the node-0 prompt text, the header's tool envelope, and the append-only message prefix.
An unchanged rendering leaves the system nodes untouched, including at a new request series on a capable route
(`packages/core/system-prompt/README.md:156`). Compaction replaces only an interior span, so the prefix before
the replaced range stays reusable. When the prompt does change, a route declaring
`systemPromptUpdate: 'in-history'` appends the new prompt after the cached history instead of rewriting node 0;
otherwise a head rewrite loses reuse from the first changed token
(`docs/subsystems/llm-streaming.md:569,803`).

Volatile values stay out of the prompt entirely. `PromptContext` is a separate durable user-role snapshot,
logged after retained history only when it changed or a compaction removed it
(`docs/subsystems/system-prompt.md:76-96`). Process-specific facts (checkout path, Web GUI URL) are contexts,
so a restart, a port change or another installation never rewrites a logged prompt
(`packages/context/harness-dev-context/src/index.ts:134-157`). The model id, by contrast, stays in the persona
prefix — DSH makes no exception for it (`packages/core/system-prompt/README.md:142`), so our `{{model}}`
variable is convergence, not a gap.

The summarizer is built around that prefix: it replays the conversation's own system head, the header's tools
and the shadowed-region messages byte-for-byte, then appends one instruction as the final user message, so only
the instruction and the summary output are uncached
(`packages/compaction/compaction-basic/src/summarizer.ts:73-77,145-161`).

## 2. Streaming and assembly

`StreamChunk` is a closed union — block-start, text/reasoning/tool-call deltas, block-end carrying the
assembled block, usage, finish — with one invariant: usage before finish, nothing after. Two sanctioned failure
paths (throw from `stream()`, or finish with `error`/`aborted`) normalize to one `LlmFailure`
(`docs/subsystems/llm-streaming.md:167-240,294-308`).

`BlockAssembler` is the single fold. `max-tokens` drops every tool call **and** prunes the replay envelope at
the same positions, so content and metadata cannot disagree. Cancellation uses `interruptedBlocks()`: closed
and open text/reasoning blocks with non-whitespace content only; tool calls are omitted because interruption
precedes dispatch and keeping one would need a fabricated result
(`packages/llm/llm/src/assembler.ts:130-200`). A failed attempt with no surface message is still committed as
`assistant/attempt`, and the assistant stream is stored as compact records with exact timestamps and a strict
expander (`docs/subsystems/llm-streaming.md:220-228`). Retry lives at durable step boundaries, logged before
the wait, with policy owned by the provider route (`packages/llm/llm-retry/README.md`).

**Our state:** Pi owns streaming, assembly and throttled partial commits (`da:packages/host-session`). A
second raw-chunk log or assembler here would duplicate the journal; DSH's `assistant/attempt` and compact
stream records are not adoptable shapes for us.

## 3. Token metering

One service (`ctx.tokenMeter`), one fixed four-characters-per-token heuristic, deterministic replay of the
durable log, isolated per-session folds, no model calls (`packages/llm/token-meter/README.md`). Measurement is
anchored on the latest successful provider call only when the canonical request envelope matches the measured
one **and** the reported total is at least that call's full route-priced anchor; otherwise the whole envelope
and surface are estimated (`docs/subsystems/token-meter.md:29`,
`packages/llm/token-meter/src/index.ts:151-200`). The anchor surface is every node immediately before the
successful assistant message, inputs admitted after `step/start` included.

Images are priced per occurrence by the routed adapter — visual tokens plus the model-visible text actually
sent; an offloaded occurrence is priced as its placeholder text (`docs/subsystems/llm-streaming.md:255-290`).
Files are priced as the exact handle text the route would send. Every node keeps both a route price and a
route-independent `heuristicTokens`, because replacement shadow prices must use the heuristic.

A compaction reports no usage of its own, so the meter survives it structurally: a replacement node is priced,
an adjacent shadow price subtracts the shadowed nodes, and `projectedTokens` moves without a new provider
sample. The same `measure()` is the only pricer for compaction policy — threshold, retention and range
selection all read it (`packages/compaction/compaction-basic/README.md`).

**Our state:** `da:packages/host-session-view/src/token-meter/` is a fold over the committed log with the same
anchor rule (`measure.ts`), route pricing (`route-pricing.ts`) and the four-character heuristic
(`estimate.ts`); `context-pressure.ts:130-136` records two measured deviations from upstream's formula (no clamp
to zero when a head marker post-dates the sample; publish the next-request estimate) that are better here.
`measure.ts:108` already folds an `image/offload` branch with no producer, ready if Pi ever exposes
committed-message replacement.

## 4. Compaction

The trigger vocabulary is `'pressure' | 'context-overflow'`; the engine exposes `compactIfNeeded`, `compactNow`
(idle, `turn: null`) and `compactRegion` over an explicit balanced span
(`docs/subsystems/compaction.md:81-84`).

**The log bracket is the transaction, not a wrapper.** `compaction/start` is appended synchronously before
summarization, then `compaction/summary`, then the replacement `user/message` with
`surfaceOp: { op: 'replace', startSeq, endSeq }`, then exactly one `compaction/end`. A failed close deliberately
leaves the unmatched start as the durable lock
(`packages/compaction/compaction-basic/src/region.ts:210,237-245,491-509`). An unmatched start before a newer
`session/end-seed` is stale evidence, not a live lock.

Range selection starts at the first node that is not a `system/message` (the node-0 prompt is never shadowed),
keeps a priced recent tail, and never splits an assistant tool call from its result
(`region.ts:99-131`, `packages/compaction/compaction/src/tool-pairing.ts`). The summary event is the
reconstructable record: safe summary, optional raw output and `llmStreamCall`, shadowed position span,
shadowed seqs in surface order, `shadowedTokenCount`, and the summary call's provider/model/maxTokens/usage
(`packages/compaction/compaction/src/types.ts:34-53`). The replacement carries
`compactCheckpointSource(compactionId, sourceCommandId?)`, so any consumer recognizes a checkpoint without
knowing the backend (`packages/compaction/compaction/src/checkpoint.ts:33-42`).

A summary that does not shrink its source is rejected (`region.ts:418-420`); max-token truncation and image
output are failures (`summarizer.ts:197-220`). Two edge behaviours are worth naming because we lack them:

- **Overflow recovery.** On `agent/request-error` with `CONTEXT_WINDOW_EXCEEDED`, one maximal balanced head
  reduction, a retry only after `surface.replaceGeneration` advances, capped by `maxOverflowRetries`, with
  cancellation still authoritative (`packages/compaction/compaction-basic/src/index.ts:213-257`).
- **Model-switch compaction.** A switch compacts against the *destination* window before the new header is
  logged; failure is `MODEL_SWITCH_COMPACTION_FAILED` and preserves the previous header
  (`index.ts:183-203`).

## 5. Candidates

1. **Recover a context-window overflow once: compact, then continue the same turn.** On a run that ends with a
   provider-confirmed overflow, run a blocking compaction and re-drive the turn without a new user entry, at
   most once per surface generation, and record the recovery. *Evidence:*
   `packages/compaction/compaction-basic/src/index.ts:213-257` classifies `CONTEXT_WINDOW_EXCEEDED`, retries only
   after `replaceGeneration` advances, caps, and yields to cancellation; pi-ai keeps only the classifier
   (`isContextOverflow`, `da:docs/reference/pi/pi-ai.md:144,238`); the harness recovers: pi-durable 1.5.0+
   commits one `createCompaction(..., { reason: "overflow" })` and re-enters prepare
   (`pi-durable@1.6.0 dist/harness/generation.js:651-668`; `@1.5.2 :606-623`), and this host makes that
   compaction deterministic (`da:packages/host-session/src/compaction-fallback.ts:9-27,208-231`).
   *Lands:* nothing; `da:packages/host-session/src/run-supervisor.ts:270-271` is the boundary-continue settle, not
   this path. *Difference:* an overflow stops costing the reader a re-prompt. M / risk: retry loops and duplicate
   effects — gate on a committed replacement, one recovery per failure, never after a tool result landed.
2. **Compact before switching into a smaller window, or refuse the switch.** `setModel` checks the current
   surface against the destination window, compacts one balanced head span first, and fails with a typed error
   that leaves the old model selected when it cannot fit. *Evidence:* `index.ts:183-203`.
   *Lands:* `da:packages/host-session/src/lifecycle.ts:214-227` — `setSessionModel` today only checks catalog
   membership. *Difference:* a model switch cannot land the session in a window it overflows. M / risk: a slow
   switch that can fail; keep the check cheap for same-or-larger windows.
3. **Typed `/compact` outcomes and the counts sentence.** Map an attempt to stable sentences (`busy`,
   `changed`, `summary`, `commit`, `persistence`). The counts sentence already renders on a committed marker —
   `Compacted N history items (~M tokens)` (`da:packages/client-chat/src/ui/chat-compaction-item.tsx:18-20,44-49`)
   — while the `/compact` row still stores and prints a raw outcome string, so `orphaned`/`aborted` reach the
   reader as internal words (`da:packages/host-session/src/command-rows.ts:96-108,207-241`). *Evidence:*
   `packages/compaction/command-compact/README.md` outcome table and result field `shadowedTokenCount`
   (`docs/subsystems/compaction.md:69-71`). *Lands:* the typed vocabulary in `command-rows.ts`;
   `da:CompactionView` already carries `shadowedCount`/`shadowedTokens`
   (`da:packages/contracts/src/session/index.ts:67-82`). *Difference:* the reader learns what happened and how
   much was saved. S / low.
4. **Validate the compaction policy against the selected route's capacity.** Reject, or warn once at selection,
   a policy whose `keepRecentTokens` leaves no room below `contextWindow - reserveTokens`. The failure it names
   is already prevented for a catalog-known window: the host scales the policy to that window, clamping the
   reserve to at most 25% of it and keeping a positive trigger with a tail below it
   (`da:apps/backend/src/compaction-settings.ts:39-68`, landed `d2073344`), with one override per scaled
   `provider/modelId` (`:77-92`). What remains is the named selection-time refusal: `setSessionModel` checks only
   catalog membership (`da:packages/host-session/src/lifecycle.ts:382-395`). *Evidence:*
   `packages/compaction/compaction-basic/README.md` ("Misconfiguration fails fast … a retention ratio at least as
   large as the threshold"; "the default headroom does not fit small windows"). *Lands:*
   `da:packages/contracts/src/settings.ts:737-744`, plus that route-aware check naming the setting and the model.
   *Difference:* a misconfiguration is named instead of degrading. S / risk: catalog capacity can be wrong — make
   it a selection-time typed refusal carrying the numbers, not a host-open failure.
5. **Record the shadowed identities, not only the counts.** DSH's summary event carries the shadowed position
   span and the shadowed seqs in surface order (`packages/compaction/compaction/src/types.ts:34-53`); our
   `CompactionView` carries `shadowedCount`/`shadowedTokens` only
   (`da:packages/contracts/src/session/index.ts:67-82`), so the trajectory can say *how much* was compacted but
   never *which* rows. Chat is not blind to the range: the marker is drawn inline at the checkpoint's position
   with its counts (`da:packages/client-chat/src/ui/chat-compaction-item.tsx:44-46`,
   `da:packages/client-chat/src/ui/chat-message-list.tsx:654-655`), so position plus count delimit the shadowed
   span there. *Lands:* the view field in `da:packages/contracts`, its projection in
   `da:packages/host-session-view`, and the trajectory's compaction row. *Difference:* the reader can see the
   boundary of what the model no longer has. S / low — the commit already holds the entries, so this is a
   projection field, not a new record.

## 6. Rejected

- Cordis capability seams, `agent/*` waterfalls, the `llm/stream` waterfall, the configurable-provider
  directory: plugin-market infrastructure for a single-user host.
- `assistant/attempt` and compact assistant-stream records: Pi already commits throttled partials; a second
  stream representation duplicates the journal.
- `systemPromptUpdate: 'in-history'` and prompt-as-surface-node: needs Pi's adapters to read a trailing system
  message; unreachable without forking.
- Image offload and tool-result-pruner producers: need committed-message replacement, which Pi does not expose.
  The meter's fold is ready and unused.
- Per-provider exact tokenizer, adapter registry, DeepSeek wire extensions (`dsh_session_log`,
  `dsh_plugin_packages`, purpose headers): provider-owned by Pi or out of scope.
- A retry executor: already roadmap T1 (see `da:docs/roadmap.md`).

## 7. Two facts to carry into existing rows

- **T1 (retry policy):** DSH's shipped answer is a provider-owned `ResolvedRetryPolicy` (normal/always, bounded
  backoff with jitter) executed at durable step boundaries, with `llm/retry` and `llm/retry-started` logged
  before the wait (`packages/llm/llm-retry/README.md`, `packages/llm/llm/src/retry-policy.ts:26-53`). Use it as
  evidence for the T1 decision instead of re-deriving one.
- **COMPACT-1 (request inspector):** its trigger is observable today. The manual compaction instruction is
  passed at `da:packages/host-session/src/command-rows.ts:91` and never committed, and
  `CompactionRequestView` has no instruction or envelope field, while DSH logs the summary call's
  provider/model/usage on the summary event (`packages/compaction/compaction/src/types.ts:34-53`). Fold this
  into COMPACT-1 rather than opening a new row.

One open question decides whether a Pi-side change is needed: does `conversation.compact(instructions)` append
to or replace Pi's own summarization directive, and does the committed `pi.compaction` entry carry the
summarizer's model or usage? That decides whether COMPACT-1's producer is S or L.
