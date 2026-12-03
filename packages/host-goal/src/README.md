# Goal Source

## Overview
The goal capability: the durable `da.goal` document, the human `/goal` command, the auxiliary goal
judge and the automatic round driver. The goal is durable conversation state, but process
activation is deliberately process-local, so a reopened session starts disarmed
(`state.ts`, `provider.ts`).

## Interface
- `Goal` (`definition.ts:Goal`): `bind`, `view`, `create`, `edit`, `pause`, `resume`, `complete`,
  `wait`, `clearWait`, `block`, `clear`, `recordRoundStarted`, `recordJudgeOutcome`,
  `activationOf`, `disarm`, `command`; plus `GoalRuntime`, `GoalContext` and `GoalRef`.
- `GoalVerdict` is `done | continue | blocked | wait`; `GoalJudge` answers a `GoalJudgement`
  (`failure: parse | transport`, optional `route`); `GoalGateRunner` answers a typed
  `GoalGateResult` whose `GoalGateFailureCode` is `exit | timeout | refused | runner-failed |
  over-cap` (`definition.ts`).
- `GoalDoc` (`kind: "da.goal"`, conversation scope, latest-only, fork `"current"`), `StoredGoal`,
  `GoalBarrier`, `GoalRoundEntryData`, `GoalVerdictEntryData`, `GoalError`, `readGoal`,
  `goalViewOf`, `decodeStoredGoal`, `committedRoundOf` (`state.ts`).
- Constants: `GOAL_DEFAULT_MAX_ROUNDS` 256, `GOAL_BLOCKED_AFTER_ROUNDS` 3,
  `GOAL_JUDGE_PARSE_FAILURE_LIMIT` 3, `GOAL_JUDGE_TRANSPORT_FAILURE_LIMIT` 5,
  `GOAL_GATE_TIMEOUT_MS` 300000, `GOAL_GATE_OUTPUT_MAX_BYTES` 3072,
  `GOAL_GATE_COMMAND_MAX_CHARS` 4096, `GOAL_WAIT_TIMEOUT_MS` 1800000 (`state.ts`).
- `/goal` grammar: `GOAL_USAGE`, `parseGoalCommand` (`show`, `create`, `edit`, `invalid-edit`,
  `pause`, `resume`, `clear`), `phaseLabel`, `renderGoal` (`command.ts`).
- `GoalProvider` (`provider.ts`) implements `Goal` over `harness.commit`; `GoalRoundDriver`
  (`schedule`, `dispose`), `renderGoalRoundPrompt`, `renderGateFailure`, `GoalDriveOutcome`,
  `GoalLiveJob`, `GoalRoundDriverOptions` (`rounds.ts`).
- Judge protocol: `GOAL_JUDGE_SYSTEM_PROMPT`, `GOAL_JUDGE_MAX_TOKENS` 256,
  `GOAL_JUDGE_TIMEOUT_MS` 30000, `GOAL_JUDGE_REASON_MAX_CHARS` 500, `goalObjectiveWindow` (2,000
  chars), `renderGoalJudgePrompt`, `parseGoalVerdict`, `readLastAssistantText` (`judge.ts`).
- Subdirectories: none — every module in this directory is a direct file.

## Invariants
- `da.goal` has exactly one writer and is durable; activation is process-local and never persisted.
  `create`/`resume` arm; `pause`, `complete`, `block`, `clear`, a stop and a reload disarm
  (`state.ts`, `provider.ts`).
- Every mutation is compare-and-set on `{id, revision}` and increments the revision; a stale ref is
  `GOAL_REVISION_STALE` (`state.ts:requireRef`, `provider.ts:GoalProvider`).
- `create` is refused while a non-complete goal exists; `edit` requires at least one field and
  refuses a complete goal; `resume` refuses an exhausted round cap; `block` requires an active goal
  and non-empty code and message; `wait` requires one or more job ids and a finite deadline; pause,
  resume and complete drop the barrier (`provider.ts:GoalProvider`).
- `recordRoundStarted` accepts only the next round (`roundsStarted + 1`) on an active goal, and
  both producer-note methods leave the revision unchanged (`provider.ts:GoalProvider`,
  `definition.ts:Goal`).
- Judge counters are consecutive-failure counters: a failure kind raises its own and clears the
  other, and a usable reply clears both (`provider.ts:recordJudgeOutcome`).
- The committed round entry is the truth: `readGoal` raises `roundsStarted` to the newest
  `da.goal-round` entry, and the in-transaction scan does the same before a cap decision
  (`state.ts:committedRoundOf`, `state.ts:readGoal`).
- The driver admits one round at a time per conversation, starts only at quiescence, re-runs a
  remembered schedule, and re-reads the durable goal for every decision
  (`rounds.ts:GoalRoundDriver`).
- While a barrier holds no round is admitted and no judge runs; a live job keeps waiting, an expired
  deadline blocks with `wait-timeout`, and an empty barrier clears itself
  (`rounds.ts:GoalRoundDriver`).
- The judge runs only from the first admitted round; the gate runs first and a failing gate skips
  the judge and becomes the next round's instruction; a judge failure is fail-open `continue`
  until its limit pauses the goal; a verdict is committed before it is acted on, and an uncommitted
  verdict acts on nothing (`rounds.ts:GoalRoundDriver`).
- `done` completes the goal, `blocked` blocks with `judge-blocked`, `wait` with no live job
  degrades to `continue`, and an exhausted cap blocks with `round-limit`
  (`rounds.ts:GoalRoundDriver`).
- A malformed document decodes as "no goal", never a throw; a blocked goal must carry its reason in
  command output (`state.ts:decodeStoredGoal`, `command.ts:renderGoal`).

## Side Effects
- Commits the `da.goal` document through the harness; the round driver submits a `da.goal-round`
  input and commits a `da.goal-verdict` entry before acting (`provider.ts`, `rounds.ts`).
- Calls the auxiliary judge and the host gate runner, starts the round through
  `conversation.submit`, and waits for quiescence (`rounds.ts:GoalRoundDriver`).
- Keeps an in-memory activation map keyed by conversation id; writes no files or settings
  (`provider.ts:GoalProvider`).

## Verification
- Run: `pnpm --filter @durable-agents/host-goal test`
