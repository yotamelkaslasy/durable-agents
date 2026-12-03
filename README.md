# durable-agents

## System Overview

Local durable coding-agent harness. **1.0.0** is a single-user MVP: one Node host, one browser, no accounts.

On a fresh install the host creates a **Default workspace** under your Documents folder (`<Documents>/durable-agents/default-workspace`, override with `DURABLE_AGENTS_DOCUMENTS_DIR`; a failed lookup falls back to your home directory with one warning). You then talk to an [OpenRouter](https://openrouter.ai/) model, and the conversation is journaled under `~/.durable-agents/sessions/<project-key>/<session-id>/`. Restart the host and the session is still there. The page never opens that directory. It talks to the host over a localhost [Chord](https://github.com/earendil-works/pi) WebSocket. There is no HTTP API and no login.

Licensed under the [MIT License](LICENSE). See [apps/README.md](apps/README.md), [packages/README.md](packages/README.md), and [scripts/README.md](scripts/README.md) for the contracts of the three code trees; [AGENTS.md](AGENTS.md) owns the standing rules and [docs/README.md](docs/README.md) the documentation index.

## Screenshots

The 1.0.0 surfaces, left to right and top to bottom: the chat and its journaled rows, the trajectory timeline, the settings hub and the schedule list. Each image opens at full size.

| Chat | Trajectory |
| --- | --- |
| [![Chat: a live run with its injected context, todo strip, tool rows and composer](screenshots-v1/chat.png)](screenshots-v1/chat.png) | [![Trajectory: turns, tool calls and context injections on one timeline](screenshots-v1/trajectory.png)](screenshots-v1/trajectory.png) |
| [![Settings: the host and browser configuration hub](screenshots-v1/settings.png)](screenshots-v1/settings.png) | [![Schedule: scheduled follow-ups across every session](screenshots-v1/schedule.png)](screenshots-v1/schedule.png) |

## Local Interface & Invariants

- `vite.config.ts` is the one toolchain entry: it lists the 11 Vitest project configs (the page, the eight client packages and the two UI packages), turns script caching off and task caching on (the sandbox suites cannot run under Vite Task's tracer), gives the `build` and `test` tasks their tracked inputs and outputs, formats TypeScript at `printWidth: 100` with double quotes and semicolons (Markdown and the vendored `.agents/skills`/`.agents/egm` trees are excluded), and lints React, TypeScript and imports with type-aware rules (`vite.config.ts:test.projects`, `:run.tasks`, `:fmt.ignorePatterns`, `:lint.overrides`).
- The import-boundary rules are lint errors, not conventions: the page may not import `@durable-agents/backend` or `**/apps/backend/**`, packages may not import anything under `**/apps/**`, and `ui-theme` may not import React or React DOM (`vite.config.ts:lint.overrides`).
- `package.json:scripts.verify` is the one gate chain and is the only command that claims completeness: `vp check`, `knip`, `verify-md-links`, `verify-egm`, `check-workspace-constraints`, `verify-docs-index`, `verify-designs`, `vp run test`, `test:sandbox`, `vp run build` (`package.json:scripts.verify`).
- `pnpm-workspace.yaml` is the one home for the five Pi pins (`@earendil-works/pi-durable`, `chord`, `pi-ai`, `pi-codemode`, `pi-telemetry` at `1.7.0`), the shared catalog, and the pnpm build-approval list; no manifest spells those versions (`pnpm-workspace.yaml:catalog`).
- TypeScript runs from source with no `lib/` emit: each package's `exports["."]` maps `types` and `default` to `./src/index.ts` (`packages/contracts/README.md`), and `tsconfig.base.json` is inherited by every member.

## Subdirectories & System Boundaries

- `apps/`: [apps/README.md](apps/README.md) — the two deployable members: `apps/backend` (Node host, data directory and Chord gateway) and `apps/web` (React Router page, Chord client).
- `packages/`: [packages/README.md](packages/README.md) — the private workspace packages: the shared leaves (`contracts`, `shared`), the 21 `host-*` capability packages, the eight `client-*` packages, and the two `ui-*` packages.
- `scripts/`: [scripts/README.md](scripts/README.md) — the repository gates and tooling (link, EGM, docs-index, design, layout and workspace-constraint verifiers, the perf and PTY smoke lanes, and `scripts/egm/update-bundle.sh`).
- `docs/`: [docs/README.md](docs/README.md) — the documentation index: architecture, reference, design records and their review evidence; open work is in GitHub issues.
- `screenshots-v1/`: the README's 1.0.0 screenshots — chat, trajectory, settings and schedule.
- `.agents/`: `.agents/agents/` (declarative subagent definitions), `.agents/skills/` (project skills) and the vendored `.agents/egm/` governance bundle.
- `.github/`: the checked-in CI workflow, pull-request template and issue templates.

## Global Invariants

- One local user, one host: no authentication, login, tenancy or public exposure. The Chord socket is loopback (`ws://127.0.0.1:4873`); there is no HTTP or SSE API ([AGENTS.md](AGENTS.md)).
- One writer per data directory: the session store has a single writer and a second backend fails the data-directory lock (`packages/host-storage/README.md`).
- The five Pi packages are pinned at `1.7.0` through `pnpm-workspace.yaml`; the repository does not fork Pi and adds neither `pi-agent-core` nor `pi-coding-agent` ([AGENTS.md](AGENTS.md)).
- Anything a model can see must be reconstructable from the committed session log; registrations return disposers and their removal is observed in tests ([AGENTS.md](AGENTS.md), [docs/architecture.md](docs/architecture.md)).
- Trust TypeScript inside the process and validate only real boundaries — parser and config, model and tool JSON, durable and file, wire, and process ([AGENTS.md](AGENTS.md)).
- Closed unions end in `assertNever`; merge-extensible unions carry a documented default ([AGENTS.md](AGENTS.md)).

## Global Side Effects

- The data directory `~/.durable-agents` (override `DURABLE_AGENTS_DATA_DIR`) holds session journals, the workspace registry, `settings.json` (mode `0600`), `telemetry.sqlite`, `logs/`, `skills/`, `AGENTS.md` and the artifact store; the page never opens it (`packages/host-storage/README.md`, `packages/host-workspace/README.md`).
- First use creates `<Documents>/durable-agents/default-workspace` and records it as a durable workspace row (`packages/host-workspace/README.md`).
- The host listens on loopback only: Chord on `ws://127.0.0.1:4873`; the page is served by Vite on the pinned `localhost:5173` in `dev`/`selfdev` and by `HOST`/`PORT` (default `127.0.0.1:3000`) for `start` (`packages/host-gateway/README.md`, `apps/web/README.md`).
- Child processes: shell commands under the file sandbox through bubblewrap or `sandbox-exec`, persistent PTYs, configured language servers, `git` reads and the `tsc` reload gate (`packages/host-sandbox/README.md`, `packages/host-terminal/README.md`, `packages/host-lsp/README.md`).
- Network egress is limited to the configured model provider and the model-invoked `web_fetch` tool; telemetry writes `<data dir>/telemetry.sqlite` by default (`packages/host-tools/README.md`).

## System Verification

- Run: `pnpm verify` — format, lint, typecheck, knip, relative links, EGM integrity, workspace constraints, docs index, design records, tests, real-runner tests, build.
- Focused suites: `vp run test` (Vitest plus the `node:test` suites), `pnpm test:sandbox` (the four real-runner sandbox tests), `pnpm pty-smoke`, and the individual `pnpm run verify-*` gates.

## MVP

What 1.0.0 is for: run a coding agent against a folder on your machine, watch the run, and pick it up after a restart.

| You can | How |
| --- | --- |
| Chat with a model | Page at `http://127.0.0.1:3000` for `pnpm start`, or `http://localhost:5173` for `pnpm dev`/`pnpm selfdev` (Vite's port is pinned, and a busy port fails instead of moving). Default model `anthropic/claude-sonnet-4.6` via OpenRouter. Change it in Settings > General; on first boot `DURABLE_AGENTS_MODEL` seeds it. |
| Keep sessions | Session journals under `~/.durable-agents/sessions/<project-key>/<session-id>/` (or `DURABLE_AGENTS_DATA_DIR`), Zstandard frames by default, plus the workspace registry in the root session's journal. One writer; a second host fails the data-dir lock. |
| Recover interrupted storage | A classified storage failure pauses every conversation while the same localhost page/gateway stays reachable. Repair the storage condition, inspect files and external effects, then use **Recover storage** or **Recover interrupted work** on the health banner. The host stops unfinished work, preserves queued input with attachments as separate stopped drafts, and requires an explicit **Resubmit**; it never repeats prior tools, requests or the failed prompt. An unclean restart also requires explicit recovery; a clean stop/selfdev reload keeps normal resumption. |
| Work in a workspace | The rail lists durable workspace rows in their own order (empty rows included): add, rename, delete and drag-reorder them. A session is created into a row's `workspaceId` and its cwd is fixed for its life; its workspace's title is its label. The View-options menu groups by workspace or workspace tree and orders by manual position or last updated, above the archived filter, all persisted so the first paint already shows the choice. Filesystem jail, git status, tree, and browse. The page renders what the host sends. |
| Reference files and sessions | Type `@` in the composer: the host ranks workspace paths (and directories) for the token, and `@session:<id>` cites another session. Picking a path inserts ordinary text the model reads with its own tools; citing a session snapshots that conversation's current surface as bounded, untrusted background context, committed with the message that cited it. |
| Let the agent work | `read` / `write` / `edit`, `bash` and `powershell`, `list_files` / `glob_files` / `grep_files`, `todo_write`, `present`, and Code Mode (`codemode`, always on). |
| Read the web | `web_fetch` fetches one HTTP(S) URL and returns Markdown (HTML through turndown/GFM; text, JSON and XML as text). Private, loopback, link-local and cloud-metadata destinations are refused per redirect, the body is labelled untrusted data, and `web_search` is not included. |
| Confine the shell | `bash`/`powershell` run under the deployment's file sandbox (`settings.sandbox.defaultMode`, default `workspace-write`) through bubblewrap on Linux or `sandbox-exec` on macOS; the file tools are fenced under `read-only`. A denied command is reported to the model with a retry hint, and one `danger-full-access` retry can be approved per call. With no usable runner the host fails closed instead of running unconfined. |
| Use a terminal | The agent holds a persistent shell terminal: it opens one, sends to it (in the foreground or as a background `pty-send` job it reads with `job_output` and stops with `job_kill`), reads its output, signals it, lists and closes its terminals. A terminal is session-owned, starts in the session's working directory, is confined at spawn, and closes when its session or subagent ends; Linux and macOS only. |
| Delegate to a declared agent | Drop `.agents/agents/<id>/agent.md` in the workspace (or `~/.agents/agents/<id>/agent.md`; the workspace wins a duplicate id) and call `subagent` with `agent: "<id>"`: the child starts with that definition's instructions followed by the task and only the read-only tools (`read`, `list_files`, `glob_files`, `grep_files`), so a reviewer cannot write. An unknown, disabled or non-internal id fails without starting a child, `subagent_fork` takes no id, and a malformed file warns and is skipped. |
| Navigate code semantically | Add the language server in **Settings → Language server** (or `settings.json` `lsp.vtsls`, for example `command: "vtsls"` with `args: ["--stdio"]` for TypeScript); the agent gets go-to-definition, find-references, go-to-implementation, hover, the type definition, per-file diagnostics and a document outline through the `lsp` tool, and the page shows process status, warm-up, restart and the bounded server log. Nothing is detected, installed or preconfigured, and with no server configured the tool is not offered. |
| Teach a skill | Drop a `SKILL.md` under `<workspace>/.agents/skills` (or `~/.agents/skills`, or `~/.durable-agents/skills`). The model sees the model-invocable catalog and loads one with the `skill` tool. Type `/name` in the composer to invoke a skill yourself. |
| Follow project rules | Workspace `AGENTS.md`/`CLAUDE.md` plus the `AGENTS.local.md`/`CLAUDE.local.md` overlays, `<dataDir>/AGENTS.md` and `~/.agents/AGENTS.md` load as lower-authority context (never as the system prompt) and refresh after the agent reads or edits files. |
| Approve, plan, ask | Permission prompts, plan mode (`exit_plan_mode`), and `ask_user_question` take over the composer until you answer. |
| See the run | Transcript with send times, turn-tail delivered files, compaction markers, a trajectory (duration, turns, calls, search), a session rail, and a jobs popover for background work. |
| Schedule a prompt | Ask the model to create or edit an `at`, `after`, `every`, `daily`, `weekly`, `cron` or `rrule` task for an existing session or a new session in a workspace. The header's Schedules popover lists destinations, next runs and delivery receipts, with Run now and Delete. The host must be running; restart catches up to the latest occurrence only. |
| Run headless | `pnpm --filter @durable-agents/backend start -- --prompt "hello" --request-id greeting-1`. If recovery blocks that prompt, it fails once with a typed diagnostic and eventual exit 1; the gateway remains reachable until explicit stop, and recovery never replays the prompt. |

The right rail is a single fixed **Changes** panel. Settings is a hub with seven real sections: **General** (default model, default permission, the three work-details preferences, release version/commit), **Agent loop** (parallel or sequential tool calls), **Subagents** (depth and live-child capacity), **Shell** (default command timeout and output cap), **Context** (automatic compaction and artifact retention), **Language server** (the one `lsp.vtsls` form plus process status, warm-up, restart and logs), and **Appearance** (theme and glass). Host settings live in `<dataDir>/settings.json`; the file is created on first boot and is the only settings store. The provider key and web URL remain environment-only. The sandbox mode, the tool-result thresholds, the job-wait bounds, the terminal policy and the progress-commit cadence are `settings.json` sections with no Settings page yet.

### Not in this release

- No multi-user, organizations, or auth. The socket is loopback (`ws://127.0.0.1:4873`). Do not expose it.
- No HTTP or SSE API. The browser contract is Chord only.
- OpenRouter is the only provider. Tests use a scripted model and never call the network.
- In-flight approvals do not survive a host restart. They are process-owned.
- No MCP. The subagent capability and the persistent-PTY terminal surface ship, including the
  six subagent tools (`subagent`, `subagent_fork`, `send_message`, `interrupt_agent`, `list_agents`,
  `wait_agent`; the wait blocks for the child's settled result, and an aborted child's notice carries
  the requester's reason), the six `terminal_*` tools and cards, background sends as `pty-send` jobs,
  `settings.terminal` and session/subagent-end teardown.
- Workspace phase 2 ships with this release: pinning (and the pinned partition), the archived `default`/`show`/`only` filter, rail session reorder, archive stop-and-archive admission, row/workspace hover cards and session-menu parity, plus the Fork session item. The reference's durable wake gate has no step-admission hook here.
- Workspace packages are private. This repository is the product; nothing here is published to npm.

## Stack

Declared pins are the contract. Locked versions are what `pnpm-lock.yaml` resolved for 1.0.0.

| Piece | Version | Role |
| --- | --- | --- |
| Node.js | `>=26.13.0` (developed on 26.13.0) | Host runtime |
| pnpm | 12.16.1 | Workspace package manager |
| TypeScript | 7.0.2 | One program, source exports, no `lib/` emit |
| [pi-durable](https://github.com/earendil-works/pi) | 1.7.0 | Agent harness, commit semantics, coding tools |
| [pi-ai](https://github.com/earendil-works/pi) | 1.7.0 | Model runtime |
| [pi-codemode](https://github.com/earendil-works/pi) | 1.7.0 | Host-side QuickJS Code Mode |
| [Chord](https://github.com/earendil-works/pi) `@earendil-works/chord` | 1.7.0 | Browser ↔ host WebSocket; Chord v2 (contracts, facets, references, documents) |
| pi-telemetry | 1.7.0 | Telemetry contract; direct backend dependency for the on-by-default SQLite recorder (schema flags opt out) |
| TypeBox | 1.4.3 | Wire and view schemas |
| ws | 8.22.1 | WebSocket server |
| React / React DOM | 19.3.1 | UI |
| React Router | 8.5.1 | Framework mode, `react-router-serve` |
| Vite+ | 1.5.0 | Dev, test, lint, format, pack (`vp`) |
| Base UI | 1.9.0 | Controls |
| Zustand | 5.0.16 | Client preferences only, not session state |
| TanStack Virtual | 3.14.26 | Trajectory ledger |
| Sonner | 2.0.8 | Toasts |
| yaml | 2.9.1 | Skills frontmatter parser in `host-skills` |
| rrule | 2.8.1 | Approved recurrence engine in `host-schedule`; the host owns strict parsing, explicit zone conversion and delivery policy |

Vite+ 1.5.0 in this lockfile brings Vite 8.3.5, Rolldown 1.2.16, Vitest 5.1.0, Oxlint 1.91.0, and Oxfmt 0.76.0. `vp toolchain` prints the live set. The global `vp` CLI is independent of this pin and may be newer.

`@earendil-works/pi-durable`, `chord`, `pi-ai`, `pi-codemode`, and `pi-telemetry` are pinned together at 1.7.0, Chord as Chord v2. The catalog in `pnpm-workspace.yaml` is the one home for those versions. This repo does not fork Pi and does not depend on `pi-agent-core` or `pi-coding-agent`.

For a live upgrade, cleanly stop the host, close every app tab/client and back up the data before
first upgraded open; replace the host and matching page build together. Chord 1.7's protocol version
2 and changed fingerprints refuse an older page or host at its hello, but that refusal is not a
rollback plan. Pin-only rollback is unsafe after new task records are written, and restoring data does
not undo workspace or remote effects. Follow the
[cutover/rollback procedure](docs/reference/upgrades.md#the-160-cutover-and-rollback-boundary).

## Requirements

- Node.js 26.13.0 or newer
- pnpm 12.16.1 (Corepack, or the copy Vite+ manages)
- The [Vite+ `vp` CLI](https://viteplus.dev/guide/) (`curl -fsSL https://vite.plus | bash` on macOS/Linux)
- An OpenRouter API key
- A shell-confinement runner: **bubblewrap** (`bwrap`) on Linux, or the built-in `sandbox-exec` on
  macOS. Without one, confined commands fail closed with `SANDBOX_UNAVAILABLE` (the host stays up and
  reports the probe verdict once at open); set `sandbox.defaultMode` to `danger-full-access` to run the
  shell unconfined by deliberate choice.

## Run

```bash
vp install
cp apps/backend/.env.example apps/backend/.env
# set OPENROUTER_API_KEY in apps/backend/.env

pnpm dev           # both apps: host (Chord on ws://127.0.0.1:4873) and page on http://localhost:5173 (pinned)
pnpm selfdev       # the same two apps, but the host restarts only on an explicit reload
pnpm start         # both apps' production starts; run `vp run build` first for the page
vp run perf        # unchanged legacy ceilings plus report-only Node operations/retention
vp run perf:browser -- --fixtures entries-1k,entries-3k,entries-6k,window-100 --repeat 30
vp run census      # read-only source facts; optional --churn adds 180-day commit counts
```

The dev/selfdev/start commands run the apps in parallel through the Vite+ runner. The page loads
immediately and shows its disconnected state until the host is listening.

The optional browser lane needs a local Chromium-family binary (`CHROME_PATH` overrides discovery),
Linux or macOS process groups, and exclusive loopback Chord port 4873. It refuses an occupied port
before building; it never stops, attaches to, or reuses the ordinary host. Run it separately only when
that host is not running. It builds/serves this checkout's production page with a fresh owned profile
and scripted model; headed is default, `--headless` is explicit. Its first/latest WebSocket-receipt-to-
DOM-quiet metrics are separate from host/Node timings, not paint or end-to-end latency; latest is
always diagnostic-only. New endpoints are report-only, with no new ceilings or verification gate.
`--out <path>` exclusively creates a complete JSON result outside the repository and owned temporary
roots; generated results are not committed. Without it, results print only to stdout.

For optional forced-GC retention observations use `vpx --expose-gc scripts/perf.ts`; ordinary perf
prints heap unavailable when GC is absent. Descriptor deltas are Linux-only. Neither observation
proves a leak. The census always prints its four fact sections and writes/gates nothing; references,
duplicates and README mentions do not establish mixed ownership or nominate a split. Review change
size with ordinary `git diff --stat <base>`; there is no wrapper or threshold.

On a fresh install the host creates the Default workspace under Documents. A store written before
the registry is adopted as it is: its existing sessions become real workspace rows (this machine's
old `apps/backend` root becomes a `backend` row) and no default is created there. To see the empty
first-run state instead, run `pnpm reset --yes` once (or delete `~/.durable-agents/sessions` by
hand) — that is a manual choice, not a migration.

`pnpm reset` prints what it would delete and removes nothing without `--yes`: the session store
(including the workspace registry), the tool artifact store and the telemetry database under the
data directory. `settings.json`, `skills/` and `AGENTS.md` stay, so first-boot environment seeds do
not re-apply. Workspace directories outside the data directory (including the Documents Default
workspace) are never touched, and the next open recreates the Default workspace row over the same
directory. The reset refuses while a backend holds the directory lock — stop `pnpm dev` first.
Browser preferences (theme, view options, composer drafts) live in the page and survive.

```bash
pnpm reset          # plan only
pnpm reset --yes    # delete
```

`pnpm sessions` inspects and recovers a session journal the store refuses. `pnpm sessions inspect`
reports every journal's verdict, complete-record count and first failure without opening the store or
writing anything; `pnpm sessions salvage <id> --to <new-id>` copies the complete records into a new
session and verifies the copy by reopening it; `pnpm sessions repair <id> --check-only` prints the
truncation a torn final frame needs, and `--yes` writes a `.bak-<timestamp>` backup before truncating.
All three claim the data-directory lock, so stop `pnpm dev` first.

```bash
pnpm sessions inspect
pnpm sessions salvage session-3f2a --to session-recovered
pnpm sessions repair session-3f2a --check-only
```

### Self-modifying dev loop (`pnpm selfdev`)

`pnpm dev` restarts the backend on every source write (`vpx --watch`), which interrupts whatever tool
call made the write and runs the edit with no validation. `pnpm selfdev` runs the same two apps but
keeps the backend under a supervisor that restarts it only on demand:

```bash
pnpm selfdev
```

Under it the host offers the model `reload_host`. The tool runs the backend typecheck
(`tsc -p apps/backend/tsconfig.json --noEmit`, which also checks every workspace source the backend
imports); on success the host closes normally after that tool round's result commits, the supervisor
starts the next host, and the interrupted run resumes on the new code — Pi 1.5 re-sends the request a
clean close interrupted. The gate runs again when the round completes, so a round that changes code
after the call does not reload. A typecheck failure returns the compiler diagnostics and changes
nothing. The tool is not installed in `pnpm dev` or `pnpm start`, because a host with no supervisor
would exit and never come back; the marker is set only by the supervisor, so do not put
`DURABLE_AGENTS_SELFDEV=1` in `apps/backend/.env`. A reload loses the process-owned state: pending
approvals and plan reviews, the job roster, live terminals; sessions, transcripts, the durable job
records and the interrupted run survive. Ctrl-C stops the supervisor and its host.

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | required | The only env name the host reads for a provider key. |
| `DURABLE_AGENTS_SELFDEV` | unset | Set to `1` by `pnpm selfdev` on the backend child; the reload tool exists only under it. Not a product setting. |
| `DURABLE_AGENTS_MODEL` | `anthropic/claude-sonnet-4.6` | Seed for `settings.json` `general.defaultModel` on first boot only; the file wins afterwards. |
| `DURABLE_AGENTS_DEFAULT_PERMISSION` | `auto` | First-boot seed for `general.defaultPermission` (`read-only`, `ask`, `auto`). |
| `DURABLE_AGENTS_AGENT_TOOL_EXECUTION` | `parallel` | First-boot seed for `agentLoop.toolExecution` (`parallel`, `sequential`). |
| `DURABLE_AGENTS_SHELL_TIMEOUT_SECONDS` | `120` | First-boot seed for `shell.timeoutSeconds`; `none` or `0` means no default timeout. |
| `DURABLE_AGENTS_SHELL_MAX_TIMEOUT_SECONDS` | `600` | First-boot seed for `shell.maxTimeoutSeconds`: the cap on the default and every model-supplied timeout (1..86 400). |
| `DURABLE_AGENTS_SHELL_MAX_OUTPUT_BYTES` | `51200` | First-boot seed for `shell.maxOutputBytes`. |
| `DURABLE_AGENTS_SANDBOX_MODE` | `workspace-write` | First-boot seed for `sandbox.defaultMode` (`read-only`, `workspace-write`, `danger-full-access`). |
| `DURABLE_AGENTS_COMPACTION_ENABLED` | `true` | First-boot seed for automatic compaction. |
| `DURABLE_AGENTS_COMPACTION_RESERVE_TOKENS` | `16384` | First-boot seed for the answer headroom. |
| `DURABLE_AGENTS_COMPACTION_KEEP_RECENT_TOKENS` | `20000` | First-boot seed for the verbatim recent tail. |
| `DURABLE_AGENTS_COMPACTION_BACKGROUND_TOKENS` | `32768` | First-boot seed for background compaction; `0` disables it. |
| `DURABLE_AGENTS_ARTIFACT_RETENTION_DAYS` | `30` | First-boot seed for `retention.artifactDays`; `0` keeps artifacts. |
| `DURABLE_AGENTS_COMMIT` | the checkout's short HEAD | Release hash shown under Settings > General. |
| `DURABLE_AGENTS_WEB_URL` | the run mode's origin: `http://127.0.0.1:3000` for `start`, `http://localhost:5173` for `dev`/`selfdev` | The page origin the model-facing runtime context names for the Web GUI; an absolute http(s) URL. Configuration, never a fact learned from a connection: the backend serves no page, so a browser's `Origin` header never changes it. A malformed value fails startup. |
| `DURABLE_AGENTS_DATA_DIR` | `~/.durable-agents` | Session store root and the workspace registry. The page cannot open it. |
| `DURABLE_AGENTS_DOCUMENTS_DIR` | the OS Documents folder (`~/Documents` fallback) | Documents directory for the first-use Default workspace (`<dir>/durable-agents/default-workspace`). A failed lookup uses the home directory with one warning. |
| `DURABLE_AGENTS_SESSION_COMPRESSION` | `zstd` | Session journal encoding: `zstd` or `none` (plaintext JSONL). One encoding per store root. |
| `DURABLE_TELEMETRY_SCHEMA` | on | Backend telemetry records pi-durable spans and metrics to `<data dir>/telemetry.sqlite` (seven-day retention; backend only). Literal `false` opts this family out. |
| `AI_TELEMETRY_SCHEMA` | on | pi-ai request spans and metrics are recorded too; the AI family keeps the Durable parent family recording, so `DURABLE_TELEMETRY_SCHEMA=false` only matters when this flag is also `false`. Literal `false` leaves the Durable family only; both literal `false` is the full opt-out and opens no file. An invalid value fails startup. |
| `HOST` / `PORT` | `127.0.0.1` / `3000` | The web app's listen host and port for `start`; `dev` and `selfdev` use Vite's dev server on the pinned `localhost:5173`. The backend always serves Chord on `ws://127.0.0.1:4873`. |

## Settings

Host settings are one JSON document at `<data dir>/settings.json`. **The host creates it on first boot**, with the resolved defaults and the first-boot environment values above, and writes it with mode `0600`. It is the only settings store; there is no database and no "missing file means defaults" path. After that first document exists, environment variables no longer change these values: edit the file or use Settings. The page writes through the host (atomic temp-and-rename, live application); a hand edit is read at the next host start and needs a restart.

- General: default model (new sessions only), default permission (sessions with no explicit `da.permission`), the browser-local work-details preferences (mode, when a completed turn collapses, and which replies stay visible when it does), release version and commit.
- Agent loop: Pi's `toolExecution` mode (`parallel` / `sequential`), read at the next step.
- Shell: default command timeout in seconds (blank means no default), per-shell output cap, and a timeout cap (`shell.maxTimeoutSeconds`, 600 s default, 1..86 400) that bounds both the default and every model-supplied timeout. The generic tool-result boundary still applies. A settings document written before the cap existed opens with 600 seconds and writes it on the next save.
- Tool result thresholds: `toolResults` sets the generic tool-result boundary's inline ceilings (`inlineMaxBytes` 24 000, `inlineMaxTokens` 12 500) and the bytes kept at a bounded result's edges (`headBytes` 16 000, `tailBytes` 6 000). Read at every tool call; a text over either ceiling spills to an artifact. No Settings page yet — edit the file and restart. A settings document written before the section existed opens with these defaults and writes them on the next save.
- Jobs: `jobs.waitTimeoutMs` (30 000) and `jobs.maxWaitTimeoutMs` (600 000) bound a `job_output` wait: a bare `wait: true` blocks for the first, and every model-supplied `timeout_ms` is clamped to the second; a timed-out wait leaves the job running. Both are positive integers at most 2 147 483 647 ms (Node's maximum timer delay), so a legal value is never shortened. Read at every `job_output` call. No Settings page yet — edit the file and restart. A settings document written before the section existed opens with these defaults and writes them on the next save.
- Sandbox: `sandbox.defaultMode` is the standing file-effect mode for the shell and the file-tool fence: `read-only`, `workspace-write` (default), or `danger-full-access`. It governs file effects only (network and process visibility are outside it), has no per-session switch, and has no Settings page yet — edit the file and restart. A settings document written before the section existed opens with `workspace-write`; the default is written on the next save.
- Context: automatic compaction policy, read at the next compaction; artifact retention days, swept at host start (`0` keeps artifacts). Session journals are never auto-deleted.
- Appearance: theme and glass, browser-local and written on Save.
- LSP: `lsp.vtsls`, the one language server (required: `command`, `extensionToLanguage`; optional: `args`, `env`, `initializationOptions`, `configuration`, the message/stderr/document byte caps, `shutdownTimeoutMs`, `killGraceMs`). vtsls requires its `--stdio` argument, so its entry is `{ "command": "vtsls", "args": ["--stdio"], "extensionToLanguage": { ".ts": "typescript" } }`. Absent by default. The **Language server** page edits the same object, shows its status and bounded log, warms a workspace and restarts it; an accepted save replaces the live backend after validation. A malformed object is refused before the save (and fails host open from the file), while a configured-but-not-installed executable only fails the first matching query. The page cannot clear the server: a blank command refuses the save. A settings document written by an earlier build with `lsp.servers` holding one entry opens that entry as `vtsls` with one startup warning naming its id; the id is dropped and the next save writes `lsp.vtsls` without the legacy map. Two or more entries, or both keys in one document, refuse host open naming the field and every id, and `doctor` reports the same refusal; an absent `lsp` key opens as `{}` and is written on the next save. The tool's positionless `diagnostics` query returns the file's type errors and syntax errors together from two server commands inside one transient open; a call made while the project still reports indexing refuses `LSP_NOT_SETTLED` and asks the model to retry after another step. The positionless `documentSymbol` query returns the file's flat outline (both server shapes, nesting clamped at 8 with the dropped count in `details`), and `goToTypeDefinition` returns locations. Tool presence is fixed at host open: a host that started with no server offers the tool only after the next start.

Malformed JSON, an unsupported version, an invalid known field, or a default model missing from the running catalog fails host open with the file/field in the message; the file is not overwritten. A document created against an older catalog migrates its default model to the current runtime's model with one warning.

## Telemetry

The backend records pi-durable spans and pi-ai request spans to `<data dir>/telemetry.sqlite` by
default (seven-day retention; the two schema flags above opt out). Inspect the file read-only:

```bash
pnpm telemetry traces --limit 10           # newest traces: root span, duration, error count
pnpm telemetry trace <trace-id>            # one trace as a span tree (renderTrace)
pnpm telemetry metrics                     # metric names, series and interval counts
pnpm telemetry metrics --name pi.ai.tokens --since 24h
pnpm telemetry analytics --since 7d        # TTFT/duration p50/p95, token mix, cost
pnpm telemetry failures --limit 20         # durable reports, error spans, report metric counts
pnpm telemetry analytics --json            # every command accepts --json
```

`--db <path>` reads another `telemetry.sqlite`; `--data-dir <path>` points at another data
directory; `--since` takes an ISO date/time, epoch milliseconds, or a duration (`30m`, `24h`,
`7d`). The tool opens the file with `node:sqlite` in read-only mode, never migrates, flushes or
writes, and only sees committed rows (the backend commits settled spans once per second). It
cannot report the recorder's dropped-span or dropped-measurement counters — those are in-process
only and not persisted — and it has no reconciliation mode: spans, the ten-second metric intervals
and the seven-day retention window are read independently. Failure inspection prints the
recorder's bounded provider error text, which can include provider diagnostics; treat the terminal
output as sensitive. Run `pnpm telemetry --help` for every command and flag.

## Production on one machine

```bash
vp run build
pnpm start          # backend and built page, in parallel; does not build
```

`pnpm start` runs each app's own `start` script: the backend as `vpx src/main.ts`, the page as
`react-router-serve ./build/server/index.js`. It does not build, so `vp run build` comes first. A
second backend fails the data-directory lock and exits.

## Layout

<!-- layout:start -->
```text
apps/backend                      Node host, Chord WebSocket
apps/web                          React Router app, Chord client
packages/client-chat              The conversation surface UI, the composer draft store, and the Chat target
packages/client-connection        The browser Chord owner and the typed session/directory and host-capability ca…
packages/client-conversation      The conversation-target Definition, registry, provider, and header tabs
packages/client-store             The client UI-store factory, the browser-storage seam, and the dependency-ligh…
packages/client-tools             The tool-row models and the cards that render contract tool facts
packages/client-trajectory        The trajectory surface UI and the Trajectory target
packages/client-transcript        The transcript derivation and the row/trajectory render model
packages/client-ui-slots          The React-free typed slot registry for cross-package UI contributions
packages/contracts                Shared wire names, Chord contracts, view schemas and the settings vocabulary b…
packages/host-agent-definitions   Declarative subagent definitions: discovery and lookup of `.agents/agents/<id>…
packages/host-agent-instructions  Workspace instruction discovery, byte budget, dedupe, change lists and baselin…
packages/host-file-references     Path-only `@` file-reference discovery for one session's fixed workspace root
packages/host-gateway             The Chord server gateway — the only server Chord importer
packages/host-goal                The goal document, the `/goal` command, and the round driver (`Goal`)
packages/host-interaction         The approval, question and plan-review wait broker
packages/host-jobs                The job registry, origin, retention and the model job tools
packages/host-lsp                 The LSP capability: the single-backend seam and the stdio vtsls language-server b…
packages/host-memory              The bounded two-store memory: `MEMORY.md` and `USER.md` under the host data di…
packages/host-plan                Plan mode and its model-facing guidance (`PlanMode`)
packages/host-sandbox             Shell confinement: the mode/policy vocabulary, local provider, escalation and …
packages/host-schedule            The host-owned scheduler: seven timing kinds, one durable task document, one r…
packages/host-session             Session lifecycle, run status and the session documents
packages/host-session-view        The session view projection
packages/host-skills              Skill discovery, frontmatter parsing, the filesystem provider, the write seam …
packages/host-storage             The session store (custom pi-durable `Storage`), the data directory and the si…
packages/host-subagent            The subagent manager, the `da.subagent` state, and the delegation providers
packages/host-system-prompt       Host-owned prompt contributions, one assembly per request, strict rendering an…
packages/host-terminal            The persistent PTY: the owner-scoped session service seam and the local node-p…
packages/host-tools               Tool composition: per-tool modules, the result boundary and the permission gat…
packages/host-workspace           The workspace registry, the first-use default workspace, jail, git, tree and b…
packages/shared                   Dependency-free, React-free utilities shared by host and client code
packages/ui-primitives            The source React control components and CSS Modules the web surfaces compose
packages/ui-theme                 The Catppuccin token sheet, its source CSS, and the theme-attribute and prefer…
```
<!-- layout:end -->

Where new behavior goes: [docs/architecture.md](docs/architecture.md). The member list above is
generated from the workspace manifests by `pnpm generate-layout`.

## Development

```bash
pnpm verify    # format, lint, typecheck, knip, relative links, EGM integrity, workspace constraints, docs index, design records, tests, real-runner tests, build
```

`pnpm verify` is the local gate. Tests do not read `apps/backend/.env` and do not call a provider.

Match the evidence to the surface you changed: run the focused behavior tests for it, then the
narrowest gate that covers it (the package suite, `vp check`, `knip`, the design or link gate), and run
`pnpm verify` once before claiming completion. Do not repeat a passing check for a commit or a push,
and report the commands actually run. A check that cannot fail yet is not evidence: prove the red case
(a fixture, a negative test, or the named manual step) before trusting the green one.

`vp test` runs the Vitest projects only; `vp run test` is the complete test gate and also runs the
`node:test` suites in `apps/backend` and the host packages. The cached `test` task runs under Vite
Task's filesystem tracer. On Linux, four real-runner sandbox tests cannot start bubblewrap under
that tracer and skip with their named reasons; `pnpm verify` reruns exactly those four untraced
through the uncached `pnpm test:sandbox` script. `pnpm pty-smoke` allocates one real PTY
through the local terminal backend (the native-module install/build smoke; CI runs it in the test
job on the declared Node 26.13.0 runtime).

Contributor index: [AGENTS.md](AGENTS.md). The Pi 1.7.0 reference and its versioned 1.3.0 material
live in [docs/reference/pi](docs/reference/pi/README.md).

Workspace versions are `1.0.0` and move together. Commits are conventional (`type: summary`). Do not commit `.env` or a provider key.
