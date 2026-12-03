# Hermes Agent: observability, evaluation and operational safety

How HA observes a run (one closed hook vocabulary, payload bounds, correlation), what it records for
later (two telemetry planes, trajectories, evals, usage), how the observer itself fails, and what a
reviewer can reconstruct afterwards. Citations are repo-relative to the HA checkout at `109fd8161a`;
DA paths carry `da:`.

Out of scope: the operator *log file* contract ([cli-and-operations.md](./cli-and-operations.md))
and store schema, repair and rewind ([persistence-and-session.md](./persistence-and-session.md),
PS-3/PS-4).

**Our state:** DA has one telemetry plane — a `telemetry.sqlite` recorder with a read-only operator
CLI and no exporter — plus a committed session log that is the audit source by rule. It has no
observer vocabulary, no hook dispatcher, no record of its own liveness, and no guarantee that an
accounting write survived a crash. Everything below is measured against
`da:apps/backend/src/telemetry.ts`, `da:apps/backend/src/telemetry/`,
`da:packages/contracts/src/session/index.ts` and `da:docs/architecture.md`.

## Headline

1. **OBS-2 — a wedged open leaves nothing on disk, and HA now bounds its own forensics.** HA arms a
   stdlib-only watchdog before importing the gateway, dumps every thread, and hard-exits through an
   escort thread if the dump itself wedges (`hermes_startup_watchdog.py:1-30`, armed before the
   gateway import at `hermes_cli/main.py:54-74`). DA has no deadline on its open path and stderr is
   `inherit`ed, so a hang writes nothing and a crash stack reaches the terminal only.
2. **OBS-9 — the dropped-span counters exist; DA never reads them (path unverified).** Pass 1 deferred this
   on a guess that Chord might not expose them. `grep -rn droppedSpans chord/dist` returns nothing —
   the package resolves only as `@earendil-works/chord` — so `chord/dist` matches nothing and the
   interface line has no resolvable address here; the claim stays unverified until one is cited.
3. **OBS-8 — the effect fact is a three-value field with a name-allowlist classifier, not
   `applied`/`not-applied` (unverified).** HA answers one question: *could this call have run without
   leaving an outcome?* `none` proves it did not, `NULL` means "it returned", `unknown` means "it may
   have" — but `grep -rn effect_disposition apps packages` finds nothing in DA, and the same grep over
   the HA tree finds write sites and a `TEXT` column, never a declared three-value interface.

Three findings in this scope are other pages' and are not re-ranked here: PS-3, PS-4 and GW-1.

## 1. One closed vocabulary, two dispatchers

The observer set is **48 named hooks** in one literal set (`hermes_cli/plugins.py:111-211`), and the
comment above each name *is* that hook's payload contract — fire site, fields, privacy note.

Two dispatchers share it. `lifecycle.invoke_hook` notifies **first-party observers first**, then
plugin hooks (`hermes_cli/lifecycle.py:30-37`), and `has_hook` is true for either (`:49-65`) — so
HA's Relay subscriber runs with no plugin installed, while `has_hook` still suppresses payload
construction when nothing listens. A failing tap is caught and warned, never propagated (`:11-21`).

Every payload gets `telemetry_schema_version = "hermes.observer.v1"` by `setdefault`
(`hermes_cli/middleware.py:16,40`; `hermes_cli/plugins_dispatch.py:289-293`), except
`gateway_platform_event`, which keeps event-local envelopes rather than one bus-wide contract
(`:289-292`).

Observers are separated from **middleware**, the change-capable surface: "Observer hooks report what
happened. Middleware can change what happens by rewriting a request or wrapping the actual execution
callback" (`hermes_cli/middleware.py:1-5`). Four kinds — `tool_request`, `tool_execution`,
`llm_request`, `llm_execution` — carry a second key, `hermes.middleware.v1` (`:19-26,44-47`). The
execution continuation is single-use: a second `next_call()` raises "downstream execution is
single-use" (`:181-197`); a middleware that raises **after** its `next_call` resolved returns the
downstream result, one that raises **before** is skipped to the next callback (`:204-214`). Failure
is fail-open *by position*, not by a policy flag. Request middleware ignores a non-dict return or
one missing the payload key (`:70-85`).

**Our state:** absent, and correctly so — DA has no plugin host and no third-party consumer for a
versioned event contract. DA's equivalent is typed at the process boundary (`da.context` records and
`TranscriptEntry`, `da:packages/contracts/src/session/index.ts:378-430`, validated by the wire
schema at `:1126-1160`). What transfers is the rule: one versioned payload constant applied where
the payload is built, a single-use continuation, and an explicit refusal on double invocation.

## 2. Payload bounds: three tiers, and only one is bounded

**API payloads.** The sanitized `request` / `response` / `error` fields are "the canonical observer
inputs" (`observer-hooks.md:168-169`). The ladder in `agent/api_request_hooks.py`: JSON-ability to
depth 8, strings to 8 000 chars, sequences to 200, sensitive keys (`api_key`, `authorization`,
`proxy_authorization`, `cookie`, `set_cookie`, anything ending `_api_key`) replaced with
`<redacted>` (`:15,66-115`); then a whole-payload cap from `HERMES_PLUGIN_PAYLOAD_MAX_CHARS`
(default 50 000, floor 1 000); on overflow a second pass at 1 000/50; then a
`{"_truncated": true, "preview": ...}` object (`:51-57,117-132`), and construction is gated on
`has_hook` (`agent/turn_api_request.py:68-70`).

**Tool payloads.** `post_tool_call` receives the raw `result` with the raw `args`, no size cap and
no sanitisation (`model_tools.py:697-721`). The docs' "Payload Safety" section names only the three
API payloads, so this is a documented boundary rather than a contradiction — but a consumer built on
tool hooks gets an unbounded, unscrubbed payload where one built on API hooks gets a bounded
scrubbed one.

**Metadata-only payloads.** `subagent_stop`'s `tool_call_history` carries the tool name, argument
*names*, bounded side-effect targets, in/out byte counts and outcome, with URL query strings
stripped and "raw arguments, prompts, commands, contents, headers, and results... intentionally
excluded" (`observer-hooks.md:244-248`; `tools/delegate_tool_results.py:139-161`), and the child
summary is force-redacted because "plugins leave the process" (`:385`).

**Our state:** DA's span attributes are scalar-or-array by construction — `pi-telemetry` admits
`string | number | boolean` and readonly arrays only (`da:docs/reference/pi/pi-telemetry.md:51`) —
so an attribute bag cannot carry a message. The rule is written down, not enforced: "keep prompts,
completions, tool arguments, file contents and credentials out unless the data policy allows them"
(`:218`). DA has no redaction pass at any span boundary; safety comes from not recording. The
export-side redaction helper is GW-1.

## 3. Correlation: explicit ids, no ambient span

Payloads carry `session_id`, `task_id`, `turn_id`, `api_request_id` (opaque, "do not parse its
string format"), `api_call_count`, `tool_call_id`, and for delegation the parent/child session and
subagent ids plus `parent_turn_id` (`observer-hooks.md:75-88`). Tool hooks thread the same tuple
through one dataclass, plus `conversation_id` — a compression-stable root the observer doc does not
list (`model_tools.py:665-676`). The ids are derived, not random: `api_request_id` is
`f"{turn_id}:api:{api_call_count}"` (`agent/conversation_loop.py:1769`), so "opaque" is a consumer
contract, not a claim about entropy.

There is no ambient current-span variable; parentage is an explicit argument at every seam.
`subagent_start` fires after `subagent.spawn_requested` — "the child may queue for seconds when the
pool is saturated" (`tools/delegate_tool.py:363-375`); `subagent_stop` fires once per child from the
results path, on the parent thread (`tools/delegate_tool_results.py:361-392`).

**Our state:** structurally similar and stronger across restart. DA has no ambient span either ("no
`AsyncLocalStorage` and no global current span; every layer must pass the context"), and with
recording on pi-durable stores the adapter's opaque `TelemetryCarrier` on the submission and task
record, so a resumed task reconnects to its original trace
(`da:docs/reference/pi/pi-telemetry.md:222-223`). HA's ids live in payloads and die with the
process. What DA lacks is a *named host-level span* above the SDK seams — the vocabulary is
`pi.durable.*` and `pi.ai.*`, and "the backend adds nothing above them" (`:218`), so a permission
refusal, a spill or a sandbox escalation appears nowhere in a trace (OBS-6).

## 4. What a failing observer does

Exceptions are caught per callback and reported **once per distinct (hook, module, qualname)**, with
identical repeats at DEBUG, because a mis-declared signature "fails identically on every tool call —
~1700 WARNING lines an hour" (`hermes_cli/plugins_dispatch.py:326-341`).

Timeouts are not global. `plugins.hook_callback_timeout` defaults to 30 s, clamps at 600 s, and a
negative value falls back to the default (`hermes_cli/plugins.py:236-261`); `<= 0` disables the
threaded path (`hermes_cli/plugins_dispatch.py:204-208`). Only **18 allowlisted hooks** run under
that timeout, plus `pre_tool_call` (`:42-52,60`); the other 29 run synchronously to completion,
deliberately — a finalize flush or a policy gate that loses state on abandonment is worse than a
slow one. A hung synchronous callback can still wedge the loop.

Exactly one hook is fail-closed: `pre_tool_call`. A timeout yields a block directive
(`:67,311-313`); a *raising* guard yields a block naming the callback and its error, truncated to
200 chars "so the operator can tell a crashing guard from a slow one" (`:89-95,322-323`). After a
timeout the callback is suppressed for 60 s and at most three abandoned workers are tolerated before
it is skipped outright (`:63-66`); `subagent_stop` never runs on a timeout worker (`:62`).

**Our state:** no analogue, and no need — DA has no user-supplied callback that can hang. The
transferable rules: (a) a policy decision that times out must fail closed; (b) an observability path
that times out must fail open; (c) the two must be different code paths; (d) abandoned callbacks
need a cap, because a suppressed callback that keeps spawning threads is worse than a skipped one;
(e) bounding is an allowlist, because a hook that loses state on abandonment is worse than a slow
one. DA's permission gate does (a); nothing in DA does (b)–(e).

## 5. Two telemetry planes, and a third that is the execution path

**The operator plane** (`hermes monitoring`) exports OTLP over HTTP: gateway gauges,
health/lifecycle events, content-free diagnostics and cron spans
(`website/docs/developer-guide/gateway-monitoring.md:20-32`). It "never exports prompts, messages,
tool arguments or results, job names, destinations, schedules, raw errors, session history, usage
analytics, audit logs, or detailed execution traces" (`:12-18`). Three allowlists enforce it —
registered metric names, a per-kind `keep_by_kind` attribute allowlist, and closed enums that coerce
anything unknown to `unknown` — with a stated consequence: a signal emitted but not declared "looks
like a code bug but is a vocabulary-registration bug — nothing errors, the signal just never
arrives" (`:205-211,234-236,260-279`).

**The product plane** is NeMo Relay shared metrics: SQLite counters → immutable JSON delta package
(`website/docs/developer-guide/relay-shared-metrics.md:284-290`), carrying no prompts, responses,
endpoints, error text, session ids, task ids or request ids (`:299-300`). Collection and
transmission are separate keys, both off by default: `enabled` collects, `send` transmits, `send`
requires `enabled`, and "a transmission flag must not silently switch on collection" (`:789-819`).
The package directory is "local history, not a send-queue": files are pruned by age alone
(`:1000-1013`).

**The execution path is now Relay too.** Relay 0.11 is a normal runtime dependency for managed
provider and tool calls (`>=0.11,<0.12`), configured process-wide rather than per-profile
(`:27-36,240-268`). One hazard is documented rather than hidden: Relay starts OTLP export on its own
when `OTEL_EXPORTER_OTLP_ENDPOINT` is set, and those `gen_ai` spans carry prompt and response
messages (`:47-58`).

**Our state:** one plane, shaped like the second and addressed like the first. `telemetry.sqlite`
under the data directory is written by Chord's reference SQLite adapter (migrations at open,
one-second flush, seven-day retention, 10 000 queued spans, and "a write failure permanently stops
recording and is reported by flush and close") (`da:apps/backend/src/telemetry.ts:175-186`;
`chord/dist/telemetry-sqlite/index.d.ts:3-23`). Recording is on by default per family and opted out
with `DURABLE_TELEMETRY_SCHEMA` / `AI_TELEMETRY_SCHEMA`; a non-literal value fails startup rather
than silently disabling recording (`da:apps/backend/src/telemetry-settings.ts:16-25`). The operator
surface is a read-only CLI with five verbs — `traces`, `trace`, `metrics`, `analytics`, `failures` —
and the browser never sees spans (`da:apps/backend/src/telemetry/cli/help.ts:7-30`). Nothing answers
"is this host alive and serving" without reading a trace.

## 6. Trajectories: a training format, not an audit log

`save_trajectory` appends one JSON object per line — `{conversations, timestamp, model, completed}`
— to `trajectory_samples.jsonl` or `failed_trajectories.jsonl` by `completed`, with an exclusive
whole-file lock around write+flush because "entries larger than one write() interleave and the JSONL
stops parsing" (`agent/trajectory.py:37-56`). Saving is off by default (`agent/agent_init.py:2061`),
enabled only by a CLI flag (`agent/legacy_cli.py:50-52`) and gated again at the persistence boundary
(`agent/session_persistence.py:599-604`).

The converter rewrites the record (`agent/agent_runtime_helpers.py:170-196`): the runtime system
prompt is **discarded and regenerated** from the function-calling template plus current tool
definitions (`:176`); images in tool messages become their `text_summary` "so ~1MB base64 blobs are
not embedded" (`:172-174`); prefill is absent (`:179`); all reasoning is normalised to `<think>` and
an **empty** block is inserted so every gpt turn has one (`:118-120,191-192`).

HA also ships `agent/trace_upload.py`: a transcript re-emitted as Claude Code JSONL and uploaded to
a Hugging Face dataset, private, redacted, and never raising (`:1-25`).

**Our state:** no equivalent, and none needed. The committed log is the audit source by rule: "A
model-visible input must be reconstructable from the log: either it is a committed entry, or it
derives deterministically from durable state on every attempt" (`da:docs/architecture.md:302-307`).
A lossy re-encoding with a regenerated system prompt would be a *worse* audit artifact than the
journal, and an uploader would be egress. See Rejected.

## 7. Evaluation

`evals/` is a bug-history corpus, not a gate: 156 Python files, 33 single-file probes and 39
directories, one per historical failure. Only `evals/toolperf_abeval` has a transferable contract
(`README.md:1-28`): two arms differing only by `PYTHONPATH` with the same home, model, tasks and
reps (`:12-14`); nine tasks each built so one named waste class fires (`:15-20`; table at
`ab_eval.py:44-129`); scoring from NeMo Relay ATOF traces the run emitted (`llm`/`tool` scope
events) plus wall clock and a per-task programmatic success check (`:21-24`); and resume-safety that
skips completed `run_id`s while *not* recording startup crashes (nonzero exit, empty output) so they
retry instead of polluting a cell — the README says this "bit the first pass of the Aug 2026 run"
(`:25-28`). The runner writes a per-run Relay `plugins.toml` (`:45-46`).

**Our state:** DA has something HA does not — a budgeted lane that fails the run. `pnpm perf`
records p95 medians against eight named endpoints and fails when a budget is crossed; it sits
deliberately outside `pnpm verify` because wall-clock numbers vary by machine
(`da:scripts/perf.ts:1-31`). It measures the host, not the agent: no turn count, no tool-error rate,
no retry count, no success check. HA's harness measures exactly those and attributes them to a diff
(OBS-7).

## 8. Usage and cost accounting

The usage contract — HA's cost labels (`CostStatus`, `CostSource`, `pricing_version`,
`agent/usage_pricing.py:29-62`) and DA's `UsageSummary` / `costFromProvider` fold
(`da:packages/contracts/src/session/index.ts:499-526`) — belongs with `persistence-and-session.md` §7,
where PS-4 owns the store-wide total. What is this page's is the plane and its failure mode: HA's delta
is **queued, not written** — one row per API call with `api_call_count=1`, `billing_mode` set when
included and a `task` dimension (`agent/turn_usage.py:258-287`) — applied in order by a background
writer, so "accounting loss is logged, never raised into a turn" (`hermes_state_usage.py:209-243`).
Deltas drain at finalize and through an `atexit` hook (`:124-133`), so a hard `os._exit` — including the
watchdog's own — can drop the tail.

**Our state:** nothing is queued, so nothing is dropped: `UsageSummary` is folded per read from the
committed responses' own usage, while the `pi.usage` spans behind it also count each compaction's
summarization call, which commits no response and so is not transcript spend
(`da:packages/contracts/src/session/index.ts:499-526`, `:507-509`).

## 9. What a reviewer can reconstruct

HA keeps the message record, not the event stream: `messages` rows with `tool_call_id`,
`tool_calls`, `tool_name`, `finish_reason`, reasoning sidecars and `effect_disposition`;
`message_uid` / `tool_call_uids` as identity that survives compaction; and the three runtime ledgers
— `session_admissions` (queued → started → terminal, `unknown` on owner loss, never replayed),
`worker_receipts` (ordered, digest-checked) and `runtime_epoch`
(`website/docs/developer-guide/session-storage.md:122-165,228-270`; their recovery exclusions are
PS-3's subject).

`effect_disposition` is the one field aimed at the crash question, and its vocabulary is
`none | unknown | NULL`:

| Value | Set where |
| --- | --- |
| `none` | a blocked call (`agent/tool_executor.py:1555`); an unstarted call on Stop/interrupt (`:348`); a read-only orphan recovered on replay (`agent/replay_cleanup.py:79`) |
| `unknown` | a call that hit its deadline (`agent/tool_executor.py:1527`); a managed execution that timed out (`:1837`); a side-effecting interrupted or dangling call recovered on replay (`agent/replay_cleanup.py:78,106,141`) |
| `NULL` | a call that returned a result and was not classified |

The classifier is a 12-name read-only allowlist, and "unknown/plugin/MCP tools stay effect-capable
by default" (`agent/tool_result_classification.py:10-24`). So the field never asserts that an effect
committed; it asserts that the harness is confident the call did *not* run. That is the honest
direction for a crash question, and it is the one DA lacks.

**Our state:** DA reconstructs more of the *prompt* and less of the *effect*. The log and
`SessionView` carry `entries`, `turns`, `requests` (per-request `ttftMs`, `generationMs`,
`stopReason`, `usage`, `promptVersion`), `promptSnapshots` deduped by prompt version,
`tokenMeasurement`, `sessionStats`, `commands`, `runStatus`, `runFailure`, and a compaction entry's
`CompactionView` (`da:packages/contracts/src/session/index.ts:57-72,300-370,704-861`). A denied or
cancelled call is a recorded fact, but *derived* from the committed result (`blocked` diagnostic or
the `permission_denied` details code) rather than stored as one
(`da:packages/host-session-view/src/present.ts:1484-1508`;
`da:packages/contracts/src/tools.ts:16-22`).

Reconstructable at this pin:

| Event | From DA's committed log |
| --- | --- |
| the prompt surface of any request | yes — `promptSnapshots` + `promptVersion` |
| tool arguments, results, duration | yes — `ToolCallView.input` / `output` / `durationMs` |
| a denial or a Stop-cancelled call | yes — `outcome: "denied" \| "cancelled"` |
| whether a call ran and its effect committed | no — silence means "returned" |
| the approval prompt shown and the choice made | only while pending: `approval` is "present iff the run is waiting" (`index.ts:855-856`) |
| a permission-mode change mid-session | no — `permission` is the effective value, not a history (`:849-850`) |
| compaction attempts and outcome | yes — `CompactionView` + `CompactionRequestView` (`:57-120`) |
| this process's open, crash or reload | no — nothing is written; `stdio: "inherit"` |

## 10. Status: startup liveness, and damage

`hermes_startup_watchdog.py` arms a daemon thread at process entry, *before* importing the gateway,
"because an import-time deadlock is in scope" (`:1-27`). Defaults: 300 s deadline, 30 s floor, 3 CPU
extensions (CPU alone stretches the runway at most 4×), a 900 s lease clamp and a 10 s bound on the
whole forensic path (`:43-84`). Phase leases are the authoritative progress signal, then
process-wide CPU at ≥1 s per window, "since an unrelated thread burning CPU must not hide a parked
startup thread forever" (`:10-18,64-69`).

**Damage** — the FTS fail-open path, the structural quarantine and the never-clearing latch over
`hermes_state_health.py:1-20` — is `cli-and-operations.md` §4, which owns it.

**Our state:** DA has the quarantine and the operator verbs, and not the deadline; the latch is
CLI-13's deliberate non-goal.
`SessionJournalStorage.open` repairs a torn tail on read
(`da:packages/host-storage/src/session-journal.ts:579-585,1304-1346`); an append whose rollback also
fails poisons the store (`:1639-1649`) for every later use. The other half landed in `d645b78`:
`pnpm sessions inspect | salvage | repair` derives a per-journal verdict from the bytes, copies the
intact prefix into a new session, and truncates one torn final frame after a backup
(`da:apps/backend/src/sessions-cli.ts:30-60`). Missing is only the *liveness* half: nothing writes a
deadline, a stack or a readiness field, and `stdio: "inherit"` means a crash stack reaches the
terminal and nowhere else (`da:apps/backend/src/selfdev/host-child.ts:29`).

## 11. Candidates

Ranked by (severity × frequency) ÷ effort. No trigger in the retired Hermes programme record
(git history) has fired since pass 1 — no wedged open
reported, no operator asking for a forensic surface or quality lane — so the order is pass 1's, with
re-derived evidence and two corrections: OBS-9's cited path does not resolve, OBS-8's
vocabulary is not declared in code.
REPORT-DEDUPE, the plugins page's warn-once candidate, shares the unmet trigger.

**1. OBS-2 — an open-path watchdog with a bounded forensic dump.** Arm a stdlib-only thread before
`openHost`; require a phase lease or ≥1 s of CPU per window; on expiry write a JSON record plus
all-thread stacks under the data directory and exit with a distinct code, so `pnpm dev` / `selfdev`
says "open wedged" instead of hanging. *Evidence:* `hermes_startup_watchdog.py:1-27` (import-light
and armed first), `:43-84` (the five bounds), `:264-335` (dump, ledger, exit escort), `:198-207`
(the disarm/fire race); DA has no deadline on its open path (`da:apps/backend/src/main.ts:40-55`)
and no dumper. *Lands:* a new `apps/backend/src/open-watchdog.ts` (`node:fs` / `node:worker_threads`
/ `process` only) as the first statement of `main.ts`, with `reportOpenProgress(phase)` threaded
through journal replay, skills discovery and LSP registration. *Difference:* a named thread instead
of a hung terminal. S / risk: a false fire kills a slow-but-alive open — renew the lease inside a
long loop, not once per phase. CLI-7 in `cli-and-operations.md` is the operator side of this
mechanism, listed there at Decide; this block owns the deadline and the dump. **Verdict: Adopt.**

**2. OBS-9 — report recording loss from counters that already exist.** Surface `droppedSpans` and
`droppedMeasurements` on `BackendTelemetry`, and read them in `pnpm telemetry failures`, so a full
queue — and a write failure that permanently stopped recording — stops being invisible. *Evidence:*
Chord's `SqliteTelemetry` publishes both fields and "a write failure permanently stops recording and
is reported by flush and close" (`chord/dist/telemetry-sqlite/index.d.ts:10-23`); DA exposes only
`context`/`store`/`flush`/`close` (`da:apps/backend/src/telemetry.ts:24-32`) and its CLI help says
it "cannot report them" (`da:apps/backend/src/telemetry/cli/help.ts:35-38`). HA's rule: a
best-effort reader logs a content-free WARNING with the exception *type* only, "so a future
regression is visible instead of silently dropping the signal" (`gateway-monitoring.md:230-233`).
*Lands:* two getters, a `failures` read, one line of help. *Difference:* "nothing happened"
separates from "nothing was recorded". **Verdict: Improve.** S / risk: the counters are cumulative
since open — say so. Pass 1 deferred this pending an upstream check; the fields are public, so there
is nothing to request.

**3. OBS-8 — record whether a tool call's effect is known.** One field on the tool entry with HA's
three states — `none`, `unknown`, absent — set where the host knows: a permission denial is `none`,
a crash between effect and commit is `unknown`. *Evidence:* the table in §9
(`agent/tool_executor.py:348,1527,1555,1837`; `agent/replay_cleanup.py:75-79`) and the classifier
that keeps unknown tools effect-capable (`agent/tool_result_classification.py:10-24`); DA's rows
carry the result and a derived `denied`/`cancelled` and nothing else
(`da:packages/contracts/src/tools.ts:69-90`). *Lands:* the tool entry in
`da:packages/contracts/src/session/index.ts`, the host-tools wrap that knows whether the body ran,
the transcript renderer for an `unknown` marker. *Difference:* after a crash the reader can tell
"never ran" from "ran, answer lost" before re-running a destructive call. **Verdict: Decide** — only
honest if every mutation path sets it and the classifier is a name list, which needs a completeness
test beside the `bounded`-list one. M / risk: a field that is `unknown` everywhere is documentation,
not evidence.

**4. OBS-6 — host-owned spans over the seams DA owns.** Derive child contexts where the host
composes — permission decision, sandbox escalation, result-bound spill, artifact write, compaction
admission — and emit `da.*` spans under `pi.durable.phase`. *Evidence:* HA's request and tool hooks
make those boundaries visible without touching the provider (`observer-hooks.md:171-197`); Pi
forwards the Durable phase span into `pi.ai.*` and the host "adds nothing above them", naming the
mechanism (`withTelemetry(span, context)`) (`da:docs/reference/pi/pi-telemetry.md:216-218`).
*Lands:* `da:apps/backend/src/open/tools.ts` (wrap sites), a `da:packages/contracts` schema module
using `defineTelemetrySchema`, and the reader's span constants
(`da:apps/backend/src/telemetry/reader/analytics.ts`). *Difference:* a refusal or a spill becomes
visible where it happened. **Verdict: Decide** — `analytics` is keyed to `pi.ai.request`, so a new
family either stays out of the percentiles or the query learns about it. M / risk: without
`defineTelemetrySchema` the family drifts.

**5. OBS-5 — retired.** The host log file is CLI-2 in `cli-and-operations.md` (Adopt), which owns
rotation, redaction and the `logs` verb; this page keeps only the telemetry plane.

**6. OBS-7 — a trace-scored agent-quality lane beside `pnpm perf`.** HA's two-arm discipline, scored
from recorded spans and the journal: turns, tool calls, tool errors, retries after error, result
bytes, plus a per-task success check; resume-safe by `(task, arm, rep)`; a startup crash must not be
recorded as a cell. *Evidence:* `evals/toolperf_abeval/README.md:12-28` for the four rules and the
crash bug; `da:scripts/perf.ts:1-31` for the lane shape DA already has and why it sits outside
`verify`. *Lands:* `da:scripts/quality.ts`, a `pnpm quality` script, a task fixture directory, reads
through `da:apps/backend/src/telemetry/reader/index.ts`. *Difference:* a change costing three extra
turns per task becomes measurable. **Verdict: Decide** — it needs a fixed task battery and a model
budget, and is worth nothing until someone runs it before and after a change. M / risk: a narrow
task set rewards overfitting.

**6. OBS-10 — keep the committed log as the audit source; do not add an observer stream beside it.**
Recorded so a later session does not "fix" the apparent gap. HA reconstructs a run from payloads a
plugin may not have recorded; DA's rule is that every model-visible input is either a committed
entry or deterministically derived (`da:docs/architecture.md:302-307`). A parallel event stream
would be a second, weaker answer to the same question. *Evidence:* HA's payloads are opt-in per hook
and gated on `has_hook` (`agent/turn_api_request.py:68-70`), its subagent history is deliberately
metadata-only (`observer-hooks.md:244-248`), and even its room-activity observer is "never written
to the durable room log" (`hermes_cli/plugins.py:152-157`). *Lands:* nothing. **Verdict: Diverge.**

## Landed since pass 1

None of this page's six candidates shipped; two adjacent landings changed the evidence and one
retired a pass-1 claim:

| Change | Commit | Contract it now honours |
| --- | --- | --- |
| Journal inspect/salvage/repair (PS-3) | `d645b78` | A refused journal has a second act — verdict from the bytes, salvage to a new session, truncate one torn frame after a backup; retires pass 1's "none of the recovery vocabulary" |
| LSP stderr log ring | `79a087f` | A bounded, byte-counted, observability-only ring — the shape CLI-2 reuses, and proof DA can state "not durable, not model-visible" as a contract |

## Rejected

- **ShareGPT trajectory export, and the Hugging Face trace upload.** The first exists to feed
  fine-tuning and rewrites the system prompt, drops prefill and inserts empty `<think>` blocks
  (`agent/agent_runtime_helpers.py:118-120,170-196`); the second adds egress to that lossiness
  (`agent/trace_upload.py:1-25`). Neither is a record DA would rather have than the journal.
- **An OTLP exporter, or the Relay shared-metrics plane.** A consent gate and a bounded package are
  the right design *for a product that ships telemetry*, and it is still egress. DA's transport is a
  localhost WebSocket with no exporter by construction. HA's own docs record the hazard: enabling a
  Relay exporter adds `gen_ai` spans that carry prompts and responses
  (`relay-shared-metrics.md:47-58`).
- **The plugin observer-hook surface itself.** A 48-name, versioned, fail-open, allowlist-bounded
  callback vocabulary is right for third-party consumers; DA needs none
  (`hermes_cli/plugins.py:111-211`). Adopt the rules (§1, §2, §4), not the registry.
- **`evals/` as a suite.** 156 per-bug scripts run by hand are a bug-history artifact, not a gate;
  `pnpm verify` plus targeted tests is the stronger position.

## Open questions

- **OBS-8:** does the durable entry format have a versioning path for a new field, or does an added
  field break replay of existing journals? This decides whether OBS-8 is S or L — the question pass
  1 raised and no session has answered.
- **OBS-7:** is an agent-quality lane in scope for this repository at all, or a tool a later release
  ships separately? It needs a model budget and a fixed task set — both product decisions.
- **OBS-6:** should a `da.*` span family join the CLI's `analytics` query, and does the token/cost
  fold then need to exclude host spans explicitly to avoid double counting?

## Where HA's docs and code disagree

1. **"Hook callbacks are fail-open" is stated unconditionally** (`observer-hooks.md:54-55`) while
   `pre_tool_call` fails closed on both timeout and exception — a block directive, not a skip
   (`hermes_cli/plugins_dispatch.py:60,311-313,322-323,641-648`). The doc's own return table (`:63`)
   qualifies it; the paragraph above does not.
2. **The correlation table omits `conversation_id`** (`observer-hooks.md:75-88`), which every tool
   hook payload carries as the compression-stable root (`model_tools.py:665-676`) and the request
   path also threads.
3. **`on_session_finalize` returns are not "ignored"**, though `observer-hooks.md:57-68` lists only
   four exceptions: a `str` or `{"message": ...}` from it is delivered to the user out-of-band,
   "never as a model turn" (`hermes_cli/lifecycle.py:86-96,99-115`).

## Sources

| HA file | Lines that matter |
| --- | --- |
| `hermes_cli/plugins.py`, `plugins_dispatch.py` | 111-211 the 48-name vocabulary; 236-261 timeout resolver; 42-52 bounded allowlist; 60-95 fail-closed and guard copy; 289-293 schema version; 326-341 warn-once |
| `hermes_cli/lifecycle.py`, `hermes_cli/middleware.py` | 11-21 observer-then-plugin; 30-65 invoke/has_hook; 86-115 finalize messages; middleware 1-5 split, 16-26 versions, 63-85 request chain, 162-215 execution chain |
| `hermes_cli/observability/*` | `__init__.py:11-25` dispatch; `relay_shared_metrics.py:1386-1452` consent gate |
| `agent/api_request_hooks.py`, `agent/turn_api_request.py` | 15-140 sanitize ladder and body filter; 60-107 the `pre_api_request` call site |
| `model_tools.py` | 31-42 suppression; 665-676 `_CallIds`; 697-721 `post_tool_call`, raw result |
| `agent/tool_executor.py`, `agent/replay_cleanup.py` | 348-1837 the four disposition write sites; 24-145 orphan recovery |
| `agent/tool_result_classification.py` | 10-24 the read-only allowlist |
| `agent/trajectory.py`, `agent/agent_runtime_helpers.py`, `agent/trace_upload.py`, `agent/usage_pricing.py`, `agent/turn_usage.py`, `hermes_state_usage.py` | 37-56 append+lock; 118-196 converter; 1-25 upload; 29-62 labels and enums; 255-287 queued delta; 107-243 writer and silent loss |
| `hermes_startup_watchdog.py` | 1-27 contract; 43-97 bounds and states; 198-207 disarm; 264-335 fire, escort, exit |
| `hermes_state_health.py`, `hermes_logging.py`, `agent/redact.py`, `tools/delegate_tool*.py` | 1-42 latch; 393-406 the four log files; 1979-1983 `RedactingFormatter`; 363-375 start after queue; 139-161 metadata-only history; 361-392 stop |
| `evals/toolperf_abeval/README.md`, `ab_eval.py` | 12-28 the four rules; 44-129 trap table |
| `observer-hooks.md`, `gateway-monitoring.md` | 26-68 contract; 70-88 ids; 90-284 families and payload safety; monitoring 12-46 scope, 203-297 vocabulary, 299-310 boundaries |
| `relay-shared-metrics.md`, `session-storage.md`, `state-db-recovery.md` | 27-58 dependency and OTLP hazard; 240-300 policy; 789-819 consent; 1000-1013 outbox; storage 122-165 tables, 228-270 identity; recovery 20-57 |
| `da:apps/backend/src/telemetry.ts`, `telemetry-settings.ts`, `telemetry/cli/help.ts` | 24-218 recorder; 16-25 flags; 7-47 CLI contract |
| `da:packages/contracts/src/session/index.ts`, `tools.ts`, `da:packages/host-session-view/src/present.ts` | 57-120 compaction; 169-187 usage; 378-430 entry; 499-526 summary; 704-861 `SessionView`; 16-22 outcomes; present 1484-1508 the derived outcome |
| `da:packages/host-storage/src/session-journal.ts`, `apps/backend/src/sessions-cli.ts` | 579-585 open; 1304-1346 torn frame; 1639-1649 poison; 30-60 verbs |
| `da:packages/host-lsp/src/stdio/log-ring.ts`, `apps/backend/src/main.ts`, `selfdev/host-child.ts` | 1-57 the ring contract; 40-95 open path; 29 inherited stdio |
| `da:scripts/perf.ts`, `da:docs/architecture.md`, `da:docs/reference/pi/pi-telemetry.md` | 1-31 budgeted lane; 302-307 reconstructability; 199-278 telemetry contract and CLI |
