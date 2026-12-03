# HA delegation, teams, goals and scheduling

How Hermes Agent (HA) composes child agents, settles detached work, runs a durable board, judges
a goal, and fires on a clock; and what each contract guarantees against durable-agents (DA). HA
is `/home/you/.hermes/checkouts/hermes-agent-109fd8161a` at `109fd8161a`. Citations are
repo-relative to that checkout unless prefixed `da:`. Every range below was re-derived at this
pin; where the pass-1 page (`2bd378ed1b`) differs, this page wins.

Six mechanisms, not layers of one: `delegate_task`, the Kanban board, `/goal`, `/loop` +
`/heartbeat`, cron, and webhook ingress. DA has a counterpart for the first and the third.

| HA mechanism | Trigger | Identity | Survives restart | DA today |
| --- | --- | --- | --- | --- |
| `delegate_task` | model call | anonymous child, optional name | result row only | `subagent` / `subagent_fork` |
| Kanban card | dispatcher tick (60 s) | named profile | at every state | absent — `already queued: DSR-D5` |
| `/goal` | judge verdict per settle | one session | state yes, loop no | goal rounds + judge (GOL-1, GOL-3 landed) |
| `/loop`, `/heartbeat` | timer / idle poll | one session | state yes, firing no | absent |
| cron job | schedule | fresh session | yes | absent — `already queued: DSR-D2` |
| webhook route | inbound HTTP | fresh session or job | per delivery id | absent — `already queued: LOOP-2` |

## Headline

1. **GOL-7 — a broken judge must pause, not fail open forever.** DA answers `continue` on every
   judge failure and the driver keeps rounding to `maxGoalRounds` = 256
   (`da:packages/host-goal/src/judge.ts:85-111`, `da:packages/host-goal/src/rounds.ts:344-346`);
   HA counts consecutive parse and transport failures and pauses at 3 and 5, naming the config
   key (`hermes_cli/goals.py:40-46,1543-1559`). Cheapest guard here.
2. **DEL-3 — an admitted steer is not a consumed steer.** HA drains text the child never read
   into the result as `pending_steer` / `missed_steer`
   (`tools/delegate_tool_child_run.py:530-537,715-720`); DA returns a `messageId` and no
   consumption fact (`da:packages/host-subagent/src/manager.ts:192-268`).
3. **GOL-2 — gates outrank the judge.** A failing shell command skips the judge and becomes the
   next instruction (`hermes_cli/goals.py:48-57,1503-1509`); DA has a confined PTY and no gate
   list.

Runners-up by ratio: **DEL-2** (a child model pin, S) and **GOL-6** (a human-settable park, S).

## 1. Child composition and admission

### 1.1 Inheritance, narrowing, and the blocked set

The child cannot gain capability. The schema advertises no `toolsets` parameter, so a child
inherits the parent's enabled set (`delegation.md:377`); an explicit request is intersected with
the parent's composite-expanded set (`tools/delegate_tool_toolsets.py:38-54,96-110`). Five tools
are removed from every child — `delegate_task`, `clarify`, `memory`, `send_message`,
`cronjob_manage` (`:14-22`) — and the composites `delegation` and `kanban` are stripped whole
(`:56-65`). **Since 2bd378ed1b:** the grant follows the *derived* role, so a depth-1 child under
`max_spawn_depth: 2` can delegate; the model-facing `role` argument is still ignored.

**Our state:** DA removes seven registrations at child creation — `get_goal`, `create_goal`,
`update_goal`, `ask_user_question`, `exit_plan_mode`, `reload`, and (new since pass 1)
`skill_manage` (`da:packages/host-tools/src/index.ts:565-576`, applied as `removeTools` at
`da:apps/backend/src/subagents.ts:256`). `subagent` and `subagent_fork` stay in a child's schema
and are refused at call time (`da:packages/host-subagent/src/manager.ts:465-474`), where HA
removes the tool from the schema. There is no narrowing surface: the start spec has no toolset
field (`da:packages/host-subagent/src/types.ts:87-109`).

### 1.2 Model and provider pinning

Routing is a settings decision. `delegation.model` / `provider` / `base_url` /
`request_overrides` resolve pinned → inherited (`delegation.md:264-296`), and a strategy backend
lets the model choose among *named* options without seeing a provider or key (`:296-338`). A
per-task `service_tier` is checked before the child is built: a tier the route does not serve
fails the spawn (`tools/delegate_tool_tuning.py:3-6,44-72`).

**Our state:** a child is built on the parent's provider and model id
(`da:apps/backend/src/subagents.ts:101-112`), and the package states the exclusion: "no
per-child model selection, and no agent-preset parameter"
(`da:packages/host-tools/src/subagent.ts:24-30`).

### 1.3 Depth, batch admission, and the concurrency pools

`delegation.max_concurrent_children` defaults to 10, floor 1, no ceiling
(`tools/delegate_tool_config.py:19,104-119`); a `tasks` array over the limit is a **tool error
before any child spawns** (`tools/delegate_tool_tasks.py:80-86`). Depth is derived from
`max_spawn_depth` (default 1) and `orchestrator_enabled` (`tools/delegate_tool.py:241-245`,
`tools/delegate_tool_config.py:204-226`). **Since 2bd378ed1b:** there is no separate detached
pool — background work charges the same counter, and at capacity the whole batch runs
**synchronously with a note** (`tools/delegate_tool_dispatch.py:461-505`); `max_async_children`
is accepted and ignored.

**Our state:** `settings.subagent.maxDepth` (1) and `maxActiveSubagents` (8)
(`da:packages/contracts/src/settings.ts:170-175,365-369`), enforced as a per-root-tree counter
reserved *before* provider work (`da:packages/host-subagent/src/manager.ts:465-474,918-940`). DA
has no batch: one call starts one child, so a model fanning out 9 deep spawns 8 and fails on the
9th (DEL-7).

### 1.4 Control: list, steer, stop

The parent drives children through the same tool: `action` = `spawn | list | steer | stop`,
in-turn and scoped to its own tree, bypassing the pause gate, the depth cap and async dispatch
(`tools/delegate_tool.py:568-574,853-861`). A steer is queued for the next iteration boundary
and never cuts an in-flight tool; text accepted after the final answer becomes `missed_steer`
with a note in the summary (`tools/delegate_tool_child_run.py:530-537,715-720`).

**Our state:** `send_message` resolves exact adjacency, admits a durable relay entry and returns
its `submissionId` as `messageId` (`da:packages/host-subagent/src/manager.ts:192-268`). A
durable entry is stronger than HA's ephemeral append, but nothing reports consumption.

## 2. Detached settlement

### 2.1 The completion ledger, and what it promises

A top-level call returns a handle and posts its result as a **new turn**; an orchestrator child
waits for its workers inside its turn because it must synthesize them (`delegation.md:11`).
Batches deliver one consolidated message unless `independent_completions` splits delivery per
task `group` (`tools/delegate_tool_config.py:121-124`). The settlement is a durable row with a
delivery claim: `pending` → claimed under a 300 s lease → delivered, or `dropped` after 8
attempts; completions older than 48 h are dropped on replay
(`tools/async_delegation.py:44-60,351-390,586-645`). A row whose owner died while the child ran
is `unknown`, because HA "cannot prove whether its external side effects happened"
(`delegation.md:684-691`, `tools/async_delegation.py:296-340`).

**Our state:** `startActivation` returns at once and the settlement reaches the parent as a
composed notice when the parent has a live run, else as a `submit(..., whenBusy: "followUp")`
carrying a `requestId` for dedupe (`da:apps/backend/src/subagents.ts:159-217`). Because the
child is a durable conversation there is no completion queue to reconstruct and no `unknown` to
classify.

### 2.2 Stall detection: interrupt, grace, then a named outcome

A background child is judged by progress, never a clock: the monitor samples API-call count,
current tool and the activity clock, and a child frozen past 450 s idle or 1200 s inside one
tool is **interrupted** with a 120 s grace window; one that never unwinds is finalized with a
terminal `stalled` event carrying `stall_phase` and `stall_threshold_seconds`
(`delegation.md:443-468`, `tools/delegate_tool.py:107-117`,
`tools/delegate_tool_child_run.py:355-395`). A configured `child_timeout_seconds` adds an
inactivity cap and warns through the steer channel at 80 % of that window
(`tools/delegate_tool_config.py:192-202`) — a different mechanism.

**Our state:** absent. `waitFor` reports `timedOut` and leaves the child running
(`da:packages/host-subagent/src/types.ts:31-59`), the right default, but a wedged child produces
no settle and no `stalled` fact.

### 2.3 Unattended completion, and child output

A completion that reaches the head of a CLI/TUI session's queue while no viewer is attached does
**not** start a turn: it is written into the session as a note (`delegation.md:689`).
Cancellation follows ownership: a follow-up message and Ctrl+C do not cancel a background batch;
`/stop`, session close and `/new` do (`:687-688`). A task may also carry `output_schema`: the
child sees it up front, the parent validates the final text and on failure sends **exactly one**
bounded correction turn (`delegation.md:55-59`); a second miss keeps `status: completed` with
`schema_valid: false` and the raw text (`tools/delegate_tool_tasks.py:107-121`).

**Our state:** differs on purpose (DIV-5): DA's settlement is an ordinary input that starts a
turn, because the host owns the session. On the other half DA is bare — `SubagentResult` is
`{output, stopReason, diagnostic?, interruptReason?}` with `stopReason` in `completed | aborted
| max-tokens | refusal | error` (`da:packages/host-subagent/src/types.ts:17-29`), so there is no
schema and no iteration key.

## 3. The Kanban board

`already queued: DSR-D5` covers the shape — root-owned tasks, CAS revisions, `blockedBy`, four
`team_task_*` tools. What follows is the part that row does not name.

### 3.1 States, links, and the tick

Status is `triage | todo | ready | running | blocked | review | done | archived`
(`kanban.md:131`). `todo → ready` happens only when **all** parents are `done`, a link added to
a running child is refused (`:132`), and a child created under a finished parent is born `ready`
with that parent's `summary` and `metadata` — the link is a context channel, not only a gate
(`:1162-1172`). The tick runs every 60 s: reclaim stale claims and crashed workers, reap workers
that outlived their terminal call, promote, claim, spawn (`:138`). Claim TTL is 15 min, but a
live PID **extends** the claim (`hermes_cli/kanban_db.py:280`).

**Our state:** absent. DSR-D5's CAS revisions and `blockedBy` cover the gate; two details cost
nothing — the promotion predicate is *all parents terminal*, and the gate cannot be added behind
a claim.

### 3.2 The terminal contract

Every claim must end in exactly one of `kanban_complete`, `kanban_request_review`,
`kanban_block`, or a process death the kernel classifies (`kanban-worker-lanes.md:76-83`). A
worker that exits 0 while its task is still `running` is a `protocol_violation`; the violation
budget is a **streak** of its own, 3 by default, independent of `consecutive_failures`
(`hermes_cli/kanban_db_dispatch.py:933-936,1246-1285`). Exit codes are classified: `75`
rate-limited → requeue without spending an attempt; `78` terminal provider error → breaker on
the **first** occurrence (`kanban.md:577-600`). `expected_run_id` makes a superseded run fail
fast (`tools/kanban_tools.py:271-296`).

**Our state:** absent, and it is what a board needs most. A model narrating "done" and stopping
is DA's normal ending; on a board that ending must be priced as a violation with a bounded
retry.

### 3.3 Block kinds and the unblock-loop breaker

`kanban_block` takes a kind: `dependency` parks in `todo` and auto-resumes when the parent
finishes; `needs_input`, `capability`, `transient` surface to a human (`kanban.md:468`). A
`dependency` block with no open parent is re-kinded to `needs_input`, because `todo` would only
re-promote and respawn it (`:1437`). Unblock → re-block for the same cause twice
(`BLOCK_RECURRENCE_LIMIT = 2`, `hermes_cli/kanban_db.py:115`) routes the card to `triage`,
because a cron would otherwise keep unblocking it (`kanban.md:421-431`).

**Our state:** absent. Two integers and one transition, and "automation keeps retrying a
permanently blocked task" disappears. Cheapest durable guardrail on the page.

### 3.4 Runs, idempotency, caps, workspaces, lineage

A **run** is one attempt with its own outcome, summary, exit code and log path, and children
read the latest completed run's handoff (`kanban.md:1369-1379`). `idempotency_key` returns the
existing non-archived task, but the check runs **before** the write transaction and the source
says so: "a concurrent-create race may insert twice" (`hermes_cli/kanban_db.py:1225-1234`).
`max_runtime_seconds` caps a run regardless of PID liveness, workspaces are `scratch` /
`dir:<abs>` / worktree (`kanban-worker-lanes.md:134`, `kanban.md:135-137`), and a worker's
descendants inherit a marker that forbids board mutations — "cooperative runtime scoping, **not
OS confinement**" (`kanban-worker-lanes.md:55-72`).

**Our state:** absent except the durable per-child session, which already gives an attempt its
own log. Do not copy the idempotency check — a unique partial index is the whole fix.

### 3.5 Goal-mode cards

`--goal` runs the same judge loop inside one card's worker session. The gate sits on the
terminal calls: `kanban_complete` and `kanban_request_review` are rejected on a non-`done`
verdict, `kanban_block` is restricted to genuine external blockers, and a `scheduled` park is
refused, because each is otherwise an exit from the loop that skips the judge
(`tools/kanban_tools.py:449-511,744-748,821-836,860-863`). The gate is skipped when no judge is
reachable (`:454-462`).

**Our state:** now nearly free. GOL-1 landed the judge in `host-goal` with the same four
verdicts; what is missing is the board.

## 4. The goal judge

### 4.1 One auxiliary call per turn

After every turn an auxiliary model gets the goal text and the last ~4 KB of the final response
and answers one JSON line: `{"verdict": "done" | "blocked" | "continue" | "wait", "reason":
"…"}`, with `wait` carrying `wait_on_session`, `wait_on_pid` or `wait_for_seconds`
(`goals.md:183-189`). The call routes through `call_llm(task="goal_judge", temperature=0)` so
`auxiliary.goal_judge.*` applies, with a 30 s timeout and a 4096-token budget
(`hermes_cli/goals.py:32-37,878-890`); an unreadable reply is `continue`, and so is a wait with
no observable target (`:798-845`). `blocked` is the load-bearing verdict: an unachievable goal
**pauses** with the reason (`goals.md:189`).

**Our state:** shipped in GOL-1 (see `## Landed since pass 1`). DA judges only from round 1,
because "the turn that created the goal is not evidence about the goal"
(`da:packages/host-goal/src/rounds.ts:192-194`), and refuses to act on a verdict whose record
could not be committed (`:365-373`).

### 4.2 Failure accounting: fail open, then pause

A verdict may fail two ways, counted separately: unparseable output (3 in a row → pause) and a
transport error (5 in a row → pause, naming `auxiliary.goal_judge`). A usable reply resets both,
and a transport error also resets the parse counter
(`hermes_cli/goals.py:40-46,1517-1521,1543-1559`). Below those bounds the verdict is `continue`,
so a single broken call never wedges progress.

**Our state:** absent, and this is GOL-7. A judge answering `continue` for a dead provider looks
exactly like a goal that is not done, and the only bound is the 256-round cap.

### 4.3 Budget, contract, subgoals, gates

The budget is 20 continuation turns; hitting it pauses with an instruction (`goals.md:195-203`).
A completion contract adds five optional fields — `outcome`, `verification`, `constraints`,
`boundaries`, `stop_when` — so `done` requires "concrete evidence" (`goals.md:85-95`), and
subgoals append mid-loop (`:121-134`). A **quality gate** is a shell command that must exit 0
before the goal may be judged: it runs before the judge, its exit code and last ~3 KB of output
become the next continuation prompt, and it defaults to 3 retries and a 300 s timeout
(`goals.md:136-154`, `hermes_cli/goals.py:48-57,1503-1509`).

**Our state:** the budget is `maxGoalRounds` 256 (`da:packages/host-goal/src/state.ts:30`,
refused in `rounds.ts:212-218`), and the continuation prompt is one fixed template
(`rounds.ts:39-49`). DA requires 3 completed rounds before a model may declare `blocked`
(`da:packages/host-tools/src/goal.ts:404-420`). Gates: absent, and DA has the confined PTY to
run them.

### 4.4 The wait barrier

The judge sees the session's live background processes (pid, session id, uptime, recent output,
`watch_patterns`) and returns `wait` when the work is gated on one. The loop parks: no judge
call, no continuation, no turn consumed. A pid/session barrier is capped at 30 minutes,
`wait_for_seconds` carries its own deadline, and a satisfied or dead barrier clears itself
(`goals.md:156-177`, `hermes_cli/goals.py:1363-1441`). A human can set the same barrier with the
`/goal wait` command (`goals.md:170-173`).

**Our state:** shipped in GOL-3 (see `## Landed since pass 1`). The gap it leaves: only the
judge can park — `update_goal` offers `edit | pause | resume | complete |
blocked` and no `wait` (`da:packages/host-tools/src/goal.ts:220-236`), so a reader cannot park a goal on a
job by hand (GOL-6).

## 5. Session timers

`/loop [interval] <prompt> [--times N] [--until <cond>]` re-runs a prompt in the current
session; a wakeup is a normal user-role turn, so the prompt cache is untouched
(`loops.md:9,106`). Cadence is fixed, or **self-paced** — floor 60 s, doubling while the reply's
digest is unchanged up to 900 s (`hermes_cli/loops.py:25-33`, `loops.md:48-62`). A loop ends on
`LOOP_COMPLETE`, `--times N`, an `--until` condition judged by the same `goal_judge` slot,
`/loop stop`, or the `max_ticks` backstop of 100. An active goal **owns** the session: wakeups
defer while the judge says `continue` (`:98-102`). `/heartbeat` is the same mechanism with one
knob: idle-only, missed ticks **coalesce**, minimum 60 s, and a quiet tick may end in `NO_REPLY`
/ `[SILENT]` (`heartbeat.md:44-53`, `hermes_cli/heartbeat.py:20,223`).

**Our state:** absent for both — `grep -rniIl 'LOOP_COMPLETE\|heartbeat' da:packages da:apps
--include=*.ts` returns nothing. DA's only callerless turn is the goal round, which needs a goal
and spends its budget.

## 6. Cron

Four schedule kinds plus natural language on the CLI (`cron-internals.md:22-33`). Each run is a
**fresh session**: no history, and the `cronjob` toolset is disabled so a job cannot schedule
jobs.

### 6.1 Occurrence accounting

The rule: "at-most-once per occurrence, and every occurrence is accounted for — it either runs
(one execution row carrying its `scheduled_instant`), or its skip is logged with a reason"
(`cron-internals.md:170-176`). `next_run_at` advances *before* dispatch with a `pending_slot`
stamp so a crash cannot refire; a later scan restores the stamp once, only when its owner is
provably gone; a `completed` ledger row for the same instant means the slot never runs twice,
while `failed` / `unknown` do not count; past grace collapses the backlog to **one** run. Grace
is half the period clamped to `[120 s, 2 h]` (`cron-internals.md:178-217`,
`cron/jobs.py:947-976`, `cron/occurrences.py:23-96`), every passed-over slot is one `missed ×N`
row (`cron/missed_runs.py:1-11,22-42`), and a fire holds a lease refreshed every 60 s
(`cron-internals.md:229-238`).

**Our state:** absent — `already queued: DSR-D2`, which names "latest-only catch-up" but not
this accounting. The pre-advance stamp is what makes "exactly one run" survive a crash; the
`missed ×N` row is what makes a skip visible.

### 6.2 Admission and delivery are separate facts

Before any agent machinery exists the scheduler validates that the run *can* succeed — key
resolves, skills ready, delivery targets known with credentials, MCP servers resolved. Failure
sets `last_status = blocked_config`, delivers **one** alert and makes **no LLM call**
(`cron.md:91-116`, `cron/scheduler_preflight.py:24-26`). Delivery is its own status: `ok`,
`delivery_queued`, `delivery_failed`, `error`, `blocked_config`. A targeted run hands its
content to a durable queue keyed by `execution_id`; a row whose claiming process died is fenced
`unknown` and **never retried**, booked as `failed` (`cron-internals.md:97-131`,
`cron/delivery_outcome.py:22-28`). A `no_agent` job runs a script and delivers stdout verbatim,
so a watchdog costs no tokens (`cron.md:979-999`).

**Our state:** absent. "The run failed" and "the run succeeded and the result never arrived"
must stay different facts, and `unknown`-never-retried is the only honest answer for a send with
no receipt.

## 7. Webhook ingress

A route carries `events`, a mandatory `secret`, a `prompt` template over the payload, `filters`,
`skills`, `toolsets`, `deliver`, and three mutually exclusive shapes: `deliver_only` (no agent),
`cron_job` (fire an existing job with the rendered prompt as transient context), or an agent run
(`webhooks.md:77-95`). Delivery ids are cached 1 h, so a provider retry is a silent `200`
(`:629`); the V2 digest must be within ±300 s, which is what stops a replay (`:598`).
**Coalescing:** a route declares a `key` template, a 30 s quiet window and a 300 s cap; each
event supersedes the pending one, the group dispatches one run with the latest payload, and
buffered groups are **flushed** on shutdown instead of dropped (`webhooks.md:168-202`,
`gateway/platforms/webhook_coalesce.py:19-24,67-150`, `webhook.py:310`). **Capability scoping:**
runs get a small default toolset (`web_search`, `web_extract`, `vision_analyze`, `clarify`)
because payload fields are third-party text; a wider set is per route and settable only by a
config edit (`webhooks.md:546-583`). "The trust boundary is the agent's capability surface, not
the input channel" (`:647`).

**Our state:** absent — `already queued: LOOP-2`, which DA's Chord socket does not substitute:
there is no HTTP listener at all. LOOP-2 is the prerequisite for this section.

## 8. Candidates

Ranked by (severity × frequency) ÷ effort. Rows marked "rides" are the contract detail to take
**with** a queued row, not a second feature.

| # | id | Candidate | Difference | Evidence (HA → DA) | DA change | E | Risk | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GOL-7 | Judge-failure auto-pause | 3 parse / 5 transport failures pause and name the key; DA continues to the round cap | `goals.py:40-46,1543-1559` → `rounds.ts:344-346` | two durable counters + a refusal in `#act` | S | a flaky provider pauses a healthy goal | **Improve** |
| 2 | DEL-3 | Report whether a steer was consumed | an admitted id is not proof of reading | `delegate_tool_child_run.py:530-537,715-720` → `manager.ts:192-268` | settle reason + tool-result field | S | additive | **Improve** |
| 3 | GOL-2 | Quality gates before the judge | a deterministic exit code outranks prose; failure output becomes the next instruction | `goals.py:48-57,1503-1509` → absent | goal state, driver, goal tool | M | a gate mutates the workspace; needs the caps | **Adopt** |
| 4 | DEL-2 | Settings pin for the child model | makes the planner/worker cost split possible at all | `delegation.md:264-296` → `subagents.ts:101-112` | `settings.subagent`, `subagents.ts` | S | a cheap child under-performs silently | **Adopt** |
| 5 | GOL-6 | A human-settable park | the barrier exists; only the judge may set it | `goals.md:170-173` → `goal.ts:228-234` | one `wait` action on the goal tool | S | a stale job id parks forever without the deadline | **Improve** |
| 6 | DEL-6 | Per-child turn budget with a `truncated` fact | bounds a runaway child; a budget stop is not a completion | `delegate_tool.py:106,608-616` → no key in `settings.subagent` | settings, manager, result type | S | a low cap truncates a long child | **Adopt** |
| 7 | DEL-1 | `output_schema` per child | a fan-out becomes consumable by code; a miss keeps the work | `delegation.md:55-59` → `types.ts:17-29` | `subagent` params, result type | M | the correction turn doubles a child's cost | **Adopt** |
| 8 | DEL-4 | Stall → interrupt → `stalled` fact | a wedged child becomes visible without a wall-clock kill | `delegation.md:443-468` → `types.ts:31-59` | manager monitor + settle reason | M | false positives on a slow local model | **Adopt** |
| 9 | DEL-7 | All-or-nothing fan-out admission | HA refuses the whole batch before a child spawns; DA admits 8 then fails | `delegate_tool_tasks.py:80-86` → `manager.ts:918-940` | reserve all slots, then admit | M | a second tool surface if it needs `tasks` | **Improve** |
| 10 | IDLE-1 | `/loop` with self-paced cadence | a timer-driven turn DA lacks; digest backoff makes idle polling nearly free | `loops.md:48-75,98-102` → absent | new `host-loop` + a client command | M | a second synthetic-turn producer with no arbiter | **Adopt** |
| 11 | IDLE-2 | `/heartbeat` coalescing + silence | missed ticks coalesce; a quiet watch sends nothing | `heartbeat.md:44-53` → absent | the loop state machine | S | surface duplication with IDLE-1 | **Adopt** |
| 12 | SCH-1 | Pre-dispatch validation + wake gate (rides DSR-D2) | a misconfigured job costs one alert, never a model call | `cron.md:91-116,979-999,1336-1358` → absent | scheduler preflight | S | a false `blocked_config` needs an escape hatch | **Improve** |
| 13 | SCH-3 | Occurrence accounting (rides DSR-D2) | "exactly one run" survives a crash; every skipped slot is visible | `cron-internals.md:178-217` → DSR-D2 names catch-up only | scheduler store | M | a wrong owner-liveness test refires a slot | **Improve** |
| 14 | SCH-2 | Run status vs delivery status (rides DSR-D2) | "it ran" and "it arrived" stop being one field | `cron-internals.md:97-131` → absent | job record + delivery queue | M | a second durable store | **Improve** |
| 15 | BRD-1 | Terminal-call contract (rides DSR-D5) | a worker's exit becomes meaningful: one terminal call or a bounded streak | `kanban-worker-lanes.md:76-83` → absent | `team_task_*` + dispatcher | M | the retry loop burns tokens; needs the streak | **Improve** |
| 16 | BRD-2 | Typed block kinds + unblock breaker (rides DSR-D5) | automation stops re-running a permanently blocked task | `kanban.md:421-431,468` → absent | block schema + counter | S | the counter must survive unblock | **Improve** |
| 17 | BRD-3 | Run rows, runtime cap, real idempotency (rides DSR-D5) | attempt history is first-class and a run has a bound | `kanban.md:1369-1379` → absent | board schema | M | do not copy the out-of-transaction check | **Improve** |
| 18 | WH-2 | Untrusted-payload default toolset (rides LOOP-2) | the capability surface is the boundary, not the input channel | `webhooks.md:546-583` → absent | ingress route model | S | a narrowed default breaks a trusted route | **Improve** |
| 19 | WH-1 | Delivery-id cache, replay window, coalescing (rides LOOP-2) | a retry is free, a capture cannot be replayed, a burst is one run | `webhooks.md:168-202,598,629` → absent | ingress route model | M | buffered groups live in memory | **Improve** |
| 20 | GOL-4 | Completion contract + subgoals | gives the judge something checkable; a criterion can be added mid-loop | `goals.md:85-95,121-134` → `rounds.ts:39-49` | goal state, prompt, judge input | M | an over-constrained contract stalls a solvable goal | **Improve** |
| 21 | DEL-5 | `/review` as a forked reviewer | a second pair of eyes seeded from the transcript tail | `delegation.md:340-356` → `subagent_fork` exists | client command or preset | S | value is the briefing, not the tool | **Decide** — command, preset, or nothing |
| 22 | GOL-5 | A `/goal draft`-style contract writer | a one-liner becomes a checkable contract | `goals.md:99-105` → absent | goal command + aux call | S | a second model call for text a human can write | **Decide** — which route |
| 23 | BRD-4 | `scratch` vs `dir:<abs>` workspaces (rides DSR-D5, D8) | a task's workspace is disposable or preserved, per task | `kanban.md:135-137` → D8 queues worktrees only | board schema | S | scratch deletion destroys work unless staged | **Decide** — with D8 |
| 24 | BRD-5 | PR completion contract via `gh` | "done" is gated on remote evidence | `kanban.md:48-95` → no `gh` dependency | completion + a `gh` port | L | a network/auth dependency per completion | **Decide** — is GitHub in scope |
| 25 | BPD-1 | Blueprint catalog over the scheduler | a parameterised job template declared in a skill | `automation-blueprints-catalog.mdx:11-51` → rides DSR-D2 | skills frontmatter + scheduler | M | a second UX surface for one feature | **Decide** — after DSR-D2 |
| 26 | DIV-1 | HA's async durability registry | — | the child is already a durable conversation | none | — | would add a second, weaker log | **Diverge** |
| 27 | DIV-2 | Per-task live transcript log files | — | the committed session log | none | — | a second transcript that is not the log | **Diverge** |
| 28 | DIV-3 | Plugin capability handles for subagent control | — | in-process `Host` methods | none | — | guards a boundary DA does not have | **Diverge** |
| 29 | DIV-4 | Reply path-scanning into attachments | — | `present.ts:271-281` | none | — | path-in-prose is not reconstructable | **Diverge** |
| 30 | DIV-5 | Note-instead-of-turn for an unattended completion | — | `subagents.ts:159-217` | none | — | a notice the model never sees until a human types | **Diverge** |
| 31 | REJ-1 | `batch_runner.py` JSONL fan-out | — | `batch_runner.py:1-40` | — | — | an eval harness, not orchestration | **Reject** |

Verdicts: **adopt 7, improve 13, decide 5, diverge 5, reject 1.**

## Landed since pass 1

| id | Commit | The contract it now honours |
| --- | --- | --- |
| GOL-1 | `7babe17` | One auxiliary judge per settle of an active, armed goal, on the session's own route; the verdict is committed as a `da.goal-verdict` entry **before** the driver acts. `done` completes, `blocked` blocks with the judge's reason, `continue` rounds, `wait` parks or degrades to `continue` when nothing is live (`da:packages/host-goal/src/rounds.ts:183-211,320-428`). |
| GOL-3 | `7babe17` | A `wait` verdict on live jobs persists `{jobIds, waitingSince, waitingDeadline}` on the goal; while it holds the driver admits no round and calls no judge, it clears when every named job is gone, and it blocks the goal at 30 minutes (`da:packages/host-goal/src/state.ts:36-66`, `da:packages/host-goal/src/rounds.ts:270-306`), with the job registry's model-kill settlement as a second wake-up trigger (`da:apps/backend/src/open/runtime.ts:257-275`). |

Both were the pass-1 headline's first and third items. GOL-3 shipped with a second trigger the
pass-1 proposal did not name; GOL-1 shipped with a record-before-act rule it did not have.

## Rejected

- **Gateway delivery modes** (`notify` / `notify+wake` / `wake`), tenants, multi-board, desktop
   toasts — each assumes messaging adapters and multi-profile hosts (`kanban.md:1230-1340`).
- **Chronos managed cron / scale-to-zero** — depends on Nous infrastructure
   (`cron-internals.md:281-321`).
- **Images forwarded into a child's first turn** (8 per task, `delegation.md:107-125`) for a
   capability DA's child path does not have.
- **An LLM auto-decomposer on a triage column** (`kanban.md:800-824`) — that is the
   orchestration DA's user does.
- **A second provider for the judge** (`goals.md:237-248`) — a second key is a dependency
   decision.
- **A separate detached-work concurrency pool** — HA retired it at this pin; one pool is right.

## Open questions

1. **Who owns the idle boundary when two producers want it?** With `/loop` (IDLE-1) DA would
   have two callerless turn producers — the goal round driver and a loop tick — and no arbiter.
   HA's rule is "an active goal owns the session" (`loops.md:98-102`); DA has only
   `conversation.waitForIdle` and `whenBusy: "followUp"`. Still open, and why IDLE-1 is not the
   headline.
2. **A second model route for judgement.** HA's judge is cheap and separate; DA's is the session
   model (`da:apps/backend/src/goal-judge.ts:14-30`). Does GOL-7's pause make a cheap route
   unnecessary?
3. **The round budget.** 256 (`da:packages/host-goal/src/state.ts:30`) against HA's 20. With a
   judge and a failure pause the number matters less; without gates it is still the only bound.
4. **`/loop` vs `/heartbeat` vs both.** They differ by one judge and two rules; both is two
   commands for one mental model.
5. **Does a board worker own its own goal?** HA keeps the two disconnected (`goals.md:24-40`);
   DSR-D5 does not say whether a `team_task` can carry one.

## Where HA's docs and code disagree

- **Fail-open is not the whole story.** `goals.md:193` says "the **turn budget** is the real
   backstop" for a broken judge. The code pauses after 3 consecutive parse failures or 5
   transport failures (`hermes_cli/goals.py:43-46,1543-1559`).
- **`execute_code` for leaf children.** `guides/delegation-patterns.md:204` says leaf subagents
   cannot call it; `delegation.md:386` and `:705` say both roles keep it, and the blocked set
   has no `execute_code` entry (`tools/delegate_tool_toolsets.py:14-22`). The patterns page is
   wrong.
- **`role=` is still not honoured.** `delegation.md:592-593` says `role="leaf"` cannot delegate;
   the argument is accepted and ignored (`tools/delegate_tool.py:226-227,241-245`), so at
   `max_spawn_depth: 2` a child sent as `role="leaf"` delegates.
- **The judge's "~200 output tokens".** `goals.md:248` describes a small call; the request sets
   a 4096-token budget because "200 (the original) reliably truncated it"
   (`hermes_cli/goals.py:34-37`).
- **Not measured:** `_PROTOCOL_VIOLATION_FAILURE_LIMIT` is a streak, not a nudge counter; no
  `kanban.md:602-613` counter was found in `hermes_cli/`.

## Sources

| File | Lines | What it establishes |
| --- | --- | --- |
| `tools/delegate_tool.py` | 98-117, 226-245, 547-560, 568-616, 853-861 | role derivation, heartbeat thresholds, one-shot cap, control actions, `max_iterations` authority |
| `tools/delegate_tool_toolsets.py` | 14-22, 38-65, 96-122 | blocked set, composite expansion, inherited toolsets |
| `tools/delegate_tool_config.py` | 19-29, 87-124, 168-226 | concurrency, one-shot cap, async pool, child timeout, depth, kill switch |
| `tools/delegate_tool_tasks.py`, `delegate_tool_dispatch.py` | 67-121; 257-265, 412-505 | batch admission and schema coercion; units, one slot per call, sync fallback |
| `tools/delegate_tool_child_run.py`, `delegate_tool_tuning.py` | 107-111, 288-330, 355-395, 530-537, 715-720; 3-72 | budget warning, stall tick, late steer; per-task `service_tier` |
| `tools/async_delegation.py` | 44-60, 296-390, 586-645 | retention, `unknown` classification, replay, delivery claim |
| `hermes_cli/goals.py` | 32-57, 798-890, 1363-1475, 1484-1568 | judge prompt, parse, route, barrier, turn order, failure pause |
| `hermes_cli/loops.py`, `hermes_cli/heartbeat.py` | 25-33, 44-72; 20, 223 | cadence constants, stop markers; interval floor, coalescing anchor |
| `hermes_cli/kanban_db.py`, `kanban_db_dispatch.py` | 115, 280, 1225-1234, 3230-3239; 933-936, 1246-1285 | claim TTL, idempotency race, block breaker; violation streak |
| `tools/kanban_tools.py` | 271-296, 449-511, 744-748, 821-836, 860-863 | `expected_run_id`, goal-mode gates |
| `cron/occurrences.py`, `cron/jobs.py`, `cron/missed_runs.py` | 23-96; 947-976; 1-42 | occurrence identity, restore-once, grace; catch-up and `missed ×N` |
| `cron/delivery_outcome.py`, `cron/scheduler_preflight.py` | 22-28; 24-26 | `unknown` → `failed`; `blocked_config` markers |
| `gateway/platforms/webhook_coalesce.py`, `webhook.py` | 19-24, 67-150; 310 | coalescing rules, flush on shutdown |
| `website/docs/user-guide/features/delegation.md` | 11, 55-59, 186-209, 264-296, 340-356, 377-386, 443-468, 588-616, 684-691 | delivery, schema, routing, review, toolsets, stall, one-shot cap, durability |
| `website/docs/user-guide/features/goals.md`, `loops.md`, `heartbeat.md` | 24-40, 85-203, 237-248; 48-102; 44-53 | contract, gates, barrier, budget; cadence and goal ownership; coalescing |
| `website/docs/user-guide/features/kanban.md`, `kanban-worker-lanes.md` | 131-139, 421-431, 468, 577-616, 1369-1379; 55-83, 131-138 | states, breaker, exit codes, runs; lineage fence, terminal contract, TTL |
| `website/docs/developer-guide/cron-internals.md` | 97-131, 170-238 | status split, occurrence contract, fire claim |
| `website/docs/user-guide/messaging/webhooks.md` | 77-95, 168-202, 546-583, 598-647 | route model, coalescing, toolsets, replay window |
| `website/docs/guides/delegation-patterns.md` | 197-204 | the `execute_code` claim that contradicts the reference |
| `da:packages/host-goal/src/{judge,rounds,state}.ts` | 15-111; 39-49, 171-428; 30-66 | judge protocol, driver order, verdict record, barrier, constants |
| `da:apps/backend/src/{goal-judge,host,open/runtime}.ts` | 14-143; 344-361; 233-275 | judge route and bound, its wiring, the park's second trigger |
| `da:packages/host-tools/src/{index,subagent,goal}.ts` | 565-576; 12-30; 228-234, 404-420 | child-excluded registrations, no per-child model, goal actions and blocked floor |
| `da:packages/host-subagent/src/{manager,types}.ts`, `da:apps/backend/src/subagents.ts` | 455-485, 918-940; 17-109; 101-112, 159-217, 256 | depth and slot refusal, result and start spec; inherited model, notice delivery |
| `da:packages/contracts/src/settings.ts`, `da:packages/host-jobs/src/definition.ts` | 170-175, 360-369; 192-232 | `maxDepth` / `maxActiveSubagents`; the job roster a park reads |
| `da:docs/roadmap.md` | 45-51, 55 | LOOP-1..3, DSR-D2, DSR-D5, D8 as queued rows |
