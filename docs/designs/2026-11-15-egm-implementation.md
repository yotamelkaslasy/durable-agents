# EGM implementation restart

Status: implemented
Date: 2026-11-15
Author: Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-15-egm-implementation/01

## Overview

EGM (Elephant-Goldfish Model) is a design-review workflow: a parent agent coordinates fresh-context
reviewers, each using a persona such as comprehension or design critique. The
[review workflow](../../.agents/egm/skills/egm-review/SKILL.md) defines the stages; the
[durable-agents adapter](../../.agents/egm/ADAPTER.md) owns this host's dispatch and report rules.
Issues [EGM-2](https://github.com/yotamelkaslasy/durable-agents/issues) and [EGM-3](https://github.com/yotamelkaslasy/durable-agents/issues) track model/preset
routing and runtime definition registration; the configurable-tools scope left the roadmap when
[the child tool policy design](2026-11-15-egm-child-tool-policy.md) shipped it.

This slice adds optional model selection to agent definitions so EGM reviewers need not all use the
session model. Definitions without a model continue to inherit it. All definition children remain
read-only, and the parent continues to orchestrate reviews and write reports.

This slice makes the following scope and policy decisions:

- Deliver model selection first. Defer configurable tools until a concrete orchestrator workflow needs
  them; the configurable-tools row alone is not a reason to expand this slice.
- Maintain EGM model assignments in a committed generator-input mapping. Generated definitions carry
  `model:` for the existing discovery path; regeneration does not recover policy from old output.
- Use a small JSON object under `scripts/egm/`, mapping persona ids to model-id strings.
- Ship with an empty mapping. Evaluate a cheaper comprehension model before committing assignments;
  proving model selection works does not prove a cheaper reviewer is adequate.

Review and approval requirements are owned by the [design review gate](README.md#review-gate).

### One-time approval exception

On 2026-11-15 the user explicitly approved this design and waived the consolidated-preset review
requirement for this record only. Reviewed names the interactive evidence accepted by that exception,
not a passed consolidated gate. Stages 7 and 9 ended at user-accepted churn checkpoints, not convergence;
their final fixes were not independently re-reviewed. The general gate remains unchanged. The
[resolution](reviews/2026-11-15-egm-implementation/01/resolution.md) records the approval instruction and
the commit preserving the full review evidence. This approves the design, not completed implementation.

## The Problem

`apps/backend/src/subagents.ts` currently gives children the parent's provider and model. A user cannot
choose a cheaper model for one reviewer while retaining the session model for another. Lower price is
not proof of adequate review quality; model assignments need an explicit user choice and evaluation.

The EGM updater regenerates local definitions from upstream personas. Directly editing generated
frontmatter would lose model assignments on update unless generation had an authoritative local input.

## Goals

- **G1 — a declared model.** An agent definition may declare a model id. An absent declaration inherits
  the parent model; an unknown id refuses dispatch before a child session exists and names the
  definition and model.
- **G2 — one policy owner.** A committed mapping owns this repository's EGM model assignments. Generation
  produces the definitions deterministically, and `verify-egm` detects drift.
- **G3 — unchanged defaults.** No initial model assignments are chosen by this record. Unassigned
  definitions keep the same model, tool removals and permission preset as before.
- **G4 — durable evidence.** The effective child model is stored through the existing durable agent
  representation before model execution; replay does not depend on the current definition file.

## Non-Goals

- Configurable tool surfaces (shipped separately by
  [the child tool policy design](2026-11-15-egm-child-tool-policy.md)), writable or spawning
  definition children, and new depth rules.
- Runtime registration (EGM-3), `/egm-bootstrap`, or switching to a synthesizer child.
- Per-persona permission presets, sandbox/cwd isolation, or exclusion of inherited `AGENTS.md`.
- Per-call model selection, a new model picker, provider routing, or automatic cheapest-model selection.
- Selecting or claiming equivalent review quality for particular lower-cost models in this record.

## Open Questions

None for this slice. Selecting a cheaper comprehension model and its evaluation criteria is deferred
until after the capability ships; the initial mapping is empty.

## Critical User Journeys (CUJs)

- **CUJ-1 — cheaper comprehension.** The user assigns a model to `egm-comprehension` in the mapping,
  regenerates the definitions, and runs a review. That child uses the assigned model; unassigned
  reviewers inherit the session model.
- **CUJ-2 — an invalid assignment.** Malformed mapping entries fail generation with the file and field
  named. A model id absent from the host's current catalog refuses dispatch and starts no child session.
- **CUJ-3 — an upstream update.** Updating EGM regenerates definitions from upstream personas plus the
  local mapping. Assignments survive; a mapping entry for a removed persona fails rather than vanishes.

## Technical Plan (Architecture)

### The runtime declaration

`packages/host-agent-definitions/src/frontmatter.ts` validates optional `model`: a non-empty model-id
string with no whitespace. A present malformed value is not treated as absent. Discovery retains its
existing warning-and-skip behavior for malformed definitions, so their id answers `AGENT_UNKNOWN`.

A declared model uses the exact opaque model-id string accepted by the host catalog under the
parent session's stored provider; the provider itself is inherited, never parsed from this field.
For example, `{"egm-comprehension":"vendor/model-name"}` illustrates mapping syntax, not a real
assignment: `vendor/model-name` must be an id in that provider's catalog. Slashes within ids are
retained. There is no cross-provider lookup or fallback.

`definition.ts` carries the field on the summary and full definition; discovery and registry preserve
it on re-read. This package validates shape, not catalog membership.

`packages/host-tools/src/subagent.ts` copies the resolved definition's model into an optional field on
`SubagentStartSpec`. The manager forwards it; no tool-policy union or admission rule changes.

`apps/backend/src/subagents.ts` resolves the id against the host's current provider catalog, using the
same model-id vocabulary as session model selection. An unknown id produces `CHILD_UNAVAILABLE`, naming
the definition and model. With no declaration, composition retains the parent model. Both paths retain
the existing read-only policy and preset.

A definition child is a fresh spawn, not a fork: `newSessionAgent` does not copy the parent's thinking
or generation overrides. Provider requests use the selected child's model and its supported
configuration through the existing harness path. Instruction budgets use that same model: the
[conversation-context owner](../../packages/host-session/src/conversation-context.ts) reads the
child's stored selection per compose and obtains its window from the
[host model catalog](../../apps/backend/src/open/model-catalog.ts). Verify this with different parent
and child windows and generation settings, not only an equal-model case.

Catalog membership does not guarantee tool support, credentials or service availability. A known
model that cannot run the workload must surface the existing provider failure in the child result;
it must not fall back to the parent model. This slice adds no exhaustive compatibility preflight.

The existing durable record is the child's `pi.agent` document. In
[`createSubagentPorts`](../../apps/backend/src/subagents.ts), child creation passes the agent from
[`newSessionAgent`](../../packages/host-session/src/agent.ts), including its effective model, to
`harness.createConversation`. The
[subagent manager](../../packages/host-subagent/src/manager.ts) awaits creation before submitting
the child prompt. This slice keeps that ordering; the
[Pi document and commit contract](../reference/pi/pi-durable.md#what-it-is) owns persistence.
Reopening must recover the selected model from stored agent state without rereading definitions.
If the existing path or replay test cannot establish this, stop and return for a revised design;
do not add a durable format within this slice.

### Local assignments and generation

`scripts/egm/model-assignments.json` is the committed source of EGM model assignments. Its initial
contents are `{}`. The root must be a JSON object; each key must name an installed EGM persona, and each
value must be a non-empty model-id string with no whitespace. Arrays, null, malformed values and
unknown persona ids fail validation with the file and entry named. A missing or unreadable mapping
fails rather than being treated as empty. Catalog membership is checked at dispatch, not generation.

The updater combines the mapping with upstream persona metadata and body to generate `agent.md`; it
never reads old definitions as policy input. Missing assignment means no generated `model:` field.
Upstream bundle files remain unchanged by local policy. Generic non-generated definitions may declare
`model:` directly.

For a local assignment change, run `scripts/egm/update-bundle.sh <pinned-commit>` with the commit
recorded in [UPSTREAM.md](../../.agents/egm/UPSTREAM.md), not the default upstream HEAD. This still
fetches upstream and rewrites provenance; review that diff. Persona sources and the bundle manifest
must remain unchanged when only local model policy changes. No separate generator command is added.

Generation validates mapping shape and persona references before publishing definitions. `verify-egm`
compares generated model metadata with the mapping without requiring provider credentials or a
network catalog. The updater's script contract is [scripts/egm](../../scripts/egm/README.md).
Runtime dispatch owns model availability checks; there is no second runtime mapping lookup.

### Documentation and scope

On implementation, update the [adapter](../../.agents/egm/ADAPTER.md) and
[architecture contract](../architecture.md) to describe optional model selection. Narrow roadmap EGM-2
to its remaining permission-preset decision; keep EGM-3 open. The EGM-1 row is retired because its
configurable-tools scope shipped in [the child tool policy design](2026-11-15-egm-child-tool-policy.md).
Tool restrictions, parent synthesis, and bootstrap support remain unchanged. No new runtime dependency
or change to the browser–host wire contract.

## Alternatives Considered

- **Model selection plus arbitrary tool declarations.** Deferred: the current review workflow does not
  require expanded capabilities. Revisit with the first concrete orchestrator adoption, accepting the
  cost of a later review and repeated seam work.
- **Preserve local fields from generated definitions.** Rejected in favor of a committed input mapping:
  fewer files would make generated output authoritative input and complicate updates.
- **Edit upstream persona frontmatter.** Rejected: local model policy should not modify pinned upstream
  text or be lost on refresh.
- **Resolve local assignments again at runtime.** Rejected: generated frontmatter already provides the
  discovery seam; a second lookup adds precedence and reconstruction questions.
- **Resolve catalog membership in definition discovery.** Rejected: filesystem discovery should not
  depend on a host model catalog.
- **Per-call model selection.** Out of scope: the user configures stable per-persona assignments; the
  parent agent cannot override the model for an individual dispatch. Logged call arguments can be
  reconstructable; durability is not the reason for this exclusion.

## Detailed Implementation Plan

The following is the source write allowlist. No files are deleted. Runtime implementation starts only
following the design review gate. Any additional source path or dependency requires another decision.
Each phase updates its listed contract documentation and must pass its tests and `vp run typecheck`.

### Phase 1 — model declaration

Modify:
- `packages/host-agent-definitions/src/definition.ts`
- `packages/host-agent-definitions/src/frontmatter.ts`
- `packages/host-agent-definitions/src/discovery.ts`
- `packages/host-agent-definitions/src/registry.ts`
- `packages/host-agent-definitions/src/frontmatter.test.ts`
- `packages/host-agent-definitions/src/discovery.test.ts`
- `packages/host-agent-definitions/src/registry.test.ts`
- `packages/host-agent-definitions/README.md`
- `packages/host-agent-definitions/src/README.md`

Add optional `model?: string` to parsed metadata and the summary/full definition. Validate present
values strictly; copy the field into the discovery metadata cache, summaries and get()'s fresh result.
Test absent/valid/empty/whitespace/non-string values, changed cached summaries and fresh lookup after
an edit. Check: `vpx --test packages/host-agent-definitions/src/*.test.ts`.

### Phase 2 — complete child admission and execution evidence

Modify:
- `packages/host-subagent/src/types.ts`
- `packages/host-subagent/src/index.ts`
- `packages/host-subagent/src/manager.ts`
- `packages/host-subagent/src/manager.test.ts`
- `packages/host-subagent/README.md`
- `packages/host-subagent/src/README.md`
- `packages/host-tools/src/subagent.ts`
- `packages/host-tools/src/subagent.test.ts`
- `packages/host-tools/README.md`
- `packages/host-tools/src/README.md`
- `apps/backend/src/subagents.ts`
- `apps/backend/src/subagents.test.ts`
- `apps/backend/src/open/subagents.ts`
- `apps/backend/src/host.ts`
- `apps/backend/src/tools/subagent-definitions.test.ts`
- `apps/backend/src/testing/mock-models.ts`
- `apps/backend/src/testing/test-host.ts`
- `apps/backend/README.md`
- `apps/backend/src/README.md`

Export `SubagentDefinitionSelection` from host-subagent: required `readonly id: string` and optional
`readonly model?: string`. Both `SubagentStartSpec` and `ChildCreation` gain
`readonly definition?: SubagentDefinitionSelection`; do not add an independent top-level model field.
The tool copies the resolved definition id and optional model, never the caller's child address.
The manager forwards the selection unchanged. Non-definition starts and forks omit it; tools and
permission policy remain unchanged.

Add required `catalog: SessionModelCatalog` to backend `SubagentPortsOptions` and
`SubagentDelegationBindDeps`. host.ts passes its existing sessionModels to delegation.bind, which
forwards that same object to createSubagentPorts; construct no additional catalog. Admission first
reads the parent's stored provider/model. An absent declared model inherits both; a present model
uses that provider and the declared id. Resolve it before createConversation; an unknown id throws
`SubagentError` with `CHILD_UNAVAILABLE` naming selection.id, the declared model and provider.
Pass the resolved model to newSessionAgent and preserve commit-before-submit ordering.

Extend MockModelsOptions.extraModels with optional contextWindow/reasoning and add a test-only
onRequest observer of the actual FauxResponseStep model, transcript and request options. Expose
those additions through TestHostOptions without changing existing defaults. Keep the closed auth
context; no key or network reads. Host evidence cases are specified in Verification Plan below.

Check: `vpx --test packages/host-subagent/src/manager.test.ts packages/host-tools/src/subagent.test.ts apps/backend/src/subagents.test.ts apps/backend/src/tools/subagent-definitions.test.ts`.

### Phase 3 — deterministic generation and gate

Create:
- `scripts/egm/model-assignments.json`, initially `{}`
- `scripts/egm/definitions.ts`, internal renderer and staging entry point
- `scripts/egm-definitions.test.ts`, root node:test suite

Modify:
- `scripts/egm/update-bundle.sh`
- `scripts/verify-egm.ts`
- `scripts/verify-egm.test.ts`
- `scripts/README.md`
- `scripts/egm/README.md`

The internal helper exports the existing pinned-persona field/body splitter, a strict JSON mapping
parser, and buildDefinitionPlan(personas, assignments). Inputs identify each persona source path and
text; output is a sorted array of id, relative definition path and full rendered bytes.

Before returning any plan, require a frontmatter block with exactly one name and description field;
reject duplicate occurrences of either routing field. Require isAgentId(name), a nonempty description,
and a nonempty trimmed body whose UTF-8 bytes do not exceed AGENT_DEFINITION_CONTENT_MAX_BYTES.
Import the id check and content limit from the existing definition owner; validate each rendered
agent.md with its existing parseAgentFrontmatter before staging. Reject duplicate ids across source
files, naming both files. Each unique relative output is exactly `<id>/agent.md`; resolve it beneath
an updater-owned fresh staging root and reject absolute or escaping paths. Validate all persona and
mapping references before producing any staged output; failure names the source file and field/id.

Preserve current id/description/name/body output for empty assignments; render a present model as a
JSON-quoted YAML scalar. Reject invalid JSON, non-object roots, malformed values and dangling ids with
the source file/entry named. No new dependency.

Only the updater calls the private staging invocation:
`vpx "$ROOT/scripts/egm/definitions.ts" --personas "$TMP/src/agents" --assignments "$ROOT/scripts/egm/model-assignments.json" --reviewers "$ROOT/scripts/egm/reviewer-personas.txt" --out "$TMP/definitions"`.
`--reviewers` names the list added by the later [fresh-eyes design](2026-11-15-egm-fresh-eyes-reviewers.md);
`scripts/egm/update-bundle.sh` passes it.
Invoke after checkout and before replacing bundle or definition outputs. The helper validates and
renders the complete plan before writing staging files; publish only after it succeeds. An invalid
mapping must leave the existing bundle and generated definitions untouched. This is validation-before-
publication, not a new all-files transaction guarantee for later I/O failures. No public generator
command, source URL option or runtime mapping lookup is added.

verify-egm imports the shared splitter/mapping/rendering helper and compares committed definitions'
model metadata with the mapping, while retaining independent persona-body and manifest checks.
Its fixture writes an empty mapping by default; tests add valid assignments and model drift. An empty
mapping must render the existing ten definitions byte-identically, so this implementation changes no
committed generated definition, bundle file, manifest or UPSTREAM.md; unexpected drift stops the phase.

Check: `vpx --test scripts/egm-definitions.test.ts scripts/verify-egm.test.ts` and
`vp run verify-egm`. The new root test already matches the existing scripts/*.test.ts task; no runner
or package-script edit is needed.

### Phase 4 — current contracts and final gate

Modify `.agents/egm/ADAPTER.md`, `docs/architecture.md` and `docs/roadmap.md`. Describe optional model
selection without changing reviewer authority, parent synthesis or bootstrap support. Keep EGM-3 open
and retain EGM-2's uncompleted permission and model-evaluation work; the EGM-1 row is retired because
its configurable-tools scope shipped in
[the child tool policy design](2026-11-15-egm-child-tool-policy.md). Do not remove EGM-2 merely
because the model-selection capability ships.

Search repository references to SubagentDefinitionSelection, SubagentStartSpec, ChildCreation,
SubagentPortsOptions, SubagentDelegationBindDeps, ParsedAgentFrontmatter and AgentDefinitionSummary.
Each implementation reference must forward the field or deliberately retain the absence path.
Run the owning suites above, `vp run verify-md-links`, `vp run verify-docs-index`,
`vp run verify-designs`, `vp run verify-egm`, then `pnpm verify` once.

## Verification Plan

- Definition tests: the three Phase 1 suites cover shape, cached summary and fresh get() propagation.
- Tool/manager tests: capture the exact structured definition selection and unchanged read-only policy;
  assert forwarding when child address differs from the definition id, and absence for generic/fork starts.
- Host tests in `apps/backend/src/tools/subagent-definitions.test.ts`: use two mock models with distinct
  windows and supported thinking settings. Set non-default parent thinking/generation configuration;
  inspect the actual child provider request for its selected id and fresh child defaults, not the
  parent's overrides. Use instruction text large enough to distinguish the two window-derived budgets;
  assert child rendering follows its own budget and does not mutate the parent's. Keep tool removals
  and preset equal to the baseline. Assert that a declared model id absent from the inherited
  provider's catalog refuses dispatch before a child session is created and names the real definition
  id even when the child address differs. A catalog-known child model returning a scripted provider
  error must expose that failure without a parent-model retry. After the child settles, close the host,
  edit its source definition, and reopen the actual host with the same data directory and model catalog
  contents. Recover the child's model through the host's session API and assert the original selection,
  not the edited definition's model. A direct pi.agent storage assertion is supplementary, not a
  substitute for host reconstruction. Tests must also retain no-declaration inheritance unchanged.
- Generator tests in `scripts/egm-definitions.test.ts`: direct pure tests cover empty/valid mappings,
  malformed values, unknown and removed ids, sorted deterministic bytes and escaped scalar output.
  Test missing or duplicate name/description fields, invalid and path-containing ids, duplicate ids,
  empty descriptions/bodies and bodies over the imported byte cap. Direct planner cases and copied-
  updater negative integration cases must assert rejection before publication, no outside-root output,
  and byte-identical pre-existing bundle/definitions after failure.
  The integration fixture copies the actual updater/helper to an isolated mkdtemp checkout, provides
  a local upstream fixture and a PATH-injected fake git that implements only clone/fetch/checkout/
  rev-parse and refuses every unexpected call; it never forwards to a network git. Invoke the actual
  copied updater twice with the fixed fixture commit. Compare definition, persona and manifest bytes;
  compare UPSTREAM commit/version but not its run-date/source narration. Change only an assignment and
  repeat to prove survival, no upstream drift and correct gate expectations. Invalid or dangling mapping
  runs must exit nonzero and preserve sentinel pre-existing bundle/definition bytes.
  Also remove the assignment file for a missing-file case, and replace that path with a directory for
  a deterministic read-failure case on supported Linux/macOS. Each updater invocation must exit nonzero,
  name the assignment path and leave existing bundle/definition bytes unchanged. Do not use chmod-only
  unreadability tests, whose outcome depends on the executing account.
  Pass the modified PATH only to the updater subprocess; do not mutate the test process's environment.
  Dispose every fixture. The real checkout is never an updater target.
- A real pinned upstream refresh is an optional, network-using manual check in a separate scratch clone,
  not deterministic gate evidence; review provenance separately. No real model calls or assignments
  are required. Choosing a cheaper comprehension model remains the later EGM-2 evaluation decision.
- Final gate and focused commands are the explicit Phase 1–4 commands, ending in `pnpm verify`.

## Risks and Mitigations

- **Cheaper but weaker reviews.** No automatic assignments; choose and evaluate models explicitly.
- **Stale model id.** Fail dispatch with the definition and model named; never silently fall back.
- **Generator drift or lost assignments.** One committed mapping, deterministic generation and a gate;
  no preservation of local edits to generated output.
- **Removed upstream persona.** Fail on a dangling assignment and require an explicit mapping edit.
- **Hidden cost or privacy change.** Selecting a model changes execution even without adding tools.
  Assignments are reviewed local policy; provider routing and tool authority remain unchanged.
- **Unrecorded effective model.** Verify committed child state and replay, not just the current mapping.
- **Deferred orchestration.** Read-only and depth limits remain. Reopen configurable tools with a named
  workflow rather than treating the unresolved roadmap row as an immediate consumer.
