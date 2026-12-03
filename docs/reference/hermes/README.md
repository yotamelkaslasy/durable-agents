# Hermes Agent reference

What **Hermes Agent (HA)** does, measured against this repository (**DA**) at one recorded revision,
page by page. The tier exists so a later adoption pass does not scout HA's ~23,000-file
Python-plus-TypeScript tree from scratch: every page states HA's contract with a re-readable citation,
states DA's owner and gap beside it, and ranks the candidates that survive dedupe.

This is **not** a product spec and not a backlog. A candidate becomes work only through a decision
(the page names the question) and, once approved, a plan and a design. The second-pass decisions
are in the retired notes corpus (git history).

## Source of record

| Item | Value |
| --- | --- |
| Checkout | `/home/you/.hermes/checkouts/hermes-agent-109fd8161a` (a worktree of the same repository) |
| Revision | `109fd8161a`, `origin/main`, 2026-11-08 23:13 -0800 |
| Prior pin | `2bd378ed1b` (v0.23.0) — still checked out at `/home/you/.hermes/hermes-agent`, so pass-1 citations remain re-readable |
| Code | Python backend (`agent/`, `tools/`, `hermes_state*.py`, `gateway/`, `cron/`, `plugins/`, `hermes_cli/`, `pm/`), TypeScript clients (`apps/desktop`, `web`, `ui-tui`) |
| Docs | `website/docs/**` (435 pages); `website/docs/user-stories.mdx` renders `website/src/data/userStories.json` (395 stories) |
| DA tree | The 2026-11-09 working tree at `c8d6647`; `da:` citations name the file, and DA line numbers were read off that tree |
| Survey | Pass 1: ten pages at `2bd378ed1b`, three reviewers. Pass 2: re-pinned to `109fd8161a`, thirteen pages, three reviewers; 205 citations re-derived, 25 landed rows checked against their commits |

Citations are the **checkout**, not the published site. The site is generated from `website/docs`, and
where the two disagree the code wins; each page that measured a disagreement lists it under
`## Where HA's docs and code disagree`. The published site is demand evidence only.

## Citation rules

- `da:path:line` is this repository. Anything else is repo-relative to the HA checkout named in the
  page header.
- A bare `<name>.md:line` in a page is the HA doc under the directory that page names in its Sources
  table (`website/docs/user-guide/features/`, `developer-guide/`, `guides/`, `reference/`,
  `user-guide/messaging/`). Bare `<name>.ts`/`<name>.js` in a `da:` sentence is the DA package that
  paragraph names.
- `**Since 2bd378ed1b:**` marks the one revision where a mechanism changed materially; pass-1 addresses
  are not carried anywhere else.
- `generation.js`, `tool.js`, `compaction.js`, `agent.js`, `live.d.ts` and `types.d.ts` are Pi's
  `@earendil-works/pi-durable/dist/harness/` files, read through the pnpm store.
- Effort is **S** (a file or two), **M** (a package's contract), **L** (a new package, wire shape or
  dependency).

## What HA is, in one paragraph

A single-agent harness with many entry points: a CLI, an Electron desktop app, a web dashboard, a TUI,
a messaging gateway with 26 platform adapters, an ACP server, an API server and a cron scheduler. One
`AIAgent` loop serves all of them; tools self-register into a central registry behind toolsets and
per-platform presets; sessions live in SQLite with FTS5, lineage across compactions and per-model usage
rows; the system prompt is assembled in stable/context/volatile tiers and cached at four Anthropic
breakpoints; and a plugin layer adds tools, middleware, hooks and provider classes under a manifest
with capability scopes. Two further surfaces matter to this repository: a package manager with an
exact-pin policy and a repair verb (`pm/`), and an operator CLI with a thirty-check `doctor`, rotating
redacted logs and backup/restore. The parts worth copying here are the ones where a *contract* is
sharper than DA's: the memory budget, the approval floor, the compaction ladder, the curator's
lifecycle, the goal judge, the command palette's refusal rules, and the composer's send journal.

## How the survey ran

Pass 1 (2026-11-08) assigned ten subsystems to ten researchers at `2bd378ed1b`; each named the exact HA
line, the exact DA owner that would change, and the visible difference, after deduping against shipped
capabilities and the roadmap. Three reviewers re-derived every headline claim. Its programme then ran
seven of eight sessions.

Pass 2 (2026-11-09) re-pinned the tier to `109fd8161a` — 1,678 commits later — and re-derived every
citation rather than carrying one over. It added three pages for surfaces pass 1 never assigned
(packaging, the operator CLI, the interaction layer), recorded what the programme landed, and kept the
one candidate that did not land open. Three reviewers then re-read 205 citations, checked 25 landed
rows against their commits, and confirmed that no Adopt candidate already ships.

## Pages

| Page | HA scope | Read this for |
| --- | --- | --- |
| [agent-loop-and-context.md](./agent-loop-and-context.md) | `agent/conversation_loop.py`, `turn_*.py`, `prompt_builder.py`, `context_compressor.py`, `prompt_caching.py` | the turn loop and its two budgets, the three interrupt channels, the ordered tool round, prompt tiers, four cache breakpoints, the compaction ladder, instruction files |
| [persistence-and-session.md](./persistence-and-session.md) | `hermes_state*.py`, `gateway/session.py`, `agent/trajectory.py`, `tools/checkpoint_manager.py` | SQLite schema and write path, FTS5 search and its relaxation, compaction lineage, titles, usage rows, repair verbs, rewind/checkpoints, export |
| [tools-and-toolsets.md](./tools-and-toolsets.md) | `tools/registry.py`, `model_tools.py`, `toolsets.py`, `tools/approval*.py`, environments | self-registration and discovery, availability gating, toolsets, deferred tool loading, the guarded order, the approval floor and provenance, result bounds, the catalog delta |
| [skills-memory-and-search.md](./skills-memory-and-search.md) | `skills/`, `optional-skills/`, `tools/skill_*`, `tools/memory*`, `agent/curator.py`, `session_search` | SKILL.md format, progressive disclosure, invocation, authoring, the curator's lifecycle, the two memory stores, cross-session recall |
| [delegation-and-orchestration.md](./delegation-and-orchestration.md) | `tools/delegate_tool*`, `async_delegation*`, kanban, `/goal`, `/loop`, `cron/`, webhooks | child composition and admission, detached settlement, the board's terminal contract, the goal judge, the timer sibling, cron occurrence accounting, webhook coalescing |
| [gateway-connectors-and-cloud.md](./gateway-connectors-and-cloud.md) | `gateway/`, `plugins/platforms/`, MCP, the vault, ACP, the API server | the adapter contract, routing keys, pairing as a security model, delivery and silence, MCP trust, the connector handshake, credentials as handles, and the named rejects |
| [ui-desktop-and-web.md](./ui-desktop-and-web.md) | `apps/desktop`, `web`, `ui-tui` | tokens and theming, the shell and panes, composer mechanics, transcript rendering, widgets and the preview driver, accessibility, rendering bounds |
| [ui-interactions-and-surfaces.md](./ui-interactions-and-surfaces.md) | `apps/desktop`, `web`, `ui-tui` | the palette and slash commands, the keyboard map, the attention model, settings, the session list and board, attachments, worktrees and Open In, first run |
| [plugins-and-extensibility.md](./plugins-and-extensibility.md) | `hermes_cli/plugins*`, `plugin-catalog/`, `apps/desktop/src/sdk` | discovery and precedence, the manifest and capability scopes, `register(ctx)`, the four middleware kinds, observer hooks, provider classes, the scope-test discipline |
| [observability-and-evaluation.md](./observability-and-evaluation.md) | observer hooks, `agent/trajectory.py`, `evals/`, `hermes_logging.py`, health | the event vocabulary, payload bounds, correlation, a failing observer, the two telemetry planes, trajectories, evals, usage, what a reviewer can reconstruct |
| [models-and-providers.md](./models-and-providers.md) | `hermes_cli/auth*`, `runtime_provider.py`, `models.py`, `auxiliary_*` | the resolver and its precedence, five API modes, credentials, the catalog ladder, mid-session switching, fallback layers, the auxiliary slot map |
| [packages-and-dependencies.md](./packages-and-dependencies.md) | `pyproject.toml`, `pm/`, `optional-skills/`, `optional-mcps/`, `plugin-catalog/` | the pin policy and its rationale, extras and lazy dependencies, the `pm` verbs, the optional catalogs, overrides and build scripts, Node workspaces |
| [cli-and-operations.md](./cli-and-operations.md) | `hermes_cli/`, `hermes_logging.py`, `hermes_state_health.py`, backup and update | the verb table, one-shot and machine-readable runs, the doctor gate, health, startup liveness, config layers, backup/restore, source switching, the log surface |

## Verdict vocabulary

Every candidate carries one, plus an effort and a risk:

| Verdict | Meaning in this tier |
| --- | --- |
| **Adopt** | HA does it, DA does not, and it fits one local user with a host-owned data directory |
| **Improve** | DA has the capability; HA's contract, state machine, copy or failure handling is measurably better |
| **Decide** | Worth doing, but it needs a product, dependency, token or scope answer — the row says which |
| **Diverge** | DA is right and should not copy; recorded so a later session does not "fix" it |
| **Reject** | Named with one line so it is not re-proposed |

## What landed since pass 1

Seven of the eight programme sessions shipped. Each page records its own rows in
`## Landed since pass 1`; this is the tier-level roll-up.

| Session | Commit | Candidates it retired |
| --- | --- | --- |
| S1 tool boundary | `f4c91b0` | TT-2 (a policy floor under `auto`), TT-7 (control/TAG stripping), GW-1 (redaction before the commit), CLASSIFY (one classification table) |
| S2 context assembly | `b53d985` | AL-1 (a blocking compaction degrades), AL-3 (the instruction budget scales with the window) |
| S3 store reads | `ab448ca` | PS-1 (search relaxation), PS-2 (a session page no longer re-reads the store) |
| S4 store repair | `d645b78` | PS-3 (inspect, salvage and repair a refused journal) |
| S6 skill authoring | `2d8b439` | SKL-1 (`skill_manage`), CUR-1 (the deterministic curator) |
| S7 goals | `7babe17` | GOL-1 (a judge per settle), GOL-3 (park the goal on a job id) |
| S8 run control | `c8d6647` | UI-1 (Stop parks the queue), UI-2 (the send journal), UI-5 (reading position), UI-6 (prompt history) |

**Not landed:** S5, memory. MEM-1 stays **Decide** on `skills-memory-and-search.md`, and it is the only
programme candidate still open.

## Headline findings

1. **Memory is the last open programme item, and its contract is sharper than pass 1 recorded.** The
   prompt block is not frozen for the session — HA reloads both files at every compaction rebuild
   (`agent/system_prompt.py:846-853`); a batch failure deliberately stops echoing the entry list; and a
   drift guard refuses to rewrite a file that holds free text (`tools/memory_tool_store.py:329-395`).
   DA has no `memory` tool and no `MEMORY.md`/`USER.md` reader.
2. **Two pages independently found the same defect: a judge that fails open forever.** DA answers
   `continue` on every failure and keeps no counter, so a dead provider buys a full agent round per
   settle until the 256-round cap; HA pauses at 3 parse and 5 transport failures and names the config
   key (`hermes_cli/goals.py:40-46,1543-1559`). DA also holds 256 output tokens where HA raised 200 to
   4096 after reasoning models truncated verdicts. Recorded twice (GOL-7, M10); `delegation` owns it.
3. **The missing budget is the round, not the result.** DA caps each tool result at 24 KB and nothing
   else, so ten results stack to 240 KB with no signal; HA spills the largest of a batch against a
   200,000-character aggregate (`tools/budget_config.py:14`), and has both an iteration cap (`maxTurns`)
   and a wall-clock budget with an 80% wrap-up notice.
4. **The compaction fix shipped wider than proposed.** Every generation-owned compaction now commits
   DA's deterministic summary *instead of* the model summary, because Pi's only seam runs before the
   summarizer and has no failure hook (`compaction.js:60-84`); restoring the model rung needs a Pi
   seam. Separately, Pi's policy is three fixed scalars, and a 16K window yields a zero blocking
   threshold while a 32K window's keep-recent band finds no cut.
5. **Redaction landed, and one channel escapes it.** GW-1 cleans the model-facing text, but when only
   `details` overflows the artifact saved is the raw `JSON.stringify(result.details)`
   (`da:packages/host-tools/src/bound-results.ts:162-171`), so a masked secret is retrievable through
   `read_tool_output`.
6. **Store recovery is half-landed.** Session-level inspect, salvage and repair shipped in S4; the open
   still fails whole on a mixed-encoding or duplicate-id store, and no store-wide spend total exists —
   the one remaining Adopt on that page (PS-4).
7. **Packaging has no single home.** The five Pi pins at 1.5.0 are declared 17 times across 13
   manifests, only two of them through the workspace catalog; and the written "every dependency is
   exact-pinned" policy is overclaimed on both sides (HA measures 29 exact pins, 15 ranges and one git
   SHA against its own header).
8. **The operator surface is the thinnest.** DA has no aggregated health verdict, no log file and no
   usage contract for its server entry, while HA's `doctor` is a CI-grade gate with thirty ordered
   checks and an exit code, and its operator log is a rotating redacted file with a `logs` verb.
9. **The cheapest UI wins are attention and refusal.** HA puts unread and failure state in the tab
   title, refuses an unrecognized `/command` instead of sending it to the model, and filters the rail
   by need; DA writes a bare title, forwards the typo, and filters only by archive state. Three
   one-file changes (UIX-1, UIX-2, UIX-3).
10. **HA's docs lag its code in named places.** The pages record where: schema 31 documented against 33
    in code; an FTS index that is now a view; four documented API modes against five; curator windows
    of 30/90 days against 14/30; "memory never changes mid-session" against the compaction rebuild; and
    a `check_fn` cache documented per-call against a 30-second TTL. Cite code.

## Shortlist

Ranked by (severity × frequency) ÷ effort, after dedupe against the roadmap. Each row names the page
that owns the candidate; the page carries the evidence on both sides.

| # | Candidate | Page | Verdict | Effort | Why it ranks here |
| --- | --- | --- | --- | --- | --- |
| 1 | GOL-7 judge-failure auto-pause | delegation | Improve | S | a dead provider burns the round budget silently; two counters and a pause message |
| 2 | TT-3 per-round result budget | tools | Adopt | M | ten 24 KB results stack to 240 KB with nothing to notice; needs the round writer, not a wrap |
| 3 | GW-8 clean the `details` artifact | gateway | Improve | S | a masked secret is still retrievable through `read_tool_output` |
| 4 | PKG-01 one home for the five pins | packages | Adopt | S | 17 declarations across 13 manifests; one catalog entry and a guard test |
| 5 | MEM-1 bounded two-store memory | skills | Decide | L | the only programme item still open; the product question is what the model may remember |
| 6 | CLI-2 a host log file and a `logs` verb | cli | Adopt | M | DA writes no log file at all; "why did the process die" has no answer |
| 7 | AL-11 scale compaction with the window | loop | Improve | S | a 16K window yields a zero blocking threshold under the fixed policy |
| 8 | PS-4 a store-wide spend total | persistence | Adopt | S | usage folds per session on every read; no aggregate exists |
| 9 | UIX-1 attention in the tab title | ui-interactions | Adopt | S | the host already records unread/running/interrupted; the title ignores it |
| 10 | UIX-2 refuse an unknown slash command | ui-interactions | Adopt | S | a typo'd command is forwarded and invents tool calls |
| 11 | GOL-2 quality gates before the judge | delegation | Adopt | M | a shell exit code is deterministic proof-of-done; the judge is not |
| 12 | DEL-3 report an unconsumed steer | delegation | Improve | S | an admitted `messageId` is not proof the child read the text |
| 13 | CLI-1 a `doctor` verb with an exit code | cli | Adopt | M | no aggregated health verdict exists; the pieces are already in settings and storage |
| 14 | SKL-5 honour `locked` in the curator | skills | Improve | XS | a locked host-owned skill can still be moved into `.archive/` |
| 15 | UI-14 contain a throwing row | ui-desktop | Adopt | S | one row throw unwinds to the route boundary and takes the composer draft |

## What not to copy, ever

Named once here so no page repeats it: the messaging gateway and its adapter family (DA has one client
and one localhost transport), authentication, allowlists, pairing and tenancy (one local user),
profiles and multi-window product surfaces, the plugin loader, market and catalog (no third-party code
runs in this host), OAuth flows, credential pools, subscription proxies and hosted billing,
mixture-of-agents, the batch runner, ShareGPT trajectory export, the delivery ledger and dead-target
registry (the reply is a projection of the committed log), path-scanning of prose into attachments
(`present` is the one producer), the painted-terminal dashboard, the memory graph, the remote catalog
manifest (the pin is the routing table), and i18n across ten locales.

## Open threads

- **MEM-1's product question.** What the model may remember about the user is a product answer, not an
  implementation detail; the page records the veto lines.
- **The pin decays.** Upstream moved 1,678 commits in four days. A later pass re-pins and re-derives;
  the symbol name, not the line number, is the durable address.
- **Owner boundaries inside the tier.** The goal judge is `delegation`'s, the watchdog and its dump are
  `observability`'s, the log file is `cli`'s, and the usage contract is `persistence`'s. The other pages
  cross-reference rather than restate.
- **Three new pages, one pass old.** `packages-and-dependencies.md`, `cli-and-operations.md` and
  `ui-interactions-and-surfaces.md` have no pass-1 baseline; their rankings are first-pass judgements
  and are the first thing to re-check next time.
