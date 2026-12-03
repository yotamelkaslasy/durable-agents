# host-plan Source Root

## Overview
Host-owned plan-mode state. The mode is a durable `da.plan-mode` conversation document, not browser state and not a stored agent instruction: the provider owns the document and keeps a process-local projection aligned, and the app renders the model-facing policy as a `plan-policy` prompt section over that projection. Plan mode is guidance, not enforcement — every tool stays callable, and the reviewed exit is the product lever.

## Interface
- `PlanModeProvider` implements `PlanMode` (`provider.ts:PlanModeProvider`).
- `PlanMode` interface (`definition.ts:PlanMode`): `bind(runtime: PlanRuntime)`; `readonly policyMirror: PlanModePolicyMirror`; `view(conversationId, context)`; `setMode(conversation, enabled, context)`; `reconcile(conversation, context)`; `end(conversationId, context)`. `PlanModeReconcileResult` is `"aligned" | "cleaned"`; `PlanContext` is the pi-durable document-method context, `PlanRuntime` the opened harness.
- `PlanModeDoc = defineDoc<PlanModeState>({ kind: "da.plan-mode", version: 1, checkpointWhen: () => false, scope: "conversation", history: "latest", fork: "current", initial: () => ({ enabled: false }) })` (`state.ts:PlanModeDoc`). Only state is `{ enabled: boolean }` (`state.ts:PlanModeState`).
- `readPlanMode`, `writePlanMode`, `planModeViewOf` and `PlanModePolicyMirror` (`get(sessionId)`, `set(sessionId, enabled)`) (`state.ts`). `PLAN_MODE_REASON` = `"plan-mode"` and `PLAN_MODE_INSTRUCTION` (the exact policy text) live here (`state.ts`).
- `index.ts` re-exports the provider, the doc and its helpers, the two constants and the two types.
- No subdirectories.

## Invariants
- The durable document is the only owner of the mode. Absent means the host never wrote one and reads off; a written document always states the mode (`state.ts:readPlanMode`, `state.ts:planModeViewOf`).
- The policy text is never stored in the session. It is rendered from `policyMirror` by the app's prompt section, so no instruction write and no request-time repair exist (`state.ts` module doc; `provider.ts` module doc).
- The projection is process-local and kept aligned on exactly three events: open-time `reconcile`, every `setMode`, and `end`. A session with no entry reads as off (`definition.ts:PlanMode`, `state.ts:PlanModePolicyMirror`).
- `reconcile` clears only this package's own bounded legacy residue: an `instructions` value byte-equal to `PLAN_MODE_INSTRUCTION`, or a stale object-form `modelTools` filter whose `remove` names `propose_plan` or `exit_plan_mode`. Any other writer's instruction text is left alone, and nothing is written back (`provider.ts:reconcile`, `provider.ts:stalePlanFilter`).
- The provider must be bound before use; an unbound call throws. Binding is a separate composition step because the tool registry, which carries the exit tool, is built before the harness opens (`provider.ts:PlanModeProvider.bind`, `provider.ts:PlanModeProvider.#harness`).
- `setMode` writes the document before updating the projection; `end` turns the mode off only when it is on, and a failed write leaves the document — and therefore the rendered policy — untouched (`provider.ts:setMode`, `provider.ts:end`).
- Plan mode is guidance: the exit tool stays offered in every top-level session and fails a call while the mode is off (`provider.ts` module doc; `definition.ts:PlanMode.end`).

## Side Effects
- Commits the `da.plan-mode` document through `harness.commit` / `tx.doc` (`state.ts:writePlanMode`).
- Reads the conversation's `PlanModeDoc` and `AgentDoc` snapshots and, only for the recognized residue, calls `conversation.configure` to null `instructions` and/or `modelTools` (`provider.ts:reconcile`).
- Mutates a process-local `Set` of enabled session ids in the mirror; it is discarded with the process and is never durable (`state.ts:PlanModePolicyMirror`).
- No direct filesystem, network or settings access; durability belongs to the harness.

## Verification
- Run: `pnpm --filter @durable-agents/host-plan test`
