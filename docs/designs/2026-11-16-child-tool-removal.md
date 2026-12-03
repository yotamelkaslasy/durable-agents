# Child tool removals across direct calls and Code Mode

Status: implemented
Date: 2026-11-16
Author: Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-16-child-tool-removal/01

## Overview

A newly created child must not be able to use a tool that its child policy removes. That restriction
must agree across the model's direct tool list, the Code Mode declaration catalog, and calls made by
a Code Mode script. Today the host applies child removals only to the direct list. A runtime probe
confirms that a removed tool can still execute through Code Mode when Code Mode remains available.

This design enforces the existing child-policy tool sets without adding a policy arm or expanding
its creation-time inventory. It builds on the [child tool policy design](2026-11-15-egm-child-tool-policy.md).
The author chose composition-only writes for new child restrictions: `tools.remove` enforces the
restriction, and the builder leaves any copied `modelTools` offer settings intact. The fix is
forward-only, with no migration of existing child restrictions. The SDK section is hidden whenever
the resolved request does not offer Code Mode. New delegated forks use the current parent's
composition boundary rather than treating the historical seed as an additional ceiling.

## The Problem

The host has three child policies: a reviewer keeps four read tools, an orchestrator keeps those tools
plus the approved writing and delegation tools, and a generic child inherits its parent's permitted
tools minus standing child exclusions. Users rely on those restrictions when delegating work.

[`newSessionAgent`](../../packages/host-session/src/agent.ts) currently records `removeTools` as
`pi.agent.modelTools.remove`. In the installed Pi 1.5.2 runtime, `modelTools` controls only direct
model calls. Pi separately derives the tools that scripts may call from the composition filter,
`pi.agent.tools`. Code Mode uses that callable set for both its SDK text and its execution table.

This produces two different failures:

- **Children without Code Mode receive misleading declarations.** The SDK can still describe removed
  tools, even though the child cannot run Code Mode. These declarations consume prompt space and
  describe a route the child cannot use. No token saving has been measured.
- **Children with Code Mode retain a route to excluded tools.** A tool hidden from direct calls can
  still run through `await tools.<name>(...)`. Independent wrappers may refuse it, but a removal is
  not enforced merely because another policy layer could deny the same call.

### Runtime evidence

The reproducible probe uses the actual host agent builder, installed Pi harness, Code Mode
extension, and worker-thread QuickJS sandbox, with a local scripted provider and harmless in-memory
counters. The final run on Node v26.13.1 passed **8 cases, with 0 failures and 0 skips**. The run
recorded the observed tool offers, SDK sections, execution counts, and committed tool results; the
probe and its raw output are not in the tree and remain in git history (`a0be94e`).

| Filter and attempted route | Removed tool in SDK | Removed tool executions | Outcome |
| --- | --- | --- | --- |
| No removal, direct call | Yes | 1 | Control succeeds |
| Current host removal, direct call | Yes | 0 | Tool unavailable |
| Current host removal, Code Mode call | Yes | 1 | Removed tool executes |
| Current host removal, Code Mode call with a refusing wrapper | Yes | 0 | Wrapper runs and refuses |
| Current host removal of both target tool and Code Mode | Yes | 0 | Code Mode unavailable; stale declaration remains |
| Composition removal, direct call | No | 0 | Tool unavailable |
| Composition removal, Code Mode call | No | 0 | Script has no such tool; no nested call is made |
| Composition removal of both target tool and Code Mode | No | 0 | Code Mode unavailable; retained-tool declarations remain |

A retained read-like tool stays declared in all eight cases, including when Code Mode itself is
removed. Composition filtering therefore removes disallowed declarations; it does **not** by itself
hide the whole SDK section from a child without Code Mode.

The probe confirms the runtime mechanism, not a production exploit or a bypass of the host's actual
permission or sandbox gates. Its wrapper is a test wrapper. It does not dispatch a child through the
app's subagent manager, test each real excluded tool, or establish behavior after reopening or forking.
Those paths need regression coverage in the eventual verification plan.

There is also an inheritance constraint.
[`createChild`](../../apps/backend/src/subagents.ts) reads only the parent's stored `modelTools`
filter when calculating the child's removals. A change that writes composition restrictions must
account for that reader and copied agent state; changing the creation field alone does not establish
the contract for every descendant.

## Goals

- **G1 — enforce removal on both call routes.** A tool removed by child policy cannot execute either
  as a direct model call or through a Code Mode script, including an attempted call that ignores the
  advertised tool list.
- **G2 — align declarations with the restriction.** A removed tool is absent from the child's direct
  offer, Code Mode declarations, and script discovery surfaces. This does not imply that every
  retained tool must be offered directly: Pi's caller and deferred-tool rules still apply.
- **G3 — preserve grants and inheritance.** The existing read-only, orchestrator, and inherit arms and
  standing exclusions keep their intended meaning. For new delegations, the child's permitted set
  is bounded by both filters stored on the current parent at creation. Retained tools keep working
  through their existing wrappers.
- **G4 — make stored-state compatibility explicit.** The technical plan must state which new,
  forked, and reopened child sessions the change covers, how existing filter shapes are interpreted,
  and any legacy limitation. Updating a builder must not be presented as repairing old documents.
- **G5 — keep reproducible evidence.** Add deterministic regression coverage for runtime admission,
  prompt and discovery scoping, inheritance, and the chosen stored-state behavior, without a network
  model or provider credentials.

## Non-Functional Requirements

- **Enforcement:** admission does not depend on a model obeying its offer or prompt. A removed tool
  must not run through either route in the newly created child; independent host gates still apply.
- **Durability:** creation restrictions and effective prompt section changes use Pi's committed
  document and system-entry paths. Add no in-memory-only model-visible policy or catalog.
- **Bounded work:** add name-set evaluation at child creation and an offered-tool presence check at
  preparation, not a historical scan, network lookup, or new background worker. Preserve Pi's SDK
  budget and renderer; claim no unmeasured latency or token-saving target.
- **Lifecycle:** tests and production retain the existing sandbox, registration, and host ownership
  rules. The visibility wrapper does not own another worker or change shutdown ordering.

## Non-Goals

- New child policies, new grants, changes to definition discovery, or broader EGM workflow changes.
- Replacing permission presets, plan-mode checks, secret-path rules, or filesystem and process
  confinement. Tool removal is not process isolation.
- Forking, patching, or upgrading Pi, adding a runtime dependency, or changing public tool names.
- Treating every use of `modelTools` as an access restriction. Direct-offer filtering remains a
  distinct Pi capability; this design concerns the host's child-policy removals.
- A general prompt-size or Code Mode catalog redesign. The only extra presentation rule is to hide
  Pi's SDK section when the request does not offer Code Mode; Pi still owns its contents.
- Migrating existing child filters, reconstructing erased restrictions, or adding a new startup
  barrier. The forward-only decision leaves legacy execution restrictions as they are; a fresh
  delegation is required to obtain the new child-creation guarantee.

## Open Questions

None for the selected architecture.

## Critical User Journeys (CUJs)

### CUJ 1 — a newly dispatched reviewer stays read-only

A definition without an orchestrator policy produces a child with only the four permitted read tools,
intersected with the current parent's restrictions. Its request has neither Code Mode guidance nor
the SDK section. A forced call to a removed write or delegation tool cannot execute.

### CUJ 2 — a generic child cannot use Code Mode to regain excluded tools

An inheriting child retains Code Mode when its current parent permits it. Retained tools work through
the existing wrappers. A standing exclusion is absent from the direct offer, SDK, and script discovery;
a forced direct call or script attempt does not enter the excluded tool's body.

### CUJ 3 — an orchestrator cannot widen its own descendants

An orchestrator child keeps only its existing arm intersected with both current-parent filters. Its
reviewer descendants keep that restriction and their read-only arm. A generic descendant cannot
regain a tool that the current delegating parent has removed through either supported stored filter.

### CUJ 4 — a delegated fork uses the current parent's composition boundary

A historical seed removes a tool that the current parent now permits. A new delegated fork uses the
current parent's filters, its child arm, and standing exclusions for its new composition restriction;
the historical composition restriction is not an additional ceiling. The copied direct-offer filter
remains separate. Ordinary ownerless session forks still copy the selected seed state as before.

### CUJ 5 — rollout and SDK visibility are explicit

A reopened new child retains its stored composition restriction. A legacy child gets no child-filter
migration and may retain the execution gap. Independently, every prepared request hides the SDK while
Code Mode is not offered and restores Pi's original rendering when it is offered again.

## Technical Plan (Architecture)

### Selected contract and ownership

The author selected these four decisions:

| Decision | Selected behavior | Accepted limit |
| --- | --- | --- |
| Creation storage — A | Write hard child-policy removals only to `tools.remove`; the builder neither writes nor clears `modelTools`. | Copied direct-offer state may further narrow direct calls. |
| Legacy rollout — A | Forward-only enforcement for new delegations; no startup migration. | Already-stored legacy children may retain the execution gap. |
| SDK visibility — B | Hide Pi's SDK section unless the resolved request offers Code Mode. | This is an additional host presentation rule, not part of composition filtering. |
| Delegated fork — A | Calculate the new composition restriction from the current parent's filters, child arm, and standing exclusions. | A historical seed's lifted composition restriction need not remain a ceiling. |

Keep policy calculation in `apps/backend/src/subagents.ts:createChild`, stored-filter
interpretation and the creation builder in `packages/host-session/src/agent.ts`, and tool
inventory, prompt wrapping, and execution wrappers in `packages/host-tools`. No second registry,
policy document, execution layer, public tool, dependency, or Pi patch is introduced.

### Normalize both current-parent filters

Retain `toolNamesAllowedBy(filter, composedNames)` as the one normalizer and retain its exported
name and call shape. It accepts the stored composition or direct-offer filter. Its name-set rules are:

- Absent: every composed name.
- Array: exactly the array's composed names; an empty array allows none.
- Removal object: every composed name except its `remove` names.
- An unknown stored name cannot introduce an uncomposed tool. A `modelTools.add` entry does not
  override a removal or supply a separate grant; Pi still owns actual deferred loading and offers.

Call it for both fields and intersect the results before applying the existing child arm:

```text
Composed tool names
  ∩ names allowed by current parent pi.agent.tools
  ∩ names allowed by current parent pi.agent.modelTools
  ∩ child policy arm (no extra narrowing for inherit)
  − standing child exclusions
  = permitted child names

Composed registrations outside that set
  → explicit child tools.remove creation change
  → Pi composition filter
  → direct offers and script-callable tools
                       ├─ SDK and discovery, if Code Mode is offered
                       └─ nested execution through existing wrappers
```

This preserves the host's rule that a current parent's direct-offer restriction also bounds new
descendants. It does not turn every Pi `modelTools` filter into an execution restriction within
that parent. These are stored name constraints, not a reimplementation of Pi's extension selection,
caller eligibility, deferred-tool rules, or final offer ordering.

Keep the existing three policy arms, their inventories, the by-name complement over composed
registrations, and the `CHILD_UNAVAILABLE` refusal when the permitted set is empty. Both current
filters contribute to the parent's allowed set named in that refusal. Do not rely on a wrapper to
compensate for a removed tool remaining callable. Retained tools keep their existing wrappers.

### Record composition restrictions without replacing direct-offer state

The builder's optional `removeTools` distinguishes an omitted option from an explicit list:

| Builder input | Creation change | Reason |
| --- | --- | --- |
| Option omitted | Omit both tool-filter fields. | Root creation stays unchanged; an ordinary session fork does not clear copied filters when selecting its model, cwd, or thinking level. |
| Explicit nonempty list | Write `tools: { remove: registrations }` using the existing deduplication; omit `modelTools`. | Pi excludes these tools before deriving either direct offers or script-callable tools. |
| Explicit empty list | Write `tools: { remove: [] }`; omit `modelTools`. | A delegated child with no calculated removals must replace, rather than accidentally retain, a historical seed's composition restriction. |

`createChild` always passes its complete calculated removal list, including an empty one.
Ordinary session creation and ownerless session forks continue to omit this option. The explicit
empty-list behavior is necessary to implement the selected current-parent fork boundary without
adding a second builder flag or clearing unrelated copied state.

Pi's existing `configure()` replaces each supplied filter as a whole and stores registration
names. New child changes therefore contain registrations in `tools.remove`; their committed
`pi.agent.tools.remove` contains strings. There is no new document kind, version, or schema.
Omitting `modelTools` does not mean it will be absent in the stored child: Pi may have copied it.
A copied array, removal object, or deferred-tool `add` list is not replaced by this builder.

### Delegated fork boundary: current parent, not an extra historical ceiling

The author selected **A — current-parent composition boundary**. Spawn and delegated fork use the
same current-parent calculation. Do not add a historical `AgentDoc` read or intersect with the
seed's composition filter. Pi copies the seed agent and then applies the freshly calculated
composition restriction as part of the fork's creation change; no post-creation widening is needed.
A fork without a completed seed uses the existing fresh task-owned creation path. The seed is the
committed entry immediately before the current turn's first live-input entry, as defined by
[`lastCompletedEntry`](../../packages/host-subagent/src/providers.ts). When that opening entry is
first, or no boundary is found, there is no seed and no parent transcript is copied.

If a historical seed disabled `bash` but the current parent and child arm now allow it, the
new delegated child may composition-enable it, subject to independent host gates. Test this case,
the inverse case where the current parent has become stricter, and the explicit-empty-list case.
The copied seed's `modelTools` remains a separate direct-offer filter rather than becoming an
implicit historical hard ceiling. A narrower copied offer can hide a direct tool without removing
it from scripts; that is normal Pi offer-filter behavior, not a child-policy removal.

Other lifecycle writers can still update copied offer state. In particular, the existing
[plan-mode residue cleanup](../../packages/host-plan/src/provider.ts) clears `modelTools` objects
that remove `exit_plan_mode` or the retired `propose_plan`. That cleanup cannot remove the
new hard `tools` restriction. This design does not change its legacy recognition rule or promise
that all copied offer state survives unrelated lifecycle reconciliation.

### Gate the SDK at request preparation

The author selected **B — hide the SDK without Code Mode**. Add an internal
`packages/host-tools/src/codemode-visibility.ts` section-wrapper helper and register it with Pi's
public `wrapSection` hook beside the existing Code Mode composition in `src/index.ts`.
Target Pi's existing `codemode` section, not the host's separate `tool-codemode` guidance.

| Resolved request offer | Wrapper behavior |
| --- | --- |
| `input.agent.tools` includes `codemode` | Invoke the original renderer with the original input and context; return its result unchanged. |
| It does not | Return `undefined`, so Pi omits the section from the desired prompt. |

Preserve the section key and tagging. Leave SDK formatting, declaration selection, namespace
grouping, discovery, and script execution with Pi. Do not inspect stored filter fields, parse the
SDK text, copy the catalog, or alter the script sandbox. The existing host guidance gate remains.

This decision is per preparation, not a host-open toggle. Pi's committed system-section deltas remove
a previously shown SDK from the effective prompt and restore original rendering when Code Mode
returns. Historical log entries remain intact. Transition tests must inspect the effective replayed
prompt, for example with Pi's `getCurrentSystemPrompt`, rather than searching all historical
system messages for old SDK text. Normal root requests must retain their original SDK rendering.

### Forward-only compatibility

The author selected **A — no legacy child-filter migration**:

| Session path | Behavior after implementation |
| --- | --- |
| New spawned child | Record the newly calculated composition restriction. |
| New delegated fork | Record the current-parent restriction, replacing copied seed composition state; preserve the builder's separation from copied direct-offer state. |
| Reopened child created with the fix | Its stored composition restriction remains in effect without recomputation from a definition. |
| Reopened legacy child | No new hard-removal guarantee or child-filter rewrite; existing lifecycle reconciliation continues as before. |
| Ordinary ownerless session fork | Keep the selected seed's as-of filters. The builder omits filter changes; it neither clears nor upgrades legacy restrictions. |
| Prepared SDK for any session | Apply the new visibility wrapper, independently of whether its stored child restrictions are legacy. |

The [durable child descriptor](../../packages/host-subagent/src/state.ts) does not store its original
policy arm, and legacy plan cleanup may already have erased an offer filter. Do not reconstruct an
old grant from today's definition or imply that a missing filter proves the original parent was
unrestricted. A fresh delegation obtains the new restriction calculated from the available current
parent state; it cannot recover a restriction already lost there.

Startup ordering, pending legacy tasks, the descriptor format, and ordinary fork behavior remain
unchanged. No startup barrier, migration marker, new refusal code, or repair command is added. The
legacy execution gap is an accepted rollout limitation, not a claim that wrappers or confinement
make the old removal mapping sufficient.

### Approval and inventory lifetime

The user explicitly approved implementation after rejecting the review's procedural invalidation
from an unrelated concurrent contracts commit. Cycle 01 is retained as the gate for this design;
this exception does not change the general review rule. The selected architecture remains unchanged.

The stored removal list excludes names composed at creation, not arbitrary registrations introduced
by a future host version. A reopened child can gain a newly composed name not in that list. This is
an accepted inventory-evolution limit, separate from the legacy offer-only gap; fresh delegation
recalculates the selected arm against the current inventory. A positive composition allowlist would
freeze admitted names across inventory growth, but would change the approved removal-based builder
contract and generic-child extensibility. It is not selected here. Tests must make this boundary
explicit rather than claim an across-upgrade closed surface.

### Owner changes and evidence required

The three production owners are the existing agent builder/normalizer, the app's child calculation,
and the host tool factory plus its new internal SDK visibility helper. Keep public delegation and
settings contracts unchanged. Their owning tests and package contracts must describe composition
restrictions separately from direct-offer filters; the EGM adapter must describe the resulting
read-only request surface without claiming a legacy migration.

Regression evidence must cover both execution routes, retained-tool success through wrappers,
direct offers plus SDK and discovery scoping, both current-parent filters, all three child arms,
the selected delegated and ordinary fork behavior, reopen behavior, and SDK hide/restore transitions.
Use deterministic local providers and harmless effects. The earlier eight-case runtime probe is
mechanism evidence, not a substitute for the implementation regressions specified below.

## Alternatives Considered

### Keep offer-only removals and repair only the prompt

Continue writing `modelTools.remove`, optionally pruning or hiding the SDK text. This preserves the
current stored shape and can remove prompt noise without changing tool execution.

**Rejected by runtime evidence:** the probe's removed sentinel still executed through Code Mode.
Changing the text alone cannot enforce G1. Independent wrappers remain useful but do not make an
offer-only restriction a hard removal. The existing Pi composition filter supplies both declaration
and execution scoping without another execution-policy layer.

### Write the same child removals to both filters

Write identical removal lists to `tools` and `modelTools`. Composition would enforce the restriction,
and the direct-offer field would retain the representation that current tests and readers expect.
This is a viable alternative, not the failing offer-only mechanism above.

**Not selected:** keep one newly written hard-restriction representation and preserve the
builder's separation from copied direct-offer state. A second write duplicates the policy and
replaces copied arrays or deferred-tool `add` state. It would not eliminate the need to account for
both current-parent filters when calculating descendants.

### Upgrade legacy children before resuming work

Durably narrow recoverable legacy child composition filters before `runtime.resume()`, and refuse
ambiguous cases rather than guessing their original grants. This would cover more existing sessions
than a creation-only change and reduce the known legacy execution gap.

**Not selected:** use a forward-only rollout, without startup migration or new refusal and
recovery behavior. The original policy arm is not stored, and plan-mode cleanup may already have
erased a legacy filter. An upgrade would need to handle those cases before resumption, not merely
copy a field. The accepted cost is explicit: old children and historical copies may retain the gap;
fresh delegation does not reconstruct restrictions already lost from the current parent.

### Keep the scoped SDK when Code Mode is unavailable

Let Pi render declarations for retained callable tools even without a direct Code Mode offer.
Composition would still remove the forbidden entries, so enforcement would not depend on this
presentation choice. It avoids an extra host wrapper around a provider-owned section.

**Not selected:** hide the whole SDK when its scripting route is unavailable. Keeping it would
leave, for example, four read-tool script declarations in a reviewer prompt that has no Code Mode.
The selected wrapper adds visibility and transition tests but leaves Pi's renderer unchanged when
the request offers the tool. No token-saving quantity is claimed.

### Preserve the historical seed's composition ceiling on delegated forks

Read the seed's `AgentDoc` with `snapshotAsOf` and intersect its composition filter with the
current-parent result. This would preserve stricter historical hard restrictions even after the
parent deliberately lifted them. It is a defensible policy for a fork tied to historical authority.

**Not selected:** new delegated children use the current parent's composition boundary and
their selected child arm, whether spawned or forked. A historical ceiling would add an as-of read
and could retain a restriction the current parent no longer imposes. The selected rule may enable a
tool forbidden by the old seed, never one forbidden by the current-parent calculation; ordinary
ownerless forks still retain their as-of seed behavior.

### Change Pi's `modelTools` semantics

Patch Pi so an offer-only removal also narrows script-callable tools, or replace its SDK renderer and
sandbox tool table locally. That would address the split below the host's child creation code.

**Excluded by repository constraint:** do not fork or patch Pi. The split supports the valid case of
a tool hidden from direct offers but available to scripts. Pi already provides `tools` for composition
filtering and `wrapSection` for host presentation changes, so this design does not need to change
those semantics or duplicate the provider-owned catalog.

## Detailed Implementation Plan

The user has approved this implementation scope. No production file deletion is planned. Paths
below are repository-relative; new source paths are deliberately not links until the files exist.

Use three stable phases; the numbered items below are tasks, not individual checkpoints:

- **Phase A — composition enforcement:** items 1–2, the hard-filter assertion changes in item 5,
  and their contract corrections in item 7. Before proceeding run
  `vpx --test packages/host-session/src/agent.test.ts packages/host-session/src/fork.test.ts apps/backend/src/subagents.test.ts apps/backend/src/tools/subagent-definitions.test.ts`.
- **Phase B — SDK visibility:** items 3–4 and the request-section assertions in item 5, plus their
  contract corrections. Before proceeding run
  `vpx --test packages/host-tools/src/codemode-visibility.test.ts packages/host-tools/src/index.test.ts apps/backend/src/tools/subagent-definitions.test.ts`.
- **Phase C — lifecycle evidence and closure:** item 6 and remaining items 7–9. Run all focused
  suites and documentation checks below, then `pnpm verify` before shipment.

1. **Change the creation builder and its unit cases.**
   - Modify `packages/host-session/src/agent.ts`: define `removeTools` as a composition restriction;
     omit both filter fields when the option is absent, write `tools.remove` for an explicit list,
     including an empty one, and never write or clear `modelTools` for this option. Preserve existing
     registration deduplication, model, instructions, cwd, and thinking-level behavior. Keep
     `toolNamesAllowedBy`'s name and call shape, but make its type documentation cover both stored
     filters and their name-set semantics. Do not add a second parser or implement Pi's offer rules.
   - Modify `packages/host-session/src/agent.test.ts`: pin absent, explicit-empty, nonempty, and
     duplicate-list builder cases; assert the creation change does not own `modelTools`. Cover the
     normalizer's absent, array, empty-array, removal, stale-name, and `add`-with-removal cases for
     both compatible stored filter types. Keep all unrelated builder assertions.
2. **Apply both current-parent filters before child policy.**
   - Modify `apps/backend/src/subagents.ts`: read the current parent `AgentDoc` once, normalize
     `tools` and `modelTools` over the same composed names, intersect those sets, then reuse the
     existing arm, exclusions, empty-set refusal, and deduplicated complement. Pass the complete
     removal list even when empty. Use that same creation change for spawn and delegated fork;
     do not add a historical snapshot, post-creation filter reset, or legacy upgrade. Update nearby
     comments and the existing refusal explanation to identify the combined parent constraint.
   - Modify `apps/backend/src/subagents.test.ts`: update the fake-port fixture to supply both stored
     fields and capture the written `tools.remove` rather than `modelTools.remove`. Test each filter
     form, conflicting restrictions, all three policy arms, an inherited depth-two restriction, stale
     names, explicit-empty output, and refusal before any creation when the intersection is empty.
     Capture the delegated-fork creation change as well as the spawn change; do not mistake this
     fake-port evidence for a runtime execution test.
3. **Add the small SDK section wrapper and unit tests.**
   - Create `packages/host-tools/src/codemode-visibility.ts` with an internal section-wrapper helper,
     `withCodeModeVisibility`. Preserve the original section's key, tagging, and other fields. Its
     renderer checks the resolved direct offer for `codemode`: without it, return `undefined`
     without invoking the original renderer; with it, forward the same input and context and return
     the original result. No string parsing, additional prompt text, sandbox change, or public export.
   - Create `packages/host-tools/src/codemode-visibility.test.ts`: prove the hidden renderer is not
     called; offered rendering preserves synchronous, asynchronous, and undefined results and the
     input/context identities. Cover a non-default tag and a resolved offer that differs from stored
     or callable state, so the test pins the actual gate rather than a coincidentally matching list.
4. **Install the wrapper on the real Pi section.**
   - Modify `packages/host-tools/src/index.ts`: register a `codemode-visibility` extension beside the
     existing Code Mode extension using `wrapSection("codemode", ...)`. Keep the original extension,
     description and result wrappers, tool inventory, and shutdown unchanged; the result boundary
     remains last and the command floor second-to-last. Add no tool-classification row for this
     presentation-only extension.
   - Modify `packages/host-tools/src/index.test.ts`: resolve the installed extension over the actual
     Pi section and verify the wrapper targets that key, hides it without a Code Mode offer, and
     preserves the provider's original rendering with one. Keep ordering, inventory, and read-only
     and orchestrator policy-complement assertions intact. Dispose fixture registrations and observe
     removal, then close the owned sandbox and tool surface.
5. **Update the existing definition-dispatch end-to-end evidence.**
   - Modify `apps/backend/src/tools/subagent-definitions.test.ts`: read the committed child's hard
     restriction from `pi.agent.tools`; do not universally require `modelTools` to be absent because
     it can be copied. Use existing request observations to assert exact direct offers and no active
     SDK or Code Mode guidance for new reviewers and orchestrators. Keep the actual manager-driven
     orchestrator-to-reviewer path and all model, persona, permission, and instruction assertions.
6. **Add runtime admission, fork, transition, and compatibility regressions.**
   - Create `apps/backend/src/tools/subagent-tool-surface.test.ts`. Keep its fixtures local and reuse
     existing `openTestHost`, `createMockModels`, `openToolHarness`, and durable-read helpers where
     their current interfaces suffice. Do not add a production `Host` API or modify shared helpers
     merely to expose the running registry.
   - Use the full host and real delegation tools for a generic child's retained-tool success and
     forced excluded-tool attempts, manager settlement, a new child's reopen, and an ordinary
     ownerless fork of a restricted child. Read the effective request offer/sections and committed
     results, not just the child's final prose. A harmless real standing exclusion such as `get_goal`
     must already be composed in the fixture; absence from host composition is not evidence that
     child removal worked.
   - For controlled historical filter changes and the no-removals edge, use the real Pi harness and
     real `createSubagentPorts` child factory with fixture-supplied lifecycle ports. Configure parent
     state through Pi's public API, establish a completed seed, change current state, and invoke the
     factory from an actual task. Check the creating commit and subsequent offers for both tighter
     and looser current-parent cases. The explicit-empty case must clear copied composition state
     inside creation, not via a later configure call. Distinguish this controlled real-factory evidence
     from full-`openHost` evidence.
   - A harmless counted probe may be registered only in that controlled fixture to prove a forbidden
     body never runs. Include it consistently in the fixture's composed registrations and policy
     inputs; do not add a production tool. Pair negative cases with retained-tool success so a broken
     fixture cannot pass by executing nothing. Exercise the real host wrappers on retained tools and
     a composition-enabled mutation that an independent permission gate refuses. Assert retained
     `read` results carry the existing structured read details and nested Code Mode results record
     the call's actual bounded details; assert a read-only permission refusal has
     `details.code = permission_denied`.
   - Use prepared request observations, or Pi's effective-system replay helpers over committed model
     messages, for offered → hidden → offered SDK transitions. Inspect discovery results from
     `ALL_TOOLS` (the runtime tool catalog), `searchTools` (catalog search), and `describeTool`
     (one tool's callable declaration) while Code Mode remains offered. Unknown-tool
     diagnostics may name the missing tool; the requirement is no usable declaration or callable
     entry, not absence of that name from every error string.
   - Seed legacy state explicitly with the old offer-only shape in an isolated durable fixture, then
     reopen it through the host. Assert no composition filter is synthesized by a new migration; do
     not assert that a legacy exploit must succeed forever. Include the existing plan-cleanup case
     and verify it cannot clear a newly stored composition restriction. Close each host before
     reopening its store, await owned work, unregister fixture extensions, and close QuickJS workers.
7. **Update only the contracts whose facts change.**
   - Modify `packages/host-session/README.md`: document the builder's composition restriction,
     absent-versus-explicit-empty semantics, and the shared interpretation of the two stored filters.
   - Modify `packages/host-tools/README.md`: describe the SDK visibility wrapper and make the child
     policy contract refer to composition enforcement rather than a direct-offer-only removal.
   - Modify `packages/host-tools/src/README.md`: add the internal wrapper module to the source
     contract and its request-offer gate; do not add it to the public export inventory.
   - Modify `apps/backend/src/README.md`: correct the child-composition invariant to both current
     filters and the chosen delegated-fork boundary. Link to the filter owner rather than duplicate
     its parser rules.
   - Modify `.agents/egm/ADAPTER.md`: scope the strengthened guarantee to newly dispatched children,
     state that removed tools are absent from script access as well as direct offers, and state that
     reviewer requests omit the SDK because they lack Code Mode. Preserve the pinned EGM dispatch
     rules and the distinction between tool removal and isolation. Do not edit vendored personas,
     generated definitions, or the bundle manifest.
8. **Close the design and roadmap only when the code actually ships.**
   - Maintain `docs/designs/2026-11-16-child-tool-removal.md` as the decision owner. Finalization makes
     it `proposed`; only the user-directed EGM gate and approval authorize implementation. Mark it
     `implemented` after approved work and its evidence actually land, not while merely proposed.
   - Regenerate `docs/designs/SITEMAP.md` with the existing sitemap command after a header change;
     never hand-edit it.
   - Maintain `docs/roadmap.md` while the work is open. At shipment remove `SUBTOOL-1` and record
     the accepted legacy limitation as residual `SUBTOOL-1-R1`, triggered by a request for hard-removal
     guarantees on an existing legacy child rather than a fresh delegation. That residual is not a
     promise to build a migration without a later decision.
9. **Keep the remaining seams unchanged and collect evidence.** No package manifest, lockfile, Pi
   reference page, public contract schema, setting, web UI, ordinary-fork production source, startup
   source, or generated EGM file is in the implementation scope. Use the checks below, including the
   existing ordinary-fork unit suite. An additional owner or changed seam requires updating this plan
   before expanding the implementation. After actual backend changes pass verification, apply them
   with `reload_host` when running under selfdev; no reload is part of drafting.

## Verification Plan

The eight-case probe establishes the installed Pi mechanism; it has **8 passes, 0 failures, and
0 skips**. The following are required implementation checks, not results already obtained:

| Evidence | Required observation |
| --- | --- |
| Builder | Omitted option leaves both fields out; explicit empty and nonempty lists write composition only; unrelated keys and deduplication stay unchanged. |
| Name constraints and policy | Both filters' absent, array, and object forms intersect correctly for all arms; a depth-two child cannot regain a current-parent removal; an empty result refuses before creation. |
| Removed tool, direct | A scripted call that ignores the offer is unavailable; a counted fixture body has zero entries. |
| Removed tool, Code Mode | The SDK and discovery expose no usable entry; a forced script attempt issues no nested call and produces no forbidden effect. |
| Retained tools and wrappers | Direct and nested retained calls succeed; expected host result shaping is present. A separately forbidden mutation is still refused by its existing gate. |
| Read-only and orchestrator | Real definition dispatch has its exact direct arm intersected with the parent and no active Code Mode guidance or SDK. |
| Delegated fork | Current-parent tightening and loosening both apply. A historical hard ceiling is not silently retained; explicit empty removal replaces it in the creating change. |
| Ordinary fork | Copied seed filters are not cleared or upgraded by the builder, including when model, cwd, and thinking level are supplied. |
| Reopen | New composition restrictions survive close/open; legacy state receives no new child-filter migration. Existing plan cleanup cannot remove the new hard filter. |
| SDK transitions | With real Pi section deltas, the effective prompt changes offered → hidden → offered, while historical entries stay intact and normal root rendering is preserved. |
| Teardown | All tests settle owned tasks, dispose their registrations and watches, and close hosts and worker-backed sandboxes without leaving a live job. |

After implementation, run the focused tests from the repository root:

```sh
vpx --test packages/host-session/src/agent.test.ts packages/host-session/src/fork.test.ts packages/host-tools/src/codemode-visibility.test.ts packages/host-tools/src/index.test.ts apps/backend/src/subagents.test.ts apps/backend/src/tools/subagent-definitions.test.ts apps/backend/src/tools/subagent-tool-surface.test.ts
vp run --filter @durable-agents/host-session test
vp run --filter @durable-agents/host-tools test
vp run --filter @durable-agents/backend test
```

Search `removeTools`, `toolNamesAllowedBy`, `modelTools`, the new composition writes, and the
`codemode` section seam across their repository consumers after editing them. Check that hard
child-removal assertions moved to `tools` while legitimate direct-offer assertions remained.
Then run the documentation and complete gates:

```sh
vp run verify-designs
vp run verify-docs-index
vp run verify-md-links
vp run verify-egm
pnpm verify
```

Run the sitemap generator first only when a header changed. Do not weaken a test to make the full
gate pass. Report actual pass, failure, cancellation, and skip counts, separating expected tool
refusals inside passing cases from test failures and unrelated working-tree problems. No provider
credentials, live model request, replacement web server, or manual EGM reviewer dispatch is needed
for these tests; the later user-directed EGM review remains a separate gate.

### Implementation evidence

The approved production changes and deterministic regressions are implemented. New children store
composition removals, both current-parent filters constrain delegation, and Pi's SDK renderer is
wrapped by the resolved Code Mode offer. No migration, dependency, Pi patch, or lifetime allowlist
was added. The internal helper and regression file now exist at the paths listed above.

Verification on 2026-11-16:

| Check | Result |
| --- | --- |
| Phase A checkpoint | 48 passed, 0 failed/cancelled/skipped. |
| Phase B checkpoint, including definition dispatch | 54 passed, 0 failed/cancelled/skipped. |
| Runtime lifecycle suite | 6 passed, 0 failed/cancelled/skipped. |
| Owning host-session / host-tools / backend suites | 220 / 460 / 756 passed; 0 failed/cancelled/skipped in each direct package run. |
| Whole workspace `vp run test` | 5,767 passed, 0 failed, 0 cancelled, 4 skipped. The four real-runner sandbox cases skipped under the Vite Task tracer. |
| Separate `vp run test:sandbox` | All four cases passed outside the tracer; 0 failed/cancelled/skipped. |
| Scoped `vp check` on all changed TypeScript files | Passed. |
| Workspace typecheck, constraints, design, docs index, Markdown links, EGM integrity, build | Passed. |
| Full `pnpm verify` | Stopped at formatting issues in 14 pre-existing `.egm-dsh-evidence/` files. The remaining stages were run separately. |
| Separate `vp run knip` | Reports 22 unlisted dependencies and 18 unresolved imports, all in the same pre-existing evidence directory. No owning production/test finding was reported. |

No gate was weakened and unrelated evidence files were not reformatted or removed. These are
implementation results, separate from the original eight-case mechanism probe and review-time
checks. The local raw output is `.child-tool-implementation/verification.log`; the commands in this
section and the plan above reproduce the checks. Three implementation children completed without
interruptions or intentionally deferred acceptance cases.

At shipment `SUBTOOL-1` leaves the roadmap. `SUBTOOL-1-R1` records legacy non-migration and
`SUBTOOL-1-R2` records the explicitly accepted creation-inventory lifetime boundary, each with its
own trigger rather than speculative migration or allowlist work.

## Risks and Mitigations

| Risk | Mitigation and accepted boundary |
| --- | --- |
| The direct offer looks restricted while the script route still executes. | Assert forbidden-body non-entry, real committed results, SDK/discovery scoping, and retained-tool success; do not rely on a tool-list-only test. |
| An omitted empty filter accidentally preserves a historical fork restriction. | Distinguish absent `removeTools` from an explicit empty list and test the creating change, not a post-creation repair. |
| Copied offer state is mistaken for the new hard policy. | Preserve the builder's separation, inspect both parent filters, and assert the committed `tools` restriction independently of whether `modelTools` was copied or cleared by existing cleanup. |
| A reopened child gains a tool newly composed after its creation. | Accepted creation-inventory limit: stored removal names are not a lifetime allowlist. Fresh delegation recalculates its arm; do not claim inventory-growth closure. |
| A legacy child remains callable through the old path. | Accepted forward-only limit. Do not claim a migration or reconstruct lost grants; keep the scoped residual at shipment and use fresh delegation for the new creation guarantee. |
| A delegated fork permits a tool that its old seed disabled. | Deliberate author decision: current-parent composition is authoritative for the new child. Test both direction changes; ordinary ownerless forks retain as-of behavior. |
| The host wrapper drifts from Pi's section contract. | Wrap rather than replace the renderer; test the actual pinned section key, preserved metadata and original offered output, plus both visibility transitions. |
| A prompt test finds old SDK text in the durable transcript and reports a false leak. | Inspect the effective replayed sections for the observed request. Preserve the historical entries needed to reconstruct what earlier requests saw. |
| Runtime fixtures hide a missing host tool or bypass the real child factory. | Assert the target was composed in the parent, separate fake-port, controlled real-factory, and full-host evidence, and pair every negative path with a working control. |
| QuickJS workers or detached children outlive tests. | Use bounded settlement waits and total teardown for every host, fixture registration, watcher, and sandbox; avoid sleeps as completion evidence. |
