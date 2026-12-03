# Hermes Agent: providers, models and the auxiliary tier

How Hermes Agent (HA, `109fd8161a`) turns a `(provider, model)` pair into a wire, a credential and
an endpoint; what it keeps in four catalogs; how it swaps models mid-session; how it survives a
provider failing; and what it does with a second, cheaper model per side task. Measured against
durable-agents (DA, working tree at `c8d6647`), whose model layer is one composition-root decision.
Citations are repo-relative to the HA checkout unless they name `da:`.

## Headline

1. **A judge that cannot answer must pause the goal, not spend the round budget** (M10). DA's goal
   judge — new in `7babe17` — answers `continue` on every failure and keeps no counter, so a dead
   provider or a model that will not emit the JSON line buys a full agent round per settle until
   `maxGoalRounds`. HA pauses after 3 parse or 5 transport failures, naming the config key to fix
   (`hermes_cli/goals.py:40-46,1543-1559`; `da:packages/host-goal/src/rounds.ts:344-346`;
   `da:packages/host-goal/src/state.ts:30`).
2. **A mid-session switch states its price and asks above a threshold** (M1). HA confirms once the live
   context passes `model.switch_context_confirm_tokens` (100 000; `0` disables, because the next
   request re-reads the whole conversation uncached (`hermes_cli/model_selection_guards.py:87-131`); DA
   switches silently and holds the number already.
3. **The picker marks the default and can hide a row** (M2). DA renders all 388 OpenRouter entries
   (measured here; 20 are `-latest` aliases) with no marker for `general.defaultModel` and no way to
   drop one a reader will never pick (`da:apps/backend/src/wire/surface.ts:51-58`,
   `da:packages/client-chat/src/ui/chat-model-picker.tsx:1-60`).

The largest open question is still not on that list: **there is no second route** (M5).

## 1. What each side's model layer owns

| Concern | HA | DA |
| --- | --- | --- |
| `(provider, model) → (api_mode, key, base_url)` | a 9-rung resolver every surface shares | `da:apps/backend/src/openrouter.ts:22-40`, one provider |
| Credential and wire | env → OAuth → pool; five `api_mode`s plus plugin transports | one env name; `pi-ai` picks the wire per provider entry |
| Catalog and context window | four catalogs, a 10-step window ladder | the pinned `pi-ai` table, the entry's `contextWindow` |
| Mid-session switch | `/model` pipeline + in-place runtime swap | `session.setModel` → `conversation.configure` |
| Continuity, second model | fallback chain, credential pool, 19 routed slots | one retry policy; two side calls on the session route |

**Our state:** `da:apps/backend/src/openrouter.ts:22-40` builds the only provider collection, for one
provider and one key; no per-surface resolver, no catalog of its own, no second route exists.

## 2. The resolver

`resolve_runtime_provider()` is the one function CLI, gateway, cron, ACP and the auxiliary client call;
its docstring is the contract (`hermes_cli/runtime_provider.py:1044-1061`). Rungs are lazy generators,
each yielding a runtime or nothing, and the last always yields (`:1111-1155`), so it is total.

| # | Rung | What it decides |
| --- | --- | --- |
| 1–2 | disabled-provider guard; requested-name shortcuts | `providers.<name>.enabled: false` raises; `moa`, `anthropic@azure`, `azure-foundry`, `vertex` (`:923`, `:984`) |
| 3 | named custom / `llamacpp` / bare-custom alias | a `providers:` entry's endpoint and key (`:1027`) |
| 4 | local-endpoint bypass | a config `base_url` at a non-cloud host pre-empts auto-detection (`:1007`) |
| 5–6 | `auth.resolve_provider` → explicit creds; credential pool | one-off CLI credentials, then same-provider rotation (`:796`, `:679`) |
| 7 | OAuth, `minimax-oauth`, external process, anthropic env, bedrock, registry `api_key` | provider-owned credentials (`:1131-1150`) |
| 8 | OpenRouter / bare-custom fallback | always yields (`:1039`) |
| 9 | `model.openai_runtime` overlay | rewrites the picked rung's `api_mode` to `codex_app_server`; that rung's credential and endpoint are unused (`:1062-1085`, `:338-350`) |

Precedence above it is stated in `developer-guide/provider-runtime.md:47-56`: explicit request, then
`config.yaml`, then environment, then defaults — "the saved model/provider choice is the source of
truth", so a stale shell export cannot override a picker choice. In `auth.resolve_provider`, explicit
CLI creds win, then `model.provider` (`hermes_cli/auth.py:1642-1647`), then `OPENROUTER_API_KEY` or an
`sk-or-` key in `OPENAI_API_KEY`, then the pool, then provider env keys, then the `active_provider` in
`auth.json`, then Nous's free tier, then Bedrock, then `AuthError` (`:1617-1621`, `:1649-1696`).

`api_mode` is decided in a fixed order: explicit `model.api_mode`, canonicalized and accepted only
if a transport is registered (`:169-179`); the host's mandated wire — `api.x.ai`, `api.meta.ai`,
`api.router.com` and official OpenAI hosts to `codex_responses`, `api.anthropic.com` to
`anthropic_messages` (`:127-166`); the provider overlay's declared transport (`:181-202`); then
`chat_completions`. Two rules encode live bug classes: a host that speaks one protocol wins, matched
on exact hostname so `api.anthropic.com.attacker.test` and `proxy.test/api.anthropic.com/v1` both
miss (`:138-167`); and a declared `anthropic_messages` survives only on the provider's own endpoint,
a foreign `base_url` being demoted to `chat_completions` rather than sending Messages-shaped
requests with `x-api-key` at a relay (`:193-221`, comment cites #76836).

**Our state:** none of this exists, and deliberately. `createOpenRouterModels` builds a pi-ai collection
whose only provider is OpenRouter, passes the key into an auth context that answers exactly one
name, and refuses at construction when the key is empty (`da:apps/backend/src/openrouter.ts:22-40`);
`da:apps/backend/src/main.ts:12-16` reads only `OPENROUTER_API_KEY`, failing the process before the
host opens. No `base_url`, no `api_mode`, no alias table, no pool, no OAuth: the precedence question
HA spends nine rungs on cannot arise here. The frozen-route analogue:
`da:apps/backend/src/main.ts:17-22` keeps the runtime on the built-in model so the settings document
is the single source, a settings default change reaches *new* sessions only
(`da:packages/host-session/src/provider.ts:275-289`), and a live session keeps the route it started
on (`da:packages/host-session/src/lifecycle.ts:377-391`).

## 3. What each `api_mode` costs

`_VALID_API_MODES` is five values plus every registered transport (`runtime_provider.py:135`,
`:176-179`); a mode is a transport, and a transport is a capability set:

| Mode | Gets | Loses |
| --- | --- | --- |
| `chat_completions` | widest coverage; `reasoning_details` replay carriers; the MoA facade | `prompt_cache_key` only when the profile declares support, default false (`providers/base.py:207`); no native compaction or thinking blocks |
| `codex_responses` | an encrypted reasoning sidecar for continuity; Responses-only cache and compaction | reasoning text is never read back — `reasoning_replay_route` answers `carriers=None` off the chat wire (`agent/message_sanitization.py:758-769`), so stale thinking does not reach it (`:772-791`) |
| `anthropic_messages` | native signed thinking and inner-block cache control | valid only on the provider's own endpoint; a foreign `base_url` demotes the route (`runtime_provider.py:193-201`); a refusal carries `stop_details` (`features/fallback-providers.md:129`) |
| `bedrock_converse` | the AWS credential chain instead of a static key | `extra_headers` is not applied (`configuring-models.md:205`) |
| `codex_app_server` | the turn runs in a `codex app-server` subprocess with Codex's own tool runtime | opt-in, gated on provider ∈ {`openai`, `openai-codex`} (or a named custom provider with a codex id) and `model.openai_runtime` (`runtime_provider.py:338-350`); the resolver's credential and endpoint are discarded |

**Our state:** DA has no `api_mode`, because `pi-ai` selects the wire per provider entry and the host
never sees it; `createOpenRouterModels` sets one provider and validates one model id
(`da:apps/backend/src/openrouter.ts:35-38`). HA's table of mode-dependent behaviour is therefore
*unreachable* in DA — including its best bug fix (never send Anthropic-shaped requests to a foreign
host) and its worst trade (reasoning text lost across a wire change).

## 4. Credentials: methods, locations, rotation

Six `auth_type`s: `api_key`, `oauth_device_code`, `oauth_external`, `external_process`, `aws_sdk`,
and any plugin-defined value whose login and refresh are provider-owned
(`developer-guide/model-provider-plugin.md:532-539`). State lives in `~/.hermes/auth.json` —
per-provider state, the credential pool and suppression markers behind one cross-process flock with
atomic `0o600` writes (`hermes_cli/auth.py:1-10`, `:477-486`).

A pool rotates same-provider keys on 429/402/401 with per-error cooldowns — 1 h for a rate limit or
billing, 5 min for an expired auth, a per-model bench for a Codex entitlement 400 — with a
provider-supplied `reset_at` overriding them, and all keys exhausted falling through to the fallback
chain (`features/credential-pools.md:200-212`).

**Our state:** one env var, read once at process start, never persisted or logged
(`da:apps/backend/src/main.ts:12-16`, `da:apps/backend/src/openrouter.ts:5,26-27`). No OAuth, no refresh,
no pool, no rotation, no borrowed logins. That is the correct shape for the first standing rule — one
local user, no authentication, login, tenancy or public exposure (`AGENTS.md`) — and for "never scan the
environment for provider keys"; anything beyond one named key would add a secret store the rule refuses.

## 5. The catalogs, and the context-length ladder

HA keeps four catalogs with four different failure policies:

| Catalog | Content | On failure |
| --- | --- | --- |
| Remote manifest, OpenRouter and Nous Portal (`reference/model-catalog.md:6-19`) | curated picker rows, badges, one `default: true` per provider (`:54`) | schema mismatch or unreachable → in-repo snapshot, silently (`hermes_cli/model_catalog.py:1-10`) |
| Per-provider `/models` cache (`~/.hermes/provider_models_cache.json`) | live ids per provider | stale or missing → background refresh; opening the picker never waits on a probe (`:70-74`) |
| models.dev registry (`~/.hermes/models_dev_cache.json`) | capabilities, limits, pricing | stale served while one thread refreshes; a corrupt cache is quarantined, never served as `{}` (`agent/models_dev.py:1-10`) |
| In-repo static lists | the fallback rows and `PREFERRED_SILENT_DEFAULT_MODEL` (`hermes_cli/models_catalog_static.py:658`) | the last resort; `get_preferred_silent_default_model` reads the cached label first (`hermes_cli/models.py:461-471`) |

The manifest is not a pricing source: price and context length come from live `/models` and
models.dev at fetch time (`reference/model-catalog.md:54`). The silent default is read cache-only on
hot paths and must be "a capable low-cost model, never the priciest flagship" (`:54`); at this pin
it is `z-ai/glm-5.3`; the manifest itself is cached at `~/.hermes/cache/model_catalog.json` with a
20-minute TTL (`model_catalog.py:24-32`). Hiding is per provider, not per model:
`model_catalog.excluded_providers` removes a provider from every picker surface (`:99-111`).

Context length is the artifact worth stealing a lesson from, not the code:
`get_model_context_length()` walks steps 0–9 — five overrides (explicit config, MoA aggregator,
`model_overrides`, custom-provider entry, endpoint-scoped), then the persistent cache and Bedrock,
custom-endpoint `/models` and a local probe, Anthropic `/v1/models`, provider-aware live catalogs,
OpenRouter, a local-server probe, a hardcoded substring table, and a 256 K fallback with a deduped
warning (`agent/model_metadata.py:2211-2325`, warning at `:2321-2324`). The order encodes one rule:
**a user's number beats a learned number beats a probed number beats a table beats a guess.**

**Our state:** one catalog. `pi-ai`'s pinned table is the only source of ids, names, windows and prices;
`listModels` projects every OpenRouter entry (`da:apps/backend/src/wire/surface.ts:51-58`) and
`setSessionModel` validates against the same table
(`da:packages/host-session/src/lifecycle.ts:377-391`). Nothing is fetched, probed or cached: no TTL,
no network at open, no stale copy, no version gate. The window is the entry's `contextWindow`,
consumed three times: Pi's compaction trigger (`contextWindow − reserveTokens`, 16 384 reserve, 20
000 recent, 32 768 background, `da:packages/contracts/src/settings.ts:372-377`), the pressure ring's
denominator (`da:packages/host-session-view/src/context-pressure.ts:139-149`), and — since `b53d985`
— the instruction budget at 6 % of the window clamped to 20k–500k. No per-model override exists: the
type says so ("Pi's automatic-compaction policy, without per-model overrides",
`da:packages/contracts/src/settings.ts:72-79`), and `contextWindow` appears in no settings field.

## 6. Switching the model mid-session

`/model` is one shared pipeline for CLI, gateway and TUI — parse flags, resolve alias, resolve
provider, resolve credential, normalize the name, read metadata, build a result
(`hermes_cli/model_switch.py:489-497`). Persistence has an ordered rule: `--once` and `--session`
opt out, `--global` opts in, a fresh install's first pick persists, and
`model.persist_switch_by_default` (default **false**) covers the rest, so a plain `/model <name>`
affects only the current session (`:526-556`).

Applying it is an in-place swap with a rollback (`agent/agent_runtime_helpers.py:2387-2453`):

| Phase | What changes |
| --- | --- |
| snapshot | every field the swap mutates, so a failed rebuild restores the old model *and* the old client (`:2096-2112`) |
| swap | model, provider, `base_url`, `api_mode`, client, credential-pool reload for the new provider (`:2227-2270`) |
| after | cache policy, compressor context, reasoning effort, request overrides, and a fallback reset that *prunes* chain entries naming the old or new primary (`:2347-2369`) |

It preserves history, tool calls, context and the compaction document; it invalidates the provider's
prompt cache, any warm prefix (the `Model:` line is rewritten on an explicit switch,
`configuring-models.md:63`), and the Codex checkpoint when the endpoint changes. Above 100 000
provider-billed prompt tokens the switch asks first (`:66-73`), through a guard registry that also
carries the expensive-model and data-training warnings; the guard reads the compressor's
`last_prompt_tokens`, returns nothing without a measurement, and is silent on a same-model re-select
(`hermes_cli/model_selection_guards.py:87-131`).

**Our state:** `session.setModel` → `setSessionModel` → `conversation.configure({model})`, the id
validated against the catalog first (`da:packages/host-session/src/lifecycle.ts:377-391`), wired to
the picker through one call (`da:apps/web/app/features/ai/hooks/use-session-commands.ts:251`,
`da:packages/client-chat/src/ui/chat-model-picker.tsx:1-60`). The write is durable, so a restart
replays the route. There is no `/model` slash command — `CHAT_COMMANDS` is `compact`, `plan`, `goal`
(`da:packages/client-chat/src/composer/chat-commands.ts:48`), roadmap D2, already queued. The switch
has no guard, no cost statement and no compaction hint; failure maps to one sentence. Per-response
model identity is *better* than HA's: every response entry records `provider`, `model` and
`responseModel`, "the model identity recorded on the response, not the session's current model"
(`da:packages/contracts/src/session/index.ts:1087-1093`).

## 7. Fallback: three layers, one turn

Layers, in order: same-provider credential rotation, then cross-provider fallback, then the
auxiliary task's own resolution (`features/fallback-providers.md:10-16`). The chain is a list of
`(provider, model)` pairs in `config.yaml`; both keys are required or the entry is ignored
(`:32-40`), and there are no environment variables for it, deliberately.

Triggers: 429 and 5xx after retries are exhausted, 401/403/404 immediately, and repeated malformed
or empty responses (`:121-129`). Activation builds a new client with the fallback's own credentials,
re-resolves reasoning effort, swaps model/provider/client in place, resets the retry counter, and
sets `_fallback_activated` so it fires at most once per turn
(`developer-guide/provider-runtime.md:186-198`). It is **turn-scoped**: the next user message starts
on the primary (`:148-153`). A limit that names its reset benches the primary until exactly then;
one that says nothing gets 60 s → 4 h exponential, and `fallback.min_switch_reset_seconds` can
instead hold out for a window that reopens sooner (`:42-51`).

**Our state:** no fallback, and no state to fall back with. DA's resilience is Pi's generation-level
retry, stated rather than inherited: `TRANSIENT_RETRY_POLICY` is four total attempts at 2/4/8 s capped
at 60 s (`da:apps/backend/src/request-retries.ts:44-58`), plus a durable `scheduled`/`started` record
committed before each wait so a restarted host can still say the request was retried (`:1-40`, `:173`).
A context overflow is never retried — it belongs to compaction. Beyond that a failed turn is a failed
turn, with `Run failed — model_error` and the provider's words
(`da:packages/client-transcript/src/run-failure.ts:12-28`); M5 asks whether to buy a second credential.

## 8. The auxiliary tier: 19 slots against DA's two

Every side job has its own block with its own route, timeout, `extra_body`, reasoning effort and
optional `fallback_chain` (`hermes_cli/config_defaults.py:712-800`; shape at
`hermes_cli/config_defaults_auxiliary.py:4-14`: `provider`, `model`, `base_url`, `api_key`,
`timeout`, `extra_body`, `reasoning_effort`). Those route keys travel as one unit, so a pinned
provider never inherits a base URL or key from the block it inherits from
(`agent/auxiliary_task_config.py:32-42`, `:94-96`). `provider: auto` means "the main model"; with a
main provider selected and no chain declared, an unavailable side task is skipped with a warning
rather than billed to another account (`features/fallback-providers.md:253-255`).

| Slot | Timeout (s) | Notes |
| --- | --- | --- |
| `vision`, `compression` | 120 | image fetch `download_timeout` 30; `no_progress_timeout` for a stalled stream |
| `approval`, `mcp`, `goal_judge` | 30, 30, 60 | classifier; `/goal` satisfaction, JSON calls (`:751`, `:779`) |
| `title_generation` | 30 | `prefer_fast_model: false`; `model_upgrade_enabled` now defaults **true** (`:758-772`) |
| `curator`, `monitor`, `group_router`, `profile_describer` | 600, 60, 20, 60 | |
| `moa_reference`, `moa_aggregator` | 900 | reasoning effort is per slot in the preset, not here |

Call-wide: `transient_retries: 2` clamped to [0,6], `free_only` to keep background traffic off a
paid OpenRouter lane, an `openrouter_model` override and a per-task `max_concurrency` semaphore
(`config_defaults.py:726-737`, `agent/auxiliary_client.py:6261-6314`). Seven further slots are plain
`auto` + main model; `web_extract`, `session_search` and `skills_hub` lost theirs and keep ignored
leftovers (`config_defaults.py:747`). The failure ladder is explicit and asymmetric
(`features/fallback-providers.md:334-347`): a capacity error (402, daily-quota 429, connection
failure) walks primary → task chain → main model → warn and re-raise; a transient 429 with
`Retry-After` is a request constraint and does *not* bypass an explicit provider; a 401 walks only
the declared chain, because auth is credential-wide (`:345`).

**Our state:** two slots, neither configurable, both on the session route. **Title**: `TitleGenerator`
is a port — the request carries the session's route, a 4 096-byte prompt window, `maxTokens` 64,
`reasoning: "minimal"`, a 20 s abort (`da:packages/host-session/src/provider-title.ts:25-50`); the route
and the exact messages are committed as `da.title-request` *before* dispatch (`:81`, `:199-225`), so an
unlogged auxiliary call cannot happen and a concurrent submit cannot dispatch twice; the accepted title
replaces only the same-prompt fallback (`da:packages/host-session/src/title.ts:284-305`). Provider
titles are off by default (`da:packages/contracts/src/settings.ts:384-385`). **Goal judge** (since
`7babe17`): the route is read from the session at call time — `conversation.agent(ctx).model`, "the
same read the provider title makes" (`da:apps/backend/src/goal-judge.ts:18-21`, `:62-74`) — the call is
bounded at 256 output tokens and 30 s and raced against its own abort (`:86-107`), the prompt to a
2 000-char objective and an 8 KiB response tail (`da:packages/host-goal/src/judge.ts:20-33`), and the
verdict is committed as `da.goal-verdict` before the driver acts on it
(`da:packages/contracts/src/goal.ts:36`, `da:apps/backend/src/open/runtime.ts:236`). No cheap model is
used anywhere, and rightly: the title is ~1 k in and 64 out, the judge one call per settle. The measured
gap is not the slot count but that a slot's *route* is a product feature in HA and a constant in DA:
neither side call can ever bill a second account, and neither can differ from the work it judges.

## 9. Local and self-hosted routes

A local endpoint is detected by host (loopback, LAN, Tailscale CGNAT), gets no cloud key, and is probed
for its real window on step 7 rather than read from a table (`agent/model_metadata.py:2316-2319`).
Loopback also gets a resolver rung, so a shell `ANTHROPIC_API_KEY` cannot redirect a local session to a
cloud API (`runtime_provider.py:1007-1018`).

**Our state:** absent, with the grep to prove it — no `isLocalEndpoint`, no `num_ctx` handling, no
timeout relaxation; `grep -rn "base_url\|baseUrl" apps packages --include=*.ts` returns nothing, and
`da:apps/backend/src/openrouter.ts` is the only provider construction. A local model needs a second
`pi-ai` provider and a keyless auth context — M5's multi-provider work, not a separate feature.

## 10. Candidates

Ranked by (severity × frequency) ÷ effort.

### M10 — A judge that cannot answer pauses the goal instead of spending rounds (Improve, S)

*Difference:* every DA judge failure answers `continue` with a reason, so a dead provider or an
unreadable reply buys a full agent round per settle until the budget is gone. HA counts parse and transport
failures apart, pausing at 3 and 5 and naming the config key and a stricter model. Same mechanism as
GOL-7 in `delegation-and-orchestration.md`, which owns it; this page records the model-route half.
*Evidence:* HA `hermes_cli/goals.py:39-46`, `:1517-1560`; DA `da:apps/backend/src/goal-judge.ts:46-52`
(the always-continues catch), `:108-121`, and an empty `grep -rn "consecutive" packages/host-goal/src`.
*Lands:* `da:packages/host-goal/src/state.ts` (two counters beside the round count), `rounds.ts` (the
pause decision and its message), one copy constant. The verdict record already carries the reason.
*Risk:* counters must reset on a usable reply *including* a transport error, or a flaky network pauses a
healthy goal (`goals.py:1517-1520`). The output bound is the same contract: HA raised 200 → 4096
tokens because reasoning models truncated the verdict (`:33-36`); DA holds 256 (`judge.ts:26`) with
`reasoning: "minimal"`, which makes 256 defensible but inherited rather than argued.

### M1 — A mid-session switch states its cost and asks above a threshold (Improve, S)

*Difference:* DA changes the route silently; the next message re-reads the whole conversation at full
input price and may fire compaction, and the reader learns neither. HA asks once above 100 000
provider-billed prompt tokens through the same prompt as its expensive-model warning.
*Evidence:* HA `configuring-models.md:63-73`, `hermes_cli/model_selection_guards.py:87-131`; DA
`da:apps/web/app/features/ai/hooks/use-session-commands.ts:251` sets the model, maps failures to one
sentence, and the number exists (`da:packages/host-session-view/src/context-pressure.ts:180-209`,
the newest sample repriced by surface movement).
*Lands:* `da:packages/contracts/src/settings.ts` (`general.switchContextConfirmTokens`, 0 disables),
`da:apps/backend/src/host-settings.ts` (validation + seed), the picker's confirm step, one copy constant.
*Risk:* the threshold must read the provider-billed sample, not the surface estimate, and the default
must be "ask only above the threshold" — a modal on every switch is worse than the surprise. HA's
guard is also silent when no positive measurement exists (`:37-53`); copy that.

### M2 — Mark the default model, and let a reader hide what they will never pick (Improve, S)

*Difference:* HA marks exactly one model per provider as the silent default, reads it cache-only on hot
paths, and can hide a provider from every picker. DA's picker is a searchable A–Z list of all 388
OpenRouter entries — 20 `-latest` aliases among them — with no marker for `general.defaultModel`.
*Evidence:* HA `reference/model-catalog.md:54`, `:99-111`, `hermes_cli/models.py:461-471`; DA
`da:apps/backend/src/wire/surface.ts:51-58`, `da:packages/client-chat/src/ui/chat-model-picker.tsx:1-60`,
`da:packages/contracts/src/settings.ts:43-46`.
*Lands:* `da:packages/contracts/src/session` (`CatalogEntry` gains `default?: true`),
`da:apps/backend/src/wire/surface.ts` (mark it from `general.defaultModel`), a
`general.hiddenModels` list validated against the catalog, and the sort that puts the default first.
*Risk:* a curated list is a second source of truth that drifts from the pin. Keep it to *ordering,
marking and hiding* — never a filter that can hide the session's current or configured model. HA
hides only a whole provider; a per-model hide is strictly weaker, and enough.

### M3 — A session whose recorded model left the catalog refuses at submit, naming it (Improve, S)

*Difference:* DA migrates the *settings default* when a pin bump drops it
(`da:apps/backend/src/host-settings.ts:540-556`), but a session keeps its route, so the first request
after a bump costs a round-trip to learn the model is gone, ending `Run failed — no_model`; HA's
equivalent is a 404 triggering an immediate fallback or a picker refresh, both naming it.
*Evidence:* HA `features/fallback-providers.md:127-129`; DA
`da:packages/host-session/src/lifecycle.ts:288-320` writes the route at creation with no catalog
check, `:377-391` checks only on an explicit set, and
`da:packages/contracts/src/session/index.ts:458-496` carries the `no_model` reason.
*Lands:* the submit path refuses with the catalog miss before the request, and the run-failure copy adds
the sentence DA lacks: pick another model.
*Risk:* the check is catalog membership only, never a network call — a session whose model is present but
whose provider is briefly down must not be refused.

### M4 — A per-model context-window override (Decide, S)

*Difference:* HA's first rung is the user's number, because a learned or probed window is routinely wrong
(an aggregator routes to a smaller-window upstream; a local server's `num_ctx` is not the model's
maximum). DA has no override, and three consumers now depend on the one number: the compaction
trigger, the instruction budget, the pressure ring.
*Evidence:* HA `agent/model_metadata.py:2211-2230` plus `guides/troubleshooting-agent-quality.md:47-73`;
DA `da:packages/contracts/src/settings.ts:72-79`, `contextWindow` absent from every settings field.
*Lands:* `da:packages/contracts/src/settings.ts` (a `models.<provider>/<id>.contextWindow`), consumed by
the catalog lookup all three readers already share.
*Question:* does the failure justify the surface? What DA pays today is bounded: one 400, then Pi compacts
and retries. If DA keeps no override, record why; if it adds one, the number must win in the
trigger, the budget and the ring, or the three drift.

### M5 — A second route for continuity (Decide, M)

*Difference:* a 429, a 5xx streak or a revoked key ends a DA turn. HA keeps the turn alive by moving to a
different provider:model, once per turn, with the primary restored on the next message, a
reset-aware bench, and — after a deliberate switch — a chain with the rejected provider pruned out.
*Evidence:* HA `features/fallback-providers.md:121-153`, `provider-runtime.md:186-198`,
`hermes_cli/runtime_provider.py:1160-1206` (the walker: only `AuthError` advances, a misconfiguration is
skipped and logged, the *primary's* error is re-raised when every entry fails),
`agent/agent_runtime_helpers.py:2347-2369`; DA `da:apps/backend/src/request-retries.ts:44-58`, no chain.
*Lands:* `da:packages/contracts/src/settings.ts` (a `general.fallbackModel`),
`da:apps/backend/src/openrouter.ts` (a second model), the hook that owns the switch, and a
transcript fact — a silent change would break "anything a model can see must be reconstructable".
*Question:* is a second credential acceptable? A same-provider second model helps only when the limit is
per model, not the general case. Recommend: no chain; if continuity matters more than the one-key
rule, this is a `proposed/` note.

### M6 — A route per auxiliary slot, if a slot ever earns one (Decide, M)

*Difference:* HA's slot map is cheap because a slot can be pinned to a small model with its own timeout,
chain and concurrency, and because an unavailable pinned slot is skipped rather than billed to the
main account. DA's two slots ride the session route by design: they can never bill a second account,
and can never be cheaper, stricter or a different model from the work they judge.
*Evidence:* HA `config_defaults.py:712-800`, `agent/auxiliary_task_config.py:32-42`; DA
`da:packages/host-session/src/provider-title.ts:25-50`, `da:apps/backend/src/goal-judge.ts:18-21`.
*Question:* name the trigger, not the feature. The honest one is the judge: a model judging its own work
is a weaker judge, and HA's slot exists so it can differ. That is a product judgement about cost,
not a refactor. Below it — a per-turn summary, a vision read per screenshot, an approval classifier
— the slot map is the design to copy; neither call is at that volume. Recommend: one route, and if
the judge moves, it moves for judgement quality, not thrift.

### M7 — Do not add a remote catalog manifest (Diverge, XS)

HA fetches a curated picker manifest with a 20-minute TTL, per-provider URL overrides and a silent
fallback to an in-repo snapshot (`reference/model-catalog.md:6-19`, `:57-68`). DA must not. Its catalog
*is* its routing table: `setSessionModel` validates against the same collection the request will use, and
the pin is the only thing that can make a new model available. A network list would add a fetch, a
cache path, a TTL, a version gate and a stale-copy policy to keep a static 388-row table fresh, and
would let the picker offer an id the installed `pi-ai` cannot route. A pin bump is the update path.

### M8 — Do not give the title call its own model (Diverge, XS)

HA's title slot can be pinned to a cheap model, opt into the provider's fast tier, or disabled so no
model is called at all (`config_defaults.py:758-772`). DA must keep the title on the session's
route: the request is bounded to 4 KiB in and 64 out, so the saving is noise, and the session's
route is the one thing guaranteed to work whenever the session works. DA is at parity where it
matters (`providerTitles: false` means no model call at all) and ahead where HA is not: the request
and its route are a durable `da.title-request` record committed before dispatch, whereas HA's aux
path takes a message list with no conversation identity, so it cannot commit a session entry.

### M9 — Keep per-response model identity; do not adopt HA's session-label rule (Diverge, XS)

HA states that a fallback rewrites the `Model:` line only in memory and "the stored session keeps the
primary's labels", so a restored primary replays a byte-identical prompt (`configuring-models.md:63`).
That is a cache decision, and it costs the reader the truth about which model produced a turn. DA
records `provider`/`model`/`responseModel` on every response entry and sums usage from those entries
(`da:packages/contracts/src/session/index.ts:1087-1093`, `:510-527`). Keep that; a later session reading
HA's rule must not "fix" DA by moving model identity onto the session.

## Landed since pass 1

**None of M1–M9 shipped.** Three landed commits changed the evidence under them:

| Commit | Change | The contract it now honours |
| --- | --- | --- |
| `7babe17` | goal judge on the session route, durable `da.goal-verdict`, `wait` parks on a live job | an auxiliary call is a committed fact, not a side effect (`da:apps/backend/src/goal-judge.ts:18-28`) |
| `b53d985` | instruction budget scaled to 6 % of the model window, clamped 20k–500k | the window gained a third consumer, strengthening M4's "one number" argument |
| `ab448ca` | session search and the list page | no model-layer effect; listed so the re-read is auditable |

## Rejected

- **Credential pools, key rotation and every OAuth flow** (`features/credential-pools.md`,
  `model-provider-plugin.md:532-539`): violates "One local user: no authentication, login, tenancy" and
  "never scan the environment for provider keys" (`AGENTS.md`). One named key, read once, no secret store.
- **The credential vault and the subscription proxy** (`credential-vault.md`, `subscription-proxy.md`): a
  supervised browser's saved passwords, and an OpenAI-compatible endpoint served to other apps. DA
  has no browser tool, no egress surface, and no SSE or HTTP RPC.
- **Mixture of Agents and the batch/trajectory runner** (`mixture-of-agents.md`, `batch-processing.md`):
  N routes per turn with an aggregator as the acting model; training-data generation over thousands
  of sessions. One route, and not a product surface this repository has.
- **OpenRouter provider routing** (`features/provider-routing.md`): `sort`/`only`/`order` as
  `extra_body.provider`. DA cannot set request-body fields through `pi-ai`, and the one use that
  would pay — pinning the upstream so the window matches the catalog — belongs in M4.
- **A model as the approval decision** (`auxiliary.approval`, `config_defaults.py:751`): the permission
  path stays deterministic; the DSH page already rejects `auto-review` for the same reason.
- **Per-child model selection** for subagents: candidate 9 of `da:docs/reference/dsh/tool-pipeline.md`,
  named as a local omission in `da:packages/host-tools/src/subagent.ts:28`. Depends on M5.

## Open questions

**M5 first.** Does DA want a second credential at all? Every other continuity item (retry budget, failure
copy, `no_model` handling) is answered without one.

- **`Retry-After`.** DA retries at 2/4/8 s and never reads the provider's reset time
  (`da:apps/backend/src/request-retries.ts`, no match for `Retry-After` or `reset`); HA benches until the
  named reset and can hold out for a short window instead of switching (`features/fallback-providers.md:42-51`).
  Does `pi-ai` 1.5.0 surface the header, or the reset in the error text, to a generation hook? If not, a 429
  that clears in 60 s burns the budget and fails the turn.
- **`compaction.modelOverrides`.** `pi-durable`'s `CompactionSettings` supports per-model policy keyed
  `provider/modelId`; DA validates that key shape and nothing else ever supplies it
  (`da:apps/backend/src/compaction-settings.ts:29-39`). A settings row for one provider's reserve
  and keep-recent, or not? This is *not* M4: it moves the reserve, never the window.

## Where HA's docs and code disagree

Measured at this pin:

1. **`api_mode` count.** `developer-guide/model-provider-plugin.md:502` says four built-in values are
   recognized and `:98` lists the same four; `_VALID_API_MODES` has five, adding `codex_app_server`
   (`hermes_cli/runtime_provider.py:135`).
2. **Delegation fallback.** `developer-guide/provider-runtime.md:207-210` says subagents "inherit the
   parent's provider but not the fallback config"; `features/fallback-providers.md:202` says
   `delegation.fallback_providers` applies when set. The key exists in the route vocabulary
   (`agent/delegation_provider.py:18`, `:53`), so the feature page is right and the internals page is stale.
3. **One cheap aux model, two ids.** `hermes_cli/config_defaults.py:714` names
   `openrouter:google/gemini-3-flash-preview` as the aux auto-chain fallback and
   `agent/auxiliary_client.py:4704` uses it, while `config_defaults.py:733` and `auxiliary_client.py:826`
   say `google/gemini-3.6-flash`. A reader copying "the cheap aux model" has two answers.
4. **The judge's timeout, twice.** `hermes_cli/goals.py:33` sets `DEFAULT_JUDGE_TIMEOUT = 30.0` and
   `:771-772` reads `auxiliary.goal_judge.timeout` over it, whose shipped default is 60
   (`config_defaults.py:779`). HA's effective default is 60 s; DA copied the constant and its comment says
   "the reference defaults the judge to 30 s" (`da:packages/host-goal/src/judge.ts:28-29`).

## Sources

| File | Lines that matter |
| --- | --- |
| `hermes_cli/runtime_provider.py` | 1-6, 44-58, 92-104, 123-166, 169-221, 338-350, 679, 796, 923, 984, 1007-1039, 1044-1109, 1111-1155, 1160-1206 |
| `hermes_cli/auth.py`, `hermes_cli/models.py` | 1-10, 477-486, 1609-1696 / 461-471 |
| `hermes_cli/model_catalog.py`, `models_catalog_static.py`, `model_switch.py` | 1-10, 24-32 / 658 / 489-497, 520-556 |
| `hermes_cli/model_selection_guards.py`, `hermes_cli/goals.py` | 15-53, 87-136 / 30-46, 771-772, 894-959, 1505-1565 |
| `hermes_cli/config_defaults.py`, `config_defaults_auxiliary.py` | 712-800 / 4-14 |
| `agent/agent_runtime_helpers.py`, `agent/delegation_provider.py` | 2096-2112, 2227-2270, 2347-2369, 2387-2453 / 18, 53 |
| `agent/auxiliary_client.py`, `agent/auxiliary_task_config.py` | 703, 826, 957, 4704, 6261-6314 / 1-6, 32-42, 94-112 |
| `agent/model_metadata.py`, `agent/models_dev.py`, `agent/message_sanitization.py` | 261, 2211-2325 / 1-10 / 758-769, 772-791 |
| `providers/base.py` | 142-147, 204-207 |
| `website/docs/reference/model-catalog.md`, `user-guide/configuring-models.md` | 6-19, 54, 57-68, 70-74, 99-111 / 63, 66-73, 193-205 |
| `website/docs/user-guide/features/` | `fallback-providers.md:10-16,32-51,121-129,148-153,202,228-241,253-255,334-347`; `credential-pools.md:12-16,200-212` |
| `website/docs/developer-guide/` | `provider-runtime.md:47-56,118-125,186-198,207-212`; `model-provider-plugin.md:98,107,502,532-539` |
| DA: `apps/backend/src/` | `openrouter.ts:5-40`; `main.ts:12-22`; `host-settings.ts:224-289,540-556`; `wire/surface.ts:51-58`; `request-retries.ts:1-58,173`; `goal-judge.ts:1-125`; `compaction-settings.ts:29-39`; `open/runtime.ts:236` |
| DA: `packages/host-session/src/` | `lifecycle.ts:288-320,377-391`; `provider.ts:275-289,296-303`; `provider-title.ts:25-50,81,199-240,265-300`; `title.ts:284-305` |
| DA: `packages/contracts/src/`, `packages/host-goal/src/` | `settings.ts:43-46,72-79,372-385`; `session/index.ts:458-496,510-527,1087-1093`; `goal.ts:36`; `judge.ts:20-36`; `rounds.ts:1-40` |
| DA: other | `packages/host-session-view/src/context-pressure.ts:139-209`; `packages/client-transcript/src/run-failure.ts:12-28`; `packages/client-chat/src/ui/chat-model-picker.tsx:1-60`; `packages/client-chat/src/composer/chat-commands.ts:48`; `apps/web/app/features/ai/hooks/use-session-commands.ts:251` |
| `pi-ai` 1.5.0 (pinned) | `dist/providers/openrouter.models.js` — `OPENROUTER_MODELS`: 388 entries, 20 `-latest` |
