# EGM per-definition child tool policy

Status: implemented
Date: 2026-11-15
Author: Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-15-egm-child-tool-policy/10

## Overview

An agent definition may declare one optional frontmatter field, `tool-policy: orchestrator`. A child
dispatched from that definition is offered the read-only surface plus `read_tool_output`, `write`, `edit`
and the five delegation tools (`subagent`, `wait_agent`, `list_agents`, `send_message`,
`interrupt_agent`), so it can spawn read-only reviewers and write a document. Absent the field, a
definition child keeps today's four read tools. Only a **project-root** definition — one under
`.agents/agents/` in the session workspace — may declare it; a user-root definition that declares it is
refused, never honoured. There is no approval card and no stored grant.

The consumer is the brainstorm synthesize step: `egm-synthesizer` spawns the seven lenses, deduplicates
and writes the brief. The change is one policy arm, one name set, one composition rule and one guidance
branch; no new document, tool, data file or CLI.

Terms, with their owners: an **agent definition** is a persona file `.agents/agents/<id>/agent.md`
(`packages/host-agent-definitions/README.md`); **dispatch** is `subagent(agent: <id>)`, and a **generic
spawn** is `subagent` without an id (`packages/host-tools/README.md`); **EGM**, the seven **lenses** and
the brainstorm step are `.agents/egm/ADAPTER.md`; the composition of the tool surface, its **offer
filter** and Pi's `modelTools` are `docs/reference/pi/`; `.agents/egm/UPSTREAM.md` pins the vendored
bundle.

## The Problem

The parent session runs the synthesize step today: it dispatches the seven lenses, absorbs their
reports and drafts `concepts_brief.md` itself. Measured on 2026-11-16 in session
`session-4b3e1787-0048-402d-851d-77406a064f4d`, from the committed log (prompt tokens are
`usage.input + usage.cacheRead` on the request that issued the dispatches and on the last request after
the brief was written; cost is the log's `usage.cost`): the parent pays **+15,899 prompt tokens**
(277,473 → 293,372, no compaction), 49.6 s of model time and about $0.016, on top of $0.106 for the
seven lenses. The brief is 1,265 words, so the parent pays that growth and a drafting turn per run for
material it does not need to see.

The step cannot move into the child because every definition-dispatched child starts under one policy:
four read tools, no `subagent`, no nesting. That is right for reviewers and wrong for the one persona
whose job is delegation.

## Goals

- **G1 — a declared policy.** A project-root definition may declare `tool-policy: orchestrator`. Its
  child's offer filter is the parent's filter intersected with that arm and minus the standing child
  exclusions, so no child holds a tool its parent lacked. Absent the field, four read tools.
- **G2 — the step runs in the synthesizer child.** The parent dispatches it with `Mode: BRAINSTORM`,
  the lens set and a labeled reply contract; the child spawns lenses, writes the run-specific brief and
  returns `Status`, `Path`, `Summary`, `Objections`, `Not run`; the parent reads the brief once, and
  stops the run rather than adopting the file when the reply is prose or the path does not verify.

## Non-Goals

- **Operator confirmation.** No card, digest, grant file or revoke command: the project-root restriction
  is the gate. Trigger: a user-root definition needs the policy.
- **Durable enforcement.** No ceiling document, startup barrier, execute wrapper, lineage repair or
  migration CLI; a resumed child's stored filter is its authority, as for every child today. Trigger: a
  reported widened filter, or enforcement needed across restarts.
- **Result transport.** No metadata notice, receipt, budget estimate or projection port; the shipped
  notice and `read_tool_output` paging stay. Trigger: a size-caused synthesis failure.
- **A capacity tool.** No `subagent_capacity`; the adapter uses the existing typed refusals. Trigger: a
  run that cannot schedule a wave from them.
- **Assignment mapping.** The mapping keeps string values; the policy is a generator constant.
  Trigger: a second persona needs it.
- **A new tool inventory.** The arm is the read-only removal set minus eight names, not a hand-kept
  allowlist. Trigger: a tool that must be added to two policies at once.
- **New surfaces.** No shell, codemode, terminal, job, goal, schedule, memory, skill, `present` or
  `todo_write` for the child, and no new runtime dependency.
- **Sandbox or preset widening.** The child keeps the sandbox, cwd, preset, model and credentials.
  Removal is not isolation; a project definition can still be steered by its body or task.

## Open Questions

- **OQ1 — review synthesis.** Whether the review workflow's consolidate step later runs in this child
  is a separate decision: it writes a governance artifact and would need its own review.

## Critical User Journeys (CUJs)

### CUJ 1 — a brainstorm runs in the child

- **Given** `subagent.maxDepth >= 2` and `subagent.maxActiveSubagents >= 8` (defaults are 1 and 8), a
  mutation-permitting preset, and the committed `egm-synthesizer` definition.
- **When** the parent dispatches it with the lens set.
- **Then** the child spawns four-tool lenses in one wave, writes the run-specific brief, returns the
  labeled reply, and the parent reads the brief once before `/egm-draft`. A wave refusal leaves that
  lens `not dispatched` in the brief's own record.

### CUJ 2 — a reviewer stays read-only

- **Given** any definition without `tool-policy`.
- **When** it is dispatched at any depth.
- **Then** its child's offer filter is the parent's filter minus everything outside the four read
  tools; no write, shell, codemod or delegation tool is offered. A generic child beneath a `read-only`
  child keeps that parent's removals, so it cannot regain `bash` or `codemode` either.

### CUJ 3 — a malformed declaration

- **Given** a project-root definition whose `tool-policy` is present and is not exactly `orchestrator`.
- **When** it is dispatched.
- **Then** dispatch fails with `AGENT_INVALID_DEFINITION` naming the path and `tool-policy`, and no
  child is created. A file that does not parse at all stays `AGENT_UNKNOWN`, unchanged.

### CUJ 4 — a user-root declaration is refused

- **Given** a definition under `~/.agents/agents` that declares `tool-policy: orchestrator`.
- **When** it is dispatched.
- **Then** dispatch fails with `AGENT_INVALID_DEFINITION` naming the path, the field and
  `source: "user"`, before prompt composition and before any manager call, and no child is created. The
  same id in the project root would be honoured, because project definitions win the lookup.

## Technical Plan (Architecture)

### The declaration

`AgentDefinitionSummary` and `AgentDefinition` gain `readonly toolPolicy?: "orchestrator"`.
`frontmatter.ts` reads it beside `model`: absent is valid; any present value other than the exact
string `orchestrator` fails with `field: "tool-policy"` (the union widens from
`"omit-instructions" | "agent-instructions"` to include `"tool-policy"`). The lookup contract is
unchanged: one first fault, `AGENT_UNKNOWN` when no loadable definition carries the id,
`AGENT_INVALID_DEFINITION` naming path and field for a malformed one, file re-read every call. `source`
is already on the summary, and `#invalidPolicyCandidate` keeps handling only *value* faults; the
project-root rule is a dispatch decision, not a parse fault. No rank matrix, field ordering, digest or
cache rule is added.

### The child surface

`packages/host-tools/src/index.ts` gains one set and one line beside `READ_ONLY_CHILD_TOOL_NAMES`:

```ts
const ORCHESTRATOR_ADDED_TOOL_NAMES = new Set([
  "read_tool_output", "write", "edit",
  "subagent", "wait_agent", "list_agents", "send_message", "interrupt_agent",
]);
```

`ChildToolPolicies.orchestrator` is the `readOnly` removal set minus those eight names, so the child is
offered the four read tools plus the eight, and every other tool stays removed by the existing
complement: `web_fetch`, `bash`, `codemode`, `terminal_*`, `lsp`, the job and goal tools, `skill`,
`skill_manage`, `present`, `todo_write` and `subagent_fork`. A tool composed later is removed unless it
is named here, which is the fail-closed property the read-only arm already has. There is no second
allowlist and no `classification.ts` row. `ChildToolPolicies` also exposes `composed`, the composed
registration list, so the app computes the removal list as the complement of the allowed names over the
whole surface.

### Composition at creation

`SubagentToolPolicy` widens to `"inherit" | "read-only" | "orchestrator"`. In
`packages/host-tools/src/subagent.ts` a definition dispatch stamps `definition.toolPolicy ??
"read-only"` instead of the constant; a generic spawn omits the key, which the manager reads as
`inherit`.

`apps/backend/src/subagents.ts:createChild` switches on `input.toolPolicy ?? "inherit"` with a
`default` arm that calls `assertNever` (exported from `packages/host-subagent` instead of copied), then
computes one removal list by name:

1. Normalize the parent's stored filter with `toolNamesAllowedBy(modelTools, composedNames)`, a new
   export of `packages/host-session/src/agent.ts` that owns the shape knowledge for the whole host. Its
   three forms are: absent → every composed name; an array → those of its names that are composed;
   `{ remove }` → every composed name not listed. Names that are not composed are dropped here, so a
   stale stored name can never reappear in `childAllowed`.
2. `armAllowed` = `parentAllowed ∩` the read-only arm for `read-only`, `parentAllowed` for `inherit`,
   and `parentAllowed ∩` the read-only arm `∪ ORCHESTRATOR_ADDED_TOOL_NAMES` for `orchestrator`.
3. `childAllowed = armAllowed − childExcludedTools`, as names.
4. `removeTools` = the composed registrations, deduplicated by name, whose names are not in
   `childAllowed`.

Read plainly: `read-only` keeps today's meaning, and `inherit` becomes the parent's filter minus the
standing exclusions. **That is a deliberate change to the `inherit` arm.** Today an `inherit` child
writes only the standing exclusions, so a generic grandchild of a `read-only` child regains `bash` and
`codemode`; once `maxDepth` is 2 for this workflow, that is reachable. After this change every child's
filter is bounded by its parent's, at every depth, which is why G1's invariant holds beyond definition
children. The `subagents.test.ts` case is named in the Verification Plan.

An empty `childAllowed` refuses before creation: `SubagentError` with `CHILD_UNAVAILABLE` naming the
parent filter, the arm and the exclusions, and no child is created. Every refusal in this design is
decided before `createConversation`; the only post-creation failure is an existing document write,
which already deletes the child and fails `CHILD_UNAVAILABLE`.

`modelTools` is an offer filter: this policy does not restrict nested `executeTool`, and the arms remove
the tools (`codemode`) that could reach one. The artifact store is one namespace over the root and
`resolveArtifact` can page any session's spill, so a child's `read_tool_output` *can* read a parent's
artifact by id; this design relies on that for lens reports and does not claim an isolation boundary.
`observedFiles` is keyed by conversation, so a child's `edit` follows only its own `read`.

### The return channel

`promptWithReturnGuidance` in `packages/host-subagent/src/manager.ts` sends "call `send_message` before
you finish" to every policy but `read-only`. It gains a third paragraph for `orchestrator`, because
that child also has `send_message`:

> Your parent agent id is <id>. You have `send_message`: send progress there when a finding changes
> what the parent should do next, and keep it short. Finish your turn with the result itself, opening
> with `Status:`, `Path:`, `Summary:`, `Objections:` and `Not run:` on their own lines. The parent
> reads the brief once; a result it cannot parse stops the run.

The `read-only` paragraph keeps its "no messaging tools" sentence, now true only of that arm.
`packages/host-subagent/README.md` and `src/README.md` both state the three-arm mapping.

### The consumer

`scripts/egm/definitions.ts` gains `ORCHESTRATOR_POLICY_IDS = ["egm-synthesizer"] as const` beside
`REVIEWER_IDS`; `renderDefinition` emits `tool-policy: orchestrator` after `model:` and before the
reviewer flags, and `buildDefinitionPlan` rejects an id missing from `PERSONA_IDS` or present in both
lists. The assignment mapping is untouched. `scripts/verify-egm.ts` compares each committed definition's
parsed `toolPolicy` with that expectation, fails naming the file and both values, and gains one
`ADAPTER_RULES` label→phrase entry per fact in `.agents/egm/ADAPTER.md`:

| Rule label | Phrase the adapter must contain |
| --- | --- |
| brainstorm-in-child | `runs in the egm-synthesizer child` |
| brainstorm-prerequisites | `subagent.maxDepth >= 2` and `subagent.maxActiveSubagents >= 8` |
| brainstorm-one-wave | `one wave of at most seven lenses` |
| brainstorm-retry | `on ACTIVATION_LIMIT_REACHED, wait for a settlement and retry once` |
| brainstorm-reply | `Status, Path, Summary, Objections, Not run` |
| flat-swarm-scope | `children whose definition declares no policy` |

`.agents/egm/ADAPTER.md` changes in four places: the Brainstorm step's parent-run sentence, the
flat-swarm rule's scope, the Personas section's synthesizer description, and the deferred-decision note
that names EGM-1. The child records lens outcomes as a Markdown table in the brief with `write`; no
`todo_write` is needed and none is offered.

## Non-Functional Requirements

- **Failure carriers.** A malformed value or a user-root declaration is
  `AgentDefinitionError`/`AGENT_INVALID_DEFINITION` naming path, `tool-policy` and, for the source rule,
  `source`; an empty intersection is `SubagentError`/`CHILD_UNAVAILABLE` naming the parent filter and the
  arm; `SUBAGENT_DEPTH_EXCEEDED` and `ACTIVATION_LIMIT_REACHED` are the manager's; `READ_ONLY` and
  `SUBAGENT_APPROVAL_FIXED` are the permission gate's for a child write under `read-only` or `ask`.
- **Latency.** One additional agent-document snapshot per child creation; no network, server or queue.
- **Interruptibility.** Interrupting the synthesizer aborts its activation; lenses already started are
  not cascaded, and their settlement notices land in the aborted child's own record, not the root's. The
  parent treats an aborted child as a failed run.

## Alternatives Considered

- **Keep the parent-run step.** Rejected: 14,000 parent tokens and a drafting turn per run, measured;
  the reading turn remains in the chosen design and is the smaller half.
- **A writable-only child without delegation.** Rejected: the lens reports stay in the parent, which is
  the measured cost.
- **Confirm each dispatch with an approval card.** Rejected: the only untrusted population is a
  user-root definition, and refusing it at dispatch is smaller than a card, a digest and an error code.
- **A durable ceiling with a startup barrier.** Rejected: it defends a path the creation-time filter
  closes, and it can stop the host opening. Kept as a Non-Goal with a trigger.
- **Metadata notices and a budget estimate.** Rejected: `wait_agent` is already bounded and spills.
- **A raw tool-name allowlist in frontmatter.** Rejected: an open capability language per definition.

## Detailed Implementation Plan

Two commits, in order. Each check block runs the listed test files and gates; `pnpm verify` runs once at
the end of commit 2 and is the complete gate. Every path is **Modify**; no **Create** and no deletion,
and every listed test file exists today.

### Commit 1 — the capability, dormant

- `packages/host-agent-definitions/src`: `definition.ts` (`toolPolicy` on both interfaces),
  `frontmatter.ts` (field and widened union), `registry.ts` and `discovery.ts` (carry the value),
  `frontmatter.test.ts`, `discovery.test.ts`, `registry.test.ts`, `src/README.md`, `README.md`.
- `packages/host-session/src`: `agent.ts` (the `toolNamesAllowedBy` export), `agent.test.ts`,
  `README.md`.
- `packages/host-subagent/src`: `types.ts` (`SubagentToolPolicy`), `manager.ts` (third paragraph),
  `settlement.ts` (`assertNever` exported), `index.ts` (re-export it and the new policy),
  `manager.test.ts`, `README.md`, `src/README.md`.
- `packages/host-tools/src`: `index.ts` (`ORCHESTRATOR_ADDED_TOOL_NAMES`,
  `childToolPolicies.composed` and `childToolPolicies.orchestrator`), `subagent.ts` (stamping, the
  source refusal, the new `AGENT_PARAMETER_DESCRIPTION` below), `README.md`, `index.test.ts`,
  `subagent.test.ts`.
- `apps/backend/src`: `subagents.ts` (switch, normalization, removal list), `open/subagents.ts` (the
  `childToolPolicies` type echo), `subagents.test.ts` (the four `modelTools` forms below, `inherit` at
  depth 2 beneath a `read-only` parent, empty intersection, and the fake's new `orchestrator` key at
  `:615–616`), `tools/subagent-definitions.test.ts` (a temporary project definition
  `<workspace>/.agents/agents/synth/agent.md` declaring the policy, a lens definition beside it, and a
  scripted reply routing parent → synthesizer → lens), `testing/test-host.ts` (a `subagent` option on
  `TestHostOptions` that calls `host.updateSettings({ subagent })` after open, since the environment
  settings do not take `subagent`), `README.md`.

The new model-facing parameter copy:

> Optional declarative agent definition id. Given, the child starts read-only unless the definition
> declares `tool-policy: orchestrator`, in which case a project-root definition's child may write and
> delegate. Instruction-file omission is a separate opt-in.

The four `modelTools` forms for `subagents.test.ts` are: absent (every composed name allowed), `{ remove:
[] }` (every name), `{ remove: [<n>] }` (every name except `<n>`), and an array allowlist `[<a>, <b>]`
(only `a` and `b`, intersected with the arm).

```bash
vpx --test packages/host-agent-definitions/src/frontmatter.test.ts \
  packages/host-agent-definitions/src/discovery.test.ts \
  packages/host-agent-definitions/src/registry.test.ts \
  packages/host-session/src/agent.test.ts \
  packages/host-subagent/src/manager.test.ts \
  packages/host-tools/src/index.test.ts packages/host-tools/src/subagent.test.ts \
  apps/backend/src/subagents.test.ts apps/backend/src/tools/subagent-definitions.test.ts
vp run typecheck && vp run verify-md-links && vp run verify-docs-index
```

### Commit 2 — the generator and the adapter

- `scripts/egm/definitions.ts` (`ORCHESTRATOR_POLICY_IDS`, the renderer line and its order, the exported
  `validateOrchestratorPolicyIds` overlap and subset checks), `scripts/egm-definitions.test.ts`,
  `scripts/verify-egm.ts` (policy drift, the six adapter rules), `scripts/verify-egm.test.ts` (one case
  per rule), `scripts/egm/README.md`, `scripts/README.md`.
- Regenerate `.agents/agents/egm-synthesizer/agent.md` with
  `scripts/egm/update-bundle.sh <the commit in .agents/egm/UPSTREAM.md>`; the regenerated file, the new
  drift check and any `UPSTREAM.md`/`bundle-manifest.sha256` bytes the script rewrites land in this same
  commit. The updater rewrites `UPSTREAM.md` from its template; the manifest is unchanged when the
  bundle content is byte-identical. Review that diff for bundle changes beyond the one field.
- `.agents/egm/ADAPTER.md`, `docs/architecture.md`, `docs/roadmap.md` (remove the EGM-1 row and re-point
  the EGM-2/EGM-3 "same as EGM-1" cells at this design).

```bash
vpx --test scripts/egm-definitions.test.ts scripts/verify-egm.test.ts
vpx scripts/verify-egm.ts && pnpm verify
```

## Verification Plan

| Claim | Evidence |
| --- | --- |
| Absent, `orchestrator`, and any other present value parse as specified | `frontmatter.test.ts`: omission, exact value, `"Orchestrator"`, `"orchestrator "`, `true`, empty, a list; each fault names `tool-policy` |
| The arm is the read-only surface plus the eight names | `index.test.ts`: `childToolPolicies.orchestrator` equals `readOnly` minus the eight, and every fixture name in the table is present or absent as stated; assert the twelve offered names, not only the absent set |
| The filter is the parent's at every depth | `subagents.test.ts`: the four `modelTools` forms; a generic child beneath a `read-only` parent is offered no write, shell, codemod or delegation tool; an empty intersection refuses `CHILD_UNAVAILABLE` |
| A definition child is offered the arm, a lens child four tools | `tools/subagent-definitions.test.ts`, dispatching the lens from inside the orchestrator child with the fixture's `maxDepth: 2` |
| A user-root declaration is refused before any manager call | `subagent.test.ts`: `AGENT_INVALID_DEFINITION` naming path, field and source; no child created |
| Guidance follows the policy | `manager.test.ts`: three arms; the orchestrator prompt contains `Status:`, `Path:` and `send_message`, and does not contain "no messaging tools" |
| The generator and gate agree | `egm-definitions.test.ts` and `verify-egm.test.ts`: rendered line order, overlap and subset rejection, a hand-removed and a hand-added field |

The first child-run of a comparable concept records the same points as the Problem's baseline — parent
prompt tokens at dispatch and after handoff, compaction, cost and elapsed across parent and descendants
— and the result is reported to the user as a directional comparison from one sample. No threshold
reverses it.

## Risks and Mitigations

- **The `inherit` arm changes for every generic child.** A generic spawn and a fork now carry their
  parent's removals instead of only the standing exclusions. Intended: at `maxDepth: 2` it closes the
  widening CUJ 2 describes. Evidence: the depth-2 case in `subagents.test.ts`. Reversal trigger: a
  generic spawn that legitimately needs a tool its parent lacked.
- **The reported effect is small and one-sided.** The parent saves about 14,000 tokens per run and still
  reads the brief; the child adds a dispatch layer and a nesting prerequisite. Accepted by this design;
  the comparison above reports whether the saving holds.
- **Capacity has no slack.** At the default eight slots one synthesizer plus seven lenses fills the tree;
  any other live child forces a smaller wave, and a refusal after paid lens work is recorded as `not
  dispatched`.
- **A resumed orchestrator child keeps its stored filter.** That is every child's authority today; no
  durable ceiling is added. Trigger: a reported widened filter.
- **Model non-compliance.** The reply contract and single validation read are instructions, not a host
  parser; a prose reply stops the run and the file is not adopted.
- **A user-root definition cannot displace the project one.** Project definitions win the lookup; a
  user-root declaration is refused when dispatched on its own.
- **A hand-edited generated definition.** `verify-egm` catches a missing or extra field in the committed
  tree; runtime accepts any loadable project definition.
