# DSH tool registry, pipeline and integrations

How deepseek-harness (DSH) registers, guards, schedules and bounds a model-facing tool; what its full tool
catalog contains against ours; and what the MCP and skills layers do. Citations are repo-relative to the DSH
checkout unless they name `da:`. Read [README](./README.md) first.

DSH's catalog is generated: `docs/tool-catalog.md` (2,699 lines, every model-facing schema plus the package
map) and `docs/tool-execution-pipeline.md` (66 lines, the stage graph). Both are re-readable source of record.

## 1. Registry and scope

`ctx.tools` is a scoped registry. Registrations are global or agent-scoped; a scoped registration shadows the
global one; duplicate names and the reserved `run_code` name throw. Every definition must declare
`output { schema, render, presentationMeta? }`, and the model-facing projection is an allowlist that never leaks
callbacks (`packages/core/tools/src/index.ts:128`, `docs/subsystems/tools.md:161`).

- A scope may `restrict({ allow, deny })` inherited tools. Restrictions **intersect** and never hide the
  scope's own registrations (`docs/subsystems/tools.md:165`).
- A registration may carry `when`, resolved **once per model step** by `resolve()`. That set decides the step's
  declarations and every call in its batch, and `executable()` re-applies it at dispatch, so an already-queued
  call cannot use a removed registration (`docs/subsystems/tools.md:182`,
  `packages/core/tools/src/index.ts:264`).

**Our state:** `da:packages/host-tools` installs one flat set from `createHostTools` and gates by name
(permission gate, `bounded` list, `childExcludedTools`). There is no per-step resolution because Pi's tool set is
fixed between requests; `childExcludedTools` is the one scoped set, applied at child creation.

## 2. The guarded pipeline

One shared pipeline, in order (`docs/subsystems/tools.md:313,531`, `docs/tool-execution-pipeline.md:64`):

| Stage | Contract |
| --- | --- |
| snapshot, freeze, mint token | arguments frozen before any consumer sees them |
| `tools/pre-execute` | `allow \| deny \| cancel \| ask`; an `ask` goes to the approval service and only `allowed-once` continues |
| monotonic guards | return type has no allow result, so order cannot widen a denial (`tools.md:458`) |
| `tools/execute` wrappers | timeout, retry, metrics; may replace `exec.signal` but not identity — the caller signal is re-fused before the body (`packages/core/tools/src/pipeline.ts:263`) |
| body | the tool implementation |
| `projectContent` | model-facing projection |
| `tools/post-execute` | `accept content \| accept value \| block` |
| normalize, `finalizeContent` | |
| `tools/result` observers | cannot alter the result |

Failures carry `{ name, code, reason? }` with `reason` durable and never model-facing
(`docs/subsystems/tools.md:517`). Cancellation has two codes — `TOOL_ABORTED_BEFORE_DISPATCH` and
`TOOL_ABORTED` (`packages/core/tools/src/pipeline.ts:744`) — because "never started" and "stopped halfway" are
different facts. A tool's own `timeoutMs` is enforced by a `tools/execute` wrapper returning `TOOL_TIMEOUT`
(`packages/guard/timeout-policy/src/index.ts:25`).

**Our state:** one ordered chain in `da:packages/host-tools/src/index.ts` — the sandbox-policy extension, the
observed-file policy, the permission gate, the per-tool bound, and the result boundary last. The stages are
composed by `createHostTools` rather than by a registry of contributors, which is why every tool is bounded only
because it is named in `bounded` (`index.ts:534,704`). DSH's policy fires for any registered tool, including a
dynamically loaded one. Ours is typed and testable but the list wants a completeness assertion.

## 3. Scheduling: per call, opt-in overlap

`isConcurrencySafe(args)` is evaluated per call; **omission means exclusive**, so a body must opt in to overlap
and an exclusive call forms a barrier. Results stay in model order regardless of completion order
(`packages/core/tools/src/batch.ts:2`). Read-only bodies overlap; anything that mutates the workspace does not.

**Our state now matches.** The host inverts the default in one final `execution-mode-policy` wrap
(`da:packages/host-tools/src/index.ts`): every installed tool is `sequential` unless its name is in the
read-only allowlist (`read`, the three workspace searches, `lsp`, `read_tool_output`, `job_list`,
`job_output`, `list_agents`, `skill`, `get_goal`, `terminal_read`, `terminal_list`), and a declared mode is
preserved. `agentLoop.toolExecution` stays the coarse override; `parallel` now means only allowlisted calls
may overlap, and Pi's round-level lever makes any other call a barrier. The surface test enumerates every
installed tool against the allowlist.

## 4. Result bounds

Spill is a policy in DSH: `spill-policy` keeps one estimated-token budget for text **and** images, returns the
omitted byte count plus a filesystem path to the full text, omits images whole and names their attachment path,
and runs after post-execute (`packages/spill/spill-policy/README.md:54`). PTC sub-call log copies are bounded
too, while the program already received the full value (`docs/subsystems/tools.md:844`).

**Our state is at parity on the model-facing contract and deliberately different underneath**: an opaque
artifact id with paging and literal `query`, never a path (`da:packages/host-tools/src/read-tool-output.ts:81`),
so no tool can read around the store. Our boundary is text-only where DSH budgets text and images together;
images arrive here only through the route-gated `read`, so a copy buys little
(`da:packages/host-tools/src/bound-results.ts:187`). Shipped as DSHP-3/DSHP-4; the DSHP note explicitly rejected
exposing a spill path, and that must not be reopened.

## 5. PTC: `run_code`

Under `ptc` the model sees exactly one tool, `run_code`, plus a generated SDK for every other visible capability
(`docs/tool-catalog.md:620`). Sub-calls run through the same pipeline with a parent token, log a
`tool/ptc-dispatch` each, and return denials as program-visible binding rejections
(`docs/tool-execution-pipeline.md:64`).

Bounds are conservative and explicit: a program gets `floor(timeoutMs / 60000 × maxSubCallsPerMinute)` total
tool-call attempts (1024/min → 2048 for the two-minute default); the first excess call terminates the whole
program through the abort path and returns `CODE_RUN_FAILED`
(`packages/core/tool-executor-ptc/README.md:39`, `packages/core/tool-executor-ptc/src/errors.ts:8`). The Node
runtime defaults to 120 s, capped at 600 s, with an output budget, a V8 heap limit and a pending-call cap
(`packages/ptc-runtime/ptc-runtime-node/README.md:52`).

**Our state:** `codemode` is a QuickJS VM whose only capability is the injected tools, with a durable replay
journal. It caps memory (256 MiB, `da:packages/host-tools/src/index.ts:287`) but sets **no deadline and no call
allowance**: a script may pass `@options.timeoutMs` itself or have none, and a runaway loop calling one tool
forever is bounded only by the tool's own limits. Adopt DSH's bounds, not its substrate (candidate 3).

## 6. Extension loading

A dynamic package is a versioned Cordis plugin with an optional browser half. The host half evaluates in a fresh
`node:vm` realm whose `require`/`fetch`/timers are traps naming the Cordis service to use instead, behind a `ctx`
façade that is a whitelist of lifecycle verbs plus *declared* services
(`packages/extensions/cordis-host-runner/src/sandbox.ts:1`, `src/guard.ts:632`). Its tool-registry façade returns
a schema view, never the live `ToolDefinition`, so package code cannot call another tool and bypass the pipeline
(`src/guard.ts:640`). A browser half waits for approval. The README says plainly that this "is not a security
boundary" and a dynamic package should be treated like `bash`
(`packages/extensions/cordis-host-runner/README.md:60`).

**Our state:** no dynamic extensions. First-party Pi extensions are installed at open. The transferable idea —
a façade that withholds the live definition — matters only once extensions are model-authored, which this
repository does not do.

## 7. The catalog delta

Every DSH model-facing tool against our surface. Grouped; the disposition is the verdict.

| DSH tool(s) | Here | Disposition |
| --- | --- | --- |
| `read` `write` `edit` `bash` | same (Pi `createCodingTools`) | parity |
| `apply_patch` | — | **candidate 2** |
| `read_image` | folded into `read`, route-gated | parity, different shape |
| `str_replace_editor` | — | rejected (`edit` supersedes) |
| `glob` `grep` | `list_files` `glob_files` `grep_files` | parity (own bounded walker, no ripgrep) |
| persistent `bash`, `pwsh` | `bash` + the six `terminal_*` | rejected (no pwsh; the terminal is the persistent shell) |
| `terminal_close` `terminal_list` `terminal_open` `terminal_read` `terminal_send` `terminal_signal` | same six | parity |
| `todo_write` `present` `working_directory` | same | parity |
| `ask_user_question` | same, blocking only | parity; timed = LOOP-3 |
| `exit_plan_mode` | same (always offered, rejects when off) | parity |
| `run_code` | `codemode` | same shape; **candidates 3, 10** |
| `create_goal` `get_goal` `update_goal` | same | parity |
| `skill` `lsp` `job_list` `job_output` `job_kill` | same | parity |
| `subagent` `subagent_fork` `send_message` `interrupt_agent` `list_agents` `wait_agent` | same six | parity (DSHP-8/15) |
| `list_subagent_models` | — | **candidate 9** |
| `subagent_oar` | — | rejected (needs external CLIs and auth) |
| `team_task_create` `get` `list` `update` | — | **candidate 5** |
| `workflow` | — | **candidate 6** |
| `schedule_*` | — | **candidate 7** |
| `propose_action` | — | **candidate 8** |
| `ralph` | goal rounds (same-session) | rejected (second product surface) |
| `session_event_read` `session_event_search` `session_event_trace` `session_search` `session_trace` | — | B13 scope (open question) |
| `web_fetch` | `web_fetch` | parity; the local tool adds the destination blocklist (D6, landed 2026-11-10) |
| `web_search` | — | D6's deferred half |
| `create_worktree` | — | roadmap D8 |
| `list_mcp_resources` `list_mcp_resource_templates` `read_mcp_resource` | — | **candidate 1** carries the client |
| `plugin_manager` `plugin_market` `cordis_inspect_*` | — | rejected (plugin-market infrastructure) |
| `stagehand_*`, `load_workspace_dependencies` | — | rejected (browser automation, bundled Python) |

## 8. Integrations

### MCP

One connection plugin per configured server on the official SDK, opt-in and scope-local
(`docs/subsystems/mcp.md:24`). Four rules would be expensive to rediscover:

- **Tool identity is pinned.** Each discovered tool becomes an ordinary harness tool named
  `mcp__<serverName>__<rawName>`; when sanitizing or truncating to 64 characters changes the name, a 12-hex
  SHA-256 of `(serverName, rawName)` is appended so identities never collapse, and the raw name is the only name
  sent on the wire (`packages/mcp/mcp-client/src/tools.ts:90-96`).
- **Tool lists swap by generation.** A fetch builds the whole next generation (a failure keeps the previous one
  registered); the swap disposes the old set and registers the new one; a registration conflict rolls the
  partial generation back to zero rather than leaving half a server registered
  (`tools.ts:104-121`, `:170-188`).
- **One outage, one budget.** Delays double 500 ms → 30 s; tools stay listed but calls fail during the outage;
  after 10 consecutive failures the tools are unregistered; a connection up longer than `maxDelayMs` resets the
  budget (`packages/mcp/mcp-client/src/connection.ts:207-219`).
- **Instructions publish late and uninterpreted.** A per-server prompt section appears only after discovery
  succeeds, as literal text with `interpolate: false` (`server-context.ts:33-38`), bounded by
  `maxInstructionBytes` (32 KiB default, `docs/subsystems/mcp.md:69`).

Resources are a separate service with three shared tools that require an explicit server name and stay
registered while any client entry is visible, even if that connection is down (`docs/subsystems/mcp.md:45`). A
probe connects, identifies, lists and closes without registering anything (`probe.ts:69-100`). Prompt templates,
elicitation, tasks and resource subscriptions are explicitly out of scope (`docs/subsystems/mcp.md:103`).

### Skills

A layered provider registry over six ranked roots, project first (`docs/subsystems/skills.md:68-75`), where the
**project root is the nearest ancestor containing `.git`**, falling back to cwd (`skills.md:77`,
`packages/skill/skill-filesystem/src/index.ts:959-968`). Discovery is one level, names are kebab-case, and the
two invocation booleans are independent. The model catalog is a durable user-role `<system-reminder>` carrying
name plus escaped description, compared by digest against the newest visible catalog message and committed as a
replacement when it changes. An incomplete observation is **published with the available subset plus an explicit
not-authoritative notice**, never cached, and republished on recovery
(`packages/skill/tool-skill/src/index.ts:231-254,265-272,298`). The `skill` tool re-reads the body on every call,
so body edits never rewrite the catalog (`docs/subsystems/skills.md:233`).

**Our state:** `da:packages/host-skills` is a faithful port. The catalog is a `da.context` record again
(`da:packages/host-session/src/skill-catalog-context.ts`): committed before the user entry, re-admitted on submit
when the rendered text changed, and restored by the required-context guard after a compaction. It appends with a
supersession line instead of replacing the previous reminder by digest. Two gaps survive: the project-root anchor
and the partial-catalog notice (candidate 4).

## 9. Candidates

1. **MCP client support — the one real capability gap in this scope.** (On the roadmap as DSR-D1 — adopt `@earendil-works/pi-mcp` 1.5.2 as the sixth pin.) One connection per configured server in
   the Node host, each discovered tool registered as an ordinary durable tool, optionally the three shared
   resource tools. *Evidence:* identity `packages/mcp/mcp-client/src/tools.ts:90-96`; generation swap
   `:104-121,170-188`; outage budget `connection.ts:207-219`; late literal instructions `server-context.ts:33-38`.
   *Lands:* a new `da:packages/host-mcp` seam in the `host-lsp` shape (types, stable error codes, one service),
   constructed in `da:apps/backend/src/open/tools.ts:43-70`; a 13th `settings.mcp` section validated at open like
   `lsp.servers` (`da:packages/contracts/src/settings.ts:203-220`); `HostToolsOptions.mcp?` installing only when a
   server is configured, following the terminal/LSP rule (`da:packages/host-tools/src/index.ts:363-376`).
   *Difference:* third-party tools become available without a code change. L / high but bounded — **needs a
   dependency decision** (`@earendil-works/pi-mcp` 1.5.2 as the sixth pinned package; our own
   `da:docs/reference/pi/pi-mcp.md` already argues it pulls no `pi-agent-core`). Failure isolation is the design
   work: a crashed local server must not fail host open, a duplicate name must never half-register, and every MCP
   tool needs a permission class because annotations are hints.
   **Step 0 regardless of the decision:** `da:docs/reference/pi/pi-mcp.md` recommends `mcp_${name}` sanitized and
   truncated to 64 characters. Two servers offering `search` collide and a truncated name silently changes on a
   server upgrade. That line should cite the two-part identity plus hash (`tools.ts:90-96`) even if MCP is
   rejected.

2. **`apply_patch`: one preflighted multi-file patch instead of many `edit` calls.** Takes
   `*** Begin Patch` … `*** End Patch` (add/update/delete/move, hunks with context), validates the whole patch —
   syntax, hunk match, missing files — before changing anything, then applies in order and stops at the first
   failure without rollback. *Evidence:* schema and guidance `docs/tool-catalog.md:1046`, contract
   `packages/fs/tool-fs/src/apply-patch.ts:22`. *Lands:* a tool module plus guidance in
   `da:packages/host-tools`, wrapped by the observation, secret-path, sandbox and permission fences exactly like
   `edit`, with a `client-tools` diff card reusing the edit row. *Difference:* a multi-file change is one
   reviewable call. M / risk: a second mutation path must join every existing fence or it is a bypass.

3. **A budget for a `codemode` program.** Wrap the call so a script past a default deadline aborts with a
   `timeout` result, and count its sub-calls; the first call over `N` aborts the program naming the limit and the
   runaway-loop possibility. *Evidence:* allowance derived from the deadline
   (`packages/core/tool-executor-ptc/README.md:39`), `CODE_RUN_FAILED` with a self-correcting message
   (`src/errors.ts:8`), 120 s default / 600 s cap (`packages/ptc-runtime/ptc-runtime-node/README.md:52`).
   *Lands:* `da:packages/host-tools/src/index.ts:433` (the sandbox construction), a wrap beside `bound-results.ts`,
   and `prompt-guidance.ts`. *Difference:* a runaway script cannot hold a run open. M / risk: the deadline is
   cooperative (abort signal) and the count needs nested-to-root correlation — check Pi's `ToolExecutionApi`
   first.

4. **Skill discovery anchors the project root at the repo, and says when the catalog is partial.** (Not
   landed — neither half is in place: roots stay `cwd/.agents/skills`
   (`da:packages/host-skills/src/discovery.ts:33-40`), and an incomplete observation keeps the last complete
   catalog per cwd and admits nothing
   (`da:packages/host-session/src/skill-catalog-context.ts:28,104,174-176`); the only unreadable-root statement
   is authoring-only (`da:packages/host-skills/src/discovery.ts:75,184-186`).) (a) resolve
   `<projectRoot>` by walking up from the session cwd to the nearest `.git`, falling back to cwd; (b) when an
   observation is incomplete, render what it did supply with an explicit "discovery incomplete, this list may be
   short" line instead of falling back to last-good or to nothing. *Evidence:* `docs/subsystems/skills.md:77`,
   `packages/skill/skill-filesystem/src/index.ts:959-968`; incomplete subset plus notice
   `packages/skill/tool-skill/src/index.ts:231-233,265-272`. *Lands:* `da:packages/host-skills/src/discovery.ts:33-53`
   (`skillRoots`) and `da:packages/host-session/src/skill-catalog-context.ts` (the incomplete-observation
   fallback). *Difference:* a session opened on a repo
   subdirectory sees the skills the repo keeps at `.agents/skills`, and a first read with one unreadable root
   explains itself. S / risk: (a) crosses the cwd boundary that `da:apps/backend/src/open/tools.ts:62-65` calls
   out — bound the walk and cache the resolved root per cwd.

5. **A shared task board for one subagent tree (`team_task_*`).** (On the roadmap as DSR-D5.) Four tools over a durable board owned by the
   root: create/get/list/update with owner, revision compare-and-set and dependencies; members claim ready
   tasks, the root may reassign; 256-task cap, off by default. *Evidence:* `docs/tool-catalog.md:2261`,
   `packages/team/tool-agent-team/README.md:30`, `packages/team/agent-team/README.md:12,56`. *Lands:*
   `da:packages/host-subagent` (a `da.team` document plus authority rules), four tools in `host-tools`, rows in
   `client-tools`/`client-chat`. *Difference:* children coordinate on work items instead of prose. L / risk: a
   new durable document and a second authority model beside lineage.

6. **`workflow`: a script that fans out subagents and returns one JSON value.** Model-written JavaScript with
   `agent(prompt, { schema, phase, label })`, `pipeline`, `parallel`, `phase`/`log`/`args`; child schemas
   validated, a failed child resolves `null` per item, caps kill the script loudly, and the run can be a
   background job. *Evidence:* `docs/tool-catalog.md:2540`, `packages/workflow/tool-workflow/README.md:9`,
   `packages/workflow/workflow/README.md:128`. *Lands:* a host package over `CodemodeSandbox` (script) +
   `Subagents` (agent hook) + the job registry (background arm), with its own prompt section. L / risk: a second
   execution engine beside `codemode`; child cleanup on cancellation is the hard part.

7. **Recurring scheduled prompts (`schedule_*`).** (Landed — the host-owned scheduler ships `schedule_create`/`schedule_edit`/`schedule_list`/`schedule_view`; `da:packages/host-tools/src/schedule-tools.ts`.) Create/edit/list/view a task with an RFC 5545 subset (one
   DTSTART plus one RRULE) that delivers a prompt as a user message into this session, a reused session, or a
   fresh session per occurrence; only the latest missed occurrence fires after downtime. *Evidence:* schema
   `docs/tool-catalog.md:1501`, `packages/schedule/tool-schedule`. *Lands:* a `host-schedule`-class package over
   the session store and the job registry's timer discipline, four tools, a small UI. L / risk: durable timers
   and time zones *are* the feature, and the scope (this session or new sessions) needs a decision. This is not
   LOOP-2's webhook ingress.

8. **`propose_action`: one optional action card under an answer.** The model proposes an action
   (`action`, `title`, `brief`, `details`) the reader clicks; the click emits a decision, not a blocking
   question. *Evidence:* `docs/tool-catalog.md:503` (`packages/experimental/action-cards/src/index.ts`), kind
   registry and skill-gated declaration at `:542`. *Lands:* `da:@durable-agents/host-interaction` (a decision
   channel beside the question broker), `host-tools`, `client-chat`, one `contracts` entry. M / risk: a second
   reader surface beside `ask_user_question`, and it needs a fixed action vocabulary or it is a button with no
   handler.

9. **Per-child model selection (`list_subagent_models` plus route fields).** (On the roadmap as EGM-2 — per-definition model selection shipped; per-persona routing and a discovery tool remain.) Optional `provider`/`model` on a
   delegation, checked against the authorized catalog, with a discovery tool; a child naming nothing inherits
   the parent route. *Evidence:* `docs/tool-catalog.md:2044,43`. *Lands:* the per-call `provider`/`model` fields
   plus `list_subagent_models`; `da:packages/host-tools/src/subagent.ts:207-214,342-350` names the local omission,
   `host-subagent` passes the selection into child creation and `da:apps/backend/src/subagents.ts` resolves it.
   M / **needs a decision** — the session `/model` switch already exists
   (`da:packages/contracts/src/wire/index.ts:411`; caller
   `da:apps/web/app/features/ai/hooks/use-session-commands.ts:257`; picker
   `da:packages/client-chat/src/ui/chat-model-picker.tsx:95-104`), so the open half is the per-call route fields
   plus `list_subagent_models`.

10. **Durable records for `codemode` sub-calls.** (Landed — `CodemodeNestedCall` records each sub-call and the codemode-results wrapper derives them; `da:packages/contracts/src/tools.ts:248`, `da:packages/host-tools/src/index.ts:926-934`.) Commit one entry per nested call (name, arguments, rendered
    result, error) so the transcript can show it as its own row and a later reader can find it, instead of only
    the live slot plus the parent's `details`. *Evidence:* DSH logs `tool/ptc-dispatch` per sub-call with the
    parent token and lets a policy reshape only the logged copy (`docs/subsystems/tools.md:412,525`); ours is a
    live view (`da:packages/contracts/src/tools.ts:47`) plus details. *Lands:* `host-tools` + `contracts` +
    `client-tools`; `pi.codemode.journal` already holds the facts. M / risk: Pi may not expose nested calls to a
    wrapper after the fact.

11. **External text admitted to a prompt section must disable interpolation.** (The `interpolate: false` flag is in place — `da:packages/host-system-prompt/src/index.ts:90-91`; its external-text consumer is DSR-D1 (MCP), still unlanded.) Any section whose text comes from
    outside this repo (MCP server instructions, a future provider) is registered with `interpolate: false` and a
    byte cap, in a clearly attributed section. *Evidence:* `server-context.ts:33-38`,
    `docs/subsystems/mcp.md:69`. *Lands:* `da:packages/host-system-prompt` — `interpolate` defaults to **true**
    (`da:packages/host-system-prompt/src/index.ts:90`) and rendering is strict, so a server instruction
    containing `{{model}}` — the only registered variable (`da:apps/backend/src/host-prompt.ts:105`) — gets the
    session model id substituted, while any unregistered name, including the old `{{cwd}}` example, fails the
    request (`index.ts:321-325`).
    *Difference:* third-party text cannot inject or break a prompt. XS / none, but it only bites once MCP exists;
    record it now so it cannot be missed.

12. **A probe/"test connection" for a configured external server.** A read-only check that starts a configured
    server, negotiates, lists what it offers and closes without routing anything, returning a stage-classified
    outcome. *Evidence:* `packages/mcp/mcp-client/src/probe.ts:1-8,71-100`;
    `packages/mcp/mcp-manager/src/index.ts:363-379`. *Lands:* `da:@durable-agents/host-lsp` has the same gap — a
    configured but missing executable fails only at the first matching query
    (`da:apps/backend/src/open/tools.ts:56-66`), so a typo in `lsp.servers` surfaces as a failed model call.
    *Difference:* a misconfiguration is visible before the model trips over it. M / **needs a product decision**:
    the 2026-11-08 LSP operational stage added a Settings surface and warm-up, so a probe has a seat, but it is a
    separate candidate and remains unscheduled.
13. **The `codemode` description's three missing sentences.** (Landed — the three sentences are in `da:packages/host-tools/src/prompt-guidance.ts:16-24`.) DSH's `run_code` description states that a bound
    applies to the curated output rather than the program's, that programs are never replayed so earlier effects
    may already have completed, and that an escalation covers the whole program once (`docs/tool-catalog.md:624`).
    *Lands:* that constant only. *Difference:* the model stops re-running effects it believes failed and stops
    escalating per statement. S / low — prompt text only, and it pairs with candidate 3, whose real budget is what
    makes the first sentence true.

## 10. Rejected

- `str_replace_editor`, `read_image`, persistent `bash`/`pwsh`: aliases without a new capability; no Windows.
- `subagent_oar`: external Codex/Claude Code providers need their CLIs and auth.
- `stagehand_*`, `load_workspace_dependencies`: browser automation and a bundled Python — neither fits one local
  Linux user.
- `plugin_manager`, `plugin_market`, `cordis_inspect_*`: Cordis plugin-market infrastructure. The one
  transferable idea is the definition-hiding façade (§6), which matters only once extensions are model-authored.
- `ralph`: a second product surface beside the goal round driver; our rounds are same-session by design.
- `web_search` (D6's deferred half), `create_worktree` (D8), model-facing session search (B13), timed
  `ask_user_question` (LOOP-3): already on the roadmap.
- The DSH spill-file locator: rejected in the DSHP-3/4 note; do not reopen.
- `packages/host` in full: its webserver (our Chord gateway owns the transport), directory-picker seam (we browse
  in-app), open-in-app (D8), plugin inventory (no loader to project), product telemetry (excluded).
- Cordis presets, bundle patch layers, identity, OTLP/product analytics, ACP, the Claude Code mod bridge,
  `auto-review` (a model as permission reviewer), `client-ui-stats`, the MCP manager's live fleet: plugin
  infrastructure, egress, a second client, or a second model in the permission path.

## 11. Open questions

- **B13** says "search and pagination". DSH's `session_query` family defines what a model-facing search over the
  committed log would be (literal full text, per-event read and trace, workspace-authorized). Is that B13's
  scope, or a separate tool decision?
- **MCP:** is the dependency decision open? If yes the batch is `pi-mcp` 1.5.2 as a sixth pinned package, stdio
  only, tools only (resource tools later), a `settings.mcp` section with no editor.
- **Per-child model (9)** needs the model-routing decision first.
- **Scheduling (7)** needs a scope decision: reminders in this session only, or new sessions per occurrence.
- **Candidate 3** depends on whether Pi exposes a root-call id to a nested tool wrapper; a short spike settles
  whether it is a wrap or a Pi request.
