# @durable-agents/host-plan

## Overview
Plan mode and its model-facing guidance (`PlanMode`). The mode is a durable `da.plan-mode` conversation document; the provider owns that document and keeps a process-local projection aligned, and the app renders the model-facing policy as a `plan-policy` prompt section over the projection. Plan mode is guidance: every tool stays callable, and the reviewed exit is the product lever.

## Interface
- `PlanModeProvider` — the one local provider (`src/provider.ts`). The `PlanMode` interface: `bind(runtime)`, `readonly policyMirror: PlanModePolicyMirror`, `view(conversationId, context)`, `setMode(conversation, enabled, context)`, `reconcile(conversation, context)`, `end(conversationId, context)`.
- The `da.plan-mode` document (`read/write/view`): `PlanModeDoc` is `kind: "da.plan-mode"`, version 1, `checkpointWhen: () => false`, conversation scope, latest-only history, fork copies the current selection, initial `{ enabled: false }`; `PlanModeState` has only `{ enabled: boolean }`; helpers are `readPlanMode`, `writePlanMode` and `planModeViewOf` (`src/state.ts`).
- `PLAN_MODE_INSTRUCTION` (the exact policy text, kept under the retired constant's spelling so an upgrade can still recognize stored copies) and `PLAN_MODE_REASON` = `"plan-mode"`; the `PlanModePolicyMirror` process projection (`get(sessionId)`/`set(sessionId, enabled)`); `PlanMode`/`PlanModeReconcileResult` (`"aligned" | "cleaned"`) and `PlanContext`/`PlanRuntime` types.
- Code home: [./src/README.md](./src/README.md) (definition in `definition.ts`, document and policy in `state.ts`, provider in `provider.ts`).

## Invariants
- Plan mode is guidance, not enforcement: every tool stays callable, and the policy is a prompt section derived from the document, never a stored agent instruction. The reviewed exit is the lever: the model submits markdown through `exit_plan_mode`, the reader approves it, and an approval turns the mode off (`src/definition.ts:PlanMode`).
- The durable document is the only state: a session with no document reads as off, and a written document always states the mode. It is latest-only and a fork copies the current selection (`src/state.ts:PlanModeDoc`).
- The model-facing text is never stored in the session: the app registers the `plan-policy` section over `policyMirror` and Pi commits the rendered section into each request snapshot, so the old instruction-mirror crash window and its request-time repair do not exist (`src/state.ts` module doc; `apps/backend/src/host-prompt.ts:registerHostPromptContent`).
- The provider keeps the projection aligned on exactly three events — open-time `reconcile`, every `setMode`, and `end` — and an unbound provider throws instead of silently reading nothing (`src/definition.ts:PlanMode`, `src/provider.ts:PlanModeProvider`).
- `reconcile` clears only this package's bounded legacy residue: an `instructions` value byte-equal to `PLAN_MODE_INSTRUCTION`, or a stale object-form `modelTools` filter whose `remove` names `propose_plan` or `exit_plan_mode`. Any other writer's text is left alone and nothing is written back (`src/provider.ts:reconcile`, `src/provider.ts:stalePlanFilter`).
- `end` writes the document off only when it is on; a failed write leaves the document untouched, so the mode it still owns keeps rendering its policy. `setMode` writes the document before updating the projection (`src/provider.ts:PlanModeProvider.end`, `src/provider.ts:PlanModeProvider.setMode`).
- Config and constants: there is no `settings.json` key and no environment variable. Two constants are code-owned: the policy text and the mode reason (`src/state.ts:PLAN_MODE_INSTRUCTION`, `src/state.ts:PLAN_MODE_REASON`).
- Extension points: `PlanMode` is the one provider seam. `@durable-agents/host-tools` takes it for the `exit_plan_mode` tool (`packages/host-tools/src/exit-plan-mode.ts:createExitPlanModeTool`); the app wires it in `apps/backend/src/wire/policy.ts` (`planMode`/`setPlanMode`), reconciles every known conversation at open (`apps/backend/src/open/sessions.ts`) and resets a fork's child through `apps/backend/src/subagents.ts:resetForkedDocuments` so the child's policy is its own document's.
- Exclusions: the `exit_plan_mode` tool and its review wait live in `host-tools` (through `host-interaction`); the plan-review UI lives in `apps/web`. A plan approval is a tool-owned decision: the tool calls `PlanMode.end` and this package only stores the resulting state (`packages/host-tools/src/exit-plan-mode.ts`).

## Side Effects
- Commits the `da.plan-mode` document through `harness.commit` / `tx.doc` (`src/state.ts:writePlanMode`).
- Reads the conversation's `PlanModeDoc` and `AgentDoc` snapshots and, only for the recognized residue, calls `conversation.configure` to null `instructions` and/or `modelTools` (`src/provider.ts:PlanModeProvider.reconcile`).
- Mutates a process-local `Set` of enabled session ids in `PlanModePolicyMirror`; it is discarded with the process and never durable (`src/state.ts:PlanModePolicyMirror`).
- No filesystem, network or settings write of its own; durability belongs to the harness.

## Verification
- Run: `pnpm --filter @durable-agents/host-plan test`
