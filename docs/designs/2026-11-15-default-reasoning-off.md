# Default reasoning off

Status: implemented
Date: 2026-11-15
Author: Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-15-default-reasoning-off/03

## Overview

This host records no thinking level for the conversations it creates. pi-durable resolves an absent
level as `off` ([pi-durable](../../docs/reference/pi/pi-durable.md)), so a fresh session starts
without reasoning, but the level is the dependency's fallback rather than this host's recorded fact.
Delegation compounds the gap: pi-durable copies the delegating conversation's `pi.agent` into a
task-owned child before the creation change applies, so a session at Medium or High passes its level
to generic spawns and forks. This design makes the host record a level at the one shared creation
seam, per creation kind: a new session and the root record `off`, a session fork records the source's
level, a definition child records `off`, and a generic child keeps the delegating conversation's
level. A later explicit selection is the only way to change a conversation's level.

## The Problem

- **The default is not this host's fact.** `newSessionAgent`
  ([agent.ts](../../packages/host-session/src/agent.ts)) returns a model, tool removals, cwd and,
  when supplied, instructions — but no thinking level. `@earendil-works/pi-durable@1.5.2` resolves
  `state?.thinkingLevel ?? "off"` in `dist/harness/agent.js`, so a dependency change would silently
  change this host's default for conversations created before this change.
- **Children inherit.** pi-durable's `createAgent` copies the owner conversation's `pi.agent` into a
  task-owned child, and `configure` then applies the creation change. Only a definition-started child
  clears the copied level ([subagents.ts](../../apps/backend/src/subagents.ts)), and it does so with
  `thinkingLevel: null`, which leaves the child's record absent and lets the fallback supply `off`. A
  generic `subagent` spawn or `subagent_fork` keeps the delegating session's level.
- **Session forks rely on the copy.** [fork.ts](../../packages/host-session/src/fork.ts) passes the
  resolved model and cwd, not a level. `createAgent` returns early for a fork, which keeps its `asOf`
  copy of the parent's `pi.agent`, so a branch's level comes from the copied document rather than a
  recorded fact.
- **The definition clearing is a branch, not a rule.** The
  [EGM implementation design](2026-11-15-egm-implementation.md) states that a definition child is a
  fresh spawn with its own `newSessionAgent` facts; the clearing exists only to keep that child at the
  harness default.

## Goals

- **G1 — fresh conversations record `off`.** A new session and the root session record
  `thinkingLevel: "off"` in their creation change instead of relying on pi-durable's fallback.
- **G2 — a definition child records `off`; a generic child keeps the delegating level.** This is a
  chosen per-conversation policy, recorded below: a definition child is a read-only reviewer, while a
  generic child continues the delegating session's work.
- **G3 — explicit selection still wins.** `setSessionThinking` (the `setSessionThinking` function in
  [lifecycle.ts](../../packages/host-session/src/lifecycle.ts)) remains the only way a conversation's
  level changes after creation, and it stays per conversation.
- **G4 — one rule, per creation kind.** New session and root → `off`; session fork → the source's
  level; definition child → `off`; generic child → inherited, with no level written by the creation
  change.

## Non-Goals

- A per-spawn thinking level on the subagent tool, and any other control surface for a child's level.
- A settings or UI control for a default level; model selection is unchanged.
- Changing `setSessionThinking` semantics or the model's supported-level allow-list.
- Changing what a definition declares: the definition frontmatter is unchanged; no thinking-level
  field is added.
- Backfilling conversations created before this change.

## Open Questions

None. The child policy and the session-fork policy were decided at review (see Alternatives
Considered). A per-spawn child level remains a Non-Goal.

## Critical User Journeys (CUJs)

- **Fresh session.** A user creates a session. When the model offers reasoning levels, the composer's
  reasoning control reads Off, and the stored `pi.agent` records `off` rather than nothing.
- **Delegation from a raised session.** A session set to High delegates. A generic spawn child records
  High and its provider requests carry `reasoning: "high"`; a definition child records `off` and its
  requests omit the reasoning field. The delegator's High level is unchanged.
- **Definition child.** An EGM reviewer starts at `off`. Its provider requests are unchanged; its
  `pi.agent` now records `off` explicitly instead of `null`.
- **Fork.** A fork of a High session continues at High; the branch's inherited transcript is
  unchanged.
- **Raise a level.** The user selects Max on a conversation; only that conversation's requests change.

## Technical Plan (Architecture)

The seam stays `newSessionAgent` in [agent.ts](../../packages/host-session/src/agent.ts), the one
creation-change builder used by the session lifecycle (`createSession`), the root open
([root.ts](../../apps/backend/src/open/root.ts)), session forks
([fork.ts](../../packages/host-session/src/fork.ts)) and the child-creation port
([subagents.ts](../../apps/backend/src/subagents.ts)). It gains an optional `thinkingLevel` option and
returns the level in the change:

- omitted → `"off"`, the host default;
- `null` → the key is omitted, so a copied level survives;
- a level → that level.

The return is typed through `AgentChange["thinkingLevel"]`, so a dependency vocabulary change is a
compile error at the builder.

The rule, per creation kind (G4):

| Creation kind | Caller | Recorded level |
| --- | --- | --- |
| New session | `createSession` | `off` |
| Root session | `openRootSession` | `off` |
| Session fork | `forkSession` | the source's resolved level |
| Definition child | `createChild` | `off` |
| Generic child | `createChild` | none; the copied level survives |

Three consequences follow.

1. **Fresh conversations record the default.** `createSession` and the root open pass no option, so
   they record `off`.
2. **Definition children record `off`; generic children keep the copy.** `createChild` passes
   `thinkingLevel: input.definition === undefined ? null : "off"`. The definition path keeps the same
   request behavior and gains an explicit record; the generic path keeps the inherited level, which is
   the chosen policy. One case changes: a definition child created with the `fork` provider now records
   `off` instead of inheriting, because the rule is keyed by definition, not by provider.
3. **Session forks record the source level.** `forkSession` already reads the parent's resolved agent;
   it passes `agent.thinkingLevel ?? "off"` in both branches. The model-present branch passes it as the
   builder option; the model-absent branch adds it to the inline change. The fork-provider child path
   in `createChild` is a different call site and is unaffected.

Durable evidence: pi-durable writes the value into the `pi.agent` document. `createAgent` copies the
owner's document for a task-owned child and returns early for a fork, which keeps its `asOf` copy;
`configure` then applies the change, where a value replaces the stored field, `null` clears it and
`undefined` changes nothing (`dist/harness/agent.js`). The view reads the level through
`storedThinking` ([present.ts](../../packages/host-session-view/src/present.ts)), which
`apps/backend/src/view/presentation.ts` calls, and replay rebuilds it from the committed journal. A
conversation created (or raised) after this change reports its level from its own record rather than a
fallback. Conversations created before it carry no recorded level and keep resolving through the
dependency's fallback; they are not backfilled, and the residual population is every existing session,
the root, every fork of them, and every generic child of them.

## Alternatives Considered

- **Keep the dependency fallback and only clear levels for definitions (today).** Leaves fresh
  sessions, the root and forks on the fallback and keeps the special case.
- **Record `off` at each of the four call sites (session lifecycle, root, forks, child-creation
  port).** Four owners; the next caller misses it. A required typed level would make omission a
  compile error, but the shared builder is already the single write point.
- **Clear only the child-creation call site (unconditional `off` in `subagents.ts`).** The smallest
  change and it fixes the definition child, but it leaves new sessions, the root and session forks on
  the fallback and does not meet the committed-journal rule that a model-visible request setting be
  reconstructable from durable state.
- **Add a per-spawn thinking level and keep inheritance.** Larger contract: tool arguments, manager
  forwarding, durable descriptor, and a policy for which levels a definition may request.
- **All children start at `off`.** Rejected: a generic child continues the delegating session's work,
  and the delegator's level is the level it asked for. Forcing `off` trades the leak for a uniform
  ceiling that no parent-facing control can override before the child runs. Chosen: definition
  children at `off`, generic children inherit.
- **Session forks reset to `off`.** Rejected: a fork is a continuation (same transcript, model and
  cwd), and resetting reasoning would split one conversation's continuation across two levels. Chosen:
  continue the source level.
- **Record a level only for models that support non-`off` levels.** Makes the default depend on
  catalog inspection and would leave non-reasoning models without an explicit value.

## Detailed Implementation Plan

Phased so each step leaves the tree green; every path is marked Modify.

1. **Builder records the default.** Modify `packages/host-session/src/agent.ts` to add
   `thinkingLevel?: ThinkingLevel | null` to `SessionAgentOptions` and to return `thinkingLevel`
   (omitted → `"off"`, `null` → omit the key, a level → that level), typed through
   `AgentChange["thinkingLevel"]`. Modify `packages/host-session/src/agent.test.ts` to add
   `thinkingLevel: "off"` to the two full-object `assert.deepEqual` expectations (the model+cwd test
   and the instructions test), to add a case asserting `thinkingLevel: null` omits the key, and to
   rename the first test to cover the level.
2. **Children: definition off, generic inherited.** Modify `apps/backend/src/subagents.ts` to replace
   the `thinkingLevel: null` branch with `thinkingLevel: input.definition === undefined ? null : "off"`
   passed to `newSessionAgent`, and to update the comment to state the rule. Modify
   `apps/backend/src/tools/subagent-definitions.test.ts` to keep the generic-spawn assertion
   `generic.options?.reasoning === "medium"` (the generic child inherits), to keep the definition-child
   `undefined` assertion, and to update the "reset is scoped to definition children" comment to state
   the final policy. Modify `apps/backend/src/subagents.test.ts` to add a High-parent case for the
   spawn and fork providers that reads the child's committed `pi.agent` through `openSessionStorage` →
   `findDocument` → `document` and asserts the generic child records the parent's level.
3. **Session forks record the source level.** Modify `packages/host-session/src/fork.ts` to pass
   `thinkingLevel: agent.thinkingLevel ?? "off"` in both branches. Add
   `packages/host-session/src/fork.test.ts` with a full-change `deepEqual` for both branches. Modify
   `apps/backend/src/session-lifecycle.test.ts` to raise a High source, fork it, and assert the
   branch's committed `pi.agent` records `high` and the source still records `high`.
4. **Docs.** Modify `packages/host-session/README.md` to state the recorded default and the fork
   continuation (the fact owner); modify `packages/host-session/src/README.md` to link to it; modify
   `apps/backend/src/README.md` to replace the full stale sentence at line 29; modify
   `docs/architecture.md` to extend the subagent row. The EGM implementation design needs no edit:
   definition children already started at `off`.

## Verification Plan

- **Phase 1 (builder):** `vpx --test packages/host-session/src/agent.test.ts` from the repository root
  — the builder returns `thinkingLevel: "off"` by default and omits the key for `null`.
- **Phase 2 (children):** `vpx --test apps/backend/src/subagents.test.ts
  apps/backend/src/tools/subagent-definitions.test.ts` — for a High parent, a generic spawn and a
  fork-provider child record the parent's level in the committed `pi.agent` (read through
  `openSessionStorage` → `findDocument` → `document` as `stored.value["thinkingLevel"]`), a definition
  child records `off`, and the delegating session stays High. The provider-request assertion is a
  regression guard only: at `off` the request omits `reasoning`, which is also what an inherited
  no-override request produces, so the committed document is the discriminating evidence.
- **Phase 3 (root and forks):** `vpx --test apps/backend/src/host-session.test.ts
  apps/backend/src/session-lifecycle.test.ts packages/host-session/src/fork.test.ts` — the root
  session's committed `pi.agent` records `off` (a raw-document read, not `SessionView.thinkingLevel`,
  which returns `off` for an absent key); a fork of a High source records `high` and the source still
  records `high`; both fork branches produce the expected change.
- Then `pnpm verify` once, before completion. `vpx --test <file>` runs one node:test file; `pnpm
  verify` is the full gate and includes `vp check`, the documentation gates, `vp run test`,
  `pnpm test:sandbox` and the build.
- Manual (reasoning-capable model): select a non-`off` level, delegate a generic child — the child
  composer reads the selected level; delegate a definition child — the child composer reads Off; fork
  the session — the branch composer reads the selected level; the delegating session is unchanged.
  Reopen a post-change conversation and confirm the record survives.

## Risks and Mitigations

- **A definition child starts at `off` and cannot raise itself.** A definition child has only read
  tools, and `setSessionThinking` is a UI/wire action, so the user is the only actor who can raise it,
  from the GUI. This is the chosen policy; a per-spawn level is a separate decision (Non-Goal).
- **A generic child inherits the delegating level.** Chosen: a generic child continues the delegating
  session's work, so the delegator's level is the level it asked for. A delegator that wants a
  different child level raises the child after creation.
- **A fork continues the source level.** By design: the inherited transcript is unchanged.
- **A copied level wins in a path.** `createAgent` copies the owner's `pi.agent` before `configure`
  applies the change, and `configure` replaces a given field, so the creation change wins for every
  key it sets. The detection tests assert the effective child `pi.agent` for a High parent in each
  path, so a path where the copy wins fails the suite.
- **pi-durable changes its fallback.** The explicit record makes conversations created (or raised)
  after this change independent of the fallback. Conversations created before it keep resolving
  through the fallback; there is no backfill, and the residual population is every existing session,
  the root, every fork of them, and every generic child of them.
- **The creation default needs a supported level.** Every catalog model supports `off`, and
  `setSessionThinking` already treats `off` as the valid floor when the model is unknown
  (`lifecycle.ts:406-407`).
- **No new external surface, scaling impact, or security boundary.** This is a local, single-user
  recording change; no measured saving is claimed — the benefit is a reconstructable committed record,
  not a cost reduction.
