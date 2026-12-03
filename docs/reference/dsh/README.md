# deepseek-harness reference

What the upstream harness — **deepseek-harness (DSH)** — does, measured against this repository at one recorded
revision, page by page. This tier exists so a later parity pass does not have to scout the same 50 packages
again: every page states DSH's contract with a re-readable citation, states our owner and our gap, and ranks the
candidates that survive the dedupe.

This is **not** a product spec and not a backlog. A candidate becomes work only through
[repository issues](https://github.com/yotamelkaslasy/durable-agents/issues) (the DSR issues) and a decision in [docs/designs](../../designs/SITEMAP.md).

## Source of record

| Item | Value |
| --- | --- |
| Checkout | `/home/you/Projects/deepseek-harness` |
| Revision | `fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159`, 2026-11-04, `dsh-v0.2.2-rc.1-811-gfcc0ad4621` |
| Version | `0.2.2-rc.1` (root `package.json`) |
| Published docs read | `https://deepseek-harness.github.io/deepseek-harness/en/reference/subsystems/*` — the five sidebar sections *Core and scopes*, *Sessions and persistence*, *Model and context*, *Execution and tools*, *Policy and interaction*, extracted on 2026-11-05 |
| Our tree read | the 2026-11-05 working tree; the DSR roadmap rows named their page and section at that survey |

Citations are the **checkout**, not the site. The site is generated from the checkout's `docs/subsystems/*.md`
but lags it in named places, and the lag runs both ways:

- `core` still says dispatch requires `provider`/`model` "after `agent/request`", while the checkout deprecates
  that event and prepares before prompt assembly (`docs/subsystems/core.md:215`); it also lacks
  `TurnBoundaryProjection` (`:481`).
- `session/created` omits the rule that new events are rejected until every synchronous listener returns
  (`docs/subsystems/session.md:1339`), and the page lacks `## Session-log upload exclusions` (`:820`).
- `persistence` still describes `SessionLocation` as refusal-only (`docs/subsystems/persistence.md:116-135`), and
  `session-projection` omits the checkout's `Summary reads` section (`session-projection.md:157-231`).
- `system-prompt` lacks `modelSelection`/`toolSet`; `user-questions` lacks the `approval` intent; the published
  `schedule` page describes a different design than the checkout.
- The reverse: the site's `web` page carries the SSRF policy the checkout still lacks
  (`docs/subsystems/web.md:136` says "does not restrict destination addresses").

Each content page therefore cites `docs/subsystems/<page>.md` in the checkout and a source file beside it.

## What DSH is, in one paragraph

A Cordis-based plugin host with its own event-sourced session log, its own agent loop, its own tool pipeline and
a React web client composed from `packages/client/ui-*`. Every capability is a service with a declared seam
(`docs/capability-seams.md`), and every subsystem page documents a contract rather than a flow. The parts that
matter to this repository are the ones where a *contract* is sharper than ours: refusal versus corruption, a
durability promise split from an append, a tool row's card precedence, the work-details policy record, approval
failure ladders. The parts that do not matter are its plugin-market, preset, telemetry and multi-process
machinery, which exist for a product shape this host does not have.

## How the survey ran

Sixteen researchers, one per one-to-three packages, on 2026-11-05, each required to name the exact source line,
the exact owner that would change here, and the visible difference. Before writing, every researcher deduped
against the **2026-11-05 DSH parity batch** (DSHP-1…15, shipped the same day) and against
[the 2026-11-05 roadmap](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md) sections 4 and 5, so nothing shipped or already decided is re-proposed. Five of
them read the *published* pages through the `defuddle` CLI and cross-checked each claim against the checkout.

| Page | DSH scope | Read this for |
| --- | --- | --- |
| [agent-loop-and-scopes.md](./agent-loop-and-scopes.md) | `core`, `session`, `session-query`, `scope` | one log and two projections, typed turn ends, the claimable idle phase, refusal instead of reconstruction |
| [persistence-and-storage.md](./persistence-and-storage.md) | `storage`, `fs`, `spill`, `settings`, `credentials`, `workspace`, `document`, `attachment` | the append/flush split, format generations, projections and caches, titles, cross-session snapshots |
| [model-and-context.md](./model-and-context.md) | `llm`, `context`, `compaction` | a prefix-stable request, the anchor rule, overflow recovery and model-switch compaction |
| [tool-pipeline.md](./tool-pipeline.md) | `core/tools`, `tool-executor-ptc`, `ptc-runtime`, `extensions`, MCP, skills | the guarded pipeline, opt-in overlap, the full tool-catalog delta, the MCP contract |
| [execution-services.md](./execution-services.md) | `shell`, `subprocess`, `terminal`, `jobs`, `lsp`, `ssh` | process facts as independent fields, the staged range teardown, the job account, four cheap fields |
| [policy-and-interaction.md](./policy-and-interaction.md) | `interaction`, `sandbox`, `guard`, `plan`, `goal`, `schedule` | the approval outcome ladder, why DSH's presets gate *fewer* tools, the timed-question contract |
| [delegation-and-workflow.md](./delegation-and-workflow.md) | `subagent`, `team`, `workflow`, `deliverables`, `feedback`, `todo` | the capability model, child-first settlement, team boards, what not to port |
| [ui-transcript-parity.md](./ui-transcript-parity.md) | `client/ui-chat`, `ui-tool`, `ui-trajectory`, `ui-renderer`, `ui-conversation` | the policy record, the row grammar, tool rows and cards, group-tree positions, scroll clocks, two composition seams |
| [ui-design-system.md](./ui-design-system.md) | `client/ui-primitives`, `ui-theme`, `ui-slots`, `ui-layout`, `ui-dockkit`, `ui-settings*`, `ui-commands`, `ui-shortcuts`, `ui-context-menu` | two-tier tokens, radius by role, the staged settings form, the context-menu family, the open theme threads |
| [web-platform-and-wire.md](./web-platform-and-wire.md) | `web`, `api`, `sdk`, `boot`, `typert`, client modules and resources | the wire's environments: generation baselines, reconnect and backfill, window ownership, and what our Chord remotes already do |

## Verdict vocabulary

Every candidate carries one of these, plus an effort and a risk:

| Verdict | Meaning in this tier |
| --- | --- |
| **Adopt** | DSH does it, we do not, and it fits one local user with a host-owned data directory |
| **Improve** | We have the capability; DSH's contract, state machine, copy or failure handling is measurably better |
| **Decide** | Worth doing, but it needs a product, dependency, token or scope answer first — the row says which |
| **Diverge** | We are right and should not copy; the difference is recorded so a later session does not "fix" it |
| **Reject** | Named with one line so it is not re-proposed |

Effort is **S** (a file or two), **M** (a package's contract), **L** (a new package, wire shape or dependency).

## The headline findings

1. **Most of the surface is already a port.** Sandbox profiles, goal rounds, job lifecycle, terminal readiness,
   LSP operations, the work-details policy table, the column solver and the stepped settings form are DSH's
   behaviour reproduced here. The remaining gaps are few and mostly about **failure handling**.
2. **DSH's permission presets gate fewer tools than ours.** Its `ask` policy only decides asks somebody makes;
   in the base bundle the only producer is sandbox escalation, and `bash` carries a `TODO(permissions)`
   (`packages/shell/tool-bash/src/index.ts:9`). Do not adopt the vocabulary expecting a stricter gate.
3. **The one missing capability that is genuinely large** is a scheduler: a host timer that delivers a prompt
   without the reader typing (`packages/schedule/schedule/src/runtime.ts:1,221`). Everything else missing is
   either a dependency decision (MCP), a product decision (team board, feedback) or a wire shape (live job
   output).
4. **The largest single-file parity win is the journal's refusal semantics**: today one damaged or
   newer-format journal fails host open for every session, and a future `session.v2.jsonl` is silently skipped
   (`da:packages/host-storage/src/session-layout.ts:17-20`). DSH separates "unsupported" from "corrupt", names
   the file and keeps the rest listable.
5. **The transcript is at parity where it counts; two composition seams remain**: the status dot is gone
   (the row is DSH's glyph-only row, the announcement carries the state), a tool row has no Inspect gesture
   to its trajectory record, and the chat surface is a hard-coded switch rather than a keyed row registry.
6. **Two local defects surfaced that are not DSH gaps**: a stale `da.plan-review` after a Stop or restart renders
   a card whose decision throws, and four stale copies still claim plan mode holds writes.
7. **The published site is not the checkout.** Cite source lines; the five doc-derived notes each name a place
   where the page is behind.

## Where the candidates live

Each page ranks its own candidates with evidence, owner and effort. This table records the subset that was
on the 2026-11-05 roadmap and needed a decision or was unblocked then; open work now lives in repository
issues.

| 2026-11-05 roadmap row | What | Page |
| --- | --- | --- |
| DSR-4 | Truncated-recall spill | [persistence-and-storage.md](./persistence-and-storage.md) |
| DSR-8 | Subagent naming | [delegation-and-workflow.md](./delegation-and-workflow.md) |
| DSR-10 | Stale plan-review repair | [policy-and-interaction.md](./policy-and-interaction.md) |
| DSR-14 | Connect state machine | [web-platform-and-wire.md](./web-platform-and-wire.md) |
| DSR-D1…D7 | MCP dependency, scheduler, LOOP-3 contract, plan-policy section, team board, radius/hairline/menus, transcript window ownership | the page each row names |

Candidates deliberately left off the 2026-11-05 roadmap, with their trigger, are in each page's own list:
structured subagent output (a programmatic consumer), cross-branch messaging (a team board), inherited
documents as-of a fork cut (B13), and the cheap job-contract fields (a second notice producer).

## What not to copy, ever

Named once here so no page has to repeat it: the Chord-alternative transport and `@Remote` service surface (our
Chord remotes are the one socket), Cordis scopes and plugin registration, presets and bundle patch layers,
dynamic extension loading and the plugin market, identity/anonymous ids, OTLP and product analytics export, ACP,
i18n plumbing, multi-process session leases, per-session sandbox modes, spill filesystem paths (DSHP-3/4
rejected them), and DSH's Chat node model wholesale (DSHP-2 rejected the port).

## Open threads

The deferred theme work is tracked in
[ui-design-system.md](./ui-design-system.md#8-open-threads-recorded-not-investigated). The code-highlighter
decision is recorded in
the retired notes corpus (git history);
the remaining check is the Catppuccin v0.7.0 UI palette.
