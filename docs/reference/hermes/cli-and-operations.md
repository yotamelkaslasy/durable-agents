# HA CLI, doctor and the operator surface

What Hermes Agent (HA) gives an operator outside the desktop app: the command table and what each
verb is for, the doctor/health contract, the configuration layers and their precedence,
backup/restore, update and source switching, and the log surface. Cited at HA `109fd8161a`; `da:`
paths are this repository. In-session slash commands belong to
`ui-interactions-and-surfaces.md`; provider auth and credentials
belong to [models-and-providers.md](./models-and-providers.md) and are named here only where a verb
carries them.

Entry points: the top-level `cli.py` (interactive shell only) and `hermes_cli/main.py` (parser
assembly, handlers, `main()`). `hermes_cli/cli.py` does not exist at this pin: the CLI entry is the
top-level `cli.py` plus `hermes_cli/main.py`.

## Headline

1. **`doctor` is a gate, not a report.** Thirty ordered checks, three glyph levels, exit `1` while
   anything is unresolved, `--fix` only where a check implements a repair, `--live` opt-in bounded
   probes, `--ack` to retire an advisory — and the whole run under `installs_held()` so a diagnostic
   never installs anything (`hermes_cli/doctor.py:114-133,190-200`). DA has no doctor and no
   machine-readable health verdict (CLI-1).
2. **The log is a file surface with a verb, rotation and redaction** (`hermes_logging.py:357-421`,
   `hermes_cli/logs.py:35-54`). DA writes no log file at all: its only inspectable record is
   `telemetry.sqlite`, which holds spans rather than operator messages (CLI-2).
3. **DA's headless entry has no usage contract and no machine-readable run record.** An unknown flag
   throws out of module scope (`da:apps/backend/src/main.ts:12`), so the operator gets a Node stack
   trace and exit 1 where the sibling CLIs promise a help hint and exit 2; and a run reports through
   four `console.log` lines rather than HA's terminal `result` record (CLI-3, CLI-4).

## 1. The verb table

The parser is assembled in one function whose docstring is the contract: registration order *is*
`hermes --help` order, each group owns its own `subcommands/<group>.py`, and the handler is injected
so a group module never imports `main` (`hermes_cli/main.py:3178-3188`). Handlers are lazily
forwarded — `cmd_import = _forward_command("cmd_import", "hermes_cli.backup", "run_import", ...)`
(`:1756`) — so building the table does not import the modules behind it.

Three rules hold the table together:

| Rule | Contract | Evidence |
| --- | --- | --- |
| Built-in set is explicit | `_BUILTIN_SUBCOMMANDS` is a frozen set; an unknown first token means "maybe a plugin command", which costs one plugin discovery (~500-650 ms), and a missing entry costs only a one-time discovery | `hermes_cli/main.py:2648-2689` |
| Bare invocation is chat | `hermes` and `hermes chat` are the same command; `chat` is the implicit default and the only parser in `_parser.py` | `hermes_cli/_parser.py:384-397`, `hermes_cli/main.py:3187-3188` |
| Flags precede the verb | `--profile/-p` is consumed before argparse (it re-homes the process), so it is not on the parser but is still listed in the relaunch metadata | `hermes_cli/_parser.py:11-16` |

The taxonomy the table encodes, with one example each:

| Family | Verbs | What it is for |
| --- | --- | --- |
| Agent entry | `chat`, `-z/--oneshot`, `acp`, `verify` | run a turn; `acp` serves an editor, `verify` detects and smoke-tests a project recipe |
| Model and routing | `model`, `fallback`, `moa`, `usage`, `prompt-size` | select a route; `usage` and `prompt-size` are read-only reports |
| Service | `gateway`, `serve`, `dashboard`, `webapp`, `desktop` | long-lived processes; `serve` is the headless backend |
| State | `sessions`, `backup`, `import`, `checkpoints`, `logs`, `dump`, `debug` | inspect, snapshot, recover, export for support |
| Configuration | `setup`, `config`, `profile`, `skin`, `tools`, `plugins`, `skills`, `mcp` | change what the next process reads |
| Work | `cron`, `kanban`, `project`, `webhook`, `hooks`, `pause`/`resume` | schedule, dispatch, and stop all new work globally |
| Install | `update`, `uninstall`, `completion`, `migrate`, `doctor` | move or repair the installation itself |
| Out of scope for DA | `auth`, `secrets`, `pairing`, `peer`, `connectors`, `whatsapp`, `slack`, `send`, `portal`, `egress`, `proxy` | credentials, messaging adapters and hosted surfaces — rejected in the README |

`verify` is registered (`hermes_cli/main.py:3241`, `hermes_cli/subcommands/verify.py:21-46`) and is
missing from the reference's top-level table; see "Where HA's docs and code disagree".

**Our state:** DA has five entry points and no table. `da:apps/backend/package.json:7-15` exposes
`start` (`src/main.ts`, the host), plus `reset`, `sessions`, `skills`, `telemetry`; the root
`da:package.json:10-13` re-exports the last four as `pnpm reset|sessions|skills|telemetry`. Each is a
separate module with its own hand-written `HELP_TEXT` template and a shared exit-code vocabulary
(`0 ok, 1 data/lock error, 2 usage`, e.g. `da:apps/backend/src/reset-cli.ts:14-50`,
`da:apps/backend/src/sessions-cli.ts:24-76`). The host itself accepts exactly two flags and rejects
everything else by design (`da:apps/backend/src/args.ts:6-40`). That strictness is the DA rule
("a flag the operator typo'd is a mistake, not a no-op") and is better than HA's permissive
subcommand trees; what is missing is the shared table, a `--help` for the server entry, and a verb
for the two things an operator actually needs (health, backup).

## 2. One-shot runs and machine-readable output

| Surface | Contract | Evidence |
| --- | --- | --- |
| `-z/--oneshot` | one prompt in, final reply text out; no banner, spinner, tool previews or `session_id` line; approvals auto-bypassed; `--usage-file PATH` writes a JSON usage report even when the run fails | `hermes_cli/_parser.py:148-163` |
| `chat -q --format stream-json` | one JSON object per stdout line; diagnostics stay on stderr; event types `system`, `text`, `tool_use`, `tool_result`, `result`; `result` is guaranteed once a conversation starts, and `replay_gap` marks a re-attached stream | `website/docs/reference/cli-commands.md:167-207` |
| Exit codes | `0` completed, `1` failed/partial/budget/never ran, `130` interrupted, `75` (`EX_TEMPFAIL`) when a Kanban worker's turn failed only on a provider wall | `hermes_cli/turn_exit.py:21-38` |
| `serve` port conflict | prints `BACKEND_PORT_IN_USE port=<n>` and exits `75` rather than a generic failure; `--port 0` binds ephemeral and announces `HERMES_BACKEND_READY port=<n>` | `website/docs/reference/cli-commands.md:1941` |

The point of the `75`/`130` split is that a supervisor can distinguish "retry this" from "this run
was stopped" from "this run failed" without parsing prose.

**Our state:** `da:apps/backend/src/main.ts:61-76` is the headless surface: `--prompt` plus an
optional `--request-id`, then four identity lines (`data dir:`, `session:`, `chord:`, `provider:`) and
three outcome lines (`request:`, `submission: <id> <status>`, the answer text or `unanswered: <reason>`).
Exit codes are only `1` for a storage failure (`:88-90`) and `75` for a self-reload (`:81,94`); there
is no usage class, no JSON record, and no distinction between "the model failed" and "the turn was
stopped", though `submit()` already returns a typed `status`/`reason` (`:72-75`). A caller that needs
the stream must use the Chord socket.

## 3. The doctor contract

`run_doctor` walks `DOCTOR_CHECKS` in order — 30 checks, 16 with a section banner — and merges each
check's `Finding(issues, manual_issues, fixed)` into a total (`hermes_cli/doctor.py:114-133,190-197`).
The output vocabulary is three glyphs plus an info arrow, and nothing else (`✓` ok, `⚠` warn, `✗`
fail, `→` hint: `hermes_cli/doctor_report.py:14-19`).

| Property | Contract | Evidence |
| --- | --- | --- |
| Exit status | `int(bool(issues or manual_issues))`: `1` while anything unresolved, including what `--fix` could not repair, so CI and a health gate can trust it | `hermes_cli/doctor.py:200` |
| Check isolation | A check declares whether an exception escapes or becomes a `⚠` row; a best-effort check still returns the issues it recorded before it crashed | `hermes_cli/doctor_report.py:68-86` |
| `--fix` scope | Only what a check implements: directory creation counts as fixed; a malformed config value is reported with the exact `hermes config set` line and never rewritten | `hermes_cli/doctor_report.py:88-100` |
| `--live` | Opt-in only; one bounded, read-only, metadata-only probe per configured backend, 10 s default timeout, results appended as manual issues | `hermes_cli/subcommands/doctor.py:17-22`, `hermes_cli/doctor_live.py:1-22` |
| `--ack` | Persists a security-advisory acknowledgement and returns *before* diagnostics run; an unknown id exits `2` | `hermes_cli/doctor.py:136-152` |
| No side effects | The whole run is wrapped in `installs_held()` because some provider checks resolve through a runtime that would otherwise install a dependency | `hermes_cli/doctor.py:189-197` |

Two check bodies carry contracts worth copying on their own: the state-db check reports session
count, FTS write health, schema repair, stats and WAL size, and skips entirely when a retired-WAL
holder is present (`hermes_cli/doctor_state.py:486-498`); the config check reports the resolved
managed directory and its pinned key counts, so a redirected `HERMES_MANAGED_DIR` is visible
(`hermes_cli/doctor_config.py:137-149`).

**Our state:** absent. `openHost` validates its own invariants and fails loudly at open — lock, then
telemetry, then the store, with the settings document naming the file or field
(`da:apps/backend/src/host.ts:62-71`,
`da:apps/backend/src/host-settings.ts:57-64`). What does not exist is an aggregated verdict over the
things that are *not* open-time invariants: settings/schema drift, artifact retention, sandbox runner
availability, telemetry database readability, stale locks, free disk. `sessions inspect` covers one
store and one exit code (`da:apps/backend/src/sessions-cli.ts:42-47,76`).

## 4. Health: one latch, one projection

HA separates "the store is damaged" from "a session is damaged" by latching corruption per database
path in one process-wide map, with four deliberate properties: only structural damage latches (bare
`SQLITE_CORRUPT`/`SQLITE_NOTADB`, never FTS-scoped damage or the malformed-schema row the web open
path heals); it never clears on its own, because a corrupt image does not heal and a flickering
verdict is the silent failure it replaces; it resets on process restart, which is the documented
recovery boundary; and it writes no marker to disk, because the file it would describe is the one
that is damaged (`hermes_state_health.py:1-23,44-90`). Writers, readers and the readiness probe all
publish into it, and readiness exposes it as `components.storage` with `detail="corrupt"` as the one
string consumers key off, so the desktop sidebar, `/api/status` and the session list cannot disagree
(`gateway/readiness.py:22-50,108-111`). The latch's error message names the recovery command
(`hermes sessions recover --source <path> --inspect-only`).

**Our state:** DA already refuses per session rather than per store — a journal it cannot decode
refuses that session only and the rest keep serving, which is the better shape for a directory of
independent journals (`da:apps/backend/src/sessions-cli.ts:32-36`). DA is missing only the projection:
there is no readiness document (the only transport is the liveness-free Chord socket, `da:AGENTS.md`),
so a damaged store reaches the page as failed calls, and `sessions inspect` is the operator's only
summary. Recorded as Diverge (CLI-13):
do not add a store-wide latch.

## 5. Startup liveness

A gateway that deadlocks before its event loop runs cannot be caught by any other watchdog — loop
liveness, shutdown and heartbeat all assume startup succeeded. HA arms a daemon thread at process
entry, before importing `gateway`, and disarms it when the loop is confirmed live
(`hermes_startup_watchdog.py:1-30`). The contract:

- Config is env-only (`HERMES_STARTUP_WATCHDOG=0`, `HERMES_STARTUP_WATCHDOG_TIMEOUT_S`) because
  parsing `config.yaml` is itself inside the window being guarded; default 300 s, floor 30 s,
  garbage falls back to the default (`:43,113-130`).
- Liveness evidence is ordered: a phase-owned progress lease is authoritative (works for I/O-bound
  phases with no CPU), and process-wide CPU progress may extend the window at most three times
  (`_MAX_CPU_EXTENSIONS`), because an unrelated thread burning CPU must not hide a parked one
  (`:60-84`).
- On fire: dump all-thread stacks with `faulthandler`, record the exit in the lifecycle ledger on a
  helper thread joined with a timeout, then `os._exit(75)` so s6/systemd respawn
  (`:295-345,46-48`). The fire path imports nothing, because the wedged main thread may hold the
  import lock.
- Idle-by-design waits call `kick_startup_watchdog()` with respawn-storm backoff up to 300 s
  (`:485-500`).

**Our state:** absent. The host has no startup deadline and no liveness thread; a deadlock before the
Chord socket is live is indistinguishable from a slow boot to the operator. The closest mechanism is
the selfdev supervisor, which respawns exactly one way — a child that exits `75`
(`da:apps/backend/src/selfdev/supervisor.ts:45-53`, `da:apps/backend/src/reload.ts:23-26`) — and
`pnpm dev`'s `--watch`, which restarts on a file change rather than on any liveness decision.

## 6. Configuration: layers, precedence, and the seam they read through

Three tiers, highest first, with leaf-level merging so pinning one key does not freeze its siblings:
managed `/etc/hermes/config.yaml` and `.env`; user `~/.hermes/config.yaml` and `.env`; built-in
defaults and the pre-existing shell environment (`website/docs/user-guide/managed-scope.md:70-84`).
The one inversion is deliberate: for the keys the managed layer pins, managed wins over the shell
environment too, otherwise it would not be managed (`:86-96`).

| Mechanism | Contract | Evidence |
| --- | --- | --- |
| Merge | `DEFAULT_CONFIG` + user document + managed overlay, env-expanded, cached on the file signature; managed literals expand against the *process* env only, so a user cannot shadow them with a `${VAR}` they control | `hermes_cli/config.py:1979-1987,2170-2185` |
| Managed overlay is fail-open | A malformed managed file is logged loudly and ignored; it never bricks startup. Absent scope is the common case and is cheap | `hermes_cli/managed_scope.py:60-90` |
| Backend seam | `HERMES_CONFIG_BACKEND` selects `file` (default) or `remote` once per process, never from a config value; every read/stat/write goes through it and two CI lints keep callers on it | `hermes_cli/config_backend.py:1-33`, `website/docs/developer-guide/config-backend.md:10-25` |
| Remote mode | Config and locks come only from the remote plane; the managed `config.yaml` is ignored (doctor flags it) but the managed `.env` still applies | `website/docs/developer-guide/config-backend.md:41-45` |
| File tooling gate | Anything that copies or edits the config *file* (`config edit`, backup/restore, profile clone) must ask `supports_file_tooling()` first | `hermes_cli/config_backend.py:94-97,566-574` |
| Operator verbs | `show`, `edit`, `get [--json] [--raw]`, `set [--force]`, `unset`, `path`, `env-path`, `check`, `migrate` | `hermes_cli/subcommands/config.py:17-42` |
| Refusals | `set` refuses an unknown path under a known section unless `--force`; a managed key is refused naming the file that pins it | `website/docs/user-guide/managed-scope.md:100-110` |

**Our state:** one document. `<dataDir>/settings.json` is created on first boot with mode `0600`
before the harness opens, so a missing file is never a normal state
(`da:apps/backend/src/host-settings.ts:1-10,57`); environment variables seed only that first document
and the file wins afterwards (`da:apps/backend/src/host-contract.ts:60-70`). Writes are serialized,
atomic, preserve unknown top-level keys, re-read the file first and refuse when a hand edit landed
since open; malformed JSON, a wrong version, an invalid known field or an unknown default model fails
open with the field named (`da:docs/architecture.md:64`; `da:apps/backend/src/host-settings.ts:60-64`).
There is no operator verb for it (the page writes through the host and a hand edit is caught at the
next write), no second layer, and no precedence question.

That last sentence is a deliberate divergence: HA's env-over-config inversion is exactly the foot-gun
its own managed-scope page has to warn about (`managed-scope.md:86-96`), and DA's "the file is the
one store, env seeds once" removes the class. Recorded as Diverge (CLI-8) for the layer stack, and
Improve (CLI-5) for the verbs only.

## 7. Backup and restore

| Aspect | Contract | Evidence |
| --- | --- | --- |
| Full backup | zip of the home directory; each SQLite file is copied through `conn.backup()` with a stepped progress callback, so it is consistent while the process runs; WAL sidecars, the code and prior artifacts are excluded | `hermes_cli/backup_sqlite.py:66-111`, `hermes_cli/backup.py:593-615`, `website/docs/reference/cli-commands.md:1129-1152` |
| Exit vocabulary | `0` every selected file landed; `1` archive written but incomplete (zip kept, `--keep` pruning skipped) so a timer cannot publish a broken snapshot as success; `2` another backup holds the cross-process slot | `hermes_cli/main.py:2103-2107`, `hermes_cli/backup.py:177-200,593-615` |
| Retention | `--keep N` prunes older `hermes-backup-*.zip` in the output directory only; custom names are never touched; negative values rejected at parse time | `hermes_cli/subcommands/backup.py:9-38` |
| Quick snapshot | a fixed critical-state set into `state-snapshots/<id>/`, atomic publish, keep 20 by default; the set is explicit because pairing data, project and kanban stores live outside `state.db` | `hermes_cli/backup.py:1106-1124,1234-1290` |
| Restore | `hermes import` returns `1` on a damaged archive or an incomplete restore; `hermes backup`/`import` refuse when the backend cannot support file tooling | `hermes_cli/backup_restore.py:738-800`, `hermes_cli/backup.py:599-605` |

**Our state:** absent. There is no archive, no import, no retention and no dry-run listing of what a
backup would contain. The only destructive operator verb is `reset`, which is a good model for the
rest: it prints the plan and deletes nothing without `--yes`, names exactly which entries it removes
and which it keeps, and refuses while the backend holds the lock
(`da:apps/backend/src/reset-cli.ts:20-50`). Because the data directory is a directory of independent
journals plus `artifacts/` and `telemetry.sqlite`, a stopped-backend copy is a correct backup today —
it is just undocumented and unsupported.

## 8. Update, source switching and install kinds

The update is a staged pipeline, not a `git pull`: `plan → snapshot → apply → restart-per-kind →
verify → report` (`website/docs/developer-guide/cli-internals.md:16-17`). The load-bearing rules:

- **Plan is read-only and deployment-aware.** `--plan` prints install kind (git/docker/nix/…), every
  live runtime across all profiles with its supervisor and code version, and how each would restart
  (`hermes_cli/subcommands/update.py:22-27`, `hermes_cli/update_inventory.py:30-40`). Installs that
  cannot update in place refuse in-place work and name the external command; `--check` shares the
  same admission gate so it can never report git state for an image-managed install
  (`hermes_cli/update_cmd.py:625-640`).
- **Snapshot before the code moves**, one quick snapshot per profile, never a partial set — mixed
  coverage creates torn-restore states across schema generations (`cli-internals.md:21-26`).
  `--backup` forces the full pair, `--no-backup` skips both, overriding `updates.pre_update_backup`
  (`hermes_cli/subcommands/update.py:34-41`).
- **Channel is per install, never per home.** `update.installs.<sha16 of canonical install root>`
  records it; a home-global `update.channel` deliberately does not exist because one `~/.hermes` can
  serve a host, a container and the desktop app (`hermes_cli/update_channel.py:1-23`).
  `--set-channel` persists, `--channel` is a one-run override, `--install-id` prints the key
  (`hermes_cli/subcommands/update.py:77-107`). Unconfigured official checkouts track `stable`; forks
  keep `main`; packages derive the channel from their identity.
- **Nothing runs pulled code in the pre-pull interpreter**; the tail runs through
  `update_completion.run_completion` and a frozen compat surface
  (`cli-internals.md:83-92`).
- **A receipt is mandatory.** `logs/update_receipts/latest.json`, written `running` from the start
  and refreshed at each stage boundary; a `running` record whose processes are gone is marked
  `interrupted` by the next run (root home, never a sticky profile)
  (`hermes_cli/update_receipt.py:236-256`).

Source switching is a separate, deliberately manual path: back up and stop the old runtime, clone an
independent checkout (never into the packaged app), `source ./activate`, then choose `HERMES_HOME`
deliberately — the same home for normal use, a separate one for development, because new code can
migrate stored data (`website/docs/user-guide/switching-to-source.md:23-118`). `activate` installs a
`hermes` shell function valid only inside that worktree and refuses outside it, so a sibling checkout
keeps its own command; `deactivate` restores exactly what it changed (`activate:1-20`). Downgrading is
not assumed safe (`switching-to-source.md:141-160`).

**Our state:** absent, and correctly so for a source-only product. Install is `vp install`; run is
`pnpm dev|start|selfdev`; the data directory is never migrated by an upgrade because
`settings.json` carries a version and a wrong version fails open
(`da:apps/backend/src/host-settings.ts:60-64`). There is no channel, no receipt, no `activate`, and no
install-kind question — the checkout *is* the installation. Recorded as Reject (CLI-9), with one
piece kept: DA already has HA's "refuse, don't migrate silently" behaviour at the settings version.

## 9. The log surface

`setup_logging` builds four rotating handlers under `<HERMES_HOME>/logs/`, each through a
`RedactingFormatter` so a secret cannot reach a log line: `agent.log` at the configured level
(default INFO, 5 MB × 3), `errors.log` at WARNING (2 MB × 2), and two component-gated files —
`gateway.log` (5 MB × 3) only in `mode="gateway"`, `gui.log` (10 MB × 5) only in `mode="gui"`
(`hermes_logging.py:357-421`). Level, size and backup count come from `logging.*` in the effective
config, so a managed layer can pin them (`:1033-1053`). Two details make it usable under a supervisor:
piped stdout is line-buffered so a supervising process's log stream tracks the loop
(`:376-382`), and a multiplexed process routes each record to its own profile's handlers instead of
stacking a second handler that would receive every profile's records (`:383-395,653-775`).

`hermes logs` is the read side: eight names (`agent`, `errors`, `gateway`, `gui`, `desktop`, `mcp`,
`update`, `handoff`), `-n/-f/--level/--session/--since/--component`, filters combined as AND, and a
line without its own timestamp shown or hidden with the stamped line above it
(`hermes_cli/logs.py:35-54,151-232`).

**Our state:** no log file. The backend writes 29 `console.log`/`console.error` calls across
`src/*.ts` and nothing else; there is no writer, no rotation, no redaction formatter at the process
boundary, and the selfdev supervisor reports to stderr only
(`da:apps/backend/src/selfdev.ts:24-33`). The durable record is the session journal, which is
redacted before commit — a different, better artifact for "what did the model see", and useless for
"why did the process exit at 03:00". The inspectable substitute is telemetry: `telemetry.sqlite`
holds spans and ten-second metric intervals with a seven-day retention, read through a strictly
read-only CLI with `traces`, `trace`, `metrics`, `analytics` and `failures`
(`da:apps/backend/src/telemetry/cli/help.ts:5-40`).

## 10. What a headless operator can do

| Task | HA | DA today |
| --- | --- | --- |
| Start the service | `hermes serve` (headless backend, prints a ready sentinel) | `pnpm start` (prints data dir, session, socket, provider) |
| Run one prompt from a script | `-z`, or `chat -q --format stream-json` | `--prompt`/`--request-id` with four log lines |
| Check the install | `hermes doctor` with an exit code | nothing; failures surface at open |
| Read the logs | `hermes logs` with filters | capture stdout yourself |
| Inspect a damaged store | `sessions inspect/salvage/repair`, `doctor` | `pnpm sessions inspect/salvage/repair` |
| Reset local state | `backup --quick` then manual | `pnpm reset` (dry-run by default) |
| Back up | `hermes backup`, `--keep`, `import` | copy the directory while stopped |
| Change a setting | `hermes config set/get/unset/path` | edit `settings.json`; the host refuses a concurrent hand edit |
| Change the model | `hermes model`, `fallback` | Settings → General, or `general.defaultModel` in the file |
| Stop all new work | `hermes pause` / `resume` | none (Stop is per session, in the page) |
| Upgrade | `hermes update --plan` → `update` → receipt | `git pull && vp install` |

**Our state:** the headless entry is `da:apps/backend/src/main.ts`: `--prompt`/`--request-id`, four
identity and three outcome lines, with no `--help`, usage class, record format or health verb.

## Candidates

Ranked by (severity × frequency) ÷ effort.

### CLI-1 — A `doctor` verb with an exit-code gate · Adopt · M · risk: low
Difference: an operator (or CI) can ask "is this install healthy" and get a verdict plus one line per
problem, instead of discovering each invariant when a run fails.
Evidence: `hermes_cli/doctor.py:114-133,190-200`; `hermes_cli/doctor_report.py:14-86`. DA: no
aggregate check; `da:apps/backend/src/host.ts:62-71` covers open-time invariants only.
DA files: new `apps/backend/src/doctor-cli.ts`; `apps/backend/package.json` (`doctor` script);
read-only validators exported from `host-settings.ts`, `host-storage` (`inspect.ts`), telemetry
`reader/`. Start with the checks that already exist as pure functions and reuse the 0/1/2 vocabulary.

### CLI-2 — A host log file with rotation, redaction and a `logs` verb · Adopt · M · risk: low
Difference: a crash or a refused request leaves a readable artifact; today it leaves a terminal
scrollback.
Evidence: `hermes_logging.py:357-421,1033-1053`; `hermes_cli/logs.py:35-54,151-232`. DA: 29 console
calls, no writer (`da:apps/backend/src/main.ts:57-75`).
DA files: `apps/backend/src/` (a log module + one call at entry), `main.ts`, `package.json`;
`packages/host-tools/src/redact.ts` is the existing redactor to reuse. Size: one file, one verb.

### CLI-3 — Apply the CLI usage contract to the server entry · Improve · S · risk: low
Difference: `pnpm start -- --help` or a typo'd flag prints the help hint and exits `2` instead of a
Node stack trace and exit `1`.
Evidence: `da:apps/backend/src/reset-cli.ts:14-50` and `da:apps/backend/src/sessions-cli.ts:24-76`
(the contract); `da:apps/backend/src/main.ts:12` calls `parseArgs` at module scope with no catcher, and
`args.ts:21-28` throws a plain `Error`.
DA files: `apps/backend/src/main.ts` (wrap the parse, handle `--help`), `apps/backend/src/args.ts`
(export the help text). The cheapest candidate on this page.

### CLI-4 — A machine-readable one-shot record and an exit taxonomy · Improve · M · risk: low
Difference: a parent process reads `submission <id> <status> <reason>` as JSON and can tell a failed
turn from a stopped one without parsing prose.
Evidence: `hermes_cli/turn_exit.py:21-38`; `website/docs/reference/cli-commands.md:167-207`. DA:
`da:apps/backend/src/main.ts:70-90` already has `result.status`/`result.reason` and collapses both to
a log line.
DA files: `apps/backend/src/main.ts`, `args.ts` (`--json`), a small record writer; no wire change.

### CLI-5 — `config get/set/unset/path` for `settings.json` · Improve · M · risk: medium
Difference: a headless operator stops hand-editing JSON, and an unknown key or a concurrent edit is
refused with the field named instead of accepted and ignored.
Evidence: `hermes_cli/subcommands/config.py:17-42`; `website/docs/user-guide/managed-scope.md:100-110`.
DA: `da:apps/backend/src/host-settings.ts:515-620` already re-reads, refuses and names the file.
DA files: new `apps/backend/src/settings-cli.ts`, `host-settings.ts` (expose the validated patch
path), `package.json`. Risk is the second writer: the CLI must take the same serialization the host
uses, or run only while the host is stopped (the reset precedent).

### CLI-6 — A backup/restore verb with a dry run · Adopt · M · risk: medium
Difference: a supported snapshot of `sessions/`, `artifacts/`, `settings.json` and `telemetry.sqlite`
with a retention rule, instead of an undocumented `cp -r` that must not race the lock.
Evidence: `hermes_cli/backup.py:593-615,1106-1124`; `hermes_cli/main.py:2103-2107` (exit 1 on an
incomplete archive); `hermes_cli/backup_restore.py:738-800`. DA: only `reset`
(`da:apps/backend/src/reset-cli.ts:20-50`).
DA files: `packages/host-storage/src/` (a copy primitive beside `data-dir-reset.ts`), new
`apps/backend/src/backup-cli.ts`, `package.json`. Take the lock for the copy or require the host to be
stopped; keep `--keep` and "incomplete is exit 1".

### CLI-7 — A startup liveness bound with a usable forensics dump · Adopt · M · risk: medium
Difference: a host wedged before the socket is live restarts on a deadline and leaves a stack dump,
instead of looking like a slow boot forever.
Evidence: `hermes_startup_watchdog.py:1-30,60-84,295-345`. DA:
`da:apps/backend/src/selfdev/supervisor.ts:45-53`
respawns only on 75, with no deadline and no dump. Same candidate as OBS-2 in
`observability-and-evaluation.md`, which owns it; the operator-side contract is recorded here.
DA files: `apps/backend/src/selfdev/supervisor.ts`, `apps/backend/src/main.ts`. Question: is a
respawn contract wanted at all for one local user, or is a printed stack on a stuck open enough?
A `faulthandler` equivalent alone is S.

### CLI-8 — Managed config/env precedence, and remote config · Diverge · — · risk: —
Difference: HA lets an administrator pin keys over the user and the shell. DA has one user, no
administrator, and a file-wins rule that removes HA's documented foot-gun.
Evidence: `website/docs/user-guide/managed-scope.md:14-24,70-96`; `hermes_cli/managed_scope.py:60-118`;
`da:apps/backend/src/host-settings.ts:1-10`. Do not add a second layer above `settings.json`.

### CLI-9 — The update pipeline, channels and receipts · Reject · — · risk: —
One line: the checkout is the installation (`git pull && vp install`), there is no packaged artifact
to channel, and `pnpm verify` is the only gate that matters; DA already refuses a settings document
from a newer version instead of migrating it silently.

### CLI-10 — `completion`, `dump`, `debug share`, `console` · Reject · — · risk: —
One line: five verbs and a completion generator for a five-command surface; `dump` and `debug share`
exist to feed a support channel DA does not have.

### CLI-11 — `doctor --live` backend probes · Reject · — · risk: —
One line: DA has one provider route and no Firecrawl/FAL/browser/TTS backends to probe; a model
reachability check belongs to the models page's resolver, not to a health verb.

### CLI-12 — A single-writer data-directory lock with stale reclaim · Diverge · — · risk: —
Difference: DA's `.backend.lock` (atomic claim, pid alive/stale/unreadable classification, one reclaim
attempt, and a reset that takes the same claim) is stronger than anything HA has for its home
directory.
Evidence: `da:packages/host-storage/src/data-dir-lock.ts:13-60`,
`da:packages/host-storage/src/data-dir-reset.ts:41-70`;
HA has per-concern locks instead — `home/gateway.lock`, `home/.backup.lock` and a per-profile gateway
lock (`hermes_cli/data_cleanup.py:31`, `hermes_cli/backup.py:187-200`,
`website/docs/user-guide/switching-to-source.md:39-40`) — but nothing that claims the directory at
every open: HA's locks are per feature, not a precondition of using the home.
Keep it exactly as it is.

### CLI-13 — Per-session refusal instead of a store-wide corruption latch · Diverge · — · risk: —
Difference: DA refuses the one journal it cannot decode and keeps serving the rest; HA's latch forces
a whole-store verdict because every surface reads one `state.db`.
Evidence: `da:apps/backend/src/sessions-cli.ts:32-47`; `hermes_state_health.py:1-23`. Adopt only the
*projection* if a readiness surface ever exists — not the latch.

## Landed since pass 1

No pass-1 page exists for this scope (`cli-and-operations.md` is new at `109fd8161a`), so there is no
landed table to carry. The DA mechanisms cited above were re-read in this session against
`da:apps/backend`, `da:packages/host-storage` and `da:docs/architecture.md`.

## Rejected

- **Profiles and per-profile commands** (`-p`, `hermes profile`): one local user, one home.
- **A service manager** (`gateway install/start/stop`, launchd/systemd units): there is one process
  the operator started.
- **`hermes pause` / `resume` as a global stop**: DA's stop is per session and the queue park is the
  page's contract; a global flag would be a second, weaker owner of the same fact.
- **`hermes console`, `pets`, `skin`, `journey`, `insights`, `bundles`, `moa`, `portal`**: product
  surfaces with no DA counterpart or an explicit no.
- **`hermes verify`**: DA's verification is `pnpm verify` against this repo, not recipe detection for
  arbitrary projects.
- **`hermes logs --since` parsing as a shared utility**: the timestamp-adjacency rule is worth
  copying if CLI-2 lands, not the duration parser.

## Open questions

- **CLI-1 scope**: is "healthy" a fixed check list (settings valid, data dir writable, telemetry
  readable, sandbox runner present, free disk) or an extensible one with per-check ids so a future
  check does not renumber the output?
- **CLI-2 destination**: one `agent.log` in the data directory, or stderr only with a documented
  `tee`? A log file inside `~/.durable-agents` becomes part of what a backup must copy and what a
  reset must decide about.
- **CLI-5 writer**: may the settings CLI write while the host is running, or is "stop the backend"
  the contract (as `reset` does)? The answer decides whether the CLI needs the host's serialization.
- **CLI-6 restore target**: restore in place over a stopped backend, or restore into a new data
  directory and let the operator switch `DURABLE_AGENTS_DATA_DIR`?

## Where HA's docs and code disagree

1. `website/docs/reference/cli-commands.md:1000-1008` documents `hermes doctor` as taking only
   `--fix`. The parser also defines `--live` and `--ack` (`hermes_cli/subcommands/doctor.py:17-26`),
   and neither appears anywhere on that page (measured: `grep -- "--ack\|--live"` returns nothing).
2. The global-options table (`cli-commands.md:23-39`) omits twelve parser flags that exist at this
   pin: `-z/--oneshot`, `--usage-file`, `--cpu-profile`, `-m/--model`, `--provider`, `--reasoning`,
   `-t/--toolsets`, `-s/--skills`, `--accept-hooks`, `--checkpoints`, `--no-restore-cwd`,
   `--safe-mode` (`hermes_cli/_parser.py:147-218`).
3. The top-level command table (`cli-commands.md:47-116`) has no `hermes verify` row, though
   `build_verify_parser` is wired in `hermes_cli/main.py:3241` and `verify` is in
   `_BUILTIN_SUBCOMMANDS` (`:2662`).
4. `cli-commands.md:1133` describes `hermes backup --quick` as "only critical state files (config.yaml,
   state.db, .env, auth, cron jobs)". The set is twenty entries including `projects.db`,
   `response_store.db`, `memory_store.db`, `kanban.db`, `kanban/boards` and the pairing stores
   (`hermes_cli/backup.py:1106-1122`).
5. The `hermes logs` table lists an `mcp` → `mcp-stderr.log` name (`cli-commands.md:1259`, and
   `hermes_cli/logs.py:54` implements it) while the subcommand's own help text and `log_name` choices
   omit it (`hermes_cli/subcommands/logs.py:24-34`). The table is right; the `--help` is stale.

## Sources

| HA file | Ranges read | For |
| --- | --- | --- |
| `hermes_cli/main.py` | 1756, 2099-2107, 2648-2690, 3178-3280 | handler forwarding, `cmd_backup`, built-in set, parser assembly |
| `hermes_cli/_parser.py` | 11-16, 147-218, 384-397 | top-level flags, pre-argparse `--profile`, chat default |
| `hermes_cli/subcommands/*.py` | `doctor`, `config`, `update`, `backup`, `logs`, `verify` | each verb's flags and help |
| `hermes_cli/doctor.py`, `doctor_report.py`, `doctor_state.py`, `doctor_config.py`, `doctor_live.py` | 114-200; 14-100; 486-498; 137-149; 1-22 | the doctor contract |
| `hermes_state_health.py` | 1-23, 44-90 | the corruption latch |
| `gateway/readiness.py` | 22-50, 108-111 | the readiness projection |
| `hermes_startup_watchdog.py` | 1-30, 43-48, 60-84, 113-130, 295-345, 485-500 | startup liveness |
| `hermes_cli/config.py`, `config_backend.py`, `managed_scope.py` | 1979-1987, 2170-2185; 1-33; 60-118 | layers, precedence, seam |
| `hermes_cli/backup.py`, `backup_restore.py` | 177-200, 593-615, 1106-1124, 1234-1290; 738-800 | backup, quick snapshot, restore |
| `hermes_cli/update_channel.py`, `update_inventory.py`, `update_receipt.py`, `update_cmd.py` | 1-40; 1-40; 236-256; 625-640 | channels, plan, receipts, refusal |
| `hermes_logging.py`, `hermes_cli/logs.py` | 357-421, 653-775, 1033-1053; 35-54, 151-232 | the log surface |
| `activate` | 1-47 | source activation |
| `website/docs/reference/cli-commands.md` | 17-116, 167-207, 1000-1008, 1127-1203, 1242-1320, 1933-1941 | the reference the code is measured against |
| `website/docs/user-guide/managed-scope.md`, `switching-to-source.md` | 14-110; 23-160 | precedence, source switching |
| `website/docs/developer-guide/cli-internals.md`, `config-backend.md` | 16-92; 10-45 | pipeline stages, backend seam |
| `website/docs/user-guide/which-file-does-what.md` | 1-30 | which on-disk file the operator edits (prompt files; owned by the agent-loop page) |

DA files read: `da:apps/backend/src/{main,args,reload,host,host-settings,host-contract,
telemetry,telemetry-settings}.ts`,
`da:apps/backend/src/{reset,sessions,skills,telemetry}-cli.ts`,
`da:apps/backend/src/selfdev/supervisor.ts`,
`da:apps/backend/src/telemetry/cli/help.ts`,
`da:packages/host-storage/src/{open,data-dir-lock,data-dir-reset}.ts`,
`da:package.json`, `da:apps/backend/package.json`, `da:docs/architecture.md`, `da:docs/roadmap.md`.
