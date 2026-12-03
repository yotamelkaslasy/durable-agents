# EGM fresh-eyes reviewers

Status: implemented
Date: 2026-11-15
Author: Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-15-egm-fresh-eyes-reviewers/02

## Overview

EGM (Elephant-Goldfish Model) calls a fresh-conversation reviewer a Goldfish.
This design limits what the host injects from instruction files into such a
reviewer; it does not isolate every source of project context. The eight EGM
reviewers retain read-only tools, receive their persona in stored agent
instructions, and receive an instruction to read the target and each supplied
standard before reporting findings. The read rule is a prompt, not proof of a
read.

Today the host injects the `AGENTS.md`/`CLAUDE.md` instruction-file baseline
into definition children, puts their persona in the first user message, and
does not tell reviewers how to report an unreadable required file. This design
adds independent, optional `omit-instructions` and `agent-instructions`
definition fields. Only the eight generated EGM reviewer definitions enable
both fields in this slice; existing other definitions retain their prompt
prefix and inherited instructions. A reviewer that reports an inaccessible
required file cannot be counted as a completed stage, but a silent no-read
response remains possible.

The [implemented EGM design](2026-11-15-egm-implementation.md) already owns
per-definition model selection and the TypeScript definition renderer at
`scripts/egm/definitions.ts`. This design extends that renderer, keeping its
model-assignment input separate from reviewer classification. Per-definition
tool policy shipped in [the child tool policy design](2026-11-15-egm-child-tool-policy.md);
permission-preset routing (`EGM-2`) and runtime definition registration (`EGM-3`) remain
separate work.

## The Problem

### Reviewers inherit workspace instructions

The instruction owner discovers `AGENTS.md` and `CLAUDE.md` from the user and
project roots and composes a baseline for every session
([config](../../packages/host-agent-instructions/src/config.ts),
[conversation context](../../packages/host-session/src/conversation-context.ts)).
A child created for a definition is an ordinary session, so it receives that
baseline too. The EGM mapping can ask a reviewer to challenge project
conventions, but that is a prompt mitigation, not isolation. Claude's EGM
adapters set `omitClaudeMd: true` for exactly this reason; the local install has
no equivalent, so its reviewers can inherit the author's own rules, earlier
review criteria, and project assumptions.

### The persona is a prompt prefix

`subagent(agent: "<id>")` resolves the definition and prepends
`definition.content` to the task ([subagent tool](../../packages/host-tools/src/subagent.ts)).
`newSessionAgent` has no instruction field
([agent composition](../../packages/host-session/src/agent.ts)), so the persona
arrives as the first user message, below the host identity and the workspace
instruction baseline. Claude registers each adapter as an agent system prompt.
Pi's agent state already supports an `instructions` section, so the host can
give the definition body the same authority without a new prompt channel.

### The dispatch shape does not require a read

The mapping's review dispatch shape passes `Target`, an optional `Standard`, and
`Sources you may read`, then asks for findings. It does not require the reviewer
to read the target or the standards, and it does not define an incomplete
review. The upstream rule exists in the vendored `.agents/egm/docs/codex.md`'s
"Fresh-context reviewers" section, but
[the mapping tells the parent to ignore that section](../../.agents/egm/ADAPTER.md)
because it describes a host without definition dispatch. The fork-specific
sentences in that section do not apply here; the read contract and the
incomplete-review rule do. A child can therefore return findings without reading the target, and the
parent has no rule for a reviewer that reports a required-read failure. This
slice adds that rule but does not verify silent reads.

### Why one slice

The instruction baseline and persona channel affect what an EGM reviewer sees
before its first request. The required-read instruction affects how it handles
its assigned files, but cannot establish that the files were read. The same
child-creation seam and generated reviewer set make these bounded changes
possible without changing unrelated definitions.

## Goals

- **G1 — instruction-file omission.** A definition may declare
  `omit-instructions: true`. On its first request and later context rebuilds,
  the host does not inject the user, project or local `AGENTS.md`/`CLAUDE.md`
  instruction-file baseline. Absent or `false` retains inheritance; a present
  malformed flag is rejected with a file- and field-specific diagnostic.
- **G2 — durable policy.** The child's omission decision is committed before its
  first request; normal replay of an intact log keeps it after a restart or a
  definition edit. A present malformed policy refuses composition with a typed
  diagnostic. An absent policy retains legacy inheritance; deletion of the
  policy's only committed fact is not detectable as isolation loss.
- **G3 — opt-in persona channel.** `agent-instructions: true` places a
  definition body in stored agent `instructions` instead of the first user
  message. Only the eight generated EGM reviewers enable it in this slice;
  definitions without it retain their prompt prefix. Replay and reopen recover
  the stored reviewer body, not the current definition file.
- **G4 — instructed reads and observed failure.** Every generated EGM reviewer
  is instructed to read its target and each supplied standard. If it reports
  an inaccessible required file, the parent records the review as `not run`;
  there is no claim that a successful-looking response proves a read.
- **G5 — bounded compatibility.** Generic children, forks, other definitions,
  models, permission presets, tool surfaces and the browser contract retain
  their behavior. Omitting instruction files is not filesystem, process,
  network, memory, skill-catalog or task-text isolation.

## Non-Goals

- Per-definition tool policy (shipped separately in
  [the child tool policy design](2026-11-15-egm-child-tool-policy.md)), writable or spawning
  children, synthesizer or bootstrap child flows (`EGM-3`).
- Per-persona model and permission-preset routing (`EGM-2`); this design adds no
  model field and no routing lookup.
- Omitting the skill catalog, memory snapshots, clock reading, runtime snapshot,
  host system-prompt sections, or the child delegation context. This slice owns
  the instruction-file chain only. The other facets are separate decisions.
- A filesystem or read-scope jail. A reviewer can still read any file the
  session sandbox allows; the `Sources you may read` line remains advisory.
- Host verification that a reviewer actually read a file. This slice uses a
  prompt-level contract and a parent rule for self-reported incompleteness.
  Checking committed read-tool calls is a separate decision and would prove
  access, not comprehension.
- Per-call isolation overrides, a new model-facing parameter, a settings toggle,
  a browser surface, or a user-level install mode.
- Editing vendored upstream persona or skill text, or adding a runtime
  dependency.
- Automatic detection of reviewer personas. The set is explicit local policy.

## Open Questions

None for this slice. Deferred to separate decisions: whether the skill catalog,
memory or other host sections should also be omitted, and whether a checker of
committed read-tool calls should become a prerequisite for counting a review.

## Critical User Journeys (CUJs)

- **CUJ 1 — an EGM review without injected instruction files.** The eight
  generated reviewers enable `omit-instructions` and `agent-instructions` and
  carry the read contract; the two orchestrators enable neither. The user runs
  `/egm-review` in its consolidated preset (five stages without checkpoints).
  The host-composed context of each reviewer excludes the instruction-file
  baseline, while its stored agent instructions contain the persona and contract.
  The task still carries the target, optional standard, optional sources and
  conventions. A canary unique to a test `AGENTS.md` file is absent from that
  host-composed instruction-file channel; the parent could still repeat it in
  task text, which this design does not prevent.
- **CUJ 2 — an ordinary definition child.** A definition without either flag
  retains its prompt-prefix persona, workspace instructions, tool surface and
  preset. `omit-instructions` without `agent-instructions` changes only the
  baseline; `agent-instructions` without omission changes only the persona
  channel. A generic child without `agent` remains unchanged.
- **CUJ 3 — replay after an edit.** The host closes; the reviewer definition and
  `AGENTS.md` are edited; the host reopens the same data directory. A request
  reconstructed from the original child's committed state uses its original
  agent instructions and does not add the edited instruction-file baseline.
- **CUJ 4 — a malformed flag.** A definition declares a quoted or otherwise
  non-boolean value for either new field. Discovery warns with the file and
  field; dispatch of the corresponding candidate returns a typed
  `AGENT_INVALID_DEFINITION` refusal naming the file and field and creates no
  child. An absent or `false` flag is valid.
- **CUJ 5 — a reported incomplete review.** The target and every supplied
  `Standard` are required; supporting `Sources you may read` are optional.
  When a reviewer reports a required path inaccessible, the parent records the
  path, cause and `not run`, rather than retrying by narrowing optional sources.
  A transient read failure may get one retry with the same required paths.
  Silent no-read responses can still be counted: no read evidence is checked.
- **CUJ 6 — an upstream update.** The updater validates the separate reviewer
  list against an independent eight-id inventory and the pinned persona set
  before replacing output. It regenerates reviewer flags and suffixes from the
  existing TypeScript renderer; orchestrator bodies stay unchanged and acquire
  neither flag nor suffix. Invalid or missing reviewer ids stop publication.

## Technical Plan (Architecture)

### 1. The definition field

`packages/host-agent-definitions/src/frontmatter.ts` validates two optional,
independent booleans: `omit-instructions` and `agent-instructions`. Absent means
`false`; a present non-boolean, including an empty or quoted scalar, fails
parsing. `definition.ts`, `discovery.ts` and `registry.ts` carry
`omitInstructions?: true` and `agentInstructions?: true` on summary and full
definition, through metadata caching and fresh `get`. These fields describe
composition policy; this package knows nothing about EGM. The 32 KiB body cap
remains.

Discovery warns and skips an invalid file with its path and offending field.
For a candidate at a requested `<id>/agent.md` with either malformed flag,
`registry.get(id)` returns `AGENT_INVALID_DEFINITION` with path, field and
reason, rather than conflating it with a truly unknown id; genuinely missing,
disabled or unrelated definitions retain `AGENT_UNKNOWN`. The tool forwards the
typed error without creating a child.

### 2. Persona instructions and forwarding

`packages/host-session/src/agent.ts` adds an optional `instructions` to
`SessionAgentOptions`; `newSessionAgent` sets Pi's `AgentChange.instructions`
when supplied. For an opted-in reviewer, the stored `pi.agent.instructions`
is an agent instruction rather than a user message.

`packages/host-subagent/src/types.ts` adds optional `instructions?: string` and
`omitInstructions?: boolean` to `SubagentStartSpec` and `ChildCreation`. The
manager forwards them without policy decisions. For a definition with
`agentInstructions: true`, `packages/host-tools/src/subagent.ts` passes the
body as `instructions` and leaves the task unprefixed. For other definitions it
retains the existing prefix. It independently passes `omitInstructions: true`
only when the definition asks for omission. Generic spawns and forks pass
neither field. Update the tool's module contract and `agent` parameter copy to
explain this opt-in behavior.

`apps/backend/src/subagents.ts` passes optional instructions to
`newSessionAgent`, writes the omission policy before the first submit, and
reuses the child creation window for both facts. `createConversation` commits
the `pi.agent` creation change first; the host commits the policy and other
child documents before `onChildCreated`, activation or `sessions.submit`.
The first user entry is only the task plus the manager's existing parent/return
guidance. A reopened child uses the committed persona, not the current
source definition.

Both start fields remain separate from the existing definition selection (id
and optional model): selection identifies routing, whereas composition text
and omission are child-creation facts. Neither the manager nor the browser
infers an EGM role.

### 3. The durable instruction policy

`packages/host-session/src/instruction-policy.ts` registers one
conversation-scoped `LiveDoc` in the existing host-session document pattern:
`da.instruction-policy`, version 1, latest-only, `fork: "initial"`, payload
`{ readonly omit: boolean }`, initial `{ omit: false }`. It exports a writer
that commits `{ omit: true }` for opted-in children and a reader returning
`inherit`, `omit`, or a typed invalid-present failure. Absence means legacy
inheritance; a present malformed payload refuses request composition with
stable code `INSTRUCTION_POLICY_INVALID` naming `da.instruction-policy`.
Do not convert it to `false`.
The creation writer is never called for an unflagged child.

An absent record cannot distinguish a legacy child from a child whose only
policy fact was deleted from a damaged log. This design promises normal replay
of intact committed state, not detection or repair of arbitrary log deletion;
it does not store a duplicate isolation flag in `da.subagent`. A fork starts
with the policy's initial non-omitting value.

`apps/backend/src/subagents.ts` commits the policy after `createConversation`
and before publication or the first submit, beside status, permission, rename
and descriptor writes. On a failed policy or other creation write, do **not**
use `sessions.abort`: it only cancels a run and leaves an idle conversation
stored. Instead use the existing session-delete port to remove the unstarted
child and its derived row, then return `CHILD_UNAVAILABLE` naming the failed
write. If deletion also fails, report both failures and the orphaned child's
session id; never claim cleanup succeeded. The child is not activated or
returned to the caller while these writes are incomplete. Tests assert no
runnable/discoverable child after successful cleanup.

`HostConversationContext` reads the durable policy on each decision:

- `ensureSessionContext` skips instruction-file composition on `omit`; the
  skill catalog and runtime snapshot still compose in their existing order.
- `requiredUserMessages` excludes the instruction-file baseline on `omit`;
  the catalog, memory and snapshot texts remain during compaction rebuilds.
- `onFileTouched` skips instruction-file reconciliation on `omit`. Trace its
  callback registration and invocation as well as this method.
- An invalid-present result stops each path with the same typed diagnostic;
  no request falls back to inheritance after a restart. No process cache can
  disagree with the committed policy.

The policy is durable host state, not model-visible text or a second copy of
the definition file.

### 4. The generated review contract

The eight reviewer definitions alone have the local read-contract suffix.
Their generated body is the upstream persona body, a blank line, and the
fixed block:

```text
## Review Contract

Read the target and every supplied standard before returning findings. If a
required file cannot be read, report an incomplete review instead of a verdict.
```

The two orchestrator bodies stay unchanged and receive neither flag nor
suffix. The block is local generated policy, not vendored upstream text;
`verify-egm` checks its exact bytes.

The mapping tells the parent which files are required: `Target` and each
supplied `Standard`; `Sources you may read` are optional. A reviewer that
reports a required-read failure is `not run`, with path and cause recorded.
Do not retry merely with fewer optional sources. A plausibly transient failure
may be retried once with the required paths unchanged; an inaccessible path
with no plausible recovery is `not run` immediately. A plausible complete
report is **not** evidence of a read; the parent does not inspect the tool log
in this slice. The generated block instructs reviewer behavior; the mapping
owns the observable self-report classification.

A separate committed `scripts/egm/reviewer-personas.txt` lists the eight
reviewer ids, sorted, LF and with no comments. It is distinct from the
existing model-assignment JSON because model choice and review policy are
separate contracts. `scripts/egm/definitions.ts` validates both inputs and
compares the list against an independent fixed eight-id reviewer inventory;
the two orchestrator ids are excluded. The renderer, updater and gate use one
validated plan so a missing, extra, duplicate, dangling or orchestrator id
fails before replacement. The gate independently compares the committed
outputs and the mapping's not-run rule. No runtime dependency reads the list.

### 5. EGM generation and gate

The existing `scripts/egm/update-bundle.sh` clones the pinned upstream source
and invokes `scripts/egm/definitions.ts` with the cloned personas,
`model-assignments.json`, the new reviewer list and a fresh staging directory.
Extend `buildDefinitionPlan`/`renderDefinition` there: validate all ten source
ids and the exact eight-id reviewer inventory against the separate list and
mapping **before** publishing any staged definition or replacing the bundle.
A missing valid reviewer, unexpected reviewer, duplicate, dangling id or
orchestrator entry is an error naming the input and id. The negative updater
tests assert existing bundle and definitions remain byte-unchanged.

For each reviewer, render `id`, `description`, `name`, optional existing
`model:`, then `omit-instructions: true` and `agent-instructions: true`, followed
by the upstream persona body and the contract suffix. For both orchestrators,
retain their body bytes, optional existing model and no reviewer flags/suffix.
Validate each rendered file through the runtime parser and the existing 32 KiB
body cap. The updater continues to publish the one complete staged plan; it
must not acquire a second shell renderer. An upstream source change still goes
through the pinned updater and provenance/manifest checks, not hand edits to
vendored personas.

`scripts/verify-egm.ts` compares the committed definitions, via the runtime
registry, with the independent eight-id inventory, reviewer list, original
persona content plus suffix where applicable, flags, mapped models, and the
mapping's self-reported-incompleteness rule. Its tests include omitted or extra
valid reviewers, duplicate/dangling ids, missing or extra flags/suffixes,
including an orchestrator, and no-publication failures.

The design does not change the vendored bundle, `ADAPTER.md`'s dispatch shapes,
the seven adapter skills, the design-tier rules, or the browser. It updates the
architecture contract and the script contract to name the new field, the policy
document and the generated suffix.

### Ownership

| Fact | Owner |
| --- | --- |
| `omit-instructions` and `agent-instructions` shape, discovery, registry and invalid-definition code | `@durable-agents/host-agent-definitions` |
| Start/creation fields and manager forwarding | `@durable-agents/host-subagent` |
| Definition resolution and field passing | `@durable-agents/host-tools` |
| Agent `instructions`, policy document, context skip | `@durable-agents/host-session` |
| Child creation write and failed-child deletion | `apps/backend/src/subagents.ts` with the existing session-delete port |
| Reviewer list, generated bytes, self-reported-incompleteness handling | `scripts/egm/`, `scripts/verify-egm.ts` and `.agents/egm/ADAPTER.md` |

### Replay, ordering and the log

`pi.agent.instructions` and `da.instruction-policy` are committed child state
before the activation's first submit. Reopening an intact session log restores
the original reviewer persona and omission decision without rereading the
source definition, even if it or `AGENTS.md` changed. Assert the reconstructed
model request, not just each document's presence. The model-visible instructions
are in `pi.agent`, satisfying [publish at the commit](../architecture.md#publish-at-the-commit).
A fork starts from the policy document's non-omitting initial value, so it
does not inherit the reviewer's isolation decision. Pi may still copy the
parent's stored `pi.agent.instructions` on a fork; this design does not change
that existing fork behavior or claim to erase the copied persona.

## Non-Functional Requirements

- **Durability.** Reviewer agent instructions and the omission decision survive
  normal host restart, compaction and later edits to the definition and
  instruction files. A present corrupt policy refuses a request; a wholly
  deleted policy fact is indistinguishable from legacy absence. If intact
  `pi.agent.instructions` or `da.instruction-policy` cannot reconstruct the
  effective request, implementation stops for a revised design.
- **Context budget.** The eight reviewer personas move channels without a
  duplicate in the first user message, and each gains the fixed contract text.
  Other definitions keep their existing prompt text. Measure request tokens
  rather than assuming the extra contract is free.
- **Latency.** An opted-in child's context composition reads its policy document
  and skips instruction-file composition; no added model call or filesystem
  scan is intended. Measure the difference instead of claiming net neutrality.
- **Privacy.** The definitions are vendored local text; the policy adds no new
  data. The instructions are already model-visible and committed.
- **Compatibility.** No new dependency, wire method, settings field or browser
  change. Definitions without the two opt-in fields keep their prompt-prefix
  persona and inherited instructions; only the eight generated EGM reviewers
  enable both fields in this slice.

## Alternatives Considered

- **Keep the persona as a prompt prefix and only add isolation.** Rejected: it
  leaves the persona below the host system prompt and the instruction baseline,
  which is the authority defect this design exists to fix. Pi already supports
  the right channel.
- **Put the review contract in `ADAPTER.md` only.** Rejected: it would be a
  parent task instruction, not part of the reviewer's agent instructions, and
  every parent dispatch would have to repeat it. The generated definition is the
  reviewer's instruction owner; the mapping keeps only the not-run handling.
- **Put the review contract in every adapter `SKILL.md`.** Rejected: the
  adapters point at the mapping and carry no copied contract; a second copy
  would drift.
- **Keep the definition body byte-identical to the persona and declare the
  contract in a new frontmatter field.** Rejected for this slice: the host would
  need an EGM-specific wording source, and a field without a body leaves the
  reviewer instruction invisible to the agent. The generator suffix is one
  explicit local byte range the gate can check.
- **Omit broader context (skill catalog, memory, host sections) now.**
  Deferred: the documented gap is the host-injected instruction-file chain.
  Omitting more would change reviewer behavior without evidence about the
  other channels; a later context-profile decision can measure that separately.
- **Reuse the `da.subagent` descriptor for the isolation flag.** Rejected: the
  descriptor belongs to `host-subagent`, and the instruction composer belongs to
  `host-session`; reading one package's document from the other would add a
  cross-package ownership dependency. A `host-session` document keeps the
  context decision with its composer.
- **Per-call `omitInstructions` from the parent.** Rejected: the definition
  policy is stable and the child fact is durable; a per-call override would make
  the same definition behave differently per dispatch and would let a parent
  widen a reviewer's context.
- **Check committed read-tool evidence before counting a review.** Deferred:
  recorded calls could show access but need path normalization, attribution,
  result checks and false-negative handling; they cannot prove comprehension.
  This design instead claims only an instruction and parent handling of
  self-reported required-read failures.
- **Detect reviewers from the persona `role` field.** Rejected: the field is
  carried, not enforced, and the EGM reviewer set is a product policy. The
  committed list is explicit and testable.
- **Unify reviewer classification and model assignments in one JSON file.**
  Rejected for this slice: the implemented model-assignment input has its own
  schema, whereas reviewer membership is a separate policy. A shared file
  would migrate that format and widen this change; the existing TypeScript
  renderer validates the two inputs together before publication.
- **Move every definition's persona into agent instructions.** Rejected for
  this slice: it would change instruction precedence for non-EGM definitions.
  An independent `agent-instructions` opt-in limits the channel change to the
  eight generated reviewers while permitting future explicit adoption.
- **Restore inherited instructions on a corrupt present policy.** Rejected:
  availability would improve but silently undo the child's declared omission.
  Refuse composition with a typed diagnostic; ordinary absence still inherits.

## Detailed Implementation Plan

The source write allowlist is below. No source files are deleted and no
runtime dependency is added. The user approves the design separately after
review resolution; this proposed status does not authorize implementation.
Each phase must finish typechecked and with its owning tests passing. Until
Phase 4, incomplete reviewer behavior is not claimed to be shipped; the
existing definitions retain their old behavior until regenerated and checked.

### Phase 1 — definition field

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

Add independent strict boolean `omit-instructions` and `agent-instructions`
fields, summary/definition caching and fresh-registry propagation. Make a
candidate with either malformed field produce a warning and a dispatch-time
`AGENT_INVALID_DEFINITION` diagnostic with path and field; a truly unknown id
remains `AGENT_UNKNOWN`. Test absent/true/false and invalid values, a changed
cached summary, a fresh `get` after editing, and no child on malformed dispatch.
Check `vpx --test packages/host-agent-definitions/src/*.test.ts` and
`vp run typecheck` before Phase 2.

### Phase 2 — persona instructions and forwarding

Modify:
- `packages/host-session/src/agent.ts`
- `packages/host-session/src/agent.test.ts`
- `packages/host-subagent/src/types.ts`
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
- `apps/backend/src/tools/subagent-definitions.test.ts`
- `apps/backend/README.md`
- `apps/backend/src/README.md`

`newSessionAgent` sets optional stored `instructions`. The manager forwards
optional `instructions` and `omitInstructions` through `SubagentStartSpec` and
`ChildCreation` without interpreting them. The tool passes the body as
instructions only for `agentInstructions: true` and keeps the prefix for other
definitions; omission is independent. Update its module comment and model-facing
`agent` parameter copy. Tests assert the stored reviewer instructions, a first
user entry containing only task plus parent/return guidance, and the unchanged
prefix for non-opted definitions, generic children and forks. A reopen test
asserts the original reviewer instructions through the host session path.
The context policy arrives in Phase 3, so do not claim an isolated reviewer at
this checkpoint. Check the five focused Phase 2 test files listed above and
`vp run typecheck` before Phase 3.

### Phase 3 — instruction policy and context skip

Create:
- `packages/host-session/src/instruction-policy.ts`
- `packages/host-session/src/instruction-policy.test.ts`

Modify:
- `packages/host-session/src/conversation-context.ts`
- `packages/host-session/src/index.ts`
- `packages/host-session/README.md`
- `packages/host-session/src/README.md`
- `apps/backend/src/subagents.ts`
- `apps/backend/src/subagents.test.ts`
- `apps/backend/src/host-request-context.test.ts`

Register the versioned `da.instruction-policy` document in the existing
host-session document registry, export its writer and tri-state reader, and
commit `omit: true` before first submit only for opted-in children. Read the
policy in submit composition, the request-fallback guard and file-touch
reconciliation; trace the file-touch callback's wiring. Test no host-injected
instruction-file baseline on first request, in fallback context, after file
touch and after reopening an intact log with changed files; ordinary and fork
children still inherit. An absent document inherits, but present corruption
refuses with a diagnostic naming the document. Extend the child-creation port
to the existing session-delete operation; on a policy write failure, delete
the unstarted child and return `CHILD_UNAVAILABLE`, asserting no discoverable
or runnable child remains. If deletion fails, include both errors and the
orphan id. Check the three focused Phase 3 files listed above and
`vp run typecheck` before Phase 4.

### Phase 4 — EGM contract, generation and gate

Create:
- `scripts/egm/reviewer-personas.txt`

Modify:
- `.agents/agents/egm-codebase-details/agent.md`
- `.agents/agents/egm-comprehension/agent.md`
- `.agents/agents/egm-design/agent.md`
- `.agents/agents/egm-implementation-readiness/agent.md`
- `.agents/agents/egm-inventive-catalyst/agent.md`
- `.agents/agents/egm-structural/agent.md`
- `.agents/agents/egm-style/agent.md`
- `.agents/agents/egm-zoom-out/agent.md`
- `.agents/egm/ADAPTER.md`
- `scripts/egm/update-bundle.sh`
- `scripts/egm/definitions.ts`
- `scripts/egm/README.md`
- `scripts/egm-definitions.test.ts`
- `scripts/verify-egm.ts`
- `scripts/verify-egm.test.ts`
- `scripts/README.md`
- `docs/architecture.md`

The list names exactly eight reviewers. `definitions.ts` validates it against
an independent fixed inventory, the cloned persona ids and the separate model
mapping, then renders both flags and the contract suffix into reviewers only.
`update-bundle.sh` passes the new list to the existing staging CLI and publishes
only after validation. Its isolated fixture tests prove that missing/extra,
duplicate/dangling and orchestrator entries fail before replacement and leave
existing bundle and definitions byte-unchanged. Preserve both orchestrator
bodies, optional model frontmatter and the absence of reviewer flags/suffixes.
The gate checks committed output through the real registry and the mapping's
self-reported-incompleteness sentence; update the scripts and architecture
contracts. No regenerated vendor persona or adapter skill is hand-edited.
Check `vpx --test scripts/egm-definitions.test.ts scripts/verify-egm.test.ts`,
`vpx scripts/verify-egm.ts`, `bash -n scripts/egm/update-bundle.sh`, and
`vp run typecheck` before Phase 5.

### Phase 5 — current contracts and final gate

Search repository references to `ParsedAgentFrontmatter`, `AgentDefinition`,
`AgentDefinitionSummary`, `SubagentStartSpec`, `ChildCreation`,
`newSessionAgent`, `HostConversationContext`, `ensureSessionContext`,
`requiredUserMessages` and `onFileTouched`, including the latter's registration
and callers. Every implementation reference must forward the new fields or
deliberately retain the absence path. Run the focused suites above, then
`vp run verify-md-links`, `vp run verify-docs-index`, `vp run verify-designs`,
`vp run verify-egm`, and `pnpm verify` once.

## Verification Plan

- **Definition and compatibility:** absent/true/false/malformed values for
  both opt-ins, summary caching and fresh `get`, an invalid candidate's
  `AGENT_INVALID_DEFINITION` naming its file and field versus a truly unknown
  id's `AGENT_UNKNOWN`; the 32 KiB cap stays. Non-opted definitions keep the
  persona prefix, inherited instructions and existing tool/model behavior.
- **Reviewer composition:** the eight opted-in reviewers have stored
  `pi.agent.instructions` equal to the upstream body plus the fixed suffix;
  their first user entry has task plus parent/return guidance, not the persona.
  Orchestrators retain their unchanged body in the prompt. Generic spawns and
  fork starts pass neither new field, although a fork can inherit its parent's
  already stored agent instructions through Pi's existing fork semantics.
- **Instruction-file boundary:** place a canary only in a test `AGENTS.md` and
  assert that the host does not inject that baseline into opted-in review
  requests, fallback context or file-touch reconciliation. Other channels
  (catalog, memory, runtime snapshot and explicit task text) remain available.
  A non-isolated definition child still receives the baseline.
- **Replay and failure:** close the host, change definition and instruction
  files, reopen the same data directory, and inspect the reconstructed request:
  original persona instructions, no changed host-composed instruction-file
  text. Check malformed-present policy refusal, absent-policy legacy
  inheritance and fork reset. Simulate a policy write failure and assert
  `CHILD_UNAVAILABLE` plus child deletion; test cleanup failure with orphan id.
- **EGM generation and handling:** the list exactly matches the independent
  eight-id inventory; every reviewer has both flags and the exact suffix; the
  two orchestrators have neither. Missing/extra, duplicate and dangling ids,
  forbidden orchestrator fields and invalid generated bytes fail before
  publication. The mapping records self-reported inaccessible target or
  standard as `not run`, naming the path and reason; an optional source is not
  required and a complete-looking response is not verified read evidence.
- **No real model calls, network access or provider credentials** are required.
  The host suites use the scripted local model.

## Risks and Mitigations

- **A reviewer loses conventions it needed.** Only the reviewer set opts in;
  the parent passes applicable conventions for it to challenge. The canary
  test measures omission of host-injected instruction-file text, not absence
  of all author framing.
- **The persona change alters review behavior.** Upstream persona bytes stay
  unchanged, but their channel changes and the reviewer gains the fixed
  contract. Non-opted definitions keep their existing channel. Stop for a
  revised design if Pi cannot persist the reviewer instructions as an agent
  section.
- **Replay loses effective context.** Verify the reopened host's actual request
  after editing the definition and instruction files, not merely the documents;
  if intact committed facts cannot reconstruct it, stop rather than inventing
  another durable format.
- **A corrupt or missing policy changes behavior.** A present malformed policy
  refuses request composition with a typed diagnostic; an absent policy means
  legacy inheritance. Deletion of the only committed fact is undetectable, so
  arbitrary log loss is not covered by the lifetime guarantee.
- **Failed creation leaves an orphan.** `sessions.abort` alone leaves an idle
  conversation; delete the unstarted child on a policy write failure, assert
  its absence and report both errors plus its id if cleanup fails.
- **The read contract is only a prompt.** A reviewer can silently skip a read.
  Record its *reported* required-read failure as not run, without pretending
  that a confident answer proves a read. A transcript evidence checker is
  separate work.
- **Generated definitions drift.** The committed reviewer list is checked
  against an independent fixed eight-id inventory and the pinned source before
  replacing outputs; the same TypeScript renderer validates model assignments
  and reviewer policy. A persona-set change requires a deliberate list and
  inventory update.
- **Instruction-file omission is confused with sandbox isolation.** The
  reviewer still shares the workspace and sandbox; source lists remain
  advisory, and skill catalog, memory and task text are not omitted.
