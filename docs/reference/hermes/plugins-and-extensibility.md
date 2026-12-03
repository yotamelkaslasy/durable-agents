# HA plugins, middleware, hooks and provider seams

What Hermes Agent (HA) requires of a contribution, what it grants one, how the two are checked, and the
order every seam runs in. Checked at `109fd8161a`, 1,678 commits past the pass-1 pin `2bd378ed1b`. This
is not a case for adopting HA's plugin loader: DA declines third-party code
(`da:docs/architecture.md:313`), so the loader, market and remote catalog are named once under Rejected and
the rest reads the *contracts* — the parts that hold whether or not foreign code runs. Where a page and the
code disagree, the code is cited and the disagreement listed in §13.

## Headline

1. **EXT-1 PUBLIC-SURFACE — HA has one machine-readable list of what a component may import, and a test
   that fails when the docs drift from it.** `hermes_cli/data/plugin_api.json` is read by validate and the
   published table is generated from it; a test fails when the page is stale (`plugins/public-api.md:1-8`).
   DA has thirty packages with one `.` export each and no name-level list at all.
2. **HOST-REPORT — the reader for host failures exists and the host never feeds it.** `pnpm telemetry
   failures` reads `pi.durable.report` events and `pi.durable.reports` counts
   (`da:apps/backend/src/telemetry/reader/failures.ts:17-18`); the host's one report channel writes a
   console line and nothing else (`da:apps/backend/src/host-support.ts:19-24`). Unchanged since pass 1.
3. **EXT-2 LEASE-RESTORE — restoring what a registration displaced is a different guarantee from deleting
   a key.** HA's handle is idempotent and its restore is identity-conditional, so an earlier owner can
   never remove a later generation (`hermes_cli/plugins_ledger.py:32-68,101-118`); DA's LSP disposer
   deletes by id and extension with neither guard (`da:packages/host-lsp/src/service.ts:119-122`).

## 1. Three doors, one trust posture

| Door | Entry point | What it adds | Boundary |
| --- | --- | --- | --- |
| Python plugin | `plugin.yaml` + `register(ctx)` | tools, hooks, middleware, commands, providers, sections, platform handlers, events | in-process, full privilege |
| Portable Agent Plugins v1 | `plugin.json` + `skills/` + `mcp.json` | namespaced skills, stdio/streamable-HTTP MCP servers | none: "does not define trust, permissions, provenance, or a sandbox" (`plugins/index.md:59-90`) |
| Desktop plugin | one ESM default-exporting `HermesPlugin` | panes, pages, nav, status bar, palette, keybinds, themes | renderer realm, full app authority, error isolation only (`desktop-plugin-sdk.md:2418-2434`) |

The desktop boundary is the honest one: a loaded plugin has the React singleton, `host.request`, `ctx.rest`
and `window.hermesDesktop`; "the isolation the loader provides is **error isolation only**", with an import
allowlist of `@hermes/plugin-sdk` and `react*` (`desktop-plugin-sdk.md:153,2426-2432`). The portable package
grants "the same full-trust posture as other installed Hermes plugins" (`plugins/index.md:59-70`).

**Since 2bd378ed1b:** a fourth posture — `plugins.isolation: in_process | host`, one plugin-host process
per profile, third-party code kept out of the Hermes interpreter and every other path that would import a
user module refusing by name (`hermes_cli/plugin_isolation.py:1-18,29-47,112-127`). Bundled plugins stay
in-process, so the mode separates "code we ship" from "code a user installed". The part worth copying is
not the process but that **one table is both the boundary and the audit**:
`HOST_UNSUPPORTED_CTX_METHODS` (ten methods whose live handles no boundary can carry),
`HOST_SKIPPED_CTX_METHODS`, `HOST_OBJECT_BASES` (twelve object-taking registrars proxied through their
ABC) and `HOST_DEGRADED_HOOKS` are read by the host child that refuses the call and by the static audit
that predicts it, so "the audit says safe" and "it loads in the host" cannot drift (`:35-89`).

**Our state:** absent, by decision, and named twice: "No Cordis. No `ctx` keys. No Loader. No YAML patch,
bundle, or preset" (`da:docs/architecture.md:313`), and again for the prompt registry, "no plugin
lifetimes, `ctx`, module table, bundle patch" (`:342`). No discovery, no manifest parser, no third-party
code path: `grep -rn "plugin" packages apps --include=*.ts` returns only porting comments ("upstream
splits `list_agents` into a separately loadable list plugin; this host has no per-deployment plugin
selection", `da:packages/host-tools/src/subagent-control.ts:26-28`). DA's extension unit is Pi's
`defineExtension({ name, tools, sections, hooks, wraps })`, installed as a value into a process-local
registry at open; a conversation stores extension *names*
(`da:docs/reference/pi/building-agent-systems.md:164`). With no foreign code to isolate, the fourth posture
is Reject (§11) and the table idea is already DA's (§8).

## 2. Discovery, precedence and two deliberate orders

Directory discovery reads bundled (top level), then user, then opt-in project
(`HERMES_ENABLE_PROJECT_PLUGINS`), plus entry-point manifests from the `hermes_agent.plugins` group
(`hermes_cli/plugins_discovery.py:141-219`). Categories with their own discovery are excluded from the
top-level sweep by name — `memory`, `context_engine`, `model-providers`, `cron_providers`,
`computer_use`, `config_backends` (`:209`) — and `platforms/` is an ordinary category, keyed
`platforms/<dir>` with the manifest name kept as an alias, and foreign-harness manifest directories
(`.claude-plugin`, `.codex-plugin`, …) are never scanned (`:35-39,134-139,203-208`).

Later sources win on key collision: project > user > bundled. A flat user manifest that claims a bundled
key from a *differently named* directory is an impostor, not an override, and is skipped with a warning
naming both directories (`:222-255`). Admission is a fixed gate order — removed legacy Relay keys,
explicit disable, `kind: exclusive` (memory/context/cron record only), `kind: model-provider` (loads
through `providers/`; a second import would create two `ProviderProfile` instances), bundled backends load
now, bundled platforms deferred, then `plugins.enabled` opt-in — and a plugin on both the enabled and
disabled lists fails loud rather than loading nowhere (`:258-334`, `IN_BOTH_LISTS` at `:258`). A
catalog-recalled entry is refused at load, not only at install (`:328-333`).

A load is deadline-bounded: import + `register()` get `plugins.load_timeout_seconds` (10 s default, 0
disables, clamped to 600 s); the worker is abandoned as a daemon rather than killed, at most 8 abandoned
loaders may accumulate and past that further loads are *refused, not run inline*
(`plugins_loader.py:40-48,92-105`), and every later registration from an abandoned context is a warned
no-op (`:122-150`).

**Our state:** no discovery and no name-keyed anything. Capabilities are composed at open through
explicit slots on `HostToolsOptions`; a slot not supplied installs nothing
(`da:packages/host-tools/src/index.ts:118-160`). One local user has one host, so "which copy wins" has no
analogue. The nearest rule is `da:apps/backend/src/open/tools.ts`, which composes the one LSP service from
`settings.lsp.servers` and withholds the seam when nothing is configured (`da:docs/architecture.md:49`).

## 3. Manifest: declared, granted, enforced

A manifest is a small open document: `name`, `version`, `kind`, `provides_tools`/`provides_hooks`/
`provides_middleware`, `requires_env`, `capabilities`, `requires_auth`, `oauth`, and in v2
`manifest_version`, `api_version`, `requires_plugins`, `python_dependencies`, `config_schema`,
`config_keys` and metadata (`plugins/index.md:353-390,607-660`; `plugins_manifest.py:361-419`).
`manifest_version` versions the file (max 2) and `api_version` the runtime generation, deliberately
separate axes; unknown fields are ignored with a warning and a newer `manifest_version` still loads
(`plugins_manifest.py:42,167-200`). `requires_plugins` is advisory but orders loading: a
`graphlib.TopologicalSorter` puts a dependency's `register()` first, a missing dependency warns and loads
anyway, a cycle warns and falls back to alphabetical order for all (`:238-293`). `config_schema`
mismatches "log actionable warnings naming the key and expected type — never load failures" (`:206-236`).

Three judgments, and they are not the same judgment:

- **Declared vs registered.** `hermes plugins validate` *fails* when `register()` adds a tool, hook or
  middleware the manifest did not declare, and only *warns* when a declaration registers nothing
  (`hermes_cli/plugin_validate.py:435-459`). Declaring extra is a harmless lie; registering extra is not,
  and the asymmetry is deliberate. `provides_tools` never gates loading — once enabled, everything
  `register()` registers is available — it drives validate, the catalog chips, the auth hint, and one
  loading decision: a bundled `kind: platform` plugin imports `tools.py` only when it declares tools
  (`plugins_loader.py:429-486`; `plugins/index.md:371-377`).
- **Declared vs granted.** Capabilities are the privileged host surfaces and the registry is closed:
  eight ids (`tools.override`, five `llm.*` overrides, `llm.side_question`, `gateway.platform_actions`),
  minted only when an enforcing gate already exists (`hermes_cli/plugin_capabilities.py:12-56`).
  Declaring is not holding: `granted_capabilities` reads `plugins.entries.<id>.capability_grants` and
  returns the empty set on *any* error, unknown ids are dropped with a warning at parse time, and the
  consent record is a hash of the declared set plus a timestamp (`:73-105,107-140,155-190`). An update
  re-asks only `pending_capabilities` — declared minus granted (`:193-212`) — and each grant is mirrored
  into the deprecated `allow_*` key so existing enforcement sites keep working (`:172-186`).
- **Declared before run.** A pip plugin has no directory once installed, so capabilities are declared in
  distribution metadata under the `hermes_agent.plugin_capabilities` entry-point group as
  `<plugin-id>.<capability-id>`; Hermes reads them "from installed metadata without importing your code"
  (`plugins_discovery.py:29-30,72-101`; `plugins/index.md:419-433`).

The limit is stated twice and matters: capabilities are "consent + audit, **not a sandbox**"
(`plugins/index.md:417`). Tool override is the one capability with a second gate:
`register_tool(override=True)` against a built-in raises `PluginToolOverrideError` without
`allow_tool_override: true`, and the same grant gates `deregister()` of a tool the plugin does not own
(`plugins_context.py:270-308`). Compatibility is by behaviour, not by number: no `PLUGIN_API_VERSION`,
documented `PluginContext` methods are never removed, hook payloads only gain keyword fields, and only
boundary-crossing schemas carry a version (`plugins/index.md:235-278`). Runtime patching of core
(`AIAgent.<method>`, `setattr`, `sys.modules`) is not an extension point and admission refuses it with a
`no core override` check (`:271-278`).

**Our state:** one settings document is the only declaration surface, validated at open with the file and
field named (`da:docs/architecture.md:64`); no capability model, no consent, no override — correct, because
nothing third-party runs. Two splits transfer: *a declaration is not a grant*, and *declaring extra is cheap,
registering extra is not*. DA refuses speculatives by policy instead of by declaration: "no hook without a
concrete consumer" (`da:docs/architecture.md:110`), a prompt slot only "when a consumer exists"
(`da:packages/host-system-prompt/src/index.ts:5-15`).

## 4. `register(ctx)` and the registration ledger

Every registrar returns a `PluginRegistration` whose `dispose()` is idempotent; reload unwinds
registrations in reverse order and **restores the entry an override replaced**; `persistent` marks
process-global infrastructure a routine unload must not dispose; `publish` stages a change applied only
once the load succeeded, so a failed or timed-out load never applies it
(`hermes_cli/plugins_ledger.py:32-100`). A scoped provider lease is a `(kind, scope, name)` slot:
snapshot before, `restore_registration(name, current, replacement, scope=…)` on unload,
identity-conditional "so a later generation is never removed by an earlier owner" (`:101-118`).

| Registrar | What it adds | Notable bound |
| --- | --- | --- |
| `register_tool(name, toolset, schema, handler, …, override=False)` | a model-facing tool in a per-plugin scope | shadowing another toolset without `override` warns and returns `None`; the handle exists only if the registry now holds *your* handler |
| `register_hook(name, cb, hold_stream=False)` | a lifecycle callback | unknown names warn at registration |
| `register_middleware(kind, cb)` | one of four behaviour-changing kinds | unknown kind warns but is stored, so a plugin written for a newer Hermes still loads here |
| `register_cli_command` / `register_command` | a `hermes <plugin>` tree / an in-session `/command` | a slash name matching a built-in is skipped with a warning |
| `register_<category>_provider` | one method per row of a table | see §7 |
| `register_system_prompt_section(id, content, position, max_chars)` | bounded prompt text | id 1-128 lowercase `[a-z0-9._-]`, position from a closed set, `0 < max_chars <= MAX`, duplicate id is an error naming the owner |
| `emit` / `subscribe` | a plugin event bus | emit is forced to `<plugin>:<event>`; a `:` raises; `hermes:` reserved; fire-and-forget on one ordered worker |

(`hermes_cli/plugins_context.py:270-308,741-833`.)

**Our state:** DA's registrars are the registry owners themselves — `PromptRegistry`, `JobRegistry`,
`InteractionBroker`, `HostWorkspaceRegistry`, `LspService` — each with "one register/dispose path"
(`da:docs/architecture.md:110`). `PromptRegistry` has the shape worth comparing: named order slots
(`SECTION_ORDERS`, addressed by name so "contributors never import a numeric literal") instead of a
position enum, a duplicate name or non-finite order that throws, a unique `complete` contribution, and a
per-contribution `required` flag (`da:packages/host-system-prompt/src/index.ts:136-166,172-210`). What DA
lacks is a *generic* `ctx`: a contributor is a package, and its registration is code the composition root
calls. Of HA's handle properties, idempotence and displaced-entry restore are missing (§9 EXT-2); staged
publish has an analogue in `openHost`'s ordering — nothing applies until it returns.

## 5. Middleware: four kinds, one chain

| Kind | Payload | Return | Runs |
| --- | --- | --- | --- |
| `llm_request` | `request`, `original_request` | `{"request": …}` | before `pre_api_request`, before the provider |
| `tool_request` | `tool_name`, `args`, `original_args` | `{"args": …}` | after arg coercion, **before** hooks, guardrails and approvals |
| `llm_execution` | request + `next_call` | any provider response | around the provider call |
| `tool_execution` | args + `next_call` | any tool result | around the tool body |

(`hermes_cli/middleware.py:16-26`; `middleware.md:48-56`.) Order is fixed and stated for both boundaries:
parse → `tool_request` → availability, observer block directives, guardrails, approvals →
`tool_execution` → `post_tool_call` → `transform_tool_result` (`middleware.md:95-120`). Request chains
compose: each callback sees the previous rewrite, while `original_args`/`original_request` always carries
the pre-middleware copy, and every frame gets its own deep copy with a shallow fallback for non-copyable
members (`middleware.py:50-85,102-133`). A frame may return `source`/`reason`/`name`; those land in
`middleware_trace`, a payload field of `pre_tool_call` and `post_tool_call`
(`agent/agent_runtime_helpers.py:2454-2539`); payloads also carry `middleware_schema_version =
"hermes.middleware.v1"` (`middleware.py:44-47`).

Three rules carry the weight:

- `next_call` is **single-use per frame**: a second call raises rather than re-running the tool
  (`middleware.py:181-191`).
- An error raised *below* a frame is wrapped, unwrapped and re-raised as itself, so a frame's own
  skip-and-continue cannot swallow a real failure (`:153-160,204-205`); a frame that raises is logged once,
  returns the cached result if its `next_call` had succeeded, and propagates if the call had failed.
- Both paths return early when nothing is registered (`:92-94,117-129`), and both are skipped under the
  safe-worker policy (`plugins_dispatch.py:745-746`).

**Our state:** DA's wraps are the same shape resolved at a different time. `wrapTool(target, wrap)` is
applied by `resolveAgent` in extension order, so the last wrap applied is the outermost; the factory says
so, keeps the result boundary last and the command floor second-to-last
(`da:packages/host-tools/src/index.ts:598-628,800-826`), and the tests assert relative order with a prose
contract per pair (`da:packages/host-tools/src/index.test.ts:407-460`). There is no `original_args` and no
trace, because nothing rewrites a model's arguments after the model supplies them, and DA deliberately has
no `llm_request` seam: Pi owns the request and there is one configured route.

## 6. Observer hooks: what the payload promises, which failures are contained

Payloads carry `telemetry_schema_version = "hermes.observer.v1"` and a correlation set — `session_id`,
`task_id`, `turn_id`, `api_request_id` (opaque, "do not parse"), `api_call_count`, `tool_call_id`,
parent/child session and subagent ids (`observer-hooks.md:48-52,70-88`). Tool lifecycle has a closed
`status` vocabulary — `ok`, `error`, `blocked`, `cancelled` — and `post_tool_call` fires on the blocked and
cancelled paths "so telemetry plugins can close spans cleanly" (`:171-197`). Sanitization converts
provider objects to JSON, bounds them, redacts sensitive keys, and expensive payloads are built only when
`has_hook(...)` says a consumer exists (`:253-283`). New since the old pin: human input, approval
(observer-only — "plugins cannot pre-answer or veto") and auxiliary calls (`:140-141,199-228`).

The failure contract is per surface, and the timeout class is a set, not a default:

| Surface | On exception | On timeout |
| --- | --- | --- |
| observer hook (bounded) | logged once, skipped | skipped, then suppressed 60 s; at most 3 abandoned workers |
| `pre_tool_call` | emits a **block** directive | `{"action": "block"}` with a fixed message |
| `register()` | the plugin is disabled, Hermes continues | load abandoned, later registrations ignored |
| provider selection | fails closed, naming the backend and the fix | n/a |

(`plugins_dispatch.py:42-67,295-324`; `middleware.md:79-89`; `plugins/index.md:1485-1491`;
`delegation-provider-plugin.md:23-26`.) Eighteen hook
names are bounded, `pre_tool_call` is the only fail-closed one, and `subagent_stop` is the only one pinned
to the caller thread (`plugins_dispatch.py:42-62`). A failing callback is reported **once** — key (hook,
module, `__qualname__`, error type, first 200 chars), message naming the fields the hook does provide —
and identical repeats go to DEBUG until unload (`:326-352`).

**Our state:** DA has real telemetry and no host events in it. The backend opens a `TelemetryContext` over
`telemetry.sqlite` with seven-day retention and a no-op context when both schema flags are off
(`da:apps/backend/src/telemetry.ts:163-186`), and the reader's five verbs include `failures`
(`da:apps/backend/src/telemetry/cli/help.ts:1-40`). The spans are Pi's —
`pi.durable.phase`, `pi.ai.request`, `pi.ai.first_chunk` — and "the backend adds nothing above them"
(`da:docs/reference/pi/pi-telemetry.md:218`). That sentence is an instruction the host has not followed:
`grep -rn "startSpan(" packages/*/src` and `grep -rn "telemetry" packages/host-*/src` have no non-test
hits. Host failures go to one console channel, `reportHarnessFailure`
(`da:apps/backend/src/host-support.ts:19-24`; installed at `da:apps/backend/src/host.ts:87,121`), with no
type, no dedupe and no row. One message class is suppressed by exact sentence — the plan-mode held
`bash`/`job_kill` diagnostic, because a held call never ran (`host-support.ts:9-21`) — a one-off filter,
not the keyed dedupe of §9 REPORT-DEDUPE.

## 7. Provider classes: one table, one body

Eleven `register_<category>_provider` methods are rows of one tuple: `(method, kind, registry module,
base-class ref, label, docstring, options)`. The method's docstring *is* the row's, the body is shared,
and the options are the policy: `normalize` (`strip`/`lower`/`raw`), `identity` (a registry function
judging the provider's name **without running its code**), `admit` (why this plugin may not register this
kind, judged before the registry is touched) and `reject_message`
(`hermes_cli/plugins_registrars.py:22-40,118-150`). Two rows carry provenance gates — login and browser-page
backends are "accepted only from bundled plugins and catalog installs at tier verified or official"
(`:41-58`). The body type-checks, normalizes, snapshots the slot, registers scope-keyed and takes the
lease; on a `ValueError` it warns and returns `None` (`plugins_context.py:152-183`).

Selection is the manager's, not the plugin's: memory and context engine are single-select through config
(`memory.provider`, `context.engine`); web search, image/video and terminal are one per capability; secret
sources are zero-or-more with the orchestrator owning order; delegation is one route per task
(`memory-provider-plugin.md:17-32`; `context-engine-plugin.md:8-22`; `web-search-provider-plugin.md:15-40`;
`secret-source-plugin.md:39-52,79-83`; `delegation-provider-plugin.md:5-26`). Two rules repeat:
**discovery never activates** (a configured name activates a provider; being installed does not), and
**configured but unavailable fails closed** — `delegate_task` returns a tool error naming the backend and
the fix, no child starts, and the provider's schema parameters are absent
(`delegation-provider-plugin.md:23-26`).

**Our state:** DA composes exactly one implementation per capability, as a service passed into the factory
(`LspService`, `TerminalSessionService`, `Subagents`, `Skills`, `Goal`), with a closed error vocabulary per
service, so most of this section is Reject. The one live instance is the LSP seam: atomic registration by
id and extension set, validation and conflict checks *before* any mutation, order-independent selection by
final extension, `LSP_UNAVAILABLE` when no route (`da:packages/host-lsp/src/service.ts:1-20,60-122`;
`da:docs/architecture.md:49`). It is HA's "validate everything before touching the registry" rule done
right, and the counter-example for the second rule: a configured LSP server whose executable is absent
fails at the first query, not at open (`da:docs/architecture.md:64`), leaving "misconfiguration fails
loudly at open" half-done. That is B12's question, not this page's candidate (§12).

## 8. The scope-test discipline

HA's five desktop scope tests share one shape, and the shape is the contribution: each opens with the
user-visible failure it prevents, then asserts over the *family*, including the absent case.

| File | Contract it pins |
| --- | --- |
| `hermes-capability-scope.test.ts` (202) | skills/toolsets/MCP/config read and write through a `(connection, profile)` pair; three scope shapes; no scope means ambient |
| `hermes-cron-scope.test.ts` (159) | every cron helper carries the active profile |
| `hermes-profile-scope.test.ts` (83) | backend actions carry the profile |
| `plugin-socket-scope.test.ts` (119) | `pluginSocket` dials the active gateway's backend, not the primary |
| `pairing-scope.test.ts` (48) | approve/revoke carry the profile in the **body**, the listing in the query |

`hermes-capability-scope.test.ts:22-28` states the three shapes and `:47-61` loops five helpers with the
absent case spelled out ("omits both scopes when none are active"). `pairing-scope.test.ts:1-8` is the
sharpest: one scope in three wire positions because the endpoints read them differently.

**Since 2bd378ed1b:** HA added the strongest version of this idea, and it is not a scope test — a generated
allowlist. `plugin_api.json` is the one list; validate warns on any other import of a Hermes module (stdlib,
third-party, own modules and `if TYPE_CHECKING:` exempt) and checks private *attribute* access too
(`plugin_validate_private_imports.py:21-37,94-190`); the table is generated from that file and a test fails
when it is stale (`plugins/public-api.md:1-8`).

**Our state:** the discipline exists and this pass it landed for tools. `classification.ts` is one table
per installed tool per family — eight families, each row an inclusion or an exception **with a reason** —
and every policy list is derived from it (`da:packages/host-tools/src/classification.ts:1-40`; commit
`f4c91b0` replaced "the seven hand-maintained policy lists with one classification table"). The
tests do five things: every row answers every family with a reason; `unclassified()` reports any tool
without a row; the derived sets are exactly the included verdicts; the gate's own lists
(`MUTATING_TOOL_NAMES`, `TERMINAL_MUTATING_TOOL_NAMES`) must equal the table's rows, so there is no second
list; and the installed-surface walk runs in both directions against a tool added on purpose
(`da:packages/host-tools/src/classification.test.ts:20-72`;
`da:packages/host-tools/src/index.test.ts:1641-1678`).
`index.test.ts:1664-1700` goes further: each policy extension's wrap set must *equal* `classifiedAs(family)
∩ installed`. The remaining four `*-scope.test.ts` files pin a `(connection, profile)` scope DA does not
have, so only the shape transfers.

## 9. Candidates

1. **EXT-1 PUBLIC-SURFACE — one machine-readable list of what a package may import, with the docs
   generated from it.** A `data/public-api.json` (module → names) that a `vpx` check reads to warn on any
   other cross-package import and on private-name access, the `docs/reference/` table generated from it,
   and a test that fails when the table is stale. *Evidence:* HA's file, validator, generated page and
   staleness test (`plugin_validate_private_imports.py:21-37,94-150`; `plugins/public-api.md:1-8`); DA's
   thirty packages expose one `.` and nothing says which *names* are public
   (`da:packages/host-tools/package.json:6-12`); `knip.json` sees unused exports, not contract stability.
   *Lands:* `data/public-api.json`, a `scripts/` validator in `vp check`, the `docs/reference/` table,
   `pnpm verify`. *Difference:* a package's public surface is reviewable in one diff instead of inferred
   across thirty packages. **Adopt** · **M** · risk low: warn-first, so it cannot block a build before the
   list is right; one decision — whether `contracts` exports its types wholesale.

2. **HOST-REPORT — one typed host report record, in the store as well as the console.** A discriminated
   `HostReport` (`source`, `kind`, optional `code`/`sessionId`/`tool`/`outcome`) built at the one channel,
   written as a `pi.durable.report` event and counted in `pi.durable.reports` on the existing context,
   console line unchanged. *Evidence:* `reportHarnessFailure` prints and nothing more
   (`da:apps/backend/src/host-support.ts:19-24`); the reader already reads exactly those two names
   (`da:apps/backend/src/telemetry/reader/failures.ts:17-18`), no host package mentions telemetry outside
   tests, and `da:docs/reference/pi/pi-telemetry.md:218` says to instrument the seams the host owns.
   HA's payloads carry `status`, `error_type`, `error_message`, `reason`, `retryable`
   (`observer-hooks.md:161-166,184-197`). *Lands:* `host-support.ts`, `telemetry.ts`, a schema module; the
   existing `onReport` call sites keep their signature. *Difference:* "the notice never arrived" becomes
   answerable after the fact, next to the SDK's own contained failures. The log sink is
   [OBS-5](./observability-and-evaluation.md); schedule one, not both. **Adopt** · **M** · risk:
   `report()` takes `unknown`, so typing it forces a per-site decision; keep the console text identical.

3. **EXT-2 LEASE-RESTORE — a disposer that is idempotent and identity-conditional.** Mark the LSP provider
   disposer released on first call, delete only the route it still owns, and restore the entry it
   displaced. *Evidence:* HA's handle — `dispose()` guarded by `_disposed`, and `restore_registration(…)`
   identity-conditional, "a later generation is never removed by an earlier owner"
   (`plugins_ledger.py:32-68,101-118`) — with the same discipline on the way in, since `register_tool` only
   hands out a handle when the registry holds *your* handler (`plugins_context.py:295-305`). DA's disposer
   deletes `providerIds[id]` and every extension unconditionally
   (`da:packages/host-lsp/src/service.ts:119-122`); `reconfigure` disposes in reverse first, which is right
   (`da:packages/host-lsp/src/configure.ts:126-140`), but a second call to a stale disposer — a caller that
   closed twice, a fixture that reused the array — deletes whatever now holds the extension. *Lands:*
   `service.ts` and its test. *Difference:* a double release becomes harmless instead of silently disarming
   a live route. **Improve** · **S** · risk low: one file, and the conflict rule forbids two live owners.

4. **EXT-3 WRAP-COVERAGE — every wrap target resolves to an installed tool or a named platform exception.**
   *Evidence:* Pi's `applyWrap` returns silently when the target is absent
   (`pi-durable/dist/harness/agent.js:292-295`), and DA's comment says so: "`wrapTool` target is resolved by
   name at agent resolution, so a name the host did not install is simply skipped"
   (`da:packages/host-tools/src/index.ts:92-96`). The six policy extensions are covered by an equality test
   (`da:packages/host-tools/src/index.test.ts:1664-1700`), but `job-controls`, `shell-limits`,
   `structured-details`, `read-details` and `execution-mode` are asserted by membership only
   (`index.test.ts:407-430,477-492`), so a renamed tool leaves a dead wrap and no failure. HA's answer to
   the same class: a declared surface checked against the registered one (`plugin_validate.py:435-459`).
   *Lands:* `index.test.ts`, and `classification.ts` if the wrap lists become data. *Difference:* a tool
   rename cannot silently drop the job hint or the output window. **Improve** · **S** · risk low:
   `powershell` is the one legitimate absent target and already has a platform-only row.

5. **REPORT-DEDUPE — report an identical failure once.** Key on (channel, error type, first 200 chars) and,
   for a host report, source and kind; repeat at debug; clear the set on host reload. *Evidence:* HA's
   reporter and its reason — ~1,700 identical WARNING lines an hour bury the signal
   (`plugins_dispatch.py:326-352`); DA prints every occurrence, with one hand-written exception
   (`da:apps/backend/src/host-support.ts:9-24`). *Lands:* `host-support.ts`.
   *Difference:* a persistent background failure stops rewriting the console. **Improve** · **XS** · risk: a
   key including the path or an id defeats itself, which is why HA truncates at 200 chars.

6. **OBSERVER-EXPORT — a versioned event schema for an out-of-process reader.** *Decide:* does anything
   outside this process need to read a run while it is running? Recommendation: no live bus — DA's notices
   are committed entries precisely so nothing is an in-memory inject (`da:docs/architecture.md:58`), and
   candidate 2 covers the diagnostic need. The vocabulary is worth settling now: a schema version on the
   payload, a closed `status` set with blocked and cancelled first-class, no emitter-chosen namespace, and a
   *per-hook* timeout class rather than one global one (`middleware.py:16-17`; `plugins_context.py:798-833`;
   `plugins_dispatch.py:42-67`). **Decide** · **M** · risk: a second observation path that can disagree with
   the committed log.

7. **MIDDLEWARE-REGISTRY — do not add one.** *Diverge.* HA's middleware is a runtime, string-keyed chain with
   `original_args`, a trace, single-use `next_call` and fail-open frames; DA's is a typed decorator list
   applied at resolution, boundary last, order asserted per pair. A runtime registry would add a second,
   untyped way to change an argument after the gates are composed — the opposite of "the chain is fixed at
   open". Keep three details if a rewrite seam appears: the pre-rewrite copy travels with the payload, a
   frame's failure handling must not swallow a downstream error, `next_call` is single-use
   (`middleware.py:153-191`). **Diverge** · **XS**.

8. **PROVIDER-REGISTRY — do not add one.** *Diverge.* A name-keyed single-select registry exists because a
   user picks among several cloud backends and one must win; HA has eleven such classes. DA has one
   implementation per capability, and a one-row table would be ceremony. If a second implementation lands,
   copy the *row policy*: validate before mutating, judge the name without running the provider's code,
   declare the admission gate in the row, fail at open naming file and field. **Diverge** · **XS**.

## Landed since pass 1

| Pass-1 candidate | Commit | The contract it now honours |
| --- | --- | --- |
| CLASSIFY — review-point completeness for the five fail-open tool families | `f4c91b0` | Eight families in one table, one verdict per tool with a reason, every policy list derived from it, both directions walked, and the gate's lists proven equal to the table's rows (`da:packages/host-tools/src/classification.ts:1-40`, `classification.test.ts:20-72`, `index.test.ts:1641-1700`). The proposal asked for "one loop per family"; what landed is stronger — one table, no second list. |

Five of six pass-1 candidates remain open; CLASSIFY is retired, and §8 cites the landed contract.

## Rejected

- The Python plugin loader, `plugin.yaml`/manifest v2, entry-point distribution, pip/Nix packaging: a
  loader for code DA does not admit (`da:docs/architecture.md:313`).
- `plugins.isolation: host`, the plugin-host process, wire proxying and the isolation audit: an isolation
  boundary for foreign code DA never runs.
- The plugin market, remote catalog, `plugin-catalog/` (1,204 pinned entries), install and re-pin review:
  distribution infrastructure with no consumer at one user; pin policy is
  `packages-and-dependencies.md`'s subject, not this page's.
- Cordis lifetimes, `ctx` keys, bundle patches, presets: named and rejected before this page.
- Portable Agent Plugins v1 and the desktop plugin SDK (`host.request`, `ctx.rest`, panes, palette, themes,
  import allowlist): three more doors for third-party code, none with a sandbox.
- Capability consent, `has_capability`, the consent hash, the `allow_*` bridge, `override=True` plus
  `allow_tool_override`: nothing to consent to and nothing to override; DA's privileged surfaces and its
  shell/result changes are its own source and first-party wraps.
- `hold_stream`, `transform_llm_output`, `pre_llm_call` context injection: a second way to write
  model-visible text outside the committed log.
- `ctx.llm` / `ctx.side_question` and its per-argument trust gate (`plugin-llm-access.md:476-552`), plugin
  RPC and session events, gateway event hooks, shell hooks, custom skill sources: a plugin-owned model lane
  (see [models-and-providers](./models-and-providers.md)) and non-Python doors to the same missing runtime.

## Open questions

- **B12:** does the LSP programme include resolving `settings.lsp.servers[].command` on `PATH` at open? If
  not, a typo still surfaces as a failed model call (`da:docs/architecture.md:64`), contradicting
  `AGENTS.md`'s "misconfiguration fails loudly at open". HA resolves it at the first query too.
- **Candidate 2:** is `telemetry.sqlite` the intended home for host reports, or diagnostic-only by design?
  The reader's `failures` command suggests the former.
- **EXT-3:** `powershell` is the only legitimate absent wrap target today. Should a platform-only row be the
  only way to name an uninstalled tool, as `PLATFORM_ONLY_TOOLS` already works for classification?
- **EXT-1:** `@durable-agents/contracts` exports types only — does the allowlist list modules and leave
  the rest to `verbatimModuleSyntax`?

## Where HA's docs and code disagree

Three, measured at this pin:

1. **`api_version` is documented as an axis and enforced as nothing.** The v2 table calls it "the Runtime
   **plugin API generation** the plugin targets (ctx surface / hook signatures)" (`plugins/index.md:618`),
   while the compatibility contract says Hermes does not "require a manifest-wide `api:` match" (`:238-241`).
   Both hold only because no loader reads the field: the parser stores it (`plugins_manifest.py:175-200`) and
   the only check in the tree is Doctor's `>= 1` warning (`plugin_dev.py:351-353`). A declaration with no
   enforcing site is exactly what the capability registry forbids for capability ids ("ids without an
   enforcing gate are deliberately never minted", `plugin_capabilities.py:1-12`) — a rule not applied here.
   The one `api_version` the tree does enforce is the secret-source provider's
   (`agent/secret_sources/registry.py:104-106`).
2. **A narrow hook signature is a guarantee in one page and an error in another.** The compatibility
   contract says "a legacy callback receives the fields it declares" (`plugins/index.md:251-257`),
   `middleware.md:79-80` says the same for middleware, and `plugins/index.md:2696` shows it as the working
   pattern. Doctor reports it as an *error* ("must accept **kwargs for forward compatibility",
   `plugin_dev.py:474-480`), so `--ci` fails a plugin the contract blesses.
3. **`middleware.md` overstates fail-open.** "Middleware failures are fail-open: Hermes logs a warning and
   continues with the next middleware or the base runtime path" (`middleware.md:82-85`) — but a callback that
   already called `next_call` and whose downstream raised re-raises the original error, and one whose
   `next_call` succeeded returns the cached result (`middleware.py:204-214`). `plugins/index.md:1721`
   states the first half; the middleware page omits it.

## Sources

| File | Lines |
| --- | --- |
| `website/docs/developer-guide/plugins/index.md` | 59-90 portable v1; 235-278 compat; 303-312 module decomposition; 337-351 Doctor; 353-390 manifest; 391-435 capabilities + entry-point group; 607-660 manifest v2; 1452-1502 override; 1687-1722 middleware |
| `website/docs/developer-guide/middleware.md` | 48-56 kinds; 79-89 fail-open, warn-once; 95-120 order |
| `website/docs/developer-guide/observer-hooks.md` | 48-52 schema; 70-88 correlation; 140-197 API and tool lifecycle; 199-228 human input, approval; 253-283 payload safety |
| `website/docs/developer-guide/plugins/public-api.md` | 1-8 generated + staleness test; 12-16 rule 9 |
| `website/docs/developer-guide/desktop-plugin-sdk.md` | 153 import allowlist; 2418-2434 security model |
| `website/docs/user-guide/features/plugins.md` | 894-947 `plugins.isolation` |
| `website/docs/developer-guide/{memory,context-engine,web-search,secret-source,delegation}-provider-plugin.md` | 17-32; 8-22; 15-40; 39-83; 5-26 |
| `hermes_cli/plugins_discovery.py` | 29-39 groups, foreign dirs; 141-219 scan and sources; 222-255 winners; 258-334 gate |
| `hermes_cli/plugins_manifest.py` | 42 version; 167-236 v2 fields, config_schema; 238-293 load order; 296-315 kind inference; 361-419 dataclass |
| `hermes_cli/plugin_capabilities.py` | 12-56 ids; 73-105 parse, hash; 107-190 grant, consent; 193-212 pending |
| `hermes_cli/plugins_context.py` | 152-183 scoped provider body; 270-308 tool; 741-750 hook, middleware; 771-833 prompt section, events |
| `hermes_cli/plugins_registrars.py` | 22-150 the eleven-row table, admit/identity/body |
| `hermes_cli/plugins_ledger.py` | 32-100 handle, dispose, staging; 101-118 identity-conditional lease |
| `hermes_cli/plugins_loader.py` | 40-48 deadline; 92-150 abandon; 429-486 platform `provides_tools` |
| `hermes_cli/middleware.py` | 16-26 kinds; 44-85 payload copy, request chain; 102-133 tool request; 153-214 execution chain |
| `hermes_cli/plugins_dispatch.py` | 42-67 bounded, fail-closed, caller-thread; 250-324 kwargs, invoke, loop; 326-352 warn-once; 725-763 middleware |
| `hermes_cli/{plugin_isolation,plugin_validate,plugin_validate_private_imports,plugin_dev,plugin_catalog}.py` | isolation 1-18,29-110; validate 435-490; private imports 21-190; doctor 94-96,345-353,474-480; pin 79,137-143 |
| `website/docs/developer-guide/plugin-llm-access.md`; `agent/agent_runtime_helpers.py`; `agent/secret_sources/registry.py` | 476-552 `ctx.llm` trust gate; 2454-2539 `middleware_trace`; 104-106 the one enforced `api_version` |
| `apps/desktop/src/{hermes-capability,hermes-cron,hermes-profile}-scope.test.ts`, `plugin-socket-scope.test.ts`, `pairing-scope.test.ts` | 1-8 headers; capability 22-61 |
| `pi-durable/dist/harness/agent.js` (pnpm store, 1.5.0) | 198-219 resolve order; 292-306 `applyWrap` |
| `da:docs/architecture.md` | 49 LSP seam; 58 notices; 63 tool wrapper, classification; 64 settings; 110 registry role; 313, 342 deviations |
| `da:docs/reference/pi/pi-telemetry.md` | 218 instrument your seams; 245 reader |
| `da:packages/host-tools/src/{classification,index}.ts` + tests | classification 1-40; index 92-96,118-160,598-628,800-826; classification.test 20-72; index.test 407-460,1641-1700 |
| `da:packages/host-lsp/src/{service,configure}.ts`; `host-system-prompt/src/index.ts` | 60-122 register and disposer; 126-140 reconfigure; 5-15 deviation; 136-166 registry; 172-210 order slots |
| `da:apps/backend/src/{host-support,host,telemetry}.ts`, `telemetry/reader/failures.ts` | support 9-24; host 87,121; telemetry 163-186; failures 17-18 |
