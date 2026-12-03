# DSH policy and interaction

How deepseek-harness (DSH) asks the human for permission, asks a question, holds a plan, runs a goal and fires a
scheduled prompt — and where this repository stands. Citations are repo-relative to the DSH checkout unless they
name `da:`. Read [README](./README.md) first.

Most of this scope is already a port: the sandbox profiles, escalation ladder and marker strings, and the goal
round prompt, cap and authority model are upstream's verbatim. The new deltas are few, and one of them reverses
an assumption worth stating up front — **DSH's permission presets gate fewer tools than ours, not more**.

## 1. Approval is a question, not a document

`ApprovalOutcome` is a closed four-value union — `allowed-once | rejected | cancelled | unavailable` — and every
caller fails closed unless it is `allowed-once` (`packages/interaction/user-approval/src/index.ts:56`,
`docs/subsystems/approval.md:21-28`). The service refuses a request outside an open turn so the audit pair stays
inside the commit/replay boundary (`user-approval/src/index.ts:242-248`).

The outcome ladder is ordered, and the order is the contract:

| Situation | Outcome | Why the order matters |
| --- | --- | --- |
| signal already aborted | `cancelled` (`:295`) | never asks a question whose answer cannot be awaited |
| `never` policy | `rejected` **before** answerer dispatch (`:296-301`) | a late `prepend` listener cannot bypass policy |
| answerer missing, throwing or rogue | `unavailable` (`:306-323`) | fail closed, never open |
| abort during the wait | `cancelled` (`:320-323`) | |

Answerers are a scope-filtered waterfall on `approval/request`; the first to return an outcome claims the single
decision slot. `ApprovalRequest` carries `agent`, `toolName`, optional `callId`, `reason`, `signal` and
deliberately omits arguments (`docs/subsystems/approval.md:53`). The ask and the decision are appended as
log-only `approval/asked` + `approval/decided` events, outside the model transcript
(`approval.md:5,11`). **The wait itself is process-owned**: nothing durable represents "a run is parked"; the
durable records are the audit pair and the caller's own tool result. That is the same shape as our broker
(`da:packages/host-interaction/src/decisions.ts:33-49`), which is why the audit pair is the one part worth
taking (candidate 4).

## 2. Permission presets, and the counter-intuitive finding

A DSH preset is `{ sandbox, approval, name?, description? }` written through two independent setters; `custom` is
derived when the knobs match no entry and is never a switch target; `permission/preset` is a log-only selection
event so a still-matching choice survives shared bundles
(`packages/interaction/permission-presets/src/index.ts:73,343-360,399-416`,
`docs/subsystems/permission-presets.md:9`). The shipped bundle configures `read-only/ask`,
`workspace-write/ask`, `danger-full-access/never` (`packages/bundle/base/cordis.patch.yml:264-278`).

**The `ask` policy only decides asks somebody makes.** The tool pipeline resolves a `kind: 'ask'` pre-execute
decision through `ctx.approval` (`packages/core/tools/src/pipeline.ts:422-470`), and in the base bundle the only
producer is sandbox escalation (`packages/sandbox/sandbox/src/escalation.ts`) — plain `write`/`edit`/`bash`
never ask. DSH knows this: the bash tool carries `TODO(permissions): deployment policy belongs in
tools/pre-execute` (`packages/shell/tool-bash/src/index.ts:9`).

**Do not adopt DSH's preset vocabulary believing it gates writes more strictly; it gates fewer things than
ours.** We gate a named mutating tool set on every call (`da:packages/host-tools/src/permission.ts:111`,
`permission-gate.ts:70-135`). Our `read-only | ask | auto` presets in one durable per-session document remain the
stronger contract: a persistent grant is a visible preset switch, never an `always` label inside an approval
prompt, so nothing silently widens authority mid-call.

## 3. Questions: two contracts

A blocking ask is a waterfall like approval. A **timed** ask runs a bounded foreground window and, when it
closes, returns `{ pending: true, callId }` — "pending, not a skipped answer"
(`packages/interaction/tool-ask-user/src/timed.ts:25-42`, `docs/subsystems/user-questions.md:147-153`).

The question then stays answerable through a durable `userQuestions` session projection that folds the logged
`tool/call` and `tool/result` into `open | continued | settled`
(`packages/interaction/user-questions/src/projection.ts:82,224-291`); it tracks only calls whose request header
declared the timed schema (`user-questions.md:158`). A late reply is a queued `user/message` with
`source: user-question-reply` and an `answer_to_pending_question` payload that wakes the agent; `answer()` returns
false for an open or unknown call, `REPLY_QUEUED` for a second reply even after a restart, `BAD_ANSWER` for an
incomplete batch (`user-questions/src/index.ts:157-190`, `user-questions.md:204`). The foreground timer is held by
a Client *claim*: while an answer UI holds the stream the host timer is not scheduled, and after the last claim
leaves the original deadline resumes (`user-questions/src/timed-wait.ts:38-83`). Delegated callers are rejected at
the seam (`DELEGATED_CALLER`) — we instead never offer the tool to a child (`childExcludedTools`), which is the
better shape.

A **skip is a first-class per-question outcome** with fixed model guidance: an empty `selected` with no `custom`
means "continue without it, do not ask again, do not treat the skip as permission"
(`tool-ask-user/src/timed.ts:27-29`). Ours breaks the loop on the first skip, fills the rest empty, and never
teaches skip semantics (`da:packages/host-tools/src/ask-user-question.ts:118-122,186-192`) — candidate 3.

## 4. Plan is guidance with a reviewed exit

An approval records a *silent pending exit*, appended at the next accepted in-turn pre-step, so plan guidance
survives the rest of the current tool batch. A keep-planning answer is a failed call carrying feedback; a
*dismissed* review returns `{ approved: false }` and concludes the turn; a missing channel or a service reload
during review fails the call (`docs/subsystems/plan.md:33`, `packages/plan/plan-mode/src/index.ts:298-345`). The
exit tool is disclosed progressively from the first step whose selected state is active (`plan.md:33`).

**Our state:** `da.plan-review` makes a pending review survive a reload
(`da:packages/host-tools/src/exit-plan-mode.ts:55`), which is stronger than DSH's intent-tagged question; the
progressive disclosure was answered by the user — keep the tool offered in every top-level session and refuse a
call while the mode is off. Two consequences of our durability are local defects, not DSH gaps: a stale pending
review after a Stop or a restart (§7.1), and the missing turn-conclude seam that makes DSH's "dismissed review"
unavailable to us (rejected below).

## 5. Goal is at parity

Phases `active|paused|blocked|complete`, compare-and-set on every mutation, process-local `activation` never
persisted, a `blockedReason { code, message }`, and `roundsStarted` derived from admitted `user/message` sources
(`packages/goal/goal/src/types.ts:45-95`, `docs/subsystems/goal.md:7-45`) — all shipped as AD1. Two extras:

- **Authority is checked at execution.** `edit`/`pause`/`resume`/`clear` require a direct human turn on a runtime
  root, and `complete`/`blocked` require a direct human turn or the exact admitted round
  (`packages/goal/tool-goal/src/authority.ts:90-120`; our port `da:packages/host-tools/src/goal.ts:189-200,378-392`).
- **An autonomous terminal round injects a closing instruction** (`<goal_complete>`/`<goal_blocked>`) through
  `ToolRunContext.deferContext()` (`packages/goal/tool-goal/src/wrapup.ts`). We have no equivalent seam — that is
  AD1-R1, already a residual with its trigger.

One goal behaviour is **not** at parity and is a local race, not a port: the round driver does not claim the idle
phase before admitting a round. See [agent-loop-and-scopes.md](./agent-loop-and-scopes.md) §7.1.

## 6. Sandbox

Profiles, the denial/runner-failure dialects, the escalation ladder and every marker string are upstream's
verbatim (`da:packages/host-sandbox/src/escalation.ts`, `profiles.ts`). One deliberate divergence: we hold **one
global mode** with file tools confined in every mode, where DSH folds a per-session `sandbox/mode` into a preset
(`da:packages/host-sandbox/src/policy.ts:6-13`). For one local user the mode is a Settings choice, not a side
effect of a picker; the cost is that two sessions cannot hold different modes. `additionalWritableRoots` is B10;
Landlock and Windows ACL rungs were rejected for the gate as DSHP-7.

## 7. Schedule — the host-owned scheduler

`@durable-agents/host-schedule` owns the session-scoped `da.schedule`, seven timing kinds
over `rrule`, bounded delivery receipts, latest-only catch-up and one recomputed timer. The
app admits each prompt as a committed `da.schedule-delivery` notice into an existing session
or a newly created session in the selected workspace. Four model tools create/list/view/edit;
the header popover reads global state and offers Run now and Delete. The host must be running.

The retired notes corpus (git history)
owns the selected deviations: cron converts to one exact RRULE or refuses; calendar rules use
one explicit host zone conversion (gap skip, earlier overlap); admission and root receipt are
separate commits, giving at-least-once rather than an exactly-once guarantee; archive ends
tasks instead of deleting their history. The shared host operation lane orders admission
with edits and archive/delete. The implementation validates durable state before resume and
coalesces queued schedule entries by task id, independently of a receipt.

The reference shape is DSH's standalone tasks: seven kinds and targets `session`, `new_once`,
`new`; one recomputed `setTimeout` (`packages/schedule/schedule/src/runtime.ts:1,66,221`),
a 60-second delivery floor (`:31,291`, `domain.ts:42`), latest-only catch-up retaining the
committed occurrence (`domain.ts:620-700`, `docs/subsystems/schedule.md:51`), coalescing for
reused targets (`schedule.md:127`), inbox-before-receipt durability and archive deleting active
tasks (`schedule.md:131`). Its model tools are `schedule_create/list/view/edit`
(`packages/schedule/tool-schedule/src/index.ts:372-446`).

## 8. Candidates

1. **Scheduled reminders as a run trigger (landed; see §7).** The
   2026-11-05 decisions round (retired notes corpus, git history)
   selected all seven kinds over `rrule`, existing/new targets, delivery history, one timer and
   latest-only catch-up. The scheduler package, app delivery port, model tools and header
   popover implement that shape. This is not LOOP-2 webhook ingress. The owning design states
   exact cron refusals, search bounds, crash windows and the requirement for a running host.
2. **The durable half of a timed question.** LOOP-3 names "a timed `ask_user_question` that expires". DSH's
   contract is larger: after expiry the call returns `{ pending: true, callId }`, the question stays answerable
   from the log, and a later reply is a queued user message that settles it. *Evidence:*
   `tool-ask-user/src/timed.ts:154-170,25-42`; `user-questions/src/index.ts:221-260,157-190`;
   `projection.ts:82,224-291`; `timed-wait.ts:38-83`. *Lands:* `da:packages/host-interaction` (a durable question
   entry and its fold, plus a late-reply submission), `da:packages/contracts/src/question.ts` (a `pending` result
   arm and a question view), `da:packages/host-tools/src/ask-user-question.ts`, the `client-chat` seat card.
   *Difference:* a question asked while the reader was away can still be answered. M / risky — our broker is
   deliberately process-owned, so this reverses one documented choice; two settlement paths need one idempotent
   answer contract, and restart survival means a projection over committed entries. **Decide with LOOP-3:** if
   LOOP-3 lands timer-only, this is its named follow-on.
3. **A skipped question must not cancel the rest of the batch, and the model must be told what a skip means.**
   Continue the loop on a skip instead of filling the remaining ids empty, and put the skip sentence in both the
   tool description and the result text: continue without it, do not ask again, do not treat it as permission.
   *Evidence:* `tool-ask-user/src/timed.ts:27-29`; ours
   `da:packages/host-tools/src/ask-user-question.ts:118-122,186-205`. *Lands:* that one file, no wire change.
   *Difference:* one skipped question no longer discards the answers to the others. S / low — the all-skipped
   result stays `isError` (a recorded local choice), so the guidance text carries "not a refusal", and the
   skipped-path test pins that shape but not the break (`da:packages/host-tools/src/index.test.ts:1140-1194`).
4. **A log-only approval audit pair.** Append one `asked` and one `decided` entry per approval, outside the
   transcript, so a parked call's question and outcome are reconstructable. *Evidence:*
   `user-approval/src/index.ts:242-260`, `docs/subsystems/approval.md:5,11,21`. *Lands:*
   `da:packages/host-tools/src/approval-sequence.ts:77-108` already owns the one sequence both the permission gate
   and the sandbox escalation call: commit the request after `addApproval` and the decision before
   `writeSessionStatus(..., "running")`; `host-interaction` stays process-owned. *Difference:* a restarted session
   can say what a run was waiting for — today `da.session-status` records *that* it parked, never what for. S /
   low: log growth with no reader yet, and a transcript row would be a separate decision.
5. **One card for a multi-question ask.** DSH takes `questions[]` and answers one `answers[]` batch per call; we
   park one interrupt per question (`da:packages/host-tools/src/ask-user-question.ts:146-192`,
   `da:packages/contracts/src/question.ts`), with `index`/`total` fields that exist only to sequence them.
   *Evidence:* `docs/subsystems/user-questions.md:90-100`. *Lands:* `contracts/src/question.ts` (a question set
   with one answer batch), `host-interaction` (one wait per call), `client-chat`'s seat as an N-step form.
   *Difference:* one card instead of three interrupts. M / **needs a UI decision** — it reverses the shipped seat
   order ("one question at a time, each question is its own interrupt",
   `da:packages/host-tools/src/ask-user-question.ts:16-19`), while the model-visible payload is already identical.
6. **Plan policy as a derived prompt section, not an instructions mirror.** (Landed — DSR-D4, `95f1b3a0`.) DSH
   renders the `plan:policy` section from the logged mode (`packages/plan/plan-mode/src/index.ts:197-203`). Ours
   renders the policy from the logged mode: the `plan-policy` section reads the provider's
   `PlanModePolicyMirror` (`da:apps/backend/src/host-prompt.ts:121-126`;
   `da:packages/host-plan/src/state.ts:111-123`), and `reconcile` only clears a retired instruction or offer
   filter (`da:packages/host-plan/src/provider.ts:82-102`) — the instruction mirror, its crash window and
   `request-repair.ts` are gone (`provider.ts:27-30`). *Lands:* `host-plan` plus the app prompt registration.
   *Difference:* the model text is unchanged, but the crash window, the repair path and the K2-R2 fork mismatch
   are gone.
7. **An approval with no reader resolves `unavailable` instead of parking.** DSH's ladder has an explicit
   `unavailable` outcome for a missing answerer and fails closed (`user-approval/src/index.ts:306-323`); our
   broker parks a wait and waits for a decision that may never come when no client is attached. *Lands:*
   `da:packages/host-interaction` (a no-reader arm beside the child-session refusal already in
   `da:packages/host-tools/src/permission-gate.ts`) and the refusal's reason text. *Difference:* an unattended run
   fails with a reason instead of waiting forever. S–M / medium — it needs a fact for "is a reader attached", and
   a false negative would turn a slow page into a failed run.

## 9. Local defects found while surveying

These are not DSH gaps; they are consequences of our own durability that the survey surfaced. They need a repair
decision, not a port.

1. **A stale pending plan review.** The review document is durable but its wait is process-owned: a Stop during
   the review, or a host restart, leaves `status: "pending"` with no wait
   (`da:packages/host-tools/src/exit-plan-mode.ts:169-172` versus `da:packages/host-interaction/src/decisions.ts:128-140`).
   The seat still renders the card (`da:packages/client-chat/src/ui/chat-composer-seat.tsx:34`) and a decision
   throws `UnknownDecisionError` (`da:apps/backend/src/wire/policy.ts:144`). Fix: an open/present-time stale rule
   that resolves a pending review whose wait no longer exists.
2. **Stale copies that still claim plan mode holds writes.** `da:packages/contracts/src/permission.ts:5` says
   "there is no sandbox here" (host-sandbox shipped 2026-10-26); `da:packages/contracts/src/plan.ts:4-9` still
   describes the removed hold, `da.plan-grant` and the 12-hour TTL; and the command copy in
   `da:packages/client-chat/src/ui/chat-commands.ts:35` and `da:packages/client-chat/src/ui/plan-command.ts:65`
   still tells the reader that plan mode holds writes. All four contradict the shipped tree.

## 10. Rejected

- **Landlock and Windows ACL rungs, `partial` enforcement**: a native launcher dependency and a Windows host we do
  not support; already rejected for the gate as DSHP-7.
- **`additionalWritableRoots` and `SANDBOX_INVALID_ROOT`**: B10, a decision row.
- **`permissionPresets.registerAuto`, `catalog-changed`, derived `custom`**: a Cordis contribution surface;
  `custom` has no meaning with one knob and we have no second contributor.
- **`displayReason` locale objects, `/plan` message steering, the `/permission` row**: i18n plumbing; D2 owns the
  row. A top-level `'never'` approval policy is just `read-only` here.
- **Goal wrap-up context**: AD1-R1, gated on an admission seam inside a tool result; Pi 1.5.0's `ToolExecutionApi`
  has no `deferContext` equivalent, so it is a Pi request, not a port.
- **Plan dismissal that concludes the turn**: Pi exposes no turn-conclude call; our Discuss ("returns the plan to
  the composer", `da:packages/client-chat/src/ui/chat-plan-review.tsx:133-136`) is the same reader intent without
  a seam.
- **`guard/timeout-policy`**: a `TOOL_TIMEOUT` wrapper would turn a deliberate park into an error; `wait_agent`
  already takes a bounded timeout and LOOP-3 owns the question wait.
- **Progressive `exit_plan_mode` disclosure**: answered by the user — offered in every top-level session, refused
  while the mode is off.
- **Scheduler SQLite and delivery-history paging** remain unadopted. The seven timing kinds and
  committed notices are implemented by §7; the durable document retains twenty receipts per task.

## 11. Decisions this page cannot make

1. **LOOP-3 scope:** timer only, or the full continued-question contract? If the latter, the row must name the
   projection and the late-reply message, or the work will stop at "the tool returns pending".
2. **The stale plan review** needs a repair rule (invalid at open, or resolved at present), and the four stale
   copies need a correction.
3. **The plan-policy rewrite** (candidate 6) reverses the shipped mirror mechanism; it is a simplification the
   user must approve, not a parity fix.
4. **An unattended approval** (candidate 7) needs a rule for "no reader": fail closed, or wait with a visible
   banner?
