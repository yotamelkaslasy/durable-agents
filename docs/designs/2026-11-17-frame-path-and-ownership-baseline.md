# A measurement contract for the frame path, with a printing census

Status: implemented
Date: 2026-11-17
Author: Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-17-frame-path-and-ownership-baseline/05

## Overview

This record has three independent deliverables: an opt-in performance measurement lane (B0a), a
printed source census (B0b), and consolidation of three local `errorMessage` implementations. They
share no measurement unit or completion dependency. The user chose to keep all three in this record;
each can land or be reverted separately. This is not a whole-system cleanup programme.

B0a measures host feed work, gateway-related operations in Node, and browser bursts from first and
latest WebSocket receipt to DOM quiet. These are separate populations, not one commit-to-paint
measurement. The performance lane owns a bounded in-memory collector passed through a programmatic
host option. There is no trace environment variable, trace file, writer, footer or host-close step.
B0b prints source facts and candidates for a human ownership decision; it does not infer ownership.
The helper cleanup preserves existing messages, including empty Error messages and non-Error values.

The user chose the smaller browser contract: one visible session, DOM settle only, no display-paint
attribution, multi-session interference test or near-wire-cap fixture. New endpoints report first;
all new timings are report-only, and ceiling machinery is deferred to B1 after a user-reviewed
baseline. Sparse host kinds remain descriptive, not invalid browser runs. Existing performance
fixtures and ceilings stay unchanged.
No generated run output is committed, no external dependency is added, and no new gate is introduced.
The helper cleanup's sole dependency addition is the existing `shared` workspace package in host-tools.

## The Problem

The host runs [Pi](../reference/pi/README.md), the session/model runtime. Its feed builds session
views; the gateway adapts them to Chord, the localhost WebSocket protocol consumed by the page.
The [architecture](../architecture.md) owns these boundaries. A Pi pin is the fixed SDK dependency
version, not an application setting.

`scripts/perf.ts` measures presenter folds, the view schema, transcript layout, journal replay and
commit, the tool-result boundary and view bytes. It does not measure the host feed's orchestration or
the real page's response to incoming messages. Existing warm-presenter ceilings are 2 ms at the 3k
fixture and 4 ms at the 6k fixture; those ceilings say nothing about the missing work.

A host listener invocation is not a wire advance. The opening feed value becomes Chord's `follow`
result; later values become advances. Refreshes can re-present the same committed log, and Chord
messages can contain control traffic or coalesced work. `SessionView` has no publication sequence.
Pairing host invocations and browser receipts by count, order or wall clock would invent a measurement.

File size is also an insufficient reason to split a module. This record does not establish a past
ownership failure or claim that a census will find one. The census is an explicitly requested,
non-gating way to inspect import fan-out, duplicate functions and documentation mentions before a
human considers a split. Literal references in the architecture table are evidence, not a complete
registry of package ownership. If the output yields no useful candidate, no split follows.

The three local `errorMessage` helpers duplicate the same expression. The shared helper already
exists, but its fallback semantics differ for an empty-message Error. Consolidation must account for
that difference rather than change model-visible refusal text as a side effect.

## Goals

1. Attribute host feed attempts to a closed set of operation groups, with successful publishes,
   failures and supersessions counted separately.
2. Measure gateway copy, JSON copy, revision diff and JSON serialization operations in Node without
   calling those numbers encoded-wire size or transport latency.
3. Report first-receipt-to-quiet and latest-receipt-to-quiet per browser burst, with explicit sample
   counts, outcomes, validity rules and limits; latest-receipt timing is diagnostic, not a win metric.
4. Share versioned synthetic entry builders without changing existing perf inputs or ceilings.
5. Print retained-heap deltas when forced collection is available and descriptor deltas on Linux.
6. Keep new endpoints report-only, label sparse host observations, and defer new ceiling enforcement.
7. Print a layout-aware direct-reference census with unmapped cases visible; write/gate nothing.
8. Replace the three local helpers without changing any of their six call sites' messages.
9. Keep later work in the roadmap, with explicit triggers and a stop rule, not a second backlog.

## Non-Goals

- Commit-to-paint latency, display-paint timing, React commit attribution or host-to-browser pairing.
- Database-query counts: the collector counts wrapped operations, not internal storage queries.
- Standalone-host tracing by environment flag, trace-file persistence or custom shutdown ownership.
- Multi-session capacity, near-cap encoded messages, remote access, multiple pages or a load generator.
- A maintained ownership registry, generated health page, file-size target or automated split decision.
- A new package, ownership row, external runtime dependency, Pi pin, wire/journal/settings format, permanent
  telemetry surface, CI lane or verification gate.
- Implementing optimizations, source splits or Pi replacements on the strength of this proposal.
- Reopening adoption surveys: [DEC-1 and the survey residuals](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md) retain their subjects.

## Open Questions

None. The scope choices are recorded here; installed-browser compatibility is a startup check, not
permission for an implementer to choose a different metric.

## Critical User Journeys (CUJs)

### CUJ 1: Inspect the measured parts of a slow session path

- **Given:** the checkout, a local Chromium-family binary and a synthetic fixture.
- **When:** a developer runs `vp run perf` and `vp run perf:browser`.
- **Then:** the Node lane prints its operation timings; the browser lane prints host operation groups
  and the two browser-burst intervals in separate tables. The developer can identify expensive operations
  within each population, not rank a host frame against a browser receipt or claim an end-to-end total.

### CUJ 2: Inspect candidates before discussing a split

- **Given:** the tree at a named commit.
- **When:** a maintainer runs `vp run census`.
- **Then:** package/app source roots, literal architecture references, direct cross-root references,
  duplicate-function candidates, unmapped forms and README-mention counts print in a stable order.
  None is a finding of mixed ownership. A proposed split still needs the user's decision.

### CUJ 3: A documentation mention is absent

- **Given:** a new source file that no applicable module-map README names.
- **When:** the census runs.
- **Then:** its root's not-mentioned count includes the file; its name appears only if it is among the
  first twenty examples. The census adds no new gate to `pnpm verify`.

### CUJ 4: Review change size without setting a target

- **Given:** a working tree or branch against a named base commit.
- **When:** a reviewer runs `git diff --stat <base>`.
- **Then:** the normal Git summary prints. No wrapper, threshold or gate reads it.

## Technical Plan (Architecture)

### Measurement populations and limits

| Population | Unit | Clock and interval | What it does not establish |
| --- | --- | --- | --- |
| Host feed | One attempt to produce a listener value, grouped by `open`, `frame` or `refresh` | Host `performance.now()`, attempt start to presenter return; separate group durations | A wire advance, receipt, commit latency or database-query count |
| Node operations | One invocation of a named operation on a named fixture | Node `performance.now()`, measured independently | Actual transport work, wire encoding cost or browser work |
| Browser | One burst of Chord WebSocket messages ending at DOM quiet | Page `performance.now()`, first and latest receipt to the same quiet callback | A session advance, React commit, displayed pixels or end-to-end latency |

`open` is the initial `follow` value, not an advance. `refresh` includes rebind, load-earlier and
job-roster refreshes through `registerRefresh`; it need not represent a new committed entry. A
successful host attempt means the presenter returned and the listener was invoked, not that the
gateway delivered the value. The cold `snapshot` path is excluded.

Reporting below owns the mandatory printed limits. No total or cross-population ranking is allowed;
a top-cost table within one population is allowed. Node microbenchmarks are not added to a host attempt
as if they occurred in that attempt.

### Host measurements: caller-owned memory, no resource lifecycle

The lane creates one FeedMeasurements collector in apps/backend/src/view/feed-measurement.ts and
passes it as OpenHostOptions.feedMeasurements through host.ts and HostRuntimeDeps to SessionFeedDeps.
The option is an app-owned programmatic dev/test seam, not a setting, wire field or environment flag.
Production main.ts omits it. No collector is constructed and no measurement handle is allocated when
it is absent; operations still execute once through the original path.

The collector owns only bounded memory and a monotonic clock. It opens no file, starts no timer or
writer, registers no disposer, and does not change open/close ownership. If host open fails at any
point, the lane owns the collector reference and discards its result; there is nothing new for a
partially opened host to close. Existing host errors and cleanup remain unchanged.

An open attempt starts before boundRoot, after requireConversation succeeds; a frame starts at emit
entry; a refresh starts at its registered callback entry. The collector assigns an increasing attempt
id. Its clock defaults to performance.now; tests inject a fake. The presenter stage is synchronous and
captures readyMs at presenter return, before the listener. Publishing is recorded only after the
listener returns; listener failure is an aborted attempt, not a successful publication.

Each record has attemptId, kind, sessionId, startedMs, endedMs, readyMs (or null), outcome
(published/aborted/superseded), stage durations, failedStage/failedOperation (or null), and remember
operation-completion count. Highest entry id is committed.at(-1)?.id or null (nextCommitted on frame),
entries is that array's length, and windowTurns is returnedView.turns?.length or null. Missing values
before a failed read stay null; ids are metadata, never wire correlation. No entry text or error text
is retained.

The closed stages below wrap the existing calls in their existing order. A dash means absent on that
path. Do not introduce parallelism or nested timing to implement the table. snapshot stays unmeasured.

| Stage | Open | Frame | Refresh | Execution |
| --- | --- | --- | --- | --- |
| `bound-root` | `boundRoot` | — | — | async |
| `submission` | `storage.scanSubmissions` and synchronous `cache.rememberSubmission` | — | — | async |
| `remember` | The fifteen calls listed below, in `reloadPresentation` | The ten calls listed below | — | async, sequential |
| `watch` | `conversation.watch` | — | — | async |
| `active-context` | `conversation.context` | `conversation.context` | `conversation.context` | async |
| `observations` | `persistRequestObservations` | `persistRequestObservations` | — | async |
| `transcript` | `readTranscript` | `readTranscript` | `readTranscript` | async |
| `git-facts` | Included in `remember`, not timed twice | `rememberGitFacts` | `rememberGitFacts` | async |
| `git-refresh` | `refreshGit(..., true)` | `refreshGit` | `refreshGit` | async |
| `status-repair` | `repairStatus` | `repairStatus` | — | async |
| `presenter` | `present` | `present` | `present` | sync |

Open `remember`: `rememberGitFacts`, `rememberTitle`, `rememberCommands`, `rememberTodos`,
`rememberPresented`, `rememberStatus`, `rememberPermission`, `rememberPlanMode`, `rememberGoal`,
`rememberPlanReview`, `rememberMessageTimes`, `rememberTurnTimes`, `rememberRequestTimings`,
`rememberRequestOptions`, `rememberRequestRetries`.

Frame `remember`: `rememberCommands`, `rememberTodos`, `rememberPresented`, `rememberStatus`,
`rememberPlanReview`, `rememberGoal`, `rememberMessageTimes`, `rememberTurnTimes`,
`rememberRequestTimings`, `rememberRequestRetries`.

The collector API is createFeedMeasurements({ limit = 4096, clock = performance.now }), start(kind,
sessionId), snapshot() and seal(). start returns an optional attempt handle. The handle has async
stage(name, run), sync stageSync(name, run), async operation(name, run), and finish(outcome, metadata).
Terminal finish is idempotent. Stage wrappers invoke the callback once, time it, capture failure and
rethrow the original error. operation runs a remember-group constituent without timing it separately:
on success it increments rememberCompleted; on failure it sets failedOperation and rethrows. Only
remember constituents use operation; a failed group also sets failedStage = remember. This is
operation progress, not database-query accounting. The middle-failure cases pin counts in both groups.

presentation.observe remains untimed and in place. Report unattributedMs = readyMs - startedMs -
sum(stages), including bookkeeping/untimed work, with 0.001 ms numerical tolerance. No nested durations
are added. A frame token mismatch finishes as superseded; existing open/frame/refresh catches finish
as aborted and preserve their current rethrow or best-effort behavior. An aborted retry is a separate
attempt. The listener duration is outside the start-to-ready interval.

snapshot returns completed records plus started, finished, active, maxActive, unrecorded, overflow,
sealed and invalidReasons (overflow, active-at-seal, late-start, late-finish, invalid-duration). It does
not clear records. started = finished + active for admitted attempts. At most 4096
attempts are admitted per collector; reaching the bound makes further start calls return undefined,
increments unrecorded and sets overflow. Original callbacks must still run when no handle is returned.
No instrumentation method throws because of overflow, sealing or a late callback; those conditions
latch invalid-result flags rather than alter host behavior. Callback errors themselves still propagate.

After closing the page, gateway and host, the lane seals the collector. Active attempts at seal or
calls after seal invalidate the measurement; they do not block host shutdown or acquire a cleanup
resource. A repeated seal is idempotent. An already-finished handle's repeated finish remains a no-op,
not a false late-finish. The lane emits a result only after successful host cleanup and seal; a crash
emits no valid result. All counts are labeled incomplete if overflow/late activity occurs. Sparse kinds are handled
by the reporting rule below, not by inventing additional opens.

The Node lane measures wrapper overhead with the same collector and no-op callbacks, fresh collector
per repetition. Enabled samples include recorder overhead and compare only with similarly enabled
samples. There is no standalone-host trace-file contract in this delivery.

### Cycle-05 implementation clarifications

The user chose the page's initial feed after navigation for CR-3 during implementation and authorized
this design's narrow addition to the edit allowlist to record these six P1 contracts. Retained review
evidence is unchanged. These close contract gaps, not implementation/browser acceptance; A-1–A-3
remain roadmap decisions and do not change the selected approaches.

- **CR-6 — build group:** build/server/browser ownership lasts through group extinction, independently
  of launcher exit. Always clean the build group, including success with surviving descendants,
  nonzero exit and timeout. All groups enter the same overall 60-second cleanup guard and
  TERM/5-second/KILL/5-second policy. Report `cleanup.buildEscalated` too. Failed termination retains
  affected roots and invalidates the run. Test build timeout, exited launcher/live descendants,
  recovered escalation and unrecovered cleanup. Rejecting a deadline is not process cleanup.
- **CR-1 — inter-turn quiet:** within each turn's single 30-second deadline require its exact final
  reply, idle composer, and probe read with pending=null/quietCallbacks=2 concurrently, including
  the last turn. Drain and retain completed records while polling. Submit the next turn immediately
  after the witness, never by forcing quiet, ending a burst or resetting the epoch. Failure is an
  invalid turn timeout. Test idle arriving before the second quiet callback.
- **CR-2 — frame-v1 workloads:** one-based safe-integer turn ordinals; marker exactly
  `frame-v1:<fixture>:turn-<turn>` with decimal unpadded turn; prompt exactly
  `Reply with the marker <marker>.`; reply exactly `Measured reply <marker>.`, without newlines.
  Export pure validated builders and pin representative outputs. Report repeat (default 30) and
  fixed streaming rate 50 tokens/second. The scripted provider returns the reply for that exact prompt.
  Node diff changes only the final assistant entry's sole text block by appending the ASCII suffix
  ` [frame-v1 diff]`, preserving all other fields. Through a fresh cache present predecessor then
  successor; prepare independent JSON inputs before every repetition, including warmups.
  Fixture building, window selection, presentation/cache warming, gateway/JSON setup and byte-length
  reading are outside the respective timers. Time only copyView on prepared view, copyJson on
  prepared gateway copy, diffRevisions on prepared predecessor/successor JSON, or JSON.stringify on
  prepared JSON. No endpoint includes another endpoint's work or reuses mutated sample inputs.
- **CR-3 — single feed:** assert session listing/workspace association before navigation. After
  navigation, assert the page's sole initial subscription produced a collector published-open record
  with full entries equal to the seeded count, before probe begin/driven turns. No preflight watch.
  Keep that open in the host population; initial DOM readiness/window expansion remain outside the
  browser epoch. Correlate collector records by the resolved internal conversation id returned by
  preparation, not the public session UUID used by the route/listing. These ids differ in the real
  wire path. This supersedes pre-navigation count wording; windowed SessionView is not a witness.
- **CR-4 — timestamps:** elapsedMs = readyMs - startedMs, or null if presenter did not return, never
  endedMs - startedMs. Capture readyMs synchronously at presenter return before listener invocation.
  endedMs is the host clock at first terminal finish for every outcome. Aborts after presenting keep
  readyMs; earlier failures/supersessions have null readyMs. Unread metadata stays null. Listener time
  affects endedMs but not elapsedMs/unattributedMs; listener failure is aborted. Only published records
  supply successful percentiles. Test advancing/throwing listeners and pre-presenter failure paths.
- **CR-5 — minimal result:** perf-report exports a plain-data PerfResult with schemaVersion=1,
  lane=node|browser, identity, limits, fixtures, cleanup, validity and failure. Identity has the named
  machine/commit/runtime/fixture facts and browser=null or version/mode/viewport/switches. Each fixture
  has id, repeat, initialEntries/finalEntries, jsonViewBytes, node, host, browser, retention and validity.
  Unmeasured populations and unread counts are explicit null; measured empty arrays remain empty.
  Host carries collector counts/invalidReasons, per-kind published rows and separate outcome counts.
  Browser carries dual settled statistics, receipt distribution, totals/conservation, exact per-outcome
  burst/receipt counts and excluded fraction. Retention readings are available with before/after/delta
  and configuration, or unavailable with reason/configuration, never invented zero.
  Statistics rows have count and status sampled|descriptive|not-observed|insufficient:
  sampled has min/max/p50/p95/MAD; descriptive has min/max/null percentiles;
  not-observed has count=0/all numbers null; insufficient has available min/max/null percentiles.
  Host below ten is descriptive (zero not-observed); Node/browser below ten is insufficient/invalid.
  Validity is {valid:boolean,reasons:string[]}. Cleanup has build/server/browserEscalated booleans and
  ordered normalized failures. Failure is null or the declared PerfError record; absent optional
  failure field/path are omitted. Other nullable fields serialize as null; reject NaN/Infinity and
  undefined. No exceptions, stacks, environment or entry text. Assemble after cleanup and seal;
  unrecovered cleanup invalidates. Stdout prints identity/limits once then separate tables; --out
  exclusively writes that same complete JSON after cleanup without suppressing stdout. Print no
  success before writing succeeds. Invalid results are printable/serializable with reasons; early
  failures have fixtures=[] and failure set. Failure stderr emits normalized failure JSON, exit 1.
  Legacy tables/ceilings stay separate. Pin sparse open=1/frame=0, unavailable readings, insufficient
  bursts, cleanup escalation, JSON round trips and invalid boundary payloads; no general framework.

### Node lane and retention

`scripts/perf.ts` retains every existing endpoint, fixture shape, sample count and ceiling. Extracting
its entry builder to `perf-fixtures.ts` must preserve the existing 1,500-pair and 3,000-pair logs exactly:
3,001 and 6,001 entries including the system entry. The schema fixture stays 347 entries; layout,
10k replay, commit payload and raw 5 MiB tool-boundary inputs do not switch to different histories.

New endpoints independently time `copyView`, `copyJson(..., { omitUndefinedProperties: true })`,
`diffRevisions(previous, next)` and `JSON.stringify(json)` on the shared fixtures. Diff uses a warm
predecessor and one changed assistant entry, not an identical object. Serialization bytes are UTF-8
JSON-view bytes and are labeled that way. They are not encoded Chord bytes, do not measure the `ws`
`maxPayload`, and do not need an exported `MAX_FRAME_BYTES`. The script resolves Chord's JSON/delta
modules from the gateway package using `createRequire`, as the existing lane resolves TypeBox from
contracts; no root dependency or new gateway export is introduced.

The new observation workloads are fixed, not selected by the implementer:

| Arm | Untimed setup | Exact workload and boundary |
| --- | --- | --- |
| Empty-presenter-attempt overhead | Two untimed warm-up pairs, then 30 pairs; fresh collector per instrumented batch, limit 4096 | Time 1000 iterations of start(frame, fixed synthetic session), stageSync(presenter, no-op), finish(published, entries=0, ids/window=null). Paired baseline: 1000 no-op calls without a collector. Divide each batch duration by 1000 and print both distributions, not an exact overhead subtraction. snapshot/seal are outside timing. This prices that sync unit, not fifteen async calls or a whole real frame. |
| Host retention | prepareFixture(entries-3k) closes bootstrap/storage and releases entry arrays before the first reading; collector absent, telemetry off | One openTestHost, one watchSession until the prechecked 3001-entry session's idle opening view and known final answer (normal tail window), dispose feed, close host. A helper returning void releases host/feed/view references before the final reading. One observation, not a percentile or leak proof. Opening deadline 30 seconds; close uses the lane cleanup guards. |
| Replay retention | Prepare/close a separate 10000-entry journal with the existing replay builder's exact payload/config; release writer/entry arrays before first reading | One storage reopen/close in a helper returning void, then final readings. Separate from the legacy repeated replay benchmark, whose warm-up, sample count and bytes remain unchanged. |

At each reading force GC before heapUsed only if global.gc exists; otherwise print heap=unavailable
(requires --expose-gc). Read Linux descriptor count through the same /proc/self/fd method before/after;
elsewhere or on read failure print unavailable with reason, never zero. Print numeric deltas only after
both readings, with fixture/config/GC availability. Caller-held baseline datasets are identical across
each pair. Helpers return no host, storage, collector, feed or view. Remove owned roots after readings.

scripts/perf.ts exports these helpers behind an import-safe CLI main guard; scripts/perf.test.ts pins
exact counts/order through fake clock/lifecycle/reading ports without running the full command. Direct
CLI behavior is unchanged. Existing percentile selection can be extracted to perf-report.ts, preserving
legacy even-count p50 exactly. The real callbacks use the host/storage sequence above, not a copied
orchestration. Use vpx --expose-gc scripts/perf.ts for optional forced GC; do not change NODE_OPTIONS or
the ordinary perf invocation. These observations add no timing threshold.

### Browser lane: owned processes and two burst metrics

scripts/perf-browser.ts composes the run. perf-cdp.ts owns browser discovery, process/CDP transport and
cleanup; perf-probe.ts owns the injected state machine. Use Node's global WebSocket and raw CDP, with
no automation dependency, production UI mark, loader or second data feed.

| Contract | Decision |
| --- | --- |
| CLI | --fixtures accepts comma-separated entries-1k, entries-3k, entries-6k, window-100; default entries-3k. --repeat is a safe integer >=10, default 30. Unknown flags/ids fail before build. |
| Discovery | CHROME_PATH first, then google-chrome-stable, google-chrome, chromium, chromium-browser, brave-browser. Missing binary: PERF_BROWSER_MISSING, naming attempted paths/commands. Linux/macOS are supported; other platforms fail PERF_BROWSER_PLATFORM_UNSUPPORTED rather than improvise process ownership. |
| Build/server | Run vp run build once (300-second deadline), then vp run --filter @durable-agents/web start with HOST=127.0.0.1 and a free PORT. Both launchers own separate tracked process groups. Existing start serves apps/web/build/server/index.js; server readiness deadline is 30 seconds. |
| Host | Prepared fixture from the bootstrap procedure below; openTestHost with owned temporary roots, feedMeasurements, scripted replies at 50 tokens/second, contextWindow=1000000, provider titles disabled, and telemetry explicitly disabled for reproducibility. Production telemetry defaults are unchanged. Assert target session is listed before navigation. |
| Gateway | serveGateway at CHORD_PORT imported from contracts, loopback only. Occupied port is a named failure before build; never attach to an existing host. |
| Browser ownership | Create a fresh exclusive temporary profile directory. Spawn a tracked child in a new process group with --user-data-dir=<profile>, --remote-debugging-address=127.0.0.1, --remote-debugging-port=0 and --enable-automation. Never use the personal/default profile or reuse a debugging endpoint. |
| CDP attach | Within 30 seconds, read DevToolsActivePort only from that owned profile and attach to its loopback endpoint while the launched process is live. Browser.getBrowserCommandLine must report the exact profile and debugging arguments. A mismatch or unsupported check fails; do not fall back to another browser. |
| Page/mode | One session/page; existing session route, normal composer and controls. Headed by default; --headless is accepted and printed. Fixed 1440x900 viewport. Neither mode measures paint. Print binary version and all launch switches, including --disable-background-timer-throttling, --disable-backgrounding-occluded-windows and --disable-renderer-backgrounding. |
| Output | stdout by default. --out creates a new JSON result outside the repository and all owned temporary roots, checking canonical parent containment and refusing existing files/symlinks with exclusive creation. Publish success only after writing the complete result; retain it through cleanup/rollback. |
| Cleanup | End probe epoch, enter closing state, attempt page/browser CDP close (1 second each), always reach browser/server owned-group termination even if close never answers. TERM grace 5 seconds, then KILL and wait at most 5 more. Independently guard gateway and host close by 30 seconds and attempt both. Remove verified temporary roots only after owners are gone; never delete retained --out reports. Aggregate primary and cleanup failures. |

Normal CDP requests, endpoint discovery, server readiness, initial page readiness and each driven turn
have 30-second deadlines; build has 300 seconds. Disconnect or owned-process exit rejects pending CDP
requests immediately and clears their timers. Expected disconnect while intentionally closing is
successful only when the owned group exits. Track group identity independently of launcher exit,
including vp/shell descendants; a launcher exit does not release ownership of its group.

After graceful close, group cleanup always runs; if already empty it is a no-op. TERM has 5 seconds,
then KILL has 5 more. A still-live group or failed guarded host/gateway close invalidates the run and
retains affected roots. Attempt gateway and host close independently/concurrently after process-group
cleanup. A 60-second overall cleanup guard reports failure and exits only this standalone lane process
with code 1 if cleanup cannot finish; it never stops the ordinary app host or deletes still-owned
roots. Recovered escalation is reported as cleanup.buildEscalated/browserEscalated/serverEscalated, not a failed run.
Use fake timers/ports to test unanswered CDP close, pending-request rejection and surviving descendants.

perf-report.ts owns one PerfError extends Error with code, operation, message, optional field/path,
and causes (ordered normalized failure records, empty by default); the standard in-process cause retains
an original exception when wrapping it. JSON/stderr serialize the declared failure fields only,
not stacks or environment; failure exits 1. Validate argv, CDP responses and evaluated probe JSON at
their real process boundaries. Do not add an error framework or subclass family.

| Code | Condition and required diagnostic |
| --- | --- |
| PERF_CLI_INVALID | Unknown/missing/invalid argument, fixture or repeat integer; field names the argv option. |
| PERF_BROWSER_MISSING | Discovery found no binary; operation=discover-browser, attempts in message. |
| PERF_BROWSER_PLATFORM_UNSUPPORTED | Cannot establish owned-process-group support; field=platform. |
| PERF_PROBE_UNSUPPORTED | Required injection/event/observer/frame smoke check unsupported; operation names the capability. |
| PERF_SEED_FAILED | Bootstrap/storage/reopen/list/count/drive preparation failure; fixture and operation, path when relevant. |
| PERF_PORT_BUSY | Preflight conflict or bind EADDRINUSE, including a bind race; field=CHORD_PORT. |
| PERF_BUILD_FAILED | Build exits nonzero; operation=build, exit code in message. |
| PERF_PROCESS_FAILED | Spawn failure or unexpected process exit; operation and executable/path or exit code. |
| PERF_CDP_FAILED | Protocol error, malformed response/drain, profile mismatch or unexpected disconnect; operation names the request/check. |
| PERF_TIMEOUT | A declared deadline expires; operation/deadline in message. A graceful-close timeout is handled by escalation and is not a failure if cleanup succeeds. |
| PERF_OUTPUT_REFUSED | Unsafe/existing output, invalid parent or write failure; field=out and path. Publish no success before write completes. |
| PERF_INVALID_RUN | Measured validity, conservation or sample failure; operation=classify, exact reasons in message. |
| PERF_CLEANUP_FAILED | An owner fails to close or cleanup guard expires. causes has the primary failure first if present, then cleanup failures in attempted order; result invalid. |
| PERF_INTERNAL_FAILED | Unexpected uncategorized exception, normalized with current operation; never silently skipped. |

Without cleanup failure preserve the primary code. With no primary failure aggregate only cleanup
causes. Expected teardown after probe end is not an epoch socket failure. Retain original typed causes
when wrapping them. Temporary preparation/profile roots alone are disposable; caller-selected --out
reports are retained and are never automatic cleanup or rollback targets.

Inject with Page.addScriptToEvaluateOnNewDocument before application scripts. Observe only WebSockets
matching this run's Chord endpoint; register the receipt listener before app listeners, and deliver the
original event exactly once to addEventListener and onmessage consumers. The startup smoke check must
exercise both delivery forms plus MutationObserver and requestAnimationFrame. Missing support is
PERF_PROBE_UNSUPPORTED, not a different measurement. Socket events other than messages are counters.

A burst retains firstReceiptMs, lastReceiptMs, receiptCount, mutationCount and a sequence id. All times
are page performance.now milliseconds. The state machine has these rules:

1. The first message opens a burst. Later messages join it, update lastReceiptMs and receiptCount,
   and reset the quiet streak only. They never replace firstReceiptMs, erase observed mutations or
   restart deadlines. No receipt is discarded as superseded.
2. Observe childList, characterData and attributes on document with subtree=true from injection time
   (documentElement may not exist yet). Observer callbacks and takeRecords at each animation-frame
   callback count each delivered mutation once; mutations
   reset the quiet streak. After at least one mutation and two consecutive callbacks with no new
   mutations/messages, finish the burst as settled at that callback's time.
3. If no mutation occurs within 2 seconds of the first receipt, finish as no-dom. If a burst with
   mutations does not settle within 10 seconds of its first receipt, finish as settle-timeout.
   Timers, frame callbacks and message callbacks check the same deadlines; no newer receipt resets
   them. The first terminal transition wins, cancels the timers and clears the pending burst.
4. Each completed record contains its sequence, firstReceiptMs, lastReceiptMs, endedMs, receiptCount,
   mutationCount and outcome (settled, no-dom, settle-timeout or end-pending). Settled records supply
   burstMs = endedMs - firstReceiptMs and latestMs = endedMs - lastReceiptMs. Both are printed;
   latestMs is explicitly diagnostic-only and cannot establish a win or justify a ceiling.
5. At fixture end normally wait for pending work to settle or reach its deadline. A forced end marks
   remaining work end-pending and invalidates the result; never drop it silently. Late work after a
   completed burst is outside that burst, not proof that React or the compositor finished.

The sole global is __daPerfDrain(mode = read), where mode is begin/read/end. Injection starts phase
startup; read works there to inspect readiness without collecting the reported epoch. After the
readiness witness below, begin is allowed once: cancel startup timers, clear startup records/counters,
set phase=measuring and initialize hidden from current visibility. read clears completed records only,
never cumulative totals or pending work. end finishes pending work and sets phase=ended; later
message/socket/visibility/frame callbacks cannot mutate ended epoch counters or flags. end is
idempotent: repeated end/read drains no duplicate terminal record. Its returned shape is:

    { records, totals: { receipts, completedReceipts, completedBursts,
        settledBursts, noDomBursts, settleTimeoutBursts, endPendingBursts },
      pending: null | { firstReceiptMs, lastReceiptMs, receiptCount },
      phase, quietCallbacks, sockets: { opens, errors, closes, failed }, hidden, overflow }

quietCallbacks is capped at two, resets on every message/mutation including startup, and increments
on quiet animation callbacks even without a pending burst. During measuring, socket open/error/close
events increment cumulative counters; error or close latches failed=true even after successful
reconnection. Only the one begin resets them, never a drain or recovery. Intentional teardown after
end changes no epoch counter/failure flag. A hidden page cannot be reset to valid.
Totals are cumulative for the epoch, not summed across drains. receipts = completedReceipts +
(pending?.receiptCount or 0). completedBursts equals the sum of its four outcome counters. Across all
drains, record receiptCount sums to completedReceipts; sequence ids may not repeat or have gaps.
The page and lane each cap retained records at 4096; overflow invalidates the run. hidden and overflow
are sticky for the epoch. Tests cover successful, no-DOM, timeout, pending and overlapping bursts across
multiple drains, including exact conservation and the two different timing values.

Initial readiness has one bounded witness: after navigation/window expansion, require the known last
seeded answer under existing [data-chat-transcript], an enabled textarea#chat-composer-input, a
Composer form with Send message and no Stop generating button, and probe read returning pending=null
and quietCallbacks=2 while those DOM conditions hold. Poll until that witness or the 30-second
page-ready deadline, then call begin immediately; drive no turn before it returns. Existing client-chat
selectors/labels suffice; no production markup is added. This is an initial DOM-ready heuristic, not
a promise that all later startup work is absent. Test delayed initial follow/render and wrong-session
text; navigation or the capability smoke test alone is insufficient.

Use a new prepared session/page for each fixture. After navigation and any window expansion, begin the
probe epoch, then drive --repeat sequential turns through the composer. The scripted reply echoes a
unique fixture/turn marker; require the final reply and an idle composer before the next turn. The
turn deadline is 30 seconds. Burst count is not turn count. Print initial/final transcript counts.
Any hidden interval (visibilitychange), sticky sockets.failed/unexpected CDP failure, missing injection/receipt/reply witness,
negative timestamp, timeout, end-pending, collector overflow/active-at-seal, or fewer than ten settled
bursts makes the fixture invalid. no-dom is an explicitly counted exclusion, never a zero-duration
sample or a dropped wire frame. Invalid runs print diagnostics and exit nonzero.

No Tracing.start, FramePresented parsing or clock alignment is required. Fake-process/CDP tests pin
ownership, startup/attach failure, occupied ports, output containment and cleanup. Controlled-clock
probe tests pin the state machine; a local production-page run exercises the real-browser seam. Both
browser metrics remain report-only in B0a: a lower surviving percentile alone is not an improvement.

### Fixture preparation through the real host

scripts/perf-fixtures.ts exports FIXTURE_VERSION = frame-v1 and pure PresenterEntry builders.
scripts/perf-seed.ts owns prepareFixture(runRoot, fixtureId), returning the public target session UUID,
resolved internal conversation id, workspace UUID, initial entry count and owned roots. It accepts
only a freshly created lane-owned runRoot, with no existing data directory. Preparation is outside
every timed sample:

1. Create data, workspace, documents and agents directories under runRoot. Bootstrap openTestHost
   with those explicit roots (both skillRoots and instructionRoots), fixed scripted model and no
   collector. Set providerTitles=false through updateSettings, listWorkspaces, and createSession in
   its first registered workspace. This uses the real registry/root/agent initialization path.
2. Await bootstrap host.close before opening SessionJournalStorage. Keep all headers, registry, root
   and agent documents created by the bootstrap; never reconstruct, overwrite or remove them.
3. Open sessionStorageConfig(dataDir) through SessionJournalStorage with BACKGROUND_CONTEXT. Resolve
   the target UUID using conversationIdFor and the existing host-session conversationId constructor;
   assert its transcript is empty by exhausting scanEntries pages. Mint each new entry id through
   storage.mintId, in fixture order; do not use literal/global guessed ids or register a conversation.
4. Convert each pure entry to an entry StorageWrite for that existing conversation, preserving kind,
   model content and fixture timestamps. Commit via storage.commit, require the entire batch stored
   with no refusal, then scan/count the exact transcript before closing storage in finally. Use the
   same storage encoding/config on reopen; return only scalar identity/counts, not entry arrays.
5. Reopen openTestHost, confirm workspace association/session listing, and open the page/feed. The
   measuring caller verifies full count from its collector's published open record.entries, not the
   windowed SessionView.entries. Seed integration tests pass a collector for this assertion and also
   submit a scripted turn, observe the reply with running=false through watchSession, then close all
   owners. Retention omits the collector and uses the prechecked count plus final-answer/idle witness.
   Print first/last observed total counts from published collector records, not a claimed final audit
   of the whole journal. Never reopen storage concurrently with a host. No browser is needed for the
   seed integration test.

Use SDK/context modules resolved from the existing backend/storage package dependencies, not a new
root dependency. Node builder ids are deterministic fixture ordinals; journal ids are storage-minted.
Tests compare order, kinds, content and timestamps after ordinal id normalization, not literal ids or
random session UUIDs. Existing Node fixture content and counts must remain byte-equivalent.

| Id | Initial committed entries | Window and lane |
| --- | --- | --- |
| `entries-1k` | 1,001: system + 500 pairs | Node full view; browser ordinary tail page |
| `entries-3k` | 3,001: system + 1,500 pairs | Node full view; browser ordinary tail page |
| `entries-6k` | 6,001: system + 3,000 pairs | Node full view; browser ordinary tail page |
| `window-100` | 6,001, same entry content as `entries-6k` | Node uses the real tail/window functions; browser loads earlier through the real control to 100 turns, then asserts the capped window offers no earlier control |
| `tool-5mib` | Raw string of `5 * 1024 * 1024` ASCII bytes | Existing Node `buildBoundedResult` endpoint only; not seeded or sent as a browser view |

Every history must have a nonempty tail-page start. The window fixture uses actual page boundaries
and asserts 100 user turns before driving samples; window expansion occurs before the probe epoch.
Preparation/reopen/window failure is PERF_SEED_FAILED with fixture and operation named. The raw 5 MiB
boundary string is not seeded or claimed to fit a wire message. No hand-compressed journal is written.

### Reporting and eligibility, without new ceiling machinery

scripts/perf-report.ts owns pure new-endpoint statistics, eligibility and report assembly shared by
both lanes. The fixture module never prints; each lane entry point prints fixture=frame-v1 once,
then fixture ids per table. Use milliseconds, nearest-rank p95, median p50, and MAD = median absolute
distance from that median. Preserve every legacy endpoint's existing fixture, sampling and ceiling.

| Population | Sampling and output | Eligibility |
| --- | --- | --- |
| New Node operations | 30 repetitions after two untimed warm-ups per fixture/operation, with independent inputs where the operation mutates data | At least 10 valid samples for p50/p95/MAD; otherwise fail that new endpoint as insufficient samples |
| Published host attempts | Separate open/frame/refresh tables; each group/elapsed row carries its own sample count | At least 10 to print p50/p95/MAD. Smaller nonempty groups print count/min/max and descriptive-only; zero prints not-observed. Sparse host groups do not invalidate the browser fixture |
| Aborted/superseded host attempts | Separate outcome counts, not mixed into successful stage percentiles | Diagnostic only; failures and incomplete attempts remain visible |
| Settled browser bursts | Both burstMs and latestMs on the same settled-record population, with receipt-count distribution | At least 10 settled bursts or fixture invalid; latestMs always diagnostic-only |
| no-dom/timeout/end-pending | Exact burst/receipt counts by outcome, plus excluded fraction | Never timing samples; timeout/end-pending invalidates fixture |
| Heap/descriptors | One before/after delta per arm with availability and configuration | Observation only, no percentile or leak claim |

Print host collector counts and per-kind counts; browser cumulative totals, record conservation and
excluded fraction; JSON-view bytes; and validity/reasons. Storage-query, wire-in-flight and paint counts
are unavailable, not inferred. Include commit, fixture id/version, hostname, OS/platform/architecture,
CPU model/logical count, Node version, telemetry mode, and browser version/mode/viewport/switches.

The run-level limits printed once per result are: scripted model with backend telemetry off; no
append-to-attempt or transport measurement; no pairing across populations; DOM quiet has a cadence-dependent two-callback floor, is not React
completion or paint and can include unrelated work; late work can follow quiet; JSON bytes are not
encoded wire bytes; counts/exclusions change the sampled population. In particular, receipts at 0 ms
and quiet at 100 ms yield burst/latest 100/100; receipts at 0/90 and quiet at 150 yield 150/60. Pin this
counterexample: the smaller latest value must not be labeled an improvement.

B0a adds no budget table, matcher, timing ceilings, machine policy or automatic performance verdict for new
endpoints. It reports valid/invalid and descriptive measurements, not a new pass/fail ceiling. Neither
browser percentile alone supports a win/regression claim, especially across changed receipt/no-DOM
populations. B1 presents same-fixture/machine runs to the user and owns any later ceiling policy as a
separate reviewed change. Legacy perf ceilings still fail on exceedance. Deterministic tooling tests
use existing verification discovery; actual timing lanes remain opt-in.

### Census: direct facts, not symbol attribution or inferred ownership

scripts/census.ts reuses readWorkspaceManifests from check-workspace-constraints.ts. Source layout is
explicit: packages/* use src, apps/backend uses src, apps/web uses app. Print those scanned directories
per root. An unknown app layout or missing required source directory is CENSUS_INPUT_FAILED with
field=sourceRoot and the path, not an empty successful scan. The same source discovery serves every
section. Scan .ts/.tsx, excluding .test.*, .d.ts and symlinks. Reuse the installed Oxc TypeScript-syntax parser resolved through the existing Knip dependency;
construct no type checker, module resolver, barrel walker or symbol graph. During implementation the
installed TypeScript 7.0.2 package was found not to expose a standalone source parser; the user
explicitly authorized this Oxc substitution with no package/dependency addition. Token hashing still
preserves identifiers, literals and operators and excludes comments/formatting. A source parse diagnostic
is CENSUS_INPUT_FAILED with its path, not a silently partial AST scan.

Print these four sections every invocation, in code-point order by repo-relative path then literal/
function name. No timestamp, absolute path, file-size score, persistent result or invocation state:

1. **Roots and literal architecture references.** In the table under Where new behavior goes, read
   Owner now cells only. Match exact manifest name or repo path at token boundaries; print all matched
   Kind values. No match says no literal owner-cell reference, never unowned. Print source directories
   even when they contain zero matching TypeScript files. Rule-cell mentions are not owner matches.
2. **Direct cross-root references.** Record static ImportDeclaration and ExportDeclaration-with-from
   literals, including value/type, named/default/namespace, side-effect and star forms. Each row has
   fromRoot, fromFile, kind (import/reexport), literal specifier, targetRoot and mapping. A manifest
   name or name/subpath maps to that declared workspace root. Relative paths map by lexical path
   normalization and workspace-root containment, not runtime resolution. mapping is manifest-name or
   relative-lexical. Count distinct other consumer roots per target root, print all reference rows and
   those counts; do not claim to identify the defining file/export behind a barrel. Other bare aliases/
   external modules are unmapped, printed by distinct literal/count; dynamic/import-type/require or
   nonliteral forms are counted separately by form/importer. No guessed alias, extension, symlink or
   re-export traversal. These are source references, not proof a module executes or an owner is mixed.
3. **Duplicate candidates.** Named top-level function declarations only, grouped by function name.
   Hash parameter/body token sequences with node:crypto, excluding comments/formatting but preserving
   identifiers/literals/operators. Print identical-token groups, then differing-token same-name groups,
   with paths/function names. No semantic-equivalence, arrow/method or renamed-function claim.
4. **README mentions.** Apply each root README and READMEs under its source directories to descendants.
   Reuse markdownLinkCache().document(path).destinations from verify-md-links.ts for authored Markdown
   links, stripping fragments. Add only literal repo-relative and README-relative backtick paths.
   Exact file paths count, prose basenames/directories do not. Missing README prints README absent,
   not failure; count files without any applicable exact mention and show the first twenty examples
   per root. This is neither an ownership score nor a documentation gate.

Manifest, argv and unreadable required-input failures are typed CENSUS_INPUT_FAILED, naming field or
path at fault. --churn adds distinct non-merge commits touching each currently scanned source over
180 days from git log --since=180.days --no-merges --numstat --no-renames. Do not follow renames; omit
deleted files. Missing history is churn=unavailable with reason. This optional time-dependent field
changes no section ordering. No --check, --strict, --out, automatic shortlist or new gate exists.

The command always prints the full fact sections; no first-run limit/ranking/deduplication model.
After implementing it, the session may show the user at most ten evidence rows once. That is human
presentation, not another algorithm or command state; direct-reference rows are navigation aids,
not file-split proposals. User inspection may nominate concrete files as one owner, a boundary copy
or possible mixed owner. B4 records only explicitly approved paths/reasons/source commit. No useful
candidate is acceptable, and no second rejection ledger or maintained output is created.

### Helper consolidation without a message change

The locals in `goal.ts`, `schedule-tools.ts` and `goal-gate.ts` currently implement
`error instanceof Error ? error.message : String(error)`. The shared helper returns a nonempty Error
message first, then a supplied fallback, then `String(cause)`. Therefore a plain call would change an
empty-message Error to `"Error"`, and an unconditional empty fallback would erase non-Error text.

Each replacement is `errorMessage(error, error instanceof Error ? "" : undefined)`. This preserves all
three cases while deleting the local implementation. In the table, line numbers locate the current
tree, not a future stable contract; `old` means the existing local call.

| Current call site | Before | After | `Error("message")` before/after | `Error("")` before/after | `42` before/after |
| --- | --- | --- | --- | --- | --- |
| `packages/host-tools/src/goal.ts:324` | old | shared call above | `message` / `message` | empty / empty | `42` / `42` |
| `packages/host-tools/src/goal.ts:460` | old | shared call above | `message` / `message` | empty / empty | `42` / `42` |
| `packages/host-tools/src/schedule-tools.ts:570` | old | shared call above | `message` / `message` | empty / empty | `42` / `42` |
| `packages/host-tools/src/schedule-tools.ts:586` | old | shared call above | `message` / `message` | empty / empty | `42` / `42` |
| `packages/host-tools/src/schedule-tools.ts:602` | old | shared call above | `message` / `message` | empty / empty | `42` / `42` |
| `apps/backend/src/goal-gate.ts:105` | old | shared call above | `message` / `message` | empty / empty | `42` / `42` |

These failures/refusals include model-visible text; there is no deliberate behavior change.
`packages/shared/src/error-message.test.ts` retains its existing fallback tests and adds
`errorMessage(new Error(""), "") === ""` plus table-driven tests of the chosen conditional fallback for
nonempty Error, empty Error, `42`, a string and null. `errorMessage(42, "") === ""` can pin the shared
helper's existing API, but it is not the chosen replacement behavior.

`packages/host-tools/package.json` gains `@durable-agents/shared: workspace:*`; refresh the lockfile
with `vp install`. The authority for the edge is architecture's shared-leaf dependency direction, not
a supposed direction check in `check-workspace-constraints`. Backend already depends on shared;
`host-skills` is another existing consumer. The shared implementation and web re-export stay unchanged.

### Later work, batch record and stop rule

Implementation retires PERF-2 as completed planning/instrumentation, with its reduced scope explicit;
its original cold-open-across-session-count and dropped-frame promises are not claimed delivered.
B1–B5 are new roadmap ids, not reuse of PERF-2. If any id has been assigned before implementation,
stop and obtain unused ids rather than replace another row. The implementing session writes these
rows; the user is trigger owner and decides when a gated row becomes ready.

| Row | State and trigger | Record owner |
| --- | --- | --- |
| B1: baseline and ceiling decision | `ready` after instruments land; present same-machine/fixture results for user review | Roadmap §1 owns run identity and the decision to remain report-only or commission a separate reviewed ceiling-enforcement change; no empty registry ships in B0 |
| B2: one measured host/Node fix | `gated` on B1 identifying a repeated expensive endpoint worth changing | Roadmap §1; a new design for the chosen change |
| B3: measured client work | `gated` on B1 showing repeatable burst-to-quiet cost and a subsequent React attribution audit | Roadmap §1; no cross-clock ranking or latest-receipt win claim |
| B4: census-driven split | `gated` on a user-approved candidate and behavior tests; no performance-baseline dependency for a pure ownership change | Roadmap §1 holds approved paths/reasons/commit; a new design owns any split |
| B5: one pinned-Pi replacement | `gated` on evidence that an existing primitive removes a specific custom layer | Roadmap §2; a new design, not an adoption sweep |

[The frozen roadmap](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md) owns PERF-2, DEC-1, R-PERF-1-A/B and the adoption-survey residuals.
`R-PERF-1-A` stays open until B1 has valid host and Node-operation results; only that commit closes it
with the narrower coverage and remaining limits named. `R-PERF-1-B` retains its trigger: a harness
reuses the active-context array, or a measured context walk becomes the largest host-frame cost.
On implementation, also record residuals in the roadmap (using fresh ids): display-paint timing
(trigger: DOM timings do not explain a visible-lag report), multi-session interference/cold-open counts
(trigger: a lag report with multiple active sessions), encoded wire-cap testing (trigger: a large-view
failure or wire-cap capacity claim), and dropped-wire-frame attribution (trigger: a delivery-loss report
or a Chord publication sequence). Transport pairing and append-to-attempt remain residuals triggered by
a usable Chord publication identity and a Pi commit-time hook respectively. Do not claim these closed
by the DOM lane. The roadmap, not this table, tracks their later state.

A later behavior/tooling/architecture change needs its own design under the existing rules. Its batch
record states outcome, exact files, ownership/dependency/format delta, measurement identity and
before/after when applicable, tests, docs/roadmap disposition and rollback. B1's run facts and user
decision live in its roadmap row, not a committed generated report. B0's new endpoints make no automatic
performance verdict; B1 must settle population/overlap and noise policy before any later win or ceiling
claim. Never interpret the diagnostic latest-receipt value alone as an improvement.

Stop and return to the user on a new package, ownership-row change, dependency beyond the named
host-tools-to-shared workspace edge, Pi pin,
wire/journal/settings format, gate, CI lane or permanent telemetry requirement. Do not improvise it.

## Alternatives Considered

| Alternative | Technical/scope trade-off and decision |
| --- | --- |
| Custom JSONL trace files | Enables diagnostics on ordinary host runs but adds file safety, queue, completeness and partial-open shutdown ownership. Deferred; a finite lane needs only a caller-owned bounded collector. No file is opened, so exclusive trace creation and cleanup machinery disappear rather than become more policy. |
| Existing backend telemetry | Already owns persistence, flush and close, but its startSpan API is async while present is synchronous, and the lane needs bounded attempt/group records rather than persisted spans. It could carry separately measured attributes, but still couples a finite report to telemetry settings/store lifetime. Memory collection meets this lane's requirements without either resource lifecycle; no unmeasured overhead advantage is claimed. Existing telemetry is unchanged. |
| First-receipt timing alone | Includes the complete receipt-to-quiet burst; latest timing distinguishes the interval after the last message. Retain both in one record, with latest diagnostic-only, not a performance verdict. |
| Latest-receipt timing alone | Can improve when processing/overlap gets worse. Rejected as the primary measure; firstReceiptMs is never replaced. |
| Empty new ceiling framework now | Adds matching/policy work before a baseline exists. Deferred to B1; current delivery is report-only for new endpoints. |
| Hand-built complete session stores | Duplicates registry/root/agent initialization and couples fixtures to durable setup. Bootstrap through current host code, close it, append only transcript entries and reopen instead. |
| One commit-to-paint number or pairing by count | No shared publication identity or process clock. Separate populations avoid invented transport/commit latency. |
| Display-paint CDP tracing | Requires compositor-event discovery and clock alignment beyond DOM quiet. Deferred; page PerformanceObserver paint/LCP milestones likewise do not measure each recurring receipt. |
| jsdom/synthetic React tree | Easier isolation but not the production page. Use the real browser; later React attribution remains separate. |
| Browser-automation dependency | Less CDP client code but new dependency/browser-management scope. Raw CDP and an installed local browser suffice, with explicit unsupported/failure behavior. |
| Full multi-session/wire-cap matrix | Different capacity questions; deferred rather than make unimplemented promises in the first lane. |
| Performance-only / no census | Cheaper and more cohesive, but omits the separate repeatable source-candidate query. A printed conservative command answers that bounded question without a maintained inventory or a required split; the three deliverables remain independently finishable. |
| Ownership map, committed census or line-size splits | Maintained maps/output go stale; file size cannot establish mixed ownership. Reuse workspace discovery and print evidence/unknowns at read time. |
| A debt register or another gate | Duplicates existing owners. Roadmap holds later state; deterministic tests use existing discovery; timings remain opt-in. |
| Emptying non-Error refusal messages | Unnecessary behavior change. Preserve all current arms when consolidating helpers. |
| New Router loaders, subscriptions or adoption sweep | Changes the data path or starts an unbounded replacement programme before attribution. Existing architecture and survey owners retain these questions. |

The user selected memory collection, both browser timings, report-only new endpoints and real-host
bootstrap, then chose the cycle-04 six contract fixes plus a direct-import census and human selection.
This removes symbol traversal/ranking machinery without changing the three independent deliverables.

## Detailed Implementation Plan

### Exact file allowlist

This is the approved implementation allowlist, including the user-directed acceptance closeout.
Each path is exact; no implied companion files. All three deliverables remain independently revertible.

| Action | File | Change |
| --- | --- | --- |
| modify | docs/designs/2026-11-17-frame-path-and-ownership-baseline.md | User-authorized contract clarifications, parser decision and maintenance-window acceptance/status closeout; no scope reversal. |
| modify | docs/designs/SITEMAP.md | Regenerate the design index for the implemented status. |
| create | apps/backend/src/view/feed-measurement.ts | In-memory collector, records, async/sync stage and untimed operation wrappers; no resource API. |
| create | apps/backend/src/view/feed-measurement.test.ts | Fake-clock accounting, middle failures, outcomes, bounded/late activity and sealing. |
| modify | apps/backend/src/view/feed.ts | Optional collector and coarse groups on open/frame/refresh; preserve call order and all default behavior. |
| modify | apps/backend/src/view/feed.test.ts | Enabled/absent equivalence, actual paths/call counts, callback-once, supersession, failure and listener timing. |
| modify | apps/backend/src/host-contract.ts | Optional programmatic feedMeasurements, omitted by production; no disposer or wire/config field. |
| modify | apps/backend/src/host.ts | Thread the supplied collector into openHostRuntime only; shutdown unchanged. |
| modify | apps/backend/src/open/runtime.ts | Thread optional collector to createSessionFeed; construct no collector and return no disposer. |
| modify | apps/backend/src/host-open.test.ts | Existing successful/failed-open paths with and without a collector keep errors and lock-release behavior; no new cleanup hook needed. |
| modify | apps/backend/src/view/README.md | Collector interface, closed groups, operation accounting, memory-only scope and snapshot exclusion. |
| modify | apps/backend/src/README.md | Programmatic dev/test measurement seam; ordinary host/telemetry lifecycle unchanged. |
| modify | apps/backend/src/open/README.md | Optional dependency threading without ownership transfer or close step. |
| modify | apps/backend/src/testing/test-host.ts | Header names opt-in perf lanes as another dev-only consumer. |
| create | scripts/perf-fixtures.ts | Pure versioned builders, exact legacy equivalence and fixture matrix. |
| create | scripts/perf-fixtures.test.ts | Counts, models, deterministic ordinals, raw 5 MiB input and tail/window preconditions. |
| create | scripts/perf-seed.ts | Real-host bootstrap, close, storage append using minted ids, owned roots and returned fixture identity. |
| create | scripts/perf-seed.test.ts | Seed/reopen/list/association/count/drive tests on real temporary hosts, refusal handling and cleanup. |
| create | scripts/perf-report.ts | Shared statistics/eligibility/report assembly and the declared PerfError representation/code map; no ceiling engine. |
| create | scripts/perf-report.test.ts | Statistics, legacy-compatible percentile behavior, sparse host rows, invalid reasons and failure normalization/aggregation. |
| modify | scripts/perf.ts | Legacy-equivalent builders plus exact Node workloads; export helpers behind an import-safe CLI guard. |
| create | scripts/perf.test.ts | Fake-clock/lifecycle checks for exact overhead and retention counts/order, guard behavior and released helper references. |
| create | scripts/perf-cdp.ts | Local owned browser/process group/CDP discovery, readiness and bounded cleanup. |
| create | scripts/perf-probe.ts | Injected first/latest burst state machine, sticky validity and cumulative drain contract. |
| create | scripts/perf-probe.test.ts | Controlled state/clock, both delivery forms, overlap/deadlines, socket failure through recovery, end/teardown exclusion and conservation. |
| create | scripts/perf-browser.ts | CLI, bootstrap/build/start/attach/drive/seal/report composition; no arithmetic duplication. |
| create | scripts/perf-browser.test.ts | Fake ports/timers: profile ownership, initial readiness, never-answering CDP close, surviving server descendant, all failure codes and cleanup. |
| create | scripts/census.ts | Reuse workspace/Markdown readers; declared source layouts, direct references/unmapped forms, duplicates, mentions and churn. |
| create | scripts/census.test.ts | Web app coverage/missing source root, static reference forms/consumer counts, no barrel traversal, all section/order/mention/churn rules. |
| modify | packages/host-tools/src/goal.ts | Import shared helper; remove local helper; preserve both calls with conditional fallback. |
| modify | packages/host-tools/src/schedule-tools.ts | Same at its three calls. |
| modify | apps/backend/src/goal-gate.ts | Same at its one call. |
| create | packages/host-tools/src/goal.test.ts | Preserve messages through both affected goal-refusal paths. |
| modify | packages/host-tools/src/schedule-tools.test.ts | Preserve messages through all three affected scheduler failure paths. |
| modify | apps/backend/src/goal-gate.test.ts | Preserve messages through the affected gate failure path. |
| modify | packages/shared/src/error-message.test.ts | Exact empty-fallback case and conditional-adapter table; existing helper API unchanged. |
| modify | packages/host-tools/package.json | Only new dependency edge: existing shared workspace package. |
| modify | pnpm-lock.yaml | vp install refresh for that workspace edge only. |
| modify | scripts/README.md | Module/command map, corrected existing perf citations, deterministic test discovery, report-only new endpoints and census no-write contract. |
| modify | package.json | Add perf:browser and census commands only; no verify-chain or NODE_OPTIONS change. |
| modify | README.md | Developer-command block beside perf: browser prerequisites, host-port exclusivity, dual DOM-only timings, census, optional GC and review-size command. |
| modify | docs/roadmap.md | On implementation only: retire PERF-2 with reduced coverage explicit; new B1-B5/residual rows and triggers as specified. |

No delete actions. No frame-trace module, perf-budgets module, host-close step, gateway export, UI
markup, settings schema or CI config is added. docs/architecture.md is a read-only census input.
The acceptance closeout changes status to implemented; regenerate docs/designs/SITEMAP.md.

### Work order and checkpoints

1. Collector and feed wiring: run fake-clock/feed/host-open suites. Prove absent instrumentation
   executes original calls once and allocates no measurement handle. This step can land alone.
2. Pure fixtures and bootstrap: preserve legacy builder bytes, then pass the real seed/reopen/drive
   integration test. Fail loudly on a nonempty target transcript; never repair a real store.
3. New reporting and Node observations: preserve old ceilings. Run perf, including a GC-enabled arm
   when available via vpx --expose-gc scripts/perf.ts; ordinary perf still reports unavailable heap
   when GC is absent. Do not overwrite or merge away a caller's NODE_OPTIONS.
4. Browser collector/state-machine and fake-port tests, then one explicit local production-page run
   for all declared browser fixtures. The ordinary app host must be stopped first because CHORD_PORT
   is exclusive. From a live GUI session the lane may refuse; never stop/reuse that host implicitly.
   Without the local run, record browser acceptance as not exercised, not passed. This checkpoint
   was exercised successfully in the user-confirmed [maintenance-window acceptance](#maintenance-window-browser-acceptance).
5. Census and helper changes with their owning suites; human presentation may show up to ten fact rows
   once. The command prints all sections on every invocation; no automatic shortlist or first-run state.
   A split is not a completion condition. Refresh the workspace lockfile with vp install.
6. Update named docs/roadmap only when implementation lands; run focused checks then pnpm verify.
   Capture any unrelated gate failure without altering extra files or claiming skipped stages passed.

B0a finishes with working instruments, deterministic tests and valid local observations, not approved
new ceilings. If a required browser run cannot be exercised yet, the design may be approved but its
implementation is not declared complete. B1 starts only on its roadmap trigger and user's decision.

### Maintenance-window browser acceptance

On 2026-11-19 the user confirmed the production-page run in the main network namespace completed
with the ordinary host stopped for the maintenance window. The host was restarted afterward; do not
rerun the lane against its occupied CHORD_PORT. Run identity: commit `58ece15`, `frame-v1`, all four
fixtures, 30 sequential driven turns each, headed Brave `157.1.99.57`. The uncommitted report is
`/tmp/perf-browser-1795043507.json`; its contents were reported by the user (the path is outside this
session's file-tool boundary), not independently reopened during this closeout.

| Fixture | Fixture valid | Settled bursts | Receipts | Conservation valid | Excluded fraction |
| --- | --- | --- | --- | --- | --- |
| `entries-1k` | true | 90 | 362 | true | 0 |
| `entries-3k` | true | 90 | 364 | true | 0 |
| `entries-6k` | true | 98 | 370 | true | 0 |
| `window-100` | true | 100 | 364 | true | 0 |

The result validity is `{ "valid": true, "reasons": [] }`; cleanup failures are empty. Bursts are not
turns: the differing settled counts do not change the fixed 30-turn workload. This establishes the
installed browser seam and eligibility, not sensitivity calibration, new ceilings or a performance win.
A-1–A-3 and B1's baseline/interpretation decisions remain with the roadmap.

The first real runs exposed two fake/reality divergences, corrected before the accepted run:

- `e8e8a74` resolves the public session UUID to the store's internal conversation id for collector
  matching. The old page-open-count comparison could report not-observed despite a published full
  open. Preparation returns the resolved scalar id; routes/listing retain the public id. The fakes
  now use distinct ids, and the seed test checks the mapping against the store.
- `58ece15` follows the presenter's real 100-turn boundary: the capped window offers no earlier
  control, rather than accepting one more cap click/load. The window fake and test now pin four
  actual expansions and an absent control at the cap. No production paging behavior was changed.

Subsequent integration with main preserves its storage-recovery gateway/controller contract through
an always-ready, single-generation fixture controller in the lane. Merged gateway/feed/lane tests
cover that adapter; no second real-browser run is claimed. The observed browser populations above
remain attributed to `58ece15`, not the later integration commit. The restarted ordinary host's port
is not reused for acceptance.

### Rollback

Revert the relevant implementation commits. Collector rollback includes the optional host-contract/
feed/runtime wiring but no close/persistence migration. Lane rollback removes its commands/modules;
fixture rollback restores the original perf builders. Census rollback does not undo a separately
approved split. Helper rollback restores locals and its manifest/lockfile edge together. Restore only
this change's roadmap rows, never reused ids or later unrelated work. Only verified temporary
preparation/profile roots are disposable after owners close. Caller-selected --out reports are
retained and never removed by cleanup/rollback. Real user stores are never accepted as seed targets.

## Verification Plan

### Focused checks and existing gate

    vpx --test apps/backend/src/view/feed-measurement.test.ts apps/backend/src/view/feed.test.ts
    vpx --test apps/backend/src/host-open.test.ts
    vpx --test scripts/perf.test.ts scripts/perf-fixtures.test.ts scripts/perf-seed.test.ts scripts/perf-report.test.ts
    vpx --test scripts/perf-probe.test.ts scripts/perf-browser.test.ts scripts/census.test.ts
    vp run --filter @durable-agents/host-tools test
    vp run --filter @durable-agents/shared test
    vp run --filter @durable-agents/backend test
    vp run census
    vp run perf
    vp run perf:browser -- --fixtures entries-1k,entries-3k,entries-6k,window-100 --repeat 30
    pnpm verify

vite.config.ts already runs vpx --test scripts/*.test.ts in the root test task, which pnpm verify
invokes. All new deterministic script suites join this existing discovery automatically; they do not
launch a real browser except the explicitly invoked browser lane. Package suites retain their current
runner. Actual timing lanes remain opt-in and no new gate or CI lane is introduced.

### Acceptance criteria

1. Populations/clocks and mandatory limits print as specified. No host/browser pairing, total segment,
   React/paint claim, inferred database/wire count or automatic verdict on a new endpoint appears.
2. Collector tests pin callback-once, terminal idempotence, metadata/nulls, fake-clock durations and
   unattributed accounting within 0.001 ms. Feed tests pin actual order and fifteen/ten remember calls,
   sync presenter return, listener failure, token supersession and each existing catch path.
3. operation reports the exact completed count and failing constituent on middle failure in both
   remember groups. It does not create nested timers. Collector overflow/seal/late use cannot change
   host results; active/unrecorded work invalidates the measurement. The collector writes no persisted
   trace and exposes no disposer; host-open tests preserve original errors/lock behavior. Node workload
   tests pin the exact timed unit, repetitions, reference release and reading order specified above.
4. Fixture tests pin pure counts/content. Seed tests bootstrap through real host APIs, preserve its
   registry/root/agent data, append only to the blank created session with minted ids, reopen, list the
   same workspace association and exact transcript, submit a turn, observe reply/idle, and close all
   owners. The browser lane checks its listed session before navigation and full count from the page's
   sole initial feed after navigation, before probe begin, matching the resolved internal conversation
   id rather than the public session UUID. The accepted run exercised all four fixtures; see
   [maintenance-window acceptance](#maintenance-window-browser-acceptance).
5. Probe tests pin first/latest timestamps without first-clock reset; both original message delivery
   forms; mutations counted once; quiet/deadline transitions; no-DOM/timeout/end-pending outcomes;
   record sequence/receipt conservation across drains; sticky hidden/overflow and socket failure
   through recovery; intentional end/teardown exclusion. The 100/100 versus 150/60 example cannot
   produce an improvement verdict from latestMs.
6. Orchestration tests pin fresh profile/exact CDP argument ownership, delayed initial follow/render
   readiness, occupied-port races, declared codes/fields, request deadlines and disconnect rejection,
   never-answering graceful close, surviving server descendants, TERM/KILL/close guards, output
   containment/exclusive creation, retained reports and primary-plus-cleanup aggregation.
   A real-browser production run, with the ordinary host stopped, demonstrates the installed seam.
   This passed in the [maintenance-window acceptance](#maintenance-window-browser-acceptance): all
   four fixtures were valid, receipt conservation held, and cleanup failures were empty. The corrected
   cap witness is absence of the earlier control at 100 turns, not another accepted load.
7. New statistics require ten valid samples; sparse published host kinds instead print descriptive
   counts/min/max and do not invalidate the browser fixture. New endpoints have no budget framework.
   Legacy inputs/sample counts/ceilings stay authoritative, and perf still fails legacy exceedance.
8. Census tests cover all source layouts including app, missing-root refusal, direct static forms and
   distinct-root counts, unmapped/nonliteral accounting without symbol traversal, literal architecture
   matching, token-safe duplicate groups, missing README/twenty examples, section ordering and churn.
   Running census changes no file. No useful candidate is an acceptable outcome, not a failed feature.
9. All six helper paths preserve nonempty Error, empty Error and non-Error text. No local helper
   remains in the three files. Existing shared-helper API and web re-export are unchanged; the only
   dependency addition is the host-tools-to-shared workspace edge.
10. pnpm verify covers existing checks plus discovered deterministic suites, not timing claims. Source
    changes stay inside the allowlist; no new gate/external dependency/settings/wire/journal format,
    trace persistence or ceiling engine appears. Approval alone edits no source/roadmap implementation.

## Risks and Mitigations

| Risk | Mitigation |
| --- | --- |
| DOM quiet misses deferred React/compositor work | Keep the narrow name and printed limitation; no paint or React completion claim. |
| Latest-receipt timing improves under more overlap | Preserve first receipt, print both values and burst-size/outcome counts; latest is diagnostic only and B0 has no new timing verdict. |
| A slow burst disappears through a timeout | Count it explicitly and invalidate the fixture; no passing report can omit it. no-dom exclusions stay visible. |
| Unrelated messages/mutations affect samples | One page/session, fixed replies and DOM witnesses; print exclusions and do not call receipts advances. |
| Instrumentation perturbs or suppresses work | Optional concrete collector, coarse timing, measured overhead, callback-once/equivalence tests, invalid-on-overflow rather than host failure. |
| Host open or a callback fails | Collector owns only memory; no partial-open resource/close hook is added. Preserve host errors and discard invalid observations. |
| Fixture setup drifts from authoritative formats | Real-host bootstrap plus current storage writer/minted ids and real reopen/drive tests; no hand-built registry or migration. |
| Browser lane reaches personal state or a running app | Exclusive profile/process group and verified owned loopback CDP; busy Chord port refuses without attaching/stopping another host. |
| A baseline observation becomes policy prematurely | New endpoints report-only; B1/user owns later interpretation/ceiling work. Legacy budgets remain as they are. |
| Census references are mistaken for export attribution or ownership | Label direct/unmapped forms and scanned layouts; no symbol graph, automatic shortlist, output file or split decision. |
| Helper cleanup changes model-visible text | Conditional fallback and tests through all six existing failure paths. |

## Non-Functional Requirements

### Scope, reproduction and privacy

One local page/session, 1,001-6,001-entry histories and a 100-turn window are fixtures, not capacity
claims. Print the reporting identity and limitations once per result. Multiple sessions, encoded wire
capacity, display paint, transport and append latency remain unmeasured. The raw 5 MiB Node fixture is
not a browser-capacity test. No generated run report or real log is committed.

The caller-owned collector retains ids/counts/durations only, has a fixed bound and no I/O/resource
lifetime. Existing production backend telemetry defaults remain unchanged; the perf fixture explicitly
turns it off. Frame measurement is absent unless its programmatic option is supplied. Fixture paths
and profile are newly owned temporary roots; cleanup never targets a real data/profile directory.

### Compatibility and operations

Missing/unsupported browser/probe/owned-process support fails with a stable code and named field or
operation. Forced-GC heap and Linux descriptor readings may be unavailable and say so. Deterministic
tests remain in existing discovery. No external dependency, workspace edge beyond host-tools-to-shared,
theme token, persistent configuration, wire/journal format or production telemetry policy changes.

## Disposition

This fixed table records the earlier scope choices, not a second backlog. Earlier cycle evidence is
in git history; the retained cycle-05 record owns approval with deferred findings. The implementation
and user-confirmed maintenance-window acceptance are recorded above. Later work remains in the
roadmap; no new review cycle, calibration or ceiling decision is implied by implementation status.

| Cycle-04 item | Chosen resolution in this revision |
| --- | --- |
| CR-1 Lifecycle/readiness | Explicit request/build/start/close/cleanup deadlines, independently owned browser/server groups, always-reached escalation, pending CDP rejection, and existing-DOM initial readiness witness. |
| CR-2 Source coverage | packages/backend src and web app layouts are explicit/printed; unknown or missing required roots fail rather than disappear. |
| CR-3 Socket observation | Cumulative socket counters and sticky failure survive recovery/drains during the epoch; ended epochs exclude intentional teardown. |
| CR-4 Workload reproducibility | Exact empty-presenter overhead batches, paired baseline, one host/feed cycle and one independent replay cycle, released helper references and import-safe helper tests. |
| CR-5 Boundary failures | One typed PerfError and fixed code/condition/field map; normalized primary-plus-cleanup causes, no error framework. |
| CR-6 Presentation | Full deterministic census on every invocation; session may show ten fact rows once, with no automatic shortlist, ranker or first-run state. |
| A-1 Client sensitivity | Remains a baseline interpretation advisory, not a new B0 capability; streaming/dual metrics are descriptive and B3 still requires attribution. |
| A-2 Query complexity | User chose direct workspace-reference facts; no barrel/symbol traversal or defining-file attribution. |
| A-3 Existing helpers | Reuse workspace/Markdown readers and compatible percentile arithmetic without changing legacy behavior. |
| N-1 Callback floor | Printed DOM-quiet limitation names its two-callback, cadence-dependent floor; no new cadence endpoint. |
| N-2 Repetition | Reporting owns the mandatory limit/interpretation list; other sections state local mechanics or short references. |
| N-3 Wording | Remove unsupported comparative/governance wording and distinguish retained reports, source modules and temporary roots. |

The earlier decisions remain: independent three-deliverable scope, memory-only collector with no host
resource/disposer, real-host bootstrap, report-only new endpoints, no ceiling engine/paint/wire-cap/
multi-session expansion, and exact preservation of the helper's six existing message paths.
