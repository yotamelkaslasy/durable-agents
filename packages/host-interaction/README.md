# @durable-agents/host-interaction

## Overview
The approval, question and plan-review wait broker. A pending wait belongs to a live call or tool task and
dies with it; a decision request is shown by re-presenting the session, not by a durable write.

## Interface
- Package export map: `types` and `default` point at `./src/index.ts`; there is no build emit
  (`package.json`).
- Exported surface (`./src/index.ts`): `Decisions` (the process-owned pending-wait registry),
  `UnknownDecisionError`, and the `InteractionBroker`/`QuestionAnswer` types.
- `InteractionBroker` methods (`src/definition.ts`): `bind(publish)`, `publish(sessionId)`,
  `addApproval`, `pendingApproval`, `resolveApproval`, `addQuestion`, `pendingQuestion`,
  `answerQuestion`, `addPlan`, `pendingPlan`, `resolvePlan`, `forget`.
- Extension point: the `InteractionBroker` interface. `Decisions` is the one implementation
  `openHost` constructs, and the wait tools (`ask_user_question`, `exit_plan_mode`) consume it
  (`src/definition.ts`, `src/decisions.ts`).
- Code home: [src/README.md](./src/README.md).

## Invariants
- No configuration: this package reads no settings, no environment and no file
  (`package.json`, `src/decisions.ts`).
- The plan-mode hold and approval-round state are `host-plan`'s; the tools that park a wait live
  in `host-tools`. It keeps no module-level registry and the host constructs the one process-owned
  instance (`src/definition.ts`, `src/decisions.ts`).
- One pending approval and one pending question are drawn per session at a time; a second request
  queues and the first caller's settle publish presents the next (`src/decisions.ts`).
- A resolver settles only a pending id and answers `false` otherwise, so a stale card changes
  nothing; `UnknownDecisionError` is the one refusal the host throws before any state change
  (`src/errors.ts`).
- A wait is never durable: showing it after a host restart would be a lie the page cannot act on
  (`src/definition.ts`).
- The pre-run checkout admission is the status-free approval caller: it publishes a card on the submit call, not a parked run (`src/definition.ts`).
- `forget` drops a request without settling it, from the waiting call or tool's own `finally`; the plan
  review's transcript card is the only durable artifact, and the tool writes it
  (`src/definition.ts`, `src/decisions.ts`).

## Side Effects
- Holds pending waits only in process memory; it writes no files and opens no network connection
  (`src/decisions.ts`).
- Invokes the bound `publish(sessionId)` so the host re-presents the session after a decision
  request changed (`src/decisions.ts`).
- Generates request ids with `crypto.randomBytes` (`src/decisions.ts`).

## Verification
- Run: `pnpm --filter @durable-agents/host-interaction test`
