# HA agent loop, turn lifecycle and context management

How Hermes Agent (HA) drives one user message to a final answer: the iteration loop, its two
budgets, the channels that cut a turn short, how a tool round is ordered, how the request is
assembled into tiers, where cache breakpoints go, the compaction ladder, and how instruction files
and references enter the prompt. Citations are repo-relative to HA at `109fd8161a` unless prefixed
`da:`; Pi's harness files are the pinned `@earendil-works/pi-durable@1.5.0` build.

## Headline

1. **AL-1's contract is wider than a failed-compaction degrade.** Every generation-owned
   (`blocking: true`) compaction now commits DA's deterministic summary *instead of* the model
   summary — Pi's only seam, `beforeCompact`, runs before the summarizer and has no failure hook
   (`compaction.js:60-84`, `types.d.ts:974-1000`). A degrade that keeps the LLM rung needs a Pi seam
   (AL-12).
2. **Pi's compaction policy is three fixed scalars, and DA cannot carry the per-model map its own
   validator accepts.** `reserveTokens` 16 384 with `keepRecentTokens` 20 000 leaves a 16K-window
   model a blocking threshold of zero and a 32K model no cut at all (`agent.js:9-14`,
   `generation.js:301-315`); `da:apps/backend/src/compaction-settings.ts:29-39` validates
   `modelOverrides` and `CompactionPolicySettings` has no such field
   (`da:packages/contracts/src/settings.ts:72-80`). AL-11.
3. **DA still runs unbounded tool rounds.** Pi's `maxTurns` ends the run `unanswered` with reason
   `turn_limit`, commits the round's results, and a continue resumes on them
   (`generation.js:895-903`, `live.d.ts:91-93`); DA renders that reason already
   (`da:packages/contracts/src/session/index.ts:461-474`). A settings row, not machinery. AL-2.

## 1. A turn, and the two budgets that bound it

`run_conversation` is a facade (`agent/conversation_loop.py:1808-1868`); the turn body is
`_run_conversation_turn` (`:1646-1806`). It builds the turn context, then runs one outer loop per
API call — `(api_call_count < max_iterations and iteration_budget.remaining > 0) or
_budget_grace_call` (`:1751-1753`) — with a fixed phase order per iteration: begin, prepare,
assemble request, preflight gate, announce, retry loop, restart application, response handling, tool
round or final text (`:1754-1796`). The two budgets are different in kind, and pass 1 saw only the
first:

| Bound | Contract | Evidence |
| --- | --- | --- |
| Iteration cap | one `IterationBudget` per agent; default 500; subagents get `delegation.max_iterations` (50), so a family can exceed the parent cap. `consume()` refuses past the cap under a lock; `refund()` covers an `execute_code`-only round and the two refunding restarts | `agent/iteration_budget.py:1-6,25-56`, `agent/turn_tool_round.py:205-208` |
| Exhaustion | `begin_iteration` stops the loop with `budget_exhausted` when `consume()` fails — no extra loop iteration | `agent/turn_iteration_prep.py:408-416` |
| Post-budget summary | the *finalizer*, outside the loop, spends one toolless request asking the model to summarise | `agent/turn_finalizer.py:127-167`, `agent/chat_completion_helpers.py:2262-2280` |
| Grace call | `_budget_grace_call` is armed only by a fallback takeover after a reasoning-only stall, and consumed by the next iteration | `agent/turn_truncation.py:639-643`, `agent/turn_iteration_prep.py:408-416` |
| Budget notices | two one-shot notices, both appended to the newest tool result while that row is unpersisted: the opt-in iteration checkpoint at `budget_warning_ratio`, and the wall-clock wrap-up at 80% of `run_budget_seconds`. Every *implicit* stale timeout is also capped at half the remaining budget (floor 60 s) | `agent/turn_iteration_prep.py:42-99`, `agent/conversation_loop.py:78-83,126-158`, `agent/chat_completion_helpers.py:678-688` |

**Our state:** DA has neither budget. `AgentLoopSettings` is `{ toolExecution }`
(`da:packages/contracts/src/settings.ts:57-59`), `maxTurns` appears nowhere under `da:packages/` or
`da:apps/`, and nothing declares a wall-clock turn budget, so Pi's default (no limit) applies. One pass-1
correction: HA grants no grace call on exhaustion — the loop ends and one toolless summary request runs in
the finalizer. DA renders `turn_limit` as "Run ended" with a resume action
(`da:packages/client-chat/src/run-failure.ts:22`, `da:packages/client-chat/src/ui/chat-run-failure.tsx:28`).

## 2. Retries and restarts sit inside one iteration

`_run_api_retry_loop` wraps one call with `retry_count < max_retries`: guard, build, call, check,
with `InterruptedError` and exceptions routed to their own handlers
(`agent/conversation_loop.py:1577-1605`). An exception becomes one of 30 `FailoverReason` members,
each naming its recovery — `context_overflow` and `payload_too_large` compress, `role_alternation`
merges rows, `image_too_large` shrinks, `model_not_found` falls over, `auth` refreshes then rotates
(`error_classifier.py:35-68`) — armed as a restart flag on `TurnRetryState`, so the outer loop
rebuilds the request for the new route (`agent/turn_iteration_prep.py:437-566`):

| Flag | Cause | Budget effect |
| --- | --- | --- |
| `restart_with_redirected_messages` | a correction cancelled the in-flight request | refund + `restart_count++` |
| `restart_with_compressed_messages` | compaction rebuilt the list | refund + `retry_count++` |
| `restart_with_rebuilt_messages` | stall or failure escalated to a fallback route | refund + `restart_count++`, clears the preflight block |
| `restart_with_length_continuation` | output cap hit | no refund; the cap is boosted per rung |

The two refunding restarts are bounded by `restart_count > max_retries`, then the turn ends
`redirect_restart_limit_exceeded` / `rebuilt_restart_limit_exceeded`, handing an unapplied redirect
back as `pending_steer` (`:466-490,525-546`); the counter resets when a response arrives
(`:560-566`).

**Our state:** Pi retries at the generation-task level — four attempts, 2/4/8 s, 60 s ceiling — and
DA adds no second loop, only the durable record of the retry
(`da:apps/backend/src/request-retries.ts:43-58,86-98`). Classification is three regex buckets
(retryable, provider limit, overflow), not a closed union. DA has no fallback chain: `setModel` is a
user gesture on the wire (`da:packages/contracts/src/wire/index.ts:341`), not a failure response.

## 3. Interrupt, steer and redirect are three channels

`interruptible_api_call` runs the HTTP call on a worker thread so the caller can observe an
interrupt without waiting for the round trip (`agent/chat_completion_helpers.py:1260-1274`); gateway
cron turns and delegated children run it inline, because a nested pool wedges on a third layer, and
the inline path registers an abort handle instead (`:798-821`). The three channels differ
deliberately:

- **Interrupt** (`/stop`, signal): abandon the request, keep the streamed prefix. The partial
  becomes an assistant row carrying `display_metadata.interrupted` and the turn's `final_response`;
  runaway repetition is replaced by a hidden placeholder so replayed looped bytes cannot re-seed the
  loop (`agent/turn_api_call.py:193-217`).
- **Steer**: text appended as a **new user row** immediately after the newest tool result — never
  smeared onto the tool row, which is persisted append-only, so mutating it would make replay
  diverge from the live request (`agent/turn_iteration_prep.py:174-183,284-292`). The drain runs at
  the top of the next iteration, so a steer sent during a call lands after the tool round.
- **Redirect**: a correction arriving while the request is in flight. The response is discarded, the
  correction stays queued, and the loop rebuilds (`agent/turn_api_call.py:130-163`); the only
  channel that costs a paid call.

**Our state:** interruption is Pi's `conversation.abort()`, which withdraws every queued input and
writes `aborted` only when a run was live (`da:packages/host-session/src/lifecycle.ts:339-360`); the
web composer parks what the abort withdrew (`da:packages/client-chat/src/composer-parked-store.ts`),
so Stop no longer loses typed work. Steering is Pi's inbox: `steer` selects at the boundary after
the tool round, `followUp` at the final one (`da:packages/contracts/src/session/index.ts:634-645`;
`inbox.js:29-46`). There is no redirect: a correction waits for the in-flight tool to finish, which
for a 90-second command is the whole point of the channel (AL-8).

## 4. A tool round is an ordered segment plan, not a pool

A batch of N calls is split into ordered segments of parallel-safe calls separated by sequential
barriers (`agent/tool_dispatch_helpers.py:212-258`): a never-parallel tool, unparseable arguments,
or a call with no path admission closes the current run and starts a sequential segment
(`:182-210`); path-scoped calls reserve `(canonical path, is_writer)`, reader↔reader overlap stays
parallel, and any overlap involving a writer closes the run so the conflicting call starts a new one
(`:246-256`); a run shorter than two calls demotes to sequential, and adjacent sequential runs merge
(`:227-240`).

Call order is preserved exactly and results land in call order regardless of completion order
(`agent/tool_executor.py:1929-1957`); before each sequential call the loop re-checks the interrupt
and synthesises a typed result for every call it skips (`:1871-1925`). The assistant tool-call row
is persisted **before** any side effect, and a failed canonical append ends the turn
(`agent/turn_tool_round.py:132-151`).

**Our state:** Pi creates one durable `ToolTask` per call and waits on the set with `policy:
"allSettled"`; each task appends its own result entry when it completes (`generation.js:807-840`,
`tool.js:636-666`). A round is one call in practice: DA's final `execution-mode-policy` wrap gives
every tool outside `READ_ONLY_TOOL_NAMES` `executionMode: "sequential"`
(`da:packages/host-tools/src/index.ts:298-317`), and Pi makes the whole round sequential when any
call declares it (`generation.js:811-812`). Only allowlisted readers overlap, and their results
append in completion order. Per-task checkpointing beats HA's thread pool — a crash mid-batch
resumes each call — and result ids bind each result to its call, so the order costs only log
readability (AL-9 is rejected below).

## 5. Prompt assembly: three tiers, one frozen artifact

`build_system_prompt_parts` returns three ordered strings, joined `stable → context → volatile`
(`agent/system_prompt.py:751-825`):

| Tier | Contents | Why there |
| --- | --- | --- |
| stable | identity (`SOUL.md` or the hardcoded default), tool guidance, skill-pointer variant, pinned skills, coding brief | never changes within a session |
| context | caller `system_message`, project context files, worktree git snapshot, post-workspace guidance | differs between sessions; shared files precede the worktree block so worktrees share a prefix |
| volatile | skills index, memory, user profile, external memory block, plugin sections, profile line, timestamp line, runtime environment block (last) | most likely to differ on a rebuild |

The result is cached on the agent and rebuilt only by `invalidate_system_prompt` after compression
(`:817-848`); `reconstruct_static_prefix` re-derives the stable tier for a restored prompt only when
the stored bytes start with it (`:850-877`). It is persisted and validated on restore:
`_stored_prompt_matches_runtime` compares the `Model`, `Provider`, `Session ID` (when the trailer is
on) and `Current working directory` lines against the live agent, and treats `Platform:` as
non-identity (`agent/conversation_loop.py:957-988`), so a desktop↔TUI switch keeps the bytes and
delivers the new surface's guidance as a one-shot note. The skills-index delta rides the same note
channel ("the prompt plus the newest note is the complete record",
`agent/skills_index_delta.py:1-18`, called from `agent/turn_context.py:1356`). Call-time layers —
prefill, `pre_llm_call` plugin context, MoA context, a context engine's selection — are applied to
the request copy after the prompt is fixed (`agent/turn_request_assembly.py:126-150`).

**Our state:** DA splits by *carrier*, not by tier. Each contribution renders as one untagged Pi
section (`tag: false`) in registry order (`da:packages/host-system-prompt/src/index.ts:586-616`),
recomputed on every request from a fixed section list. Mutable context never enters those sections:
instructions, the skill catalog (`da:packages/host-session/src/skill-catalog-context.ts:15-33`) and
the clock are durable user-role `da.context` rows admitted before the user entry, keyed by source +
form + content hash + the visible surface (`da:packages/host-session/src/admission.ts:44-56`). That
is structurally better than HA's volatile tier — a changed catalog cannot invalidate the system
prompt — and DA adds a repair HA has no equivalent for: `createRequiredContextGuardExtension`
re-injects a required `da.context` message a mid-run compaction removed
(`da:packages/host-system-prompt/src/index.ts:637-667`). What DA lacks is HA's *check*: nothing
compares this run's rendered section bytes with the previous run's (AL-7).

## 6. Cache breakpoints: four markers on legal boundaries only

`apply_anthropic_cache_control` spends a budget of four markers (`agent/prompt_caching.py:345-377`):
with a matching static prefix, one on the static part and one on the end of the system prompt, the
rest on the newest cacheable non-system messages; without one, one system marker plus the last
three. Rules that matter more than the count:

- a marker goes only where the provider honours it — empty content, and `role:tool` part markers on
  a LiteLLM-style envelope, are excluded (`:57-78,102-114`);
- the tool-cache plan path marks **completed transaction endpoints** only, never a call whose
  results have not landed (`:276-343`); the default path may mark an assistant turn with text, which
  the adapter understands (`agent/anthropic_message_convert.py:397-413`);
- a request no later call can read back (no tools, at most one user turn) gets none (`:35-47`);
- a message whose text is a registered scaffold is always sent as `[scaffold, tail]` parts, marked or
  not, so moving the rolling window cannot change the bytes of a row already cached (`:80-99`);
- TTL is one value per request, `5m` or `1h`, resolved by `auto` from who paces the session and clamped
  per destination (Qwen/Alibaba routes drop `1h`) (`:147-175`).

**Our state:** DA's own code contains no `cache_control`; `pi-ai` places it on system blocks, the
last tool, and the last user/system message, with `cacheRetention` as the knob and `"none"` for the
compaction summary call (`compaction.js:126`). Because DA keeps volatile context out of the system
prompt, HA's static/volatile split has nothing to fix here. DA already records `cacheRead` and
`cacheWrite` per turn (`da:packages/contracts/src/session/index.ts:172-184`), so an invalidated
prefix is observable — which is what makes AL-7 cheap. **Diverge**: do not import the three-tier
cache split.

## 7. The compaction ladder

HA runs one compressor with six independent rungs, each with its own trigger and guard:

| Rung | Trigger | Guard |
| --- | --- | --- |
| Pre-agent hygiene | 85% of the window, before the agent runs; needs `len(history) >= 4` (`gateway/run_turn_hygiene.py:102,773`) | best available figure: provider count, then the persisted anchor, then a rough estimate |
| Turn-start / pre-API preflight | `threshold_tokens`; **effective floor 0.75 for any window under 512K**, raise-only | defers one request when the only evidence is a rough estimate; skipped in cooldown |
| Post-tool | after each tool round, same `should_compress` | shares the per-turn attempt cap |
| Provider-proven overflow | the provider rejected the request for length | bypasses the cooldown for one bounded attempt |
| Prepared compaction (opt-in) | within 12% below the trigger (`agent/prepared_compaction.py:56`) | one pass per compaction, spliced only if its window still matches by `message_uid` |
| Micro-compaction (opt-in) | after every N completed turns (`agent/micro_compaction.py:217-220`) | one exchange per pass, never a user message, defrag at 2 000 tokens |

The pass is four phases: prune old tool results (`>200` chars outside the tail → `[Old tool output
cleared to save context space]`), align boundaries backwards past tool groups, summarize the middle
with a structured template, sanitize orphaned tool pairs
(`agent/context_compressor.py:837-847,3273-3290`). Lean mode keeps a tail of 2.5% of the window
clamped to 10K–25K, held to a fraction of the trigger (`agent/context_compressor_tail.py:26-38`).
Compaction is **in place** by default: same session id, the pre-compaction prefix shadowed by the
head marker.

Failure handling is a ladder of its own and never fails the run — the mechanism AL-1 imported:
timeouts and stalls escalate 60 → 300 → 900 s on one counter, a `finish_reason=length` summary on
its own, and JSON-decode/closed-stream/empty-content failures stay flat at 30 s
(`agent/context_compressor.py:800-822`); three paths run a real attempt anyway — manual `/compress`,
the same-turn fallback retry, provider-proven overflow (`agent/compression_facade.py:229-289`,
`agent/context_compressor.py:3874-3881`); access/quota, network, truncated-output and empty-content
summaries **abort and preserve the transcript**, while overload aborts once and after three
consecutive aborts degrades (`:756-818,5208-5248`); otherwise (`abort_on_summary_failure: false`,
the default) a failed summary commits a deterministic fallback through the normal placement pipeline
(`:5212-5226`).

**Our state:** DA has one rung plus a band. Pi compacts when the estimated context crosses
`contextWindow − reserveTokens` (16 384), starts a *background* compaction `backgroundTokens`
(32 768) below that, and requires a cut (`generation.js:301-315`, `agent.js:9-14`). DA exposes
`enabled`, `reserveTokens`, `keepRecentTokens` and `backgroundTokens` as four scalars
(`da:packages/contracts/src/settings.ts:72-80`, `da:apps/backend/src/host-settings.ts:224-236`). The
task is select → summarize → place with a durable checkpoint per phase, `maxTokens = 0.8 ×
reserveTokens`, and a `beforeCompact` hook that may decline or supply the summary
(`compaction.js:60-140`); the summary is an entry with `head = firstKept`, so the shadowed prefix
stays in the log and DA prices it (`da:packages/host-session-view/src/context-pressure.ts:180-260`).
Absent: tool-result pruning, tail stubs, image retirement on the send path, prepared compaction,
micro-compaction, window scaling of the scalars (AL-11).

## 8. Instruction files: one type, a merged chain, a byte budget

Discovery picks exactly one project-context *type*, first non-empty match wins: `.hermes.md` /
`HERMES.md` (walking to the git root) → `AGENTS.md` → `CLAUDE.md` → `.cursorrules` +
`.cursor/rules/*.mdc` (`agent/prompt_builder.py:1720-1748`). Within the `AGENTS.md` type the whole
directory chain from git root to cwd merges, one section per directory, `AGENTS.override.md` before
`AGENTS.md` before `agents.md`, identical content deduplicated, and the merged result capped again
as a whole (`:1599-1610,1676-1698`).

| Rule | Value |
| --- | --- |
| Per-file cap | `context_file_max_chars` if set, else 6% of the window at 4 chars/token, floor 20 000, ceiling 500 000 (`:1043-1054`) |
| Truncation shape | 70% head, 20% tail, marker naming kept/total and the omitted headings, plus a `read_file` pointer (`:1462-1508`) |
| Frame and point | `# Project Context` prose; injected into the **cached system prompt**, context tier |
| Security scan | project files replaced by `[BLOCKED: …]` on a hit; user-authored `SOUL.md` warned and loaded anyway (`:84-110`) |

Mid-session discovery is separate: `SubdirectoryHintTracker` reads paths out of tool arguments,
walks the directory plus up to 5 ancestors, loads the first matching file per directory **once per
session**, caps it at 32 000 chars (head+tail), and appends it to the tool result
(`agent/subdirectory_hints.py:21-29,300-312`). A loaded file that changes on disk is not re-read.

**Our state:** DA matches or exceeds HA on most of this, so the deltas are precise:

| Fact | HA | DA |
| --- | --- | --- |
| Candidate names | `AGENTS.md`, `AGENTS.override.md`, `agents.md`, `CLAUDE.md`, `.cursorrules` | `AGENTS.md`, `CLAUDE.md` + local overlays `AGENTS.local.md`, `CLAUDE.local.md` (`da:packages/host-agent-instructions/src/config.ts:10-16`) |
| Extra roots | none (home `SOUL.md` only) | configured user-global roots before the project chain (`da:packages/host-agent-instructions/src/discovery.ts:361-378`) |
| Chain | git root → cwd, per-directory override | nearest `.git` marker root → cwd (`discovery.ts:272-290,315-334`) |
| Budget | per file, model-scaled, head+tail | one **total** budget, 6% of the window (landed), drop broader files first, then a 70/20 head+tail of the most specific (`da:packages/host-agent-instructions/src/render.ts:300-380`) |
| Frame | `# Project Context` prose | `<system-reminder>` with an authority sentence, every `</system-reminder>` in the body escaped (`render.ts:14-40,176-190`) |
| Change mid-session | not detected | the touched-path reconcile probes every loaded candidate and emits "Updated instructions from:" / "Instructions removed:" rows, descending into touched subdirectories (`state.ts:335-460`) |

## 9. Context references: expansion, budget, and what enters the prompt

`@file:path:10-25`, `@folder:`, `@diff`, `@staged`, `@git:N`, `@url:` expand before the message
reaches the agent and are appended under `--- Attached Context ---`; the `@` token stays where the
user typed it. At most 16 references per message, a 25% soft limit (warning) and a 50% hard limit
(refused, original message returned unchanged); folder listings stop at 200 entries and `@git:N` is
clamped to 10 (`agent/context_references.py:125-130,236-247,276-279,601`). One oversized file no
longer poisons the batch — it becomes a stub block naming the path and the token count (`:395-410`).
Sensitive paths (`~/.ssh`, `~/.aws`, `$HERMES_HOME/.env`, …) and paths outside the workspace root
are refused.

**Our state:** DA's `@` is deliberately path-only — selecting a candidate never reads the file, "a
picked path stays ordinary prompt text" (`da:packages/host-file-references/src/index.ts:1-6`), and
the model reads it with a tool. `@session:` is the one inlining reference, and its projection is
more careful than HA's: a tag-safe JSON snapshot fitted to an exact byte cap by dropping older
non-checkpoint messages (never the newest), then shortening the longest retained text with an
omission count (`da:packages/host-session/src/session-references/projection.ts:145-210`).

## Candidates

Ranked by (severity × frequency) ÷ effort.

| # | Candidate | Verdict | Effort | Severity × freq | Risk |
| --- | --- | --- | --- | --- | --- |
| AL-12 | Restore the model summary on a blocking compaction | Decide | M | high × high | high |
| AL-11 | Scale the compaction policy with the model window | Improve | S | high × med | low |
| AL-2 | Set `maxTurns` and render `turn_limit` as a resumable end | Adopt | S | med × low | low |
| AL-5 | Stub old tool results inside the retained tail | Improve | M | med × high | low |
| AL-7 | Emit a delta note when the rendered prompt surface changes | Improve | S | med × med | low |
| AL-6 | Do not start a background compaction on a bare estimate | Improve | M | med × med | med |
| AL-8 | Redirect: cancel the in-flight request on a correction | Decide | M | med × med | med |
| AL-13 | A wall-clock turn budget with a wrap-up notice | Decide | S | low × med | low |

### AL-12 — Restore the model summary on a blocking compaction
**Difference:** since AL-1 no generation-owned compaction calls the summary model; a session that
compacts mid-task resumes from counts, the earliest 400 characters of user text, the last three user
messages at 200 characters, and a tool-call tally. **Evidence:** HA keeps the LLM rung first and degrades
only on failure (`agent/context_compressor.py:756-818,5208-5248`); Pi's sole hook is `beforeCompact`, after
range selection and before summarizing, with no failure callback (`compaction.js:60-84`,
`types.d.ts:974-1000`); DA returns the fallback whenever the live status says `blocking`
(`da:packages/host-session/src/compaction-fallback.ts:208-231`), and its end-to-end test asserts the
fallback on a healthy route (`da:apps/backend/src/host-compaction-fallback.test.ts:9-60`).
**Files:** `da:packages/host-session/src/compaction-fallback.ts`, the install site
(`da:packages/host-session/src/conversation-context.ts:154-156`), plus a Pi seam for the two-way trade.
**Effort M. Risk high** — without a failure hook the choices are "always deterministic" or "sometimes
fail the run". **Decide:** is a lossy-but-guaranteed resume better than a model summary that can end the
run? If yes, record it and stop calling it a defect; if no, ask Pi for an `afterSummaryFailure` decision.

### AL-11 — Scale the compaction policy with the model window
**Difference:** three fixed scalars calibrate one window size. A 16 384-token model has
`contextWindow − reserveTokens ≤ 0`, so every request compacts; a 32K model's 20 000-token
`keepRecentTokens` leaves no cut at its 16K trigger, so nothing compacts until the provider rejects the
request. **Evidence:** `agent.js:9-14`, `generation.js:301-315`; DA's schema has four scalars and no
`modelOverrides` (`da:packages/contracts/src/settings.ts:72-80`), though the validator accepts a per-model
map (`da:apps/backend/src/compaction-settings.ts:29-39`) and Pi honours it (`types.d.ts:508-517`); HA
floors the trigger by window and scales its context-file cap the same way
(`agent/context_compressor.py:2751-2756`), with a per-model override map resolved on every switch
(`context-compression-and-caching.md:371-410`). **Files:** `da:packages/contracts/src/settings.ts`,
`da:apps/backend/src/host-settings.ts`, `da:apps/backend/src/compaction-settings.ts`, and the harness
settings function. **Effort S. Risk low** — a pure function of the selected window with today's numbers
as the unknown-window fallback, exactly like `instructionsConfigForWindow`
(`da:packages/host-agent-instructions/src/config.ts:63-70`). **Improve.**

### AL-2 — Set `maxTurns` and render `turn_limit` as a resumable end
**Difference:** DA runs unbounded tool rounds; a looping model costs tokens until the reader presses
Stop. **Evidence:** no `maxTurns` in DA; `live.d.ts:91-93` (results committed, continue resumes);
`generation.js:895-903`; HA's cap and post-budget summary request (`agent/iteration_budget.py`,
`agent/turn_finalizer.py:127-167`). **Files:** `da:packages/contracts/src/settings.ts` (one field on
`AgentLoopSettings`), the harness settings function, and the `turn_limit` copy
(`da:packages/client-transcript/src/run-failure.ts:22`). **Effort S. Risk low.** **Adopt** at a high
value (HA's 500 is a backstop; 40 would be a product choice).

### AL-5 — Stub old tool results inside the retained tail
**Difference:** the 20 000-token verbatim tail is the most expensive text DA keeps; a file dump from
ten rounds ago still rides every request. **Evidence:** HA's phase-1 prune and lean-tail demotion
with recovery markers (`agent/context_compressor.py:837-847,3273-3290`,
`context-compression-and-caching.md:556-570`); DA has the artifact store and `read_tool_output`, so
a stub with a pointer is recoverable. **Files:** a `beforeRequest` hook in `da:apps/backend` (DA
already runs one for required context) or a pricing pass in `da:packages/host-session-view`.
**Effort M. Risk low** — reversible by pointer. **Improve.**

### AL-7 — Emit a delta note when the rendered prompt surface changes
**Difference:** a silent byte change in a section costs a full prefix re-read per turn and nothing
reports it. **Evidence:** HA's frozen prompt, stored-prompt check and skills-delta note
(`agent/conversation_loop.py:957-988`, `agent/skills_index_delta.py:1-18`); DA re-renders every section per
request with no comparison (`da:packages/host-system-prompt/src/index.ts:586-616`). No DA section
reads the clock today (the only `Date.now()` stamps a guard message, `:653`), so this is a tripwire,
not a live defect. **Files:** `da:packages/host-system-prompt` (hash the assembly per run, keep the
previous digest) plus a transcript row when it moved; `cacheRead` usage already exposes the cost
(`da:packages/contracts/src/session/index.ts:172-184`). **Effort S. Risk low.** **Improve**, with a
byte-identical-two-renders test first.

### AL-6 — Do not start a background compaction on a bare estimate
**Difference:** DA's background band fires on `estimateContext`, so a cheap estimate can buy a full
summary call the next provider response would have made unnecessary. **Evidence:** HA waits one
request for provider usage when only a rough estimate is over (`agent/context_compressor.py:2973-2989`,
gate at `agent/turn_preflight_gate.py:60-90`); Pi's band is estimate-only (`generation.js:301-315`); DA
publishes a provider anchor (`da:packages/host-session-view/src/context-pressure.ts:193-210`).
**Files:** a second `beforeCompact` extension that declines in the background band only. **Effort M.
Risk medium** — a declined background compaction is conversation-owned and cannot fail the run, so
the cost is one turn of delay, not a failed request. **Improve**, scoped to the background band.

### AL-8 — Redirect: cancel the in-flight request on a correction
**Difference:** a wrong-direction turn cannot be corrected until the current tool round ends. **Evidence:**
HA's channel and its restart bound (`agent/turn_api_call.py:130-163`, `agent/turn_iteration_prep.py:466-490`); DA's
steer is placed at the post-tools boundary (`da:packages/contracts/src/session/index.ts:634-645`).
**Files:** `da:packages/host-session` submit path plus a Pi abort of the generation. **Effort M. Risk
medium** — cancels a paid request. **Decide:** does a correction get to cost a request, or is the boundary
wait acceptable for one local user?

### AL-13 — A wall-clock turn budget with a wrap-up notice
**Difference:** nothing bounds a turn in time; a slow tool chain and a patient model can hold a
session for an hour with no notice. **Evidence:** HA's `run_budget_seconds`, its 80% one-shot notice
appended to the newest tool result, and its cap of implicit stale timeouts at half the remaining
budget (`agent/conversation_loop.py:78-83,126-158`, `agent/chat_completion_helpers.py:678-688`). **Files:**
`da:packages/contracts/src/settings.ts` (`AgentLoopSettings`), one tool-result injection. **Effort
S. Risk low.** **Decide:** the Stop button is the control a local single user reaches for, so this
pays off only if unattended runs outlive the reader's attention.

## Landed since pass 1

| Pass-1 id | Shipped in | The contract it now honours |
| --- | --- | --- |
| AL-1 — degrade a failed compaction | `b53d985` | A generation-owned compaction always commits a summary: a `beforeCompact` extension supplies a deterministic, 4 KiB-bounded checkpoint (marker line, entry/message counts, earliest user text, last three user texts, tool-call tally, pointer to the log) when the live status marks the task `blocking`; a manual or background compaction keeps the model summary and its focus instruction; a throwing hook degrades to the model route, not to a second failure (`da:packages/host-session/src/compaction-fallback.ts:1-25,157-231`). Wider than pass 1 proposed — every blocking compaction, not only a failed one (AL-12). |
| AL-3 — scale the instruction budget with the window | `b53d985` | Budget = 6% of the selected model's window at 4 bytes/token, clamped 20 000–500 000, 65 536 when the window is unknown, copied per compose through one `SessionModelCatalog`; a truncated file keeps a 70/20 head+tail around an exact byte marker, and an allowance too small for the marker keeps the pinned prefix (`da:packages/host-agent-instructions/src/config.ts:43-70`, `render.ts:191-250`, `da:packages/host-session/src/instructions-context.ts:194-207`). |
| (defect found on the way) token meter | `b53d985` | A second compaction's replace range starts at the previous head marker, not the committed log head, so entries the first compaction dropped are not named twice (`da:packages/host-session-view/src/token-meter/transcript.ts:202-212`). |

AL-4 and AL-10 remain withdrawn as in pass 1 (writer serialization and instruction re-read both
already ship); the ids are not reused.

## Rejected

| Item | Verdict | Why |
| --- | --- | --- |
| AL-9 — ordered tool results (segment planner) | Reject | Corrected from pass 1's *Decide*: results carry `toolCallId` and the request is a message list, not a positional payload, so completion order changes only log readability — not correctness, not the prefix. Building it needs a Pi fork, against the pin rule. |
| Instruction-file re-read on change | Reject (already shipped) | The submit-path compose probes every loaded candidate (`da:packages/host-agent-instructions/src/state.ts:409-460`); the touched-path reconcile only adds descendant directories. |
| Writer serialization by canonical path | Reject (already shipped) | The final `execution-mode-policy` wrap makes every non-read-only tool `sequential` (`da:packages/host-tools/src/index.ts:298-317`); a new mutating tool inherits it unnamed. |
| A second pre-agent compressor at 85% | Reject | HA needs it because a gateway multiplexes long-lived chats; DA's compaction is a durable task in one session. Two thresholds produced HA's own "premature compression on every turn" bug (`context-compression-and-caching.md:97-99`). |
| Micro-compaction | Diverge | It rewrites already-sent history every pass and ships off by default for that reason; the `micro_compact_every_n_turns` dial softens, not removes, the cost (`micro-compaction.md:213-251`, `agent/micro_compaction.py:1-6`). DA's background band amortizes the same stall with one compaction. |
| A 30-value failover enum and credential pools | Reject | HA's classifier exists to fan out over rotating keys and fallback providers. DA has one route at a time; the transferable part is four *actions* (compress, merge rows, shrink, strip), not the enum. |
| Codex app-server / native Responses compaction, `-900k` aliases, autoraise | Reject | Route-specific machinery for providers DA does not offer. |
| Context-pressure notices in the prompt | Reject | Removed upstream because they made models give up early (`agent/agent_init.py:460-464`, `context-compression-and-caching.md:870-872`). DA's pressure ring is the right surface. |
| One-shot cache-marker suppression | Reject | `pi-ai` writes at most one marker on a title or auxiliary call; the saving is one cold prefix write per session. |
| Static/context/volatile cache split in the system prompt | Diverge | DA admits volatile context as durable user rows, so the system prompt has no volatile tail to protect; importing the split would move data back into the prompt. |
| In-place vs rotating compaction | Diverge | Pi's head marker already keeps the session id and the shadowed prefix; nothing to import. |
| Inlining file contents for `@path` | Diverge | DA's path-only references leave reading to tools with their own bounds; HA injects unsanitised file text into the user message. |

## Open questions

1. **AL-12's trade.** Is a guaranteed, lossy resume better than a model summary that can end a run?
   That decides whether the fallback extension stays as wide as it is; a Pi failure hook narrows it
   to "which failures degrade".
2. **AL-11's numbers.** 6% of the window like the instruction budget, a fixed fraction of the
   blocking threshold, or per-model rows in the settings document? The formula needs one measured
   local model — 16K and 32K windows both fail today.

## Where HA's docs and code disagree

Measured at `109fd8161a`; each is a doc claim contradicted by the shipped code.

1. `agent-loop.md:73` says the loop injects "ephemeral prompt layers (budget warnings, context
   pressure)". The code injects two notices, both about budgets — the iteration checkpoint
   (`agent/turn_iteration_prep.py:42-45`) and the run-budget wrap-up
   (`agent/conversation_loop.py:78-83`) — plus steer rows and call-time prefill/MoA context. No
   context-pressure text exists (`grep -rn "context pressure" agent/` matches one docstring,
   `agent/context_compressor.py:2954`), which agrees with
   `context-compression-and-caching.md:870-872`; pass 1's finding holds and its cited note moved to
   `agent/agent_init.py:460-464`.
2. `agent-loop.md:204` and `context-compression-and-caching.md:101-106,531-538` state a 50% trigger
   and, for a 200K model, `threshold_tokens = 100 000` with a 20 000-token tail. The code raises any
   threshold below 75% for windows under 512K (`agent/context_compressor.py:2751-2756`), so a 200K
   model triggers at 150 000, and the lean tail is 2.5% of the window clamped to 10K–25K, not 20% of
   the trigger (`agent/context_compressor_tail.py:26-38`).
3. `agent-loop.md:121-124` says "no partial response is injected into conversation history". The
   streamed prefix is appended as an assistant row (`agent/turn_api_call.py:209-213`), replaced by a
   hidden placeholder only when it is a repetition loop (`:203-208`).
4. Three more `agent-loop.md` claims predate the code: `:126-135` says multiple tool calls run
   "concurrently via `ThreadPoolExecutor`" and results are "reinserted in the original tool call
   order" (execution is a segment plan, `agent/tool_dispatch_helpers.py:212-258`, and results are
   appended per segment); `:106-108` says the request always runs "in a background thread" (cron and
   delegated children run inline, `agent/chat_completion_helpers.py:798-821`); `:213` says
   compression "creates a child session" with a new lineage id (compaction is in place,
   `context-compression-and-caching.md:331-347`).
5. `prompt-assembly.md:38` says "skills are part of the **stable** tier" while `:33` and the code
   put the skills index first in the volatile tier (`agent/system_prompt.py:786-789`).
6. `prompt-assembly.md:219-243` and `context-files.md:24` present discovery as a flat one-of-four
   choice with `AGENTS.md` "cwd only" and `AGENTS.override.md` as a peer type. The code merges the
   root-to-cwd `AGENTS.md` chain with a per-directory override
   (`agent/prompt_builder.py:1599-1610,1676-1698`), as `context-files.md:33-35` then describes
   correctly — the same page contradicts itself.
7. `context-compression-and-caching.md:791-800` labels the layout "system_and_3" (one system marker,
   last three messages). With a static prefix the code spends two markers on the system prompt and
   two on the newest cacheable messages (`agent/prompt_caching.py:1-6,345-364`).

## Sources

| File | Lines that matter |
| --- | --- |
| `agent/conversation_loop.py` | 78-83,126-158 run-budget notice; 114-123 review budget; 957-988 stored-prompt check; 1577-1605 retry loop; 1646-1806 turn driver and loop condition |
| `agent/turn_iteration_prep.py` | 42-99 budget warning; 144-200 prepare order; 284-292 steer row; 352-398 begin; 408-416 grace; 437-566 restarts |
| `agent/turn_finalizer.py`, `agent/turn_truncation.py`, `agent/iteration_budget.py`, `agent/error_classifier.py` | finalizer 127-167; truncation 639-643; iteration_budget 1-6,25-56; error_classifier 35-68 |
| `agent/turn_api_call.py`, `agent/turn_tool_round.py` | api_call 130-163,177-217; tool_round 49-59,132-151,205-208 |
| `agent/chat_completion_helpers.py` | 678-688 run-budget timeout cap; 798-821 direct-call policy; 1260-1274 interruptible call; 2262-2280 summary request |
| `agent/tool_dispatch_helpers.py`, `agent/tool_executor.py` | dispatch 182-210,212-258 planner; executor 1871-1925 sequential, 1929-1957 segmented |
| `agent/system_prompt.py`, `agent/skills_index_delta.py`, `agent/prompt_caching.py`, `agent/turn_request_assembly.py`, `agent/anthropic_message_convert.py` | system_prompt 751-825,829-848,850-877; delta 1-18; caching 35-47,57-114,147-175,276-343,345-377; assembly 106-286; convert 397-413 |
| `agent/context_compressor.py`, `agent/context_compressor_tail.py`, `agent/compression_facade.py` | compressor 756-822,1145-1151,2751-2756,2973-3010,3273-3290,5208-5248; tail 26-38; facade 229-289 cooldown bypasses |
| `agent/turn_preflight_gate.py`, `agent/micro_compaction.py`, `agent/context_references.py`, `agent/agent_init.py`, `gateway/run_turn_hygiene.py` | gate 60-90; micro 1-6,205-300; references 125-130,236-247,276-279,395-410,601; init 460-466,603-607 |
| `agent/prompt_builder.py`, `agent/subdirectory_hints.py`, `agent/prepared_compaction.py` | builder 84-110,1043-1054,1462-1508,1599-1748; hints 21-29,300-312 |
| `website/docs/developer-guide/agent-loop.md` | 59-79 lifecycle; 106-135 interrupts and tools; 178-213 budgets and compression |
| `website/docs/developer-guide/prompt-assembly.md` | 29-62 tiers; 219-243 context files |
| `website/docs/developer-guide/context-compression-and-caching.md` | 66-106 layers; 172-227 cooldown; 331-347 in-place; 371-410 per-model; 531-550 computed values; 556-570 prune; 674-724 prepared; 784-800 caching; 870-872 warnings |
| `website/docs/developer-guide/micro-compaction.md`, `website/docs/user-guide/features/context-files.md` | micro 213-251 cache cost; context-files 15-35 discovery and chain |
| `da:packages/host-session/src/{compaction-fallback,conversation-context,instructions-context}.ts` | fallback 1-25,157-231; conversation-context 113-118,144-156,164-176; instructions-context 194-207 |
| `da:packages/host-agent-instructions/src/{config,render,state}.ts` | config 10-16,43-70; render 14-40,191-250,300-380; state 335-460 |
| `da:packages/host-session/src/{admission,skill-catalog-context,lifecycle}.ts` | admission 8-56; catalog 15-33; lifecycle 339-360 |
| `da:packages/host-system-prompt/src/index.ts` | 586-616 carrier; 637-667 required-context guard |
| `da:packages/host-session-view/src/{context-pressure.ts,token-meter/transcript.ts}` | context-pressure 138-260; transcript 177-212 |
| `da:packages/host-tools/src/index.ts` | 298-317 exclusive-by-default wrap |
| `da:packages/contracts/src/{settings,session/index}.ts` | settings 57-59,72-80,453-462; session 172-184,461-474,634-645 |
| `da:packages/client-chat/src/{run-failure.ts,composer-parked-store.ts}`, `da:apps/backend/src/{compaction-settings,host-settings,request-retries}.ts` | run-failure 22; parked queue; 29-39; 224-236; 43-58,86-98 |
| `da:node_modules/…/pi-durable/dist/harness/generation.js` | 52-63 failed compaction; 90-113 bands; 301-321 policy and cut; 807-840 tool round; 860-903 turn limit |
| `da:node_modules/…/pi-durable/dist/harness/{compaction,tool,agent}.js` | compaction 60-140 hook and phases; tool 636-666 result append; agent 9-14 defaults |
| `da:node_modules/…/pi-durable/dist/harness/{live,types}.d.ts` | live 78-93 reasons; types 500-517 policy, 974-1000 compaction hooks |

Bare `<name>.js` / `<name>.d.ts` citations name Pi's harness files inside that install.
`da:node_modules/…` abbreviates the pinned install,
`da:node_modules/.pnpm/@earendil-works+pi-durable@1.5.0_*/node_modules/@earendil-works/pi-durable/`,
read as shipped code, not a fork.
