# @durable-agents/host-goal

## Overview
The goal document, the `/goal` command and the round driver (`Goal`). A goal is durable
conversation state; the process activation that lets a live host drive it is deliberately
process-local, so a reopened session starts disarmed.

## Interface
- Package export map: `types` and `default` point at `./src/index.ts`; there is no build emit
  (`package.json`).
- Exported surface (`./src/index.ts`): `GoalProvider`, `GoalDoc`/`StoredGoal`/
  `GoalRoundEntryData`/`GoalVerdictEntryData`/`readGoal`/`goalViewOf`/`GOAL_ROUND_ENTRY_KIND`,
  the `/goal` command (`parseGoalCommand`, `GOAL_USAGE`, `renderGoal`, `phaseLabel`), the
  `GoalRoundDriver`/`renderGoalRoundPrompt`/`renderGateFailure`, and the
  `Goal`/`GoalContext`/`GoalCreateRequest`/`GoalEditRequest`/`GoalRef`/`GoalRuntime` types.
- Also exported for the judge and gate seams: `GoalJudge`, `GoalJudgeInput`, `GoalJudgement`,
  `GoalGateRunner`, `GoalGateRequest`/`GoalGateResult`/`GoalGateFailure`, the verdict union
  `GoalVerdict`, the `GoalBarrier` type, and the judge/gate/wait bounds (`src/definition.ts`,
  `src/state.ts`, `src/judge.ts`).
- Extension point: the `Goal` interface — `openHost` constructs the one provider and passes it to
  the goal tools and the round driver (`src/definition.ts`).
- Code home: [src/README.md](./src/README.md).

## Invariants
- No `settings.json` and no environment read. The constants `GOAL_DEFAULT_MAX_ROUNDS` and
  `GOAL_BLOCKED_AFTER_ROUNDS` live in `src/state.ts`; an optional `maxGoalRounds` resolves to
  `GOAL_DEFAULT_MAX_ROUNDS` (the deployment default) when omitted (`src/provider.ts`).
- Depends only on `@durable-agents/contracts` and pi-durable; it imports no Chord and no host
  package (`package.json`).
- The goal tools that call this interface live in `host-tools`; the goalbar UI lives in
  `apps/web`. This package constructs no UI and exposes no tool.
- `da.goal` is latest-only, conversation-scoped and has exactly one writer; every mutation is
  compare-and-set on the revision and every mutation increments it (`src/state.ts:GoalDoc`,
  `src/provider.ts`).
- A goal document that this version cannot decode reads as "no goal", never a throw; a malformed
  value can only come from a future or hand-edited incarnation (`src/state.ts:decodeStoredGoal`).
- The newest committed `da.goal-round` entry is the round truth; the document counter is a
  producer note raised to that entry when read (`src/state.ts:committedRoundOf`, `readGoal`).
- Activation is process-local and never durable: `create`/`resume` arm, `pause`/`complete`/
  `block`/`clear`/`disarm` and a reload disarm (`src/provider.ts:GoalProvider`).
- A parked goal stays `active`; the barrier is a field beside the phase, not a phase
  (`src/state.ts:GoalBarrier`).

## Side Effects
- Commits the `da.goal` document through the harness; the round driver submits `da.goal-round`
  inputs and commits `da.goal-verdict` entries before acting on them (`src/provider.ts`,
  `src/rounds.ts`).
- Calls the auxiliary judge and the host gate runner, and waits for conversation quiescence before
  admitting a round (`src/rounds.ts`).
- Keeps an in-memory activation map keyed by conversation id; writes no files and no settings
  (`src/provider.ts`).

## Verification
- Run: `pnpm --filter @durable-agents/host-goal test`
