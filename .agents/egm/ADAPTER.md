# EGM in durable-agents

This directory is a vendored copy of the upstream Elephant-Goldfish Model plugin
(`google/elephant-goldfish-model`). Everything here is upstream text except this file and
`UPSTREAM.md`. EGM does not list durable-agents as a supported harness; this file is the
hand-written mapping. Read it before an EGM skill and let it override the EGM text wherever the two
disagree. This file owns the dispatch and artifact contract; the seven `.agents/skills/egm-*`
adapters point here for it. `scripts/egm/update-bundle.sh` never edits any of the eight.
`scripts/egm/bundle-manifest.sha256` pins every other bundled file and the update script is its
only writer.

## Paths

- **Bundle root** is the directory holding this file. Every adapter names the path it was installed
  at; use that path, not a guess.
- Resolve every `resources/…` and `docs/…` path an EGM skill names against the bundle
  root. Ignore the `Base directory for this skill` hint: it points at the agent-skills folder,
  not the bundle. An `agents/…` persona path is the definition's upstream source, never a
  runtime read: dispatch the definition id instead.
- `${CLAUDE_PLUGIN_ROOT}` means the bundle root.
- Persona definitions are installed, not read from the bundle: the ten EGM personas are discovered
  subagent definitions at `.agents/agents/<egm-id>/agent.md` in the repository root. The
  vendored `agents/*.md` files are their upstream source. A definition may declare an optional
  `model:` id; the Delegation section owns how that reaches a reviewer.
- The dispatch call's effective cwd must be the repository root. Definitions are discovered from the
  call's `<cwd>/.agents/agents` and from the user root `~/.agents/agents`; the repo's
  definitions are found only when the effective cwd is the repository root. The delegation tools
  follow the session working directory, so a `working_directory` move changes this, and a call
  from elsewhere fails each repo id with `AGENT_UNKNOWN`.
- For artifacts and question behavior, read `.agents/egm/docs/codex.md` here and read "Codex" as
  "durable-agents", except for the overrides below. **Ignore its "Fresh-context reviewers"**
  **section**: it describes a host without definition dispatch. This file's Delegation section
  governs on this host.
- Never substitute a same-named file from the project for a bundled persona or standard.

## Delegation: fresh-context Goldfish

- The harness subagent tool is `subagent`. It starts a child in a fresh context that does not see
  this conversation. Use it for every Goldfish. **Never** use `subagent_fork` for a reviewer: it
  seeds the child with this conversation.
- Dispatch one reviewer with
  `subagent(agent: "<egm-id>", description: "<stage>: <egm-id>", prompt: "<task>")`. The host
  installs the reviewer definition body as agent instructions, so the child already has its role;
  `description` is the tool's required short label. Never tell a child to open a persona file.
  An unknown id or a disabled, non-internal, or oversized definition fails with `AGENT_UNKNOWN`;
  malformed new flags fail with `AGENT_INVALID_DEFINITION`. Neither starts a child.
- **Mode is part of the contract.** Every reviewer persona branches on a `Mode` parameter. Put
  the literal line first in the prompt: `Mode: REVIEW` for a review stage, `Mode: BRAINSTORM`
  for a brainstorm lens. The upstream review skill does not write that line in
  its stage prompts; this mapping does.
- Dispatch shape for a review (one call per reviewer; every path absolute except the persona):

  ```text
  subagent(
    agent: "<egm-id>",
    description: "<stage>: <egm-id>",
    prompt: "Mode: REVIEW
  Goal: <one sentence from the stage>.
  Target: <absolute path> (lines <a>-<b>).
  Standard: <the absolute standard path the stage names; omit this line when it names none>.
  Conventions: <the project conventions this review may use; require the reviewer to challenge them>.
  Sources you may read: <absolute paths only>.
  Return findings in the persona's format. Do not ask questions.",
  )
  ```

  Dispatch shape for a brainstorm lens:

  ```text
  subagent(
    agent: "<egm-id>",
    description: "brainstorm: <egm-id>",
    prompt: "Mode: BRAINSTORM
  FeatureConcept: <the anchored feature hypothesis>.
  Goal: <the lens the stage names>.
  Target: <absolute path to the problem statement or brief>.
  Sources you may read: <absolute paths only>.
  Return findings in the persona's format. Do not ask questions.",
  )
  ```

- **Standard is conditional.** Upstream names a document standard only where the stage gives one;
  never hand a rubric to a stage that has none. The stage → reviewer → standard map:

  | Stage | Reviewer personas | Standard |
  | --- | --- | --- |
  | 5 Initial Zoom Out | egm-zoom-out, egm-inventive-catalyst | egm-zoom-out: zoom-out-standard; egm-inventive-catalyst: none |
  | 6 Comprehension | egm-comprehension | egm-comprehension: none; do not pass re-implementation-standard |
  | 7 Critic | egm-design, egm-structural, egm-style | egm-design: feature-spec-standard; egm-structural: feature-spec-standard; egm-style: none |
  | 8 Intermediate Zoom Out | egm-zoom-out | egm-zoom-out: zoom-out-standard |
  | 9 Implementation Readiness | egm-implementation-readiness, egm-codebase-details, egm-style | egm-implementation-readiness: implementation-readiness-standard; egm-codebase-details: implementation-readiness-standard; egm-style: none |
  | Brainstorm | egm-design, egm-codebase-details, egm-zoom-out, egm-comprehension, egm-implementation-readiness, egm-structural, egm-inventive-catalyst | none |

- Put absolute paths in the child prompt for everything except the persona: the target document, each
  standard, and every source the reviewer may read. Do not pass the parent transcript, private
  reasoning, or answers the document is meant to explain.
- **Never use EGM's external-harness fallback on this host.** This subagent tool has the `agent`
  parameter, so every Goldfish is a definition dispatch. If a dispatch fails with
  `AGENT_UNKNOWN`, stop and report it; do not fall back to a general subagent.
- **Flat swarm.** A definition child whose definition declares no policy has exactly `read`,
  `list_files`, `glob_files` and `grep_files`: the host removes `subagent` and every write tool, and
  the child cannot spawn at any depth. Leave `maxDepth` at 1 for those children; raising it does not
  give them a `subagent` tool. A definition that declares `tool-policy: orchestrator` is the one
  exception: its child keeps the delegation tools and may spawn. Upstream names direct dispatch ("if
  your harness cannot nest subagents, use direct dispatch instead of the synthesizer") for exactly
  this case, so a flat swarm is EGM's own mode for children whose definition declares no policy.
- `subagent.maxActiveSubagents` defaults to 8. When a stage names more reviewers than that, spawn
  them in waves of at most 8 and wait for each wave.
- **The consolidated preset is the design gate.** `Step: uninterrupted` selects it: five stages,
  one flat swarm per stage, no rounds, no `egm-resolve`, and the parent writes the stage reports
  and the consolidated report. The interactive presets follow the upstream run-loop skill as working
  modes, not as gate evidence: their resolution edits the target, which would invalidate a cycle's
  evidence, so a design record is gated by the consolidated preset only. The loop's turn-taking,
  churn and cap rules are the upstream skill's; this mapping adds only that a gate cycle never uses it. A working mode writes its round reports into the same cycle folder and may
  overwrite its previous round's `goldfish_review_report.md`; its target edits make the cycle unusable
  as gate evidence.
- **Start an unattended review from `auto`.** Any permission preset starts definition dispatch
  (`subagent` is not a mutating call); the parent must write the cycle folder, so `read-only`
  cannot complete a review and `ask` parks every parent write for approval. A definition child
  under `ask` receives `SUBAGENT_APPROVAL_FIXED` for a gated mutating tool; its four file
  tools are read-only, so that refusal does not arise for a reviewer.
- **Collect results with `wait_agent`.** A launched reviewer is not a completed review, and a
  parent-written summary is not evidence of one. A `wait_agent` timeout does not cancel the
  child: call `wait_agent` again without re-dispatching, and treat only a settled child as a
  result. A child reports through its closing message, and the host bounds a long result, replacing
  the overflow with an artifact reference: recover the complete text with `read_tool_output`
  when the result is artifact-marked, before writing the stage report.
- **A child that does not settle is stalled, not slow.** After a bounded wait, send a time-check
  with `send_message` ("return your findings now with the evidence you have; do not read further
  files"); if it still does not settle, interrupt it with `interrupt_agent` and retry once with the
  same required Target and Standard paths. An interrupted child did not review; record the interruption, the
  time-check and the retry in the intake. A child that settles with no report or whose complete
  text cannot be recovered did not review: retry it once, then record it as `not run`; never count
  it as a reviewer with zero findings. Record the wait outcome for each reviewer in the intake.
- Target and every supplied Standard are required reads; Sources you may read are optional. If a
  reviewer reports a required path inaccessible, record its self-reported required-read failure as
  `not run` with that path and cause, not a verdict. Retry once with the required paths unchanged
  only when recovery is plausibly transient; do not retry merely with fewer optional sources.
  A complete-looking report is not verified read evidence: this mapping does not check read-tool
  evidence and cannot detect a silent failure to read.
- **A reviewer's model comes from its definition, else this session.** A definition may declare an
  optional `model:` id; the host resolves it against the inherited provider's catalog before the
  child exists, and an unknown id refuses that dispatch with `CHILD_UNAVAILABLE` naming the
  definition and model. A definition with no `model:` keeps this session's model. A declared model
  that is known but fails at the provider surfaces that failure in the child's result; nothing falls
  back to the session model. There is no per-call model parameter. Permission presets stay inherited
  by every reviewer.
- Local EGM model assignments live in `scripts/egm/model-assignments.json`: a JSON object mapping a
  persona id to a model id, shipped empty. The updater renders it into the generated definitions;
  never hand-edit a generated EGM definition's `model:`, because the next update overwrites it. Apply
  a change with `scripts/egm/update-bundle.sh <pinned-commit>` using the commit in `UPSTREAM.md`, and
  review the regenerated-definition diff. `pnpm run verify-egm` checks the committed definitions
  against the mapping; catalog membership is checked only at dispatch.
- **These host facts are owned outside this file**: definition dispatch and the read-only policy
  (`packages/host-tools/src/subagent.ts`, `packages/host-tools/src/index.ts`), permission presets
  (`packages/host-tools/src/classification.ts`, `permission-gate.ts`), child control
  (`packages/host-tools/src/subagent-control.ts`; `classification.ts`), the child return channel
  (`packages/host-subagent/src/manager.ts`), and depth/fan-out settings
  (`packages/contracts/src/settings.ts`). A host change updates this file and the owning tests.

## Workflow limits

- **`/egm-bootstrap` is unsupported on this host.** Its worker flow needs a runtime-registered
  `goldfish-explorer` scout and sub-orchestrator workers that write READMEs and spawn further
  workers. The host registers declarative definitions only, no installed persona is an explorer, and
  a definition child is read-only with no `subagent` tool; the general-subagent fallback that
  upstream allows here is forbidden. Do not run the workflow and do not fake its workers. Runtime
  definition registration is [issue EGM-3](https://github.com/yotamelkaslasy/durable-agents/issues), not an Open Question of a landed record.
- `/egm-draft`, `/egm-drift-report` and `/egm-resolve` dispatch no Goldfish: the
  parent drafts, compares and resolves. `/egm-drift-report` writes its report in the working
  directory. For a design review the parent writes every artifact to the cycle folder (see
  Interaction); no EGM report is written at the repository root.
- The remaining deferred product decisions this mapping depends on are issues [`EGM-2`](https://github.com/yotamelkaslasy/durable-agents/issues)
  (per-persona permission-preset routing and the cheaper reviewer model evaluation) and
  [`EGM-3`](https://github.com/yotamelkaslasy/durable-agents/issues) (runtime definition registration). Per-definition model selection has shipped
  with an empty initial assignment mapping, and the per-definition child tool policy shipped in
  `docs/designs/2026-11-15-egm-child-tool-policy.md`. They are not Open Questions of this landed file.
- The brainstorm's synthesizer step runs in the egm-synthesizer child: the parent dispatches it with
  `Mode: BRAINSTORM`, the lens set and a labeled reply contract; the child spawns the seven lenses in
  one wave of at most seven lenses, deduplicates and writes the run-specific `concepts_brief.md`, and
  returns `Status, Path, Summary, Objections, Not run`. The parent reads the brief once and stops the
  run rather than adopting the file when the reply is prose or the path does not verify. The
  prerequisites are `subagent.maxDepth >= 2` and `subagent.maxActiveSubagents >= 8`; on ACTIVATION_LIMIT_REACHED, wait for a settlement and retry once. The upstream synthesizer's spawn
  and write steps now run in the child.

## Personas

The ten EGM personas are discovered subagent definitions. Each reviewer definition at
`.agents/agents/<id>/agent.md` carries the persona body plus the fixed local Review Contract as
agent instructions and omits host-injected instruction files; orchestrators keep their original
body as a prompt prefix. Vendored `agents/` files are the upstream source, never read by a child.
Ids come from the persona frontmatter `name`, in this order:

| Definition id | Upstream source |
| --- | --- |
| `egm-design` | `agents/design_critic.md` |
| `egm-comprehension` | `agents/comprehension.md` |
| `egm-structural` | `agents/structural.md` |
| `egm-style` | `agents/style.md` |
| `egm-zoom-out` | `agents/zoom_out.md` |
| `egm-inventive-catalyst` | `agents/inventive_catalyst.md` |
| `egm-codebase-details` | `agents/codebase_details.md` |
| `egm-implementation-readiness` | `agents/implementation_readiness.md` |
| `egm-synthesizer` | `agents/synthesizer.md` |
| `egm-bootstrap-orchestrator` | `agents/bootstrap_orchestrator.md` |

The first eight rows are reviewers: dispatch them as definitions. The last two are orchestrators, not
interchangeable workers. `egm-synthesizer` declares `tool-policy: orchestrator`, so its child keeps
the delegation tools and writes the brief; `egm-bootstrap-orchestrator` declares no policy, so its
child is read-only and has no `subagent` tool. The bootstrap orchestrator cannot run its upstream
spawn/write duties here; the parent runs those steps. Do not present all ten as the same kind of
worker. On a harness with named personas that can nest subagents, the persona runs as the named
subagent upstream expects; EGM's external general-subagent fallback is for hosts without named
personas and is never used here.

When a vendored persona changes, regenerate its definition through `scripts/egm/update-bundle.sh`
with the pinned commit: it renders each definition from the persona frontmatter (`id` is the
frontmatter `name`, `description` from the frontmatter), the local model mapping, the reviewer list,
and the original body with a reviewer-only suffix. Do not hand-write a generated definition; local
policy enters through `scripts/egm/model-assignments.json` and
`scripts/egm/reviewer-personas.txt`, never the generated file.

## Reviewer behavior

- A newly dispatched reviewer is read-only: the host records composition removals for every
  currently composed tool except `read`, `list_files`, `glob_files` and `grep_files`, intersected
  with both stored current-parent filters. Removed tools are absent from direct offers, script
  declarations/discovery and script access. Reviewer requests lack Code Mode, so both its guidance
  and Pi's SDK section are omitted. Existing legacy children are not migrated, and stored removal
  lists do not exclude registrations introduced by a later host version; fresh dispatch recalculates
  the arm. Tool removal is not isolation: the child keeps this session's sandbox and cwd, and its
  model is this session's unless its definition assigned one. It can read any file inside that
  sandbox through the permitted read tools. Scope the sources you name and treat that as the residual.
- Reviewers omit the host-composed `AGENTS.md` instruction-file baseline, not other context or
  explicit task text. Name project conventions in the `Conventions` line and require the reviewer
  to challenge them. This is not sandbox isolation.
- A child reports findings in the persona's own format. It does not write files, run commands, or
  spawn further reviewers; the parent writes every report.

## Interaction

- The structured question tool is `ask_user_question`. Ask exactly one question per call, as the
  sole tool call in the turn, then wait. A missing tool or an elapsed pause is not approval.
- There is no harness artifact directory. For a design review the target (`TargetFile`) is the
  design document under `docs/designs/`; the parent writes every report to the tier's cycle folder
  `docs/designs/reviews/<design-stem>/<cycle>/` and creates it. Read `docs/designs/README.md`
  (the rules owner) before `/egm-review`.
- A cycle folder holds `intake.md`, the five stage reports (`zoom_out_report.md`,
  `comprehension_report.md`, `critic_report.md`,
  `intermediate_zoom_out_report.md`, `implementation_readiness_report.md`),
  `consolidated_review_report.md` and `resolution.md`. The parent writes all of them.
  `resolution.md` is the parent's disposition record: one row per consolidated item with
  `resolved`, `deferred` or `rejected` and the change or reason. The parent session is the review
  orchestrator and writes for the design's author; the governance record's "author" is that session.
  If an interactive working mode used upstream `egm-resolve`, its report is written to the same
  folder as `goldfish_review_report.md`, a raw artifact distinct from `resolution.md`. The cycle
  folder is the only destination, and no EGM report is written at the repository root.
- Write `intake.md` before Stage 5 with the request timestamp, target revision, dispatch path,
  read-only control applied, pre-review `git status --porcelain`, session model, permission
  preset, effective cwd, reviewer ids and counts, a wait outcome per reviewer, and a retry or
  `not run` row for every deviation, with the child session ids where the host exposes them.
  Record the post-review status after Stage 9.
- Two commits close a cycle: the review-evidence commit (the full folder) and the approval commit
  (the latest retained set, `Status` and `Reviewed:`; the approval or rejection commit removes the raw
  artifacts and earlier cycles). `docs/designs/README.md` owns the retained set, the in-flight rule and
  the pilot exception; read it before closing a cycle. This file adds only that the cycle folder is
  the review's evidence, that a difference outside it invalidates the cycle, and that no EGM report is
  written at the repository root.
- Otherwise write briefs, drafts, and reports to the working directory unless the user names a folder;
  `EGM artifact directory: <path>` in the prompt or `AGENTS.md` still applies.

## Invocation

- The seven `/egm-*` skills are user-invocable only, matching upstream, which sets
  `disable-model-invocation: true`. Type `/egm-review path/to/design.md`.
- The model cannot load them on its own. Remove that frontmatter line from an adapter under
  `.agents/skills/` to let the catalog route to EGM by topic.
- When an EGM skill says to invoke `egm-review-loop` or `egm-resolve` in-thread, that is not
  a `skill` call: all seven EGM skills are user-invocable only, so the `skill` tool refuses
  them. Read `.agents/egm/skills/<name>/SKILL.md` with `read` and follow it in this context.

## Pinned upstream

The source repository, plugin version, commit, and update command are in `UPSTREAM.md` beside this
file. `scripts/egm/update-bundle.sh [ref]` refreshes the vendored runtime tree, leaves this file
and the seven adapters alone, regenerates `UPSTREAM.md` from its template, writes
`scripts/egm/bundle-manifest.sha256` from the refreshed tree, and regenerates the ten definitions
from the pinned persona frontmatter plus `scripts/egm/model-assignments.json`. The manifest is the
byte check: every vendored file except this one and `UPSTREAM.md` must match it.

## Design artifacts

Design records live under `docs/designs/`. `docs/designs/README.md` owns the header block, the
required H2 order, the file name and the status vocabulary; the governance design
owns the tier rules. Before `/egm-draft` writes a record, read README and follow it; the upstream
template it replaces needs no local restatement. `egm-draft` must not hand-edit
`docs/designs/SITEMAP.md`. `pnpm run verify-designs` is the design gate;
`pnpm run update-design-sitemap` regenerates the sitemap and is not a gate. A brainstorm brief
(`concepts_brief.md`) is not a design record; it becomes one only through `/egm-draft` and the tier's
rules.

