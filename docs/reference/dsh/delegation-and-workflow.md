# DSH delegation, teams and workflows

How deepseek-harness (DSH) spawns and settles a subagent, names it, seeds a fork, coordinates a team, runs a
workflow, and records deliverables. Citations are repo-relative to the DSH checkout unless they name `da:`.
Read [README](./README.md) first.

Our delegation capability shipped as AD2 and was refined by DSHP-8/15 (whole-tree `list_agents`, names and paths)
and DSHP-9 (control cards); this page records what DSH does beyond that, and the few deltas left.

## 1. The capability model

`ctx.subagents` is one provider registry over one activation manager. A provider either `prepareContinuable`
(a local Session: spawn or fork) or `start` (one external execution); local children are continuable and
durable, external children are one-shot. Every start reserves identity and a capacity slot, then returns
`{ childId, name, result, dispose }` immediately; **parent delivery gets a settlement notice, caller delivery
gets only the result** (`packages/subagent/subagent/README.md:45-57`).

Three separate limits, which we share:

- **Depth** defaults to 1; the persisted header depth is a *monotone floor*, so a resumed child cannot lower it;
  and the tool **stays visible at the cap** (`packages/subagent/subagent/src/depth.ts:29-47`,
  `packages/subagent/tool-subagent/README.md:188-202`).
- **Capacity** is one pool per root, default `maxActiveSubagents: 8`; the root consumes no slot, admission never
  queues, and a slot returns only after cleanup (`packages/subagent/subagent/README.md:51-57`,
  `packages/subagent/subagent/src/manager.ts:708-717`).
- **Names are permanent and sibling-unique.** A full name is the slash path from `lead`; an older child without
  one is addressed by Session id. `resolveName` maps `lead`, a path or an id and **grants no authority** —
  messaging, interruption and task assignment authorize the result (`packages/subagent/subagent/README.md:70-78`).

Discovery is parent-owned: each direct child is a `subagent/catalog` projection entry in the parent's log, and
`listDescendants()` walks catalogs in stable pre-order, reporting `corrupt`/`unavailable` per branch rather than
failing the list (`packages/subagent/subagent/src/catalog.ts:110-170`,
`packages/subagent/tool-subagent-control/src/list-agents.ts:45-76`). That is DSHP-8/15, shipped.

## 2. Settlement is child-first

Order: dispose, capture the result, notify the direct parent, then resolve the caller's result
(`packages/subagent/subagent/src/manager.ts:1015-1130`). The notice opens with **the child's model-facing full
name**, and replaces the child's closing text with "It sent you a message just before finishing, so its closing
message is omitted." when the child's last action was a message to its parent
(`packages/subagent/subagent/README.md:177`,
`packages/subagent/subagent/src/continuation-messages.ts:141-165`). The manager sets that omission on a
`sendMessage` to the direct parent and clears it on a later claimed inbox input or any `tool/call`
(`manager.ts:571-574,895-906`). The relay frame is `Agent <sender-name> sent a message: …` with the same name
resolution (`continuation-messages.ts:68-74`, `manager.ts:566`).

**Our state:** the notice always prints `Its closing message:` (`da:packages/host-subagent/src/settlement.ts:135-136`),
so a child that ends with a relay gives its parent the same content twice — candidate 5. Our manager does know
when it delivered a child→parent relay (`da:packages/host-subagent/src/manager.ts:246-257`), and the backend's
`ChildRunOutcome` can report the final action.

## 3. The fork seed is a balanced completed-turn prefix

The seed is every event through the last `turn/end`, captured once at creation and thereafter part of the child's
durable transcript (`packages/subagent/subagent-fork-in-process/src/index.ts:38-78`). The in-flight turn never
enters the child; our committed-entry boundary implements the same cut
(`da:packages/host-subagent/src/providers.ts:35-49`).

DSH adds one thing to the cut that we lack: the inherited **documents** are as-of the cut — a fork sees the
`da.*`-equivalent state as it was at its seed, not as it is at the live tail. Ours reads the child's own documents
from the live conversation state. This matters only when B13 adds a session fork at an arbitrary point; at the
live tail the difference is invisible. Recorded as an open question, not a candidate.

## 4. Teams, workflows, deliverables, feedback, todo

- **Teams are one implicit team per root Session.** Tasks are whole snapshots in the Lead's log with a CAS
  `revision`, `blockedBy` DAG edges and advisory normalized `writeScopes`; members create, claim, release, edit,
  complete, reopen, reassign or delete under owner/Lead authorization, and **readiness never starts an owner**
  (`docs/subsystems/agent-team.md:54-100`, `packages/team/agent-team/src/task-board.ts:56-160`). Four tools
  (`team_task_create/list/get/update`) and a `team:policy` section appear only while the root's saved Team mode
  is on; the parallel-write warning is prompt text, not a lock
  (`packages/team/tool-agent-team/src/index.ts:27-33,112-118`). The board projects to the Web as
  `agentTeam: { enabled, tasks, failure? }`.
- **Workflow is a separate engine seam**: a model-written JavaScript body calls `agent()`, `parallel()`,
  `pipeline()`, `phase()` and `log()`, returns JSON, and blocks the parent turn to one final value
  (`packages/workflow/workflow/README.md:32-36`). It is **explicitly not journaled**, so a restart cannot resume a
  run (`workflow/README.md:126-128`).
- **Deliverables are log-only**: `present` appends `deliverables/presented` per successful call, and the changes
  recorder appends one `workspace/changes` event per top-level turn
  (`docs/subsystems/deliverables.md:138-140`, `packages/deliverables/tool-present/README.md:56`). Ours derives
  each Turn's files from committed `present` results on every read
  (`da:packages/host-session-view/src/present.ts:461-490`), which survives a reload without a new event.
  `present` is jailed to the workspace here (`da:packages/host-tools/src/present.ts:95-110`); DSH permits files
  outside it, including `/tmp` and Downloads (`packages/deliverables/tool-present/README.md:26-27`). Keep the jail.
- **Feedback is three log-only event families** (`feedback/message-put`, `feedback/message-delete`,
  `feedback/record`) for message ratings and session remarks; none reaches the model
  (`docs/subsystems/feedback.md:5-27`, `packages/feedback/command-feedback/README.md:41-52`).
- **Todo is a whole-list `todo/write` event** whose projection clears at the next `turn/start`
  (`packages/todo/tool-todo/src/index.ts:124-130`). Our `todo_write` replaces the whole list in a document;
  behaviour matches.

## 5. Parity, and the differences worth keeping

Already at parity, shipped: names, slash paths and whole-tree listing (DSHP-15/8); the four control-tool cards
(DSHP-9); sourced notice rows (DSHP-2); the settlement `interruptReason` (DSHP-11); the small-job output inlining
(DSHP-5); `todo`.

Keep, deliberately:

- **A targeted child wait, not a generic inbox wait.** DSH's `wait_agent` waits for any next-step input on the
  caller's own inbox (`packages/subagent/tool-subagent-control/src/wait-agent.ts:30-95`); ours blocks on one named
  child's activation and returns its settled account — a stronger completion contract, recorded as a deliberate
  rejection in the 2026-11-05 note.
- **Adjacent-only messaging.** Ours allows parent↔direct child and refuses siblings and uncles
  (`da:packages/host-subagent/src/manager.ts:243-252`); DSH lets any resident member message any other in the tree
  (`packages/subagent/subagent/README.md:78`). The narrower channel **is** the authorization boundary; widen it
  only if a Team board becomes the goal.
- **No workflow engine.** DSH's is not journaled; our Code Mode is, and it already exposes `subagent` and
  `wait_agent` to a script. Porting the engine would add a second orchestration seam with less durability.
- **No per-child header metrics.** DSH's rows show mode, token total and active duration from
  `subagentTiming`/`tokenUsage` (`packages/client/ui-subagent/src/client/SubagentHeaderLineage.tsx:370-414`); our
  roster carries title plus activity (`da:apps/web/app/features/ai/ui/chat-subagents.tsx:48-53`). Adding them means
  new per-child wire facts; keep the cheaper roster until a reader asks.

## 6. Candidates

1. **Parallel-delegation and write-collision guidance.** Add DSH's paragraph to our subagent guidance: start
   independent delegations together in one assistant message, keep doing useful work, end the turn when only
   waiting remains, collect results before the final answer, split parallel write work into disjoint scopes, warn
   that bash and formatters can overwrite concurrent edits, and require the integrating agent to review the final
   diff and run the tests. *Evidence:* `packages/subagent/tool-subagent/src/index.ts:376`,
   `packages/subagent/tool-subagent/README.md:175`. *Lands:* `SUBAGENT_GUIDANCE` in
   `da:packages/host-tools/src/prompt-guidance.ts:93-105`, which today covers only wait/list/correction and never
   says "start together" or names the collision risk. *Difference:* the model delegates in parallel without
   colliding on writes. S / low — prompt text only; keep our targeted-wait wording rather than DSH's.
2. **Name the child and the sender in every model-facing frame.** Relay text, settlement notice and wait text
   address the agent by its stable name or path, with a Session-id fallback, instead of the 36-character id; the
   notice opening then matches `list_agents` and saves tokens. *Evidence:*
   `packages/subagent/subagent/src/continuation-messages.ts:68-74`, `manager.ts:566,1115-1116`,
   `packages/subagent/subagent/README.md:177`. *Lands:* the relay text at
   `da:packages/host-subagent/src/manager.ts:262`, `settlementSummary` at `settlement.ts:91-92` and its call at
   `:132`, and `renderWait` at `da:packages/host-tools/src/subagent-control.ts:266,283`; `LiveActivation.name`
   and `SubagentFacts.name` already exist. *Difference:* the model reads `reviewer` instead of a UUID in four
   places. S (M if the full root path is required) / low — an old unnamed child falls back to its id.
3. **Subagent identity runtime context.** Every agent knows its own name, its direct creator's name, the root
   `lead`, and the one-line `send_message`/`list_agents` instructions without spending a tool call to discover
   them. *Evidence:* DSH registers a required `subagent:identity` context
   (`packages/subagent/tool-subagent-control/src/index.ts:84-112`; model text in
   `packages/subagent/tool-subagent-control/README.md:128-147`). *Lands:* present — the required
   `subagent:identity` context (`da:packages/host-session/src/agent-identity.ts:45-65,95-108`, wired at
   `da:apps/backend/src/open/tools.ts:128-129`, landed `512cf38f`) states the child's name, parent, tree root,
   depth and remaining budget, and appends the two-tool messaging rule only when those tools are visible.
   *Difference:* a child starts oriented instead of discovering itself. S / low–medium — the context is required
   and compaction-safe, and a read-only child does not carry the messaging tools.
4. **Depth-exhausted delegation notice.** When the current depth reaches `maxDepth`, a small runtime-context line
   states the current and maximum depth and the remaining levels, and says not to call `subagent` at this depth
   but to carry out the work directly. The tool stays visible and no failed call is attempted. *Evidence:*
   `packages/subagent/tool-subagent/src/index.ts:379-392`, `packages/subagent/tool-subagent/README.md:188-202`.
   *Lands:* present — the same required context states `Delegation depth N of M` and the remaining levels at
   every depth, and at zero says the child is at the host's delegation depth limit and must carry the work out
   directly (`da:packages/host-session/src/agent-identity.ts:54-58,62`, landed `512cf38f`). *Difference:* a
   capped child stops wasting a call. S / low — advisory only, enforcement stays in the manager
   (`da:packages/host-subagent/src/manager.ts:480-489`, `SUBAGENT_DEPTH_EXCEEDED`).
5. **Omit the closing text when the child just messaged its parent.** If the child's last action before settling
   was a `send_message` to its direct parent — no input claimed and no tool call after it — the notice says
   `It sent you a message just before finishing, so its closing message is omitted.` instead of repeating the same
   answer. *Evidence:* `packages/subagent/subagent/src/continuation-messages.ts:158-165`; set and clear rules at
   `manager.ts:571-574,895-906`. *Lands:* `da:packages/host-subagent/src/settlement.ts:135-136` plus a clear
   signal when the child is submitted more work or logs a tool call after the relay (the backend's
   `ChildRunOutcome` can report the final action). *Difference:* the parent stops receiving the same content
   twice. M / medium — a wrong omission hides the answer, so use DSH's exact clear rules and test both orders.
6. **A user-facing subagent interrupt on the wire.** The page can stop one child — or a runaway grandchild —
   without killing its parent or the tree. DSH makes it a Remote method authorized on the target session, an
   accepted no-op for an absent, idle or completed target, and a receipt acknowledging **admission**, not
   quiescence (`packages/subagent/subagent/src/index.ts:502`, `docs/subsystems/subagent.md:246,392`). *Lands:* one
   Stop control on the parent's subagent rows; the wire method and binder already exist as `Session.abort`
   (`da:packages/contracts/src/wire/index.ts:418`; binder `da:apps/backend/src/wire/session.ts:132-137`), and an
   opened child's own Stop already calls it (`da:packages/client-chat/src/ui/chat-composer.tsx:182-193`).
   *Difference:* the reader can stop a child from the transcript instead of asking the model to. S / none
   material — it is `interrupt_agent` with another authority arm; the only decision is the receipt shape.
7. **A shared Team task board.** A root-owned board of tasks with revision CAS, owner, `blockedBy` dependencies
   and advisory `writeScopes`, plus `team_task_create/list/get/update` gated on a root Team mode and a board in
   the page. A teammate claims ready work itself; the Lead can reassign; overlapping write scopes warn but never
   block. *Evidence:* `docs/subsystems/agent-team.md:54-100`, `packages/team/agent-team/src/task-board.ts:56-160`,
   `packages/team/tool-agent-team/src/index.ts:27-33,118-231`. *Lands:* no shared board exists — `todo_write` is
   per-conversation (`da:packages/host-tools/src/todo.ts:22-47`) and subagents can message only adjacent agents. A
   minimal port needs one root-owned `da.team` document (or entries), a manager read path for children, the four
   tools, a projection and a decision on sibling messaging. *Difference:* a tree of agents can coordinate on work
   items instead of prose. L / high — real product scope and cross-conversation authority; **needs the user's
   decision** before design. The only genuinely new capability in this scope.
8. **Local feedback capture (needs a product decision).** A per-assistant-message positive/negative rating with an
   optional note and category, plus a session-level `/feedback` remark with seven fixed categories; both log-only
   and never model-visible. *Evidence:* `docs/subsystems/feedback.md:5-27,299-312`,
   `packages/feedback/command-feedback/README.md:41-52`. *Lands:* no feedback surface exists. A port needs a host
   service over committed entries, two wire methods, a client action slot and a dialog. *Difference:* a rating
   exists for a future reader. M / high product-value uncertainty — one local user has no export or training
   consumer and telemetry export is forbidden. **Recommendation: do not build it** unless a consumer is named.

## 7. Deferred with a named trigger

- **Structured subagent output (`outputSchema` → `SubagentResult.structured`).** DSH's contract is complete: a
  start request may carry an object JSON Schema, the child gets an injected `structured_output` tool validated
  against it, the value closes the child's input, returns to program callers as `structured`, and lands in the
  parent notice as one `Structured result: <json>` line (`docs/subsystems/subagent.md:115,272`,
  `packages/subagent/subagent/src/structured.ts:19,56,99`, `manager.ts:646`). **Trigger:** a programmatic consumer
  (a workflow or team engine) that would read the value. Until then it is machinery with no reader, and it would
  owe the JSON-value rule because the value crosses into committed `details`.
- **Cross-branch `send_message`.** DSH lets any two members of one root tree message each other, path-addressed,
  and suppresses the direct child's closing text on a message to its parent (`docs/subsystems/subagent.md:198`,
  `packages/subagent/subagent/src/manager.ts:561,570`). **Trigger:** the Team board decision — widening messaging
  without a board only widens authority.
- **Inherited documents as-of the fork cut.** **Trigger:** B13's fork API, where a fork may be created at a point
  other than the live tail.

## 8. Rejected

- **External subagent backends (ACP, Codex, Claude Code, DSH SDK)**: new process protocols and runtime
  dependencies; DSH itself marks them one-shot.
- **Agent presets, per-child model selection and `agentRouteDefaults`**: these need DSH's preset and LLM registry;
  a separate capability, not delegation parity.
- **A workflow engine (`workflow`, `workflow-ptc`, `tool-workflow`)**: Code Mode is the existing orchestration seam
  and is journaled; DSH's engine is explicitly not durable.
- **The Chat node model and per-child header metrics wholesale**: DSHP-2/9 cover the visible rows; the metrics need
  new child timing and token wire facts and were deliberately dropped from the local header.
- **The workspace-changes recorder**: already D7 in the roadmap; DSH's version is host-memory-only after restart
  (`packages/deliverables/workspace-changes/README.md:48`).
- **Telemetry or feedback export**: forbidden by the standing rules.

## 9. Decisions this page cannot make

1. **Team board:** is a shared task DAG worth a new root-owned capability, or are `todo_write` and adjacent
   messaging enough? If yes, should `send_message` widen from adjacency to the whole tree, as DSH does? Ask before
   designing; if no, drop candidate 7.
2. **Feedback:** is there a consumer for a local annotation surface? If not, reject candidate 8 and keep the log
   clean.
3. **Naming:** should the direct-parent notice use the direct child's name (short, matches the parent's view) or
   the root-relative path (matches `list_agents` and DSH, but repeats ancestors)? Recommendation: the direct name
   in the notice, the path only in `list_agents`.
4. **Identity context:** register it in the app prompt (where `isSubagent` already lives) or in `host-tools` beside
   the control tools? Recommendation: app prompt with a manager lookup.
