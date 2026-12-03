# Interaction Source

## Overview
The approval, question and plan-review wait broker. Pending waits belong to a live call or tool task and
die with it, so nothing here is durable except the plan review's own transcript card that the tool
writes. One pending request per session is presented at a time; a second queues behind the first
(`definition.ts`).

## Interface
- `Decisions` (`decisions.ts`) is the process-owned provider; `UnknownDecisionError`
  (`errors.ts`) is the stale-card refusal; `InteractionBroker` and `QuestionAnswer` are exported
  from `index.ts`.
- `InteractionBroker` (`definition.ts`): `bind(publish)`, `publish(sessionId)`, `addApproval`,
  `pendingApproval`, `resolveApproval`, `addQuestion`, `pendingQuestion`, `answerQuestion`,
  `addPlan`, `pendingPlan`, `resolvePlan`, `forget`.
- Answer types: `ApprovalDecision` (`approved`, optional `feedback`), `QuestionAnswer` (`optionIds`,
  optional `answer`), `PlanDecision` (`decision`, optional `feedback`); `Publish` is
  `(sessionId) => Promise<void>` (`definition.ts`).
- Request inputs: `ApprovalRequestInput` (`sessionId`, `toolName`, `callId`, `summary`),
  `QuestionRequestInput` (`sessionId`, `prompt`, optional `header`/`detail`/`ownAnswer`/`index`/
  `total`, `options`, `multiple`) and `PlanRequestInput` (`sessionId`, `reviewId`, `markdown`)
  (`definition.ts`).
- Subdirectories: none — `index.ts`, `definition.ts`, `decisions.ts` and `errors.ts` are the
  whole directory.

## Invariants
- `addApproval`/`addQuestion` return the presented view plus its wait; a resolver settles the id and
  returns `false` when the id is not pending, so a stale card changes nothing
  (`decisions.ts:Decisions`).
- One pending approval and one pending question are drawn per session at a time; a second request
  queues, and the host's decision command publishes the next (`decisions.ts:Decisions`).
- `pendingPlan` returns the first plan review a session is waiting on; `addPlan` keys the wait by
  the caller's `reviewId` (`decisions.ts:Decisions`).
- Tool approval callers park their run; the pre-run checkout admission uses the same broker and explicit publish without writing run status (`definition.ts:InteractionBroker`).
- `forget` drops an unsettled request from the waiting call or tool's own `finally`; it never resolves the
  wait and never publishes (`definition.ts:InteractionBroker`, `decisions.ts:Decisions`).
- A decision request is not a durable commit, so the presentation refresh is bound through
  `bind(publish)` rather than a document frame; the broker keeps no module-level registry and the
  host constructs the one process-owned instance (`definition.ts`, `decisions.ts`).
- Ids are `apv-<base36 time>-<hex>` and `qst-<base36 time>-<hex>` (`decisions.ts:newId`); a resolver
  answers `false` for an id it does not own, and the host raises `UnknownDecisionError` before any
  state changes (`errors.ts`).

## Side Effects
- Holds pending waits only in process memory: approval/question/plan maps plus per-session order
  queues (`decisions.ts:Decisions`); it writes no files and opens no network connection.
- Invokes the bound `publish(sessionId)` to re-present a session after a decision request changed
  (`decisions.ts:Decisions.publish`).
- Generates ids with `crypto.randomBytes` (`decisions.ts:newId`).

## Verification
- Run: `pnpm --filter @durable-agents/host-interaction test`
