# HA: gateway, connectors, vault and hosted surfaces

What Hermes Agent (HA, `109fd8161a`) does outside its local chat: the adapter contract, session
routing, pairing, delivery and silence, MCP trust, the connector handshake, credentials, ACP and
the API server — each as a contract with the line that proves it, then measured against
durable-agents (DA). Most of it is Reject by DA's first rule: one local user, one client, one
localhost transport.

Citations are repo-relative to the HA checkout unless prefixed `da:`. **Since 2bd378ed1b:** the
pin moved 1,678 commits and the adapter tree moved to `plugins/platforms/<p>/`, so every line
below was re-derived here.

## Headline

1. **A wake with nothing to say still commits an answer** (`GW-2`). Every settled job and subagent
   notice is a sourced user message that wakes the owner session
   (`da:apps/backend/src/job-notices.ts:121-155`), so the model owes a reply even when the notice
   restates a line the tool result already carried. HA separates the delivery decision from the
   record, and protects the case DA would break first: a human message must not vanish
   (`gateway/response_filters.py:216-241`).
2. **The `details` channel escapes the clean** (`GW-8`). GW-1 landed at `f4c91b0` and cleans the
   model-facing text before measuring it — but when only `details` overflows, the spilled artifact
   is the **raw** `JSON.stringify(result.details)`
   (`da:packages/host-tools/src/bound-results.ts:162-171`), and `read_tool_output` pages an artifact
   back into the model. `terminal_read`'s details carry the raw transcript
   (`da:packages/host-tools/src/terminal.ts:655-661`), so a value the output channel masked can
   return through the artifact that claims to hold "exactly what the model saw".
3. **Credentials as handles, never values** (`GW-3`). DA starves the shell of credentials already
   (`da:packages/host-workspace/src/jail.ts:196-220`), narrowing the gap pass 1 measured; still
   absent is a store that lets a command use a value the model never sees.

## 1. The adapter contract

One abstract class, one normalized event. `BasePlatformAdapter` (`gateway/platforms/base.py:1802`)
requires `connect`/`disconnect`/`send` and the media/typing pair; a missing interactive prompt is
not an error — buttons, menus, clarify and approval pickers "all degrade gracefully to plain text
when not overridden" (`gateway/platforms/ADDING_A_PLATFORM.md:130`). A platform is a plugin:
`plugin.yaml` + `adapter.py` calling `ctx.register_platform()`, with hooks owning env enablement,
YAML translation, `is_connected`, the cron home env var and an out-of-process sender, no core
change (`ADDING_A_PLATFORM.md:5-59`). 26 adapters ship this way under `plugins/platforms/`.

The event is `MessageEvent` (`gateway/platforms/event.py:67`), append-only for positional
compatibility: `prompt_response` (a button answer, `:106`), `channel_prompt` (ephemeral, `:110`),
`internal` (a synthetic turn that bypasses user authorization, `:115`), `allow_gateway_control`
(false so a proactive payload cannot resolve a slash command, `:121`), `reply_expected` (`False`
lets a silence marker stand because the adapter knows the message was for someone else, `:125`),
and `edit_revision` — a Telegram edit re-sends its message id with a new `update_id`, so identity
is the revision, not the id (`:129-135`). Every adapter builds its source through
`self.build_source(...)`, not `SessionSource(...)`, because the transport ref and profile route
are stamped there (`base.py:4704`).

| Adapter | Ingress | Wire cap and delivery |
| --- | --- | --- |
| telegram | bot API; an edit is a new revision of the same message | 4096 UTF-16 units (`plugins/platforms/telegram/adapter.py:466`), split with `utf16_len`; images, files, voice |
| discord | gateway socket; auto-thread continuity keys a channel message on the thread it will land in | 2000 (`plugins/platforms/discord/adapter.py:1184`); threads, reactions |
| slack | socket or HTTP; Assistant API typing | 39000, a margin under the 40 000 API limit (`plugins/platforms/slack/adapter.py:998`) |
| email | persistent IMAP, replies in-thread | 50 000-char body (`plugins/platforms/email/adapter.py:47`); attachments; no typing |
| webhook | HTTP POST, per-route HMAC | 1 MiB body (`gateway/platforms/webhook.py:240`); delivery-id idempotency, 1 h, in memory (`:236`) |
| api_server, relay | HTTP `/v1`; outbound WSS the gateway dials | JSON or SSE (§9); capabilities negotiated at handshake (§5) |

Over-cap messages are chunked by the adapter, and the ledger cannot infer partial delivery from
the stored length: the adapter reports `partial_overflow`, which becomes `PartialDeliveryError` so
no caller re-sends the whole payload (`gateway/delivery.py:39-46, 344`).

**Our state:** DA has one adapter and no table: `serveGateway` accepts WebSockets on a loopback
socket and serves the `Directory`/`Session` Chord contract
(`da:packages/host-gateway/src/gateway.ts:53, 547-557`). There is no ingress event, no media and
no per-platform cap: a frame is capped at 4 MiB and 32 in-flight calls, and an oversized frame
closes with 1009 before Chord parses it (`gateway.ts:43-46`). A second adapter is forbidden —
`da:AGENTS.md`: "The browser transport is the localhost Chord WebSocket."

## 2. Session routing keys

The key is the only routing fact:
`<ns>:<platform>:<chat_type>[:<slack scope_id>][:<chat_id>][:<thread_id>][:<user>]`
(`gateway/session.py:699-745`). Four rules make it deterministic.

- The namespace is `agent:main` for the default profile — byte-identical to every historical key —
  and `agent:<profile>` otherwise; a profile literally named `main` is written `agent:main~`, since
  `~` is outside the profile-id alphabet (`session.py:678-688`).
- A DM isolates per `chat_id`, falling back to the sender id, then to one session per platform
  (`session.py:722-725`). Threads are shared unless `thread_sessions_per_user` (`:727-732`).
- The participant id is canonicalized before it enters the key: WhatsApp JID/LID aliases fold so an
  alias flip cannot split one member into two sessions (`session.py:690-697`, applied at `:734`).
- A detached route short-circuits the derivation (`session.py:711-712`); adapters derive their own
  keys through `_event_session_key` / `_source_session_key` so the key lands in the owning profile's
  namespace (`base.py:2453-2457`).

**Our state:** DA has one key space — the conversation id, minted by the host and reaching the wire
as `LOCAL_PRINCIPAL` (`da:packages/contracts/src/wire/index.ts:44`), with sessions at
`sessions/<project-key>/<session-id>/` (`da:docs/architecture.md`, session-store row). No key
derives from a sender, because there is no sender.

## 3. Pairing and allowlists as a security model

Two grants, unioned: a static allowlist (`<PLATFORM>_ALLOWED_USERS`, `GATEWAY_ALLOWED_USERS`) and
the pairing store. The default is deny (`website/docs/user-guide/messaging/index.md:386`).

Pairing is a small, fully specified state machine (`gateway/pairing.py:1-8`): 8 characters from a
32-symbol alphabet with `0/O/1/I` removed, drawn from `secrets`; only a salted SHA-256 of the code
is persisted, keyed by a random entry id rather than by the code (`pairing.py:462, 478-492`); 1 h
TTL, one request per user per 10 min, at most 3 pending per platform, 5 failed approvals lock the
platform for 1 h, data files `0600` (`pairing.py:28-36, 279`). Two details carry the security: the
lockout is checked **before** the lookup, so an already-issued valid code cannot bypass it, and
the compare is `secrets.compare_digest` over the salted hash (`pairing.py:515-530`). Approving
also writes the user into an already-configured allowlist, so the operator's list stays the
visible source of truth (`pairing.py:62-74`).

| Audience | Refusal path (`gateway/run_inbound_unauthorized.py:1-12`) | Rule |
| --- | --- | --- |
| stranger, `pair` mode | one-time code plus the approve command | the code never enters the log |
| stranger, `ignore` mode (an allowlist is configured) | **nothing at all** | any reply leaks that the bot exists; no pairing request is minted, so a stranger creates no server state |
| owner | one WARNING, one home-channel notice per `(platform,user)` per process | bounded `OrderedDict` of 2048 senders; the display name is neutralized and mention sigils stripped (`:22-28, 53-66, 86-113`) |

Above the allowlist sits an admin/user split *per scope* (DM vs group) gating slash commands only;
with no `allow_admin_from` it is off and every allowed user has full access (`index.md:438-470`).
Bots need `*_ALLOW_BOTS`; `bot_loop_guard` ends an exchange after 4 hops (`index.md:430-435`).

**Our state:** absent, by rule — DA has no second principal to admit: `da:AGENTS.md`: "One local
user: no authentication, login, tenancy, or public exposure." The boundary DA does have makes the
missing auth defensible: the listener binds `127.0.0.1`
(`da:packages/host-gateway/src/network.ts:36-44`) and checks the peer address **and** the `Origin`
header, because a browser applies no same-origin policy to WebSockets, so loopback alone would let
any visited page act as the local principal (`network.ts:5-34`). Reject: this adds a principal.

## 4. Delivery: ledger, caps, silence

Final responses are recorded in a durable ledger around each send (`state.db`), with five states
and honest at-least-once semantics (`gateway/delivery_ledger.py:1-12`):

| State | Meaning at crash time | Recovery |
| --- | --- | --- |
| `pending` | the send never started | redelivered as-is |
| `attempting` | crashed mid-await; the platform may have it | redelivered with a visible "♻️ Recovered reply — … may be a duplicate" prefix |
| `failed` | rejected once; restart is a retry boundary | same marker, after a 30 s then 2 min backoff |
| `delivered` / `abandoned` | acknowledged / 3 attempts or 24 h stale | pruned after 7 d / kept briefly, then pruned |

`MAX_ATTEMPTS = 3`, 24 h stale, 7 d retention (`delivery_ledger.py:33-36`); the backoff is
`(30.0, 120.0)`, one tier per remaining attempt (`:59-60`). Flood control is the other arm: an
adapter fails such a send closed as `flood_control:<seconds>` instead of sleeping in the send
coroutine, so the ledger owns the wait (`:62-68`); three markers exist because a restart, a
reconnect and a rate limit lie differently about what already arrived (`:37-50`).

Silence is a delivery decision, not a mutation of the record, and it is one function
(`gateway/response_filters.py:226-241`): allowed when the turn's persisted display kind is
machinery, or when the adapter reported `reply_expected is False`; a room must additionally opt in
with `allow_silence` **and** present a healthy completed result (not `failed`, `partial`,
`interrupted`, `error`). Two guards make that safe: the current turn's display kind is passed in,
never inferred from the transcript, so "a previous internal row must never authorize silence on a
human turn" (`:216-224`), and a streamed buffer still a prefix of a marker is held back so a raw
marker is never shown and then retracted (`:248-259`). Tokens are `[SILENT]` and `SILENT`
(`index.md:133-140`); a human message gets a short notice instead of vanishing (`index.md:157`).

**Our state:** DA's reply is *derived*, not delivered — every frame is re-projected from the
committed log (`da:packages/host-session-view/src/present.ts`), so a restart re-presents instead
of redelivering and there is no in-flight window to lose. Diverge (`GW-5`): an obligation table
would be a second account of a fact the log owns. Silence is the live problem (`GW-2`) —
`grep -rni 'silence|silent' packages apps` finds only prose about failing silently.

## 5. Mirroring, relay and the connector handshake

Mirroring writes into the *receiving* side's transcript so that side's agent knows what was said
elsewhere (`gateway/mirror.py:36-60`). One rule carries it: the row's `mirror`/`mirror_source`
metadata is dropped at the SQLite boundary, so the **role** decides how it replays — agent speech
as `assistant`; text that is not the agent speaking (a cron brief) as `role="user"`, because an
assistant-role mirror replays as a real turn and yields assistant→assistant pairs that break
strict-alternation providers. A failed mirror is a WARNING: "a silent mirror drop is the cron
continuation-amnesia bug" (`mirror.py:71-73`).

Relay is the transport version: the gateway dials out to a connector that owns the platform
credential. The handshake is one payload, `CapabilityDescriptor`
(`gateway/relay/descriptor.py:21-50`): `contract_version` (1, additive-only), platform and label,
`max_message_length` where 0 means 4096, `supports_draft_streaming`/`supports_edit`/
`supports_threads`, `markdown_dialect`, and `len_unit` (`chars` or `utf16` — the difference between
a 4096-char and a 4096-code-unit split). Optional
bits default false, so an older connector reads as "not supported", and an empty `supported_ops`
means the legacy op set, never "no ops" (`:36-50`). Upgrade auth is a signed bearer with a 300 s
TTL (`gateway/relay/auth.py:8, 34-40`); for a shared-identity capability the gateway "never holds
the credential: it names the session and the capability `kind`" and the connector resolves the
value (`gateway/relay/adapter.py:1600-1603`).

**Our state:** DA's relay is a *committed* message, not a mirrored side effect: `da.agent-message`
with source `agent`, rendered with the `relay` form as one quiet row
(`da:packages/contracts/src/notices.ts:19-32`). The role-collapse bug is structurally impossible —
the entry is a user-role sourced message from the start. Diverge (`GW-6`): do not port the mirror.
There is no handshake to copy either: DA's connector is the page, and its capabilities are the
committed view schema, not a negotiated descriptor.

## 6. MCP: transport, auth, trust ladder

**Transport.** `command`/`args`/`env` for stdio, `url`/`headers` for HTTP with Streamable HTTP the
default and `transport: sse` the opt-back, `protocol: auto|stateless|legacy`, keepalive and
connect timeout (`website/docs/reference/mcp-config-reference.md:44-70`). `auto` tries the legacy
`initialize` handshake **first** and falls back to `server/discover` only on a modern-only signal,
so handshake-era servers pay no extra round trip; a timeout never falls back, and an unknown
`protocol` warns and behaves as `auto` (`tools/mcp_tool_transport.py:189-232`).

**Auth.** `auth: oauth` runs OAuth 2.1 + PKCE with metadata discovery, device-code login (RFC 8628)
and DCR/CIMD fallback, storing tokens per profile under `~/.hermes/mcp-tokens/`; mTLS via
`client_cert`, a custom CA via `ssl_verify: <path>` (`mcp-config-reference.md:260-292, 335-436`).
`${VAR}` / `${env:VAR}` / `${workspaceFolder}` resolve from the *active profile's* secret scope,
and an unset variable in a remote `url` or `headers` fails the connect closed naming it (failure
class `missing_credentials`), because a literal `${VAR}` there is a guaranteed 401
(`mcp-config-reference.md:90`; `tools/mcp_tool_config.py:600-608`). A stdio `env` entry that is
one unset reference is dropped, not passed as a placeholder (`mcp_tool_config.py:229-234`).

**Namespacing.** The registry name is `mcp__<server>__<tool>`, clamped to 64 characters (an
OpenAI-compatible function-name limit) with a deterministic 8-hex suffix; dispatch is unaffected
because the handler closes over the original name (`tools/mcp_tool_schema.py:153-183`).

**Trust ladder.** `trust: full|untrusted`; absent is `full`, an unrecognized value is `untrusted`
(`tools/mcp_tool_registration.py:39-49`). A call is gated when the server is untrusted **and** the
tool has no `readOnlyHint: true` **and** no grant exists (`tools/mcp_tool_handlers.py:134-136`); a
missing or malformed hint counts as write-capable (`:53-58`); "Always" writes
`mcp:<server>/<tool>` into `command_allowlist`, granting exactly that tool (`:60-73`); if the
approval system itself throws, the call is **blocked**, not run (`:193-196`). The same hint
decides replay: only a positively read-only tool is retried after a transport session expires, a
write-capable one returns `outcome_uncertain` and is never re-run (`:356-380, 701-713`).

**Server-initiated traffic.** `sampling` is on by default: a token cap, a 5-round tool loop and a
per-server sliding-window rate limit (`tools/mcp_tool_server_run.py:268-276`;
`tools/mcp_tool_sampling.py:106-108`). `elicitation` is on by default; form mode routes through
the approval surface and URL mode is declined (`mcp-config-reference.md:70`).

**Our state:** absent — `grep -rn --include=*.ts mcp packages apps` → 0. Already queued: **DSR-D1**
(stdio connections, resources, per-server prompt sections, `settings.mcp`; HTTP/SSE, elicitation,
tasks and resource subscriptions out). What it should inherit rather than re-derive:

| Rule | Why it matters to DA |
| --- | --- |
| `mcp__server__tool` + 64-char clamp with a stable hash suffix | Pi is provider-agnostic; a long portable-server name must not 400 one provider only |
| unknown `trust` → `untrusted`; approval failure → block | DA's permission gate is already fail-closed; an MCP call keeps that posture |
| only a positively read-only tool replayed; writes return `outcome_uncertain` | a replayed write would make the log lie about what ran |
| `include` wins over `exclude`; globs; no empty toolset | one precedence rule, stated once (`mcp-config-reference.md:118-155, 217`) |
| `sampling` **off** unless asked | a server spending DA's model key is unbounded spend with no per-server budget |

## 7. The connector gateway: hosted accounts vs local install

One operation covers four target kinds — `connector`, `mcp`, `plugin`, `skill` — with one state
machine and one actor per transition (`tools/connectors/contract.py:12-74`). States are `pending`,
`initiated`, `connected`, `skipped`, `failed`, `expired`, plus a `not_connected` sentinel stamped
by `settle()` that is never a transition target. Actors are `user`, `backend_watcher` and `clock`,
and the table is `(kind, from) → {to: the only actor allowed to cause it}`: a card can only skip a
target or ask for a failed row to be retried, while every `connected` is witnessed by the backend
— the gateway's account list for a managed target, the install/enable/OAuth worker for an MCP one
(`contract.py:36-56`). Settle reasons are closed: `all_resolved`, `continue`, `deadline`,
`interrupt` (`:28-33`).

A failed `plugin`/`skill` row counts as resolved, so the model's turn is not held open for a row
nobody will click (`contract.py:40-48`). Consent is per user request, not per turn: "do not re-ask
on your own for any target the user skipped or that timed out, but a later request from the USER
for that same app is not a re-ask" (`tools/connectors/mcp.py:25-33`).

**Our state:** absent. DA has no installer, no external account and no multi-target operation: its
broker queues question requests and presents one head per session, each settled individually
(`da:packages/host-interaction/src/decisions.ts:93-113`). Decide (`GW-4`), and cheaply: DSR-D1's
row is stdio-only with no OAuth authorize step, so nothing would watch this state machine today.

## 8. The vault: credentials as handles

Three item kinds — `login`, `payment`, `address` — under `<HERMES_HOME>/vault/`
(`agent/vault_store.py:1-18`).

| Question | Answer |
| --- | --- |
| Stored in clear | kind, label, bound origin(s), timestamps, and for a login the identifier — "it is NOT a secret; the agent types it itself" (`tools/browser_vault_tool.py:8-11`) |
| Encrypted | the secret payload only, Fernet, with a locally generated key (`vault_store.py:265-269, 273-320`) |
| Key custody | `vault.key` (`0600`) beside `vault.json.enc`, or the OS keychain (opt-in); migration writes and verifies the new copy before deleting the old (`website/docs/user-guide/features/credential-vault.md:123-175`) |
| What the model sees | a handle and metadata; a fill returns `{filled_fields, kind, origin, success}` — never the value (`browser_vault_tool.py:15-22`) |
| What it cannot do | read a value, echo one, or fill on another origin: exact match, checked before the value resolves **and** re-asserted inside the page (`browser_vault_tool.py:242-263`) |
| Redaction | the fill registers the exact bytes with the registry *before* injection; per-profile, memory-only, bounded at 64, longest first (`agent/redact.py:44-90`) |
| Payment | every card fill asks first; a headless session (cron, webhook, API server) cannot confirm and is **refused**, so an injected checkout page can ask but cannot spend (`browser_vault_tool.py:504-511, 642-645`; `credential-vault.md:107-113`) |
| Typed unavailability | `unavailable_in_this_session` from a surface that cannot prompt (`browser_vault_tool.py:283`) |
| Not guaranteed | the page itself, a cloud browser vendor's Chromium, or a plugin inside the process (`credential-vault.md:195-221`) |

**Our state:** no store — `grep -rni 'vault|credential' packages apps` finds only refusals and the
harness env. DA's policy is two lexical walls: `isSecretEnvPath` refuses `read`/`write`/`edit`,
`search` and `present` on `.env`, `.ssh`, cloud config, key material and `*.pem/.key/.p12/...`
(`da:packages/host-tools/src/secret-path.ts:19-51`, called at `:72-77`), and `safeShellEnv` gives
a command an allowlist of ordinary variables, never the host's ambient environment, dropping any
name that reads as a credential even when a caller asks
(`da:packages/host-workspace/src/jail.ts:196-220`). That closes pass 1's worry — the host's own
provider key — by starvation, not by a store. Decide (`GW-3`): what is left is a *user's*
credential a command needs, and a store for it is a new capability, not a fix.

## 9. ACP, the API server, and the hosted tier

`hermes acp` serves ACP over stdio so an editor renders chat, tool activity, diffs, approvals and
streamed chunks while HA keeps its tools and identity
(`website/docs/user-guide/features/acp.md:28-60`). Its interesting part is custody of the editor's
MCP servers: on gateways advertising `acp-session-mcp-v1`, editor `mcpServers` belong to the
canonical session; the transport specification (arguments, env values, headers) is held **in
memory only**, durable session policy keeps a fingerprint and the selected schemas, and a changed
specification or secret refuses reattachment (`acp.md:62-80`;
`acp_adapter/gateway_server.py:369`). A retry is fingerprinted from text plus image bytes before
staging, so it never re-downloads an image (`acp_adapter/gateway_server.py:785-787`).

The API server is an OpenAI-compatible `/v1` on `127.0.0.1:8642` behind a Bearer `API_SERVER_KEY`,
which the adapter refuses to start without (`gateway/platforms/api_server.py:155, 1397-1428,
3907-3920`). Its real contribution is the idempotency contract
(`website/docs/user-guide/features/api-server.md:69-103`): a key is a **durable admission
identity** scoped to the authenticated profile and credential; an exact retry replays the original
answer; changing an identity field, or sending the key to another session, is `admission_conflict`
— 409, or on an open stream the last chunk with `finish_reason: "error"`. Delivery mode is not
part of the identity, so a retry may switch between JSON and `stream: true`. Terminal states stay
honest: `cancelled` and `failed` are never `"stop"`, and an iteration-budget stop is
`finish_reason: "length"` with `iteration_budget_exhausted`.

The hosted tier is two offers outside DA's boundary: a Tool Gateway folding search, image
generation, TTS and cloud browsers behind one Portal OAuth and billing them to the subscription,
and Hermes Cloud instances a local agent drives through the Portal's MCP server, with membership
re-checked on every call and create/destroy verbs reachable from a chat turn.

**Our state:** both absent and closed by rule — "`apps/web` is the first and only client; do not add
`apps/tui`", and "Do not add SSE or an HTTP RPC" (`da:AGENTS.md`). The idempotency problem is
solved one layer down: a submission with the same `requestId` returns the existing submission, and
a busy conversation refuses a second submit with `ConversationBusy` and writes nothing
(`da:packages/host-session/src/continue.ts:16-33`). Keep ACP's custody rule if DA ever accepts an
externally supplied tool server: fingerprint the spec, store the schemas, never the credentials,
refuse a changed spec.

## 10. Profiles, one home

A profile *is* a home directory; a directory under `~/.hermes/profiles/` is a profile only when it
carries an identity file (`config.yaml`, `.env`, `SOUL.md`, `profile.yaml`, `auth.json`,
`state.db`), and `-p <name>` scopes one command (`website/docs/user-guide/profiles.md:11`).
Isolation is enforced at every derived name — session-key namespace, hook registry, pairing store,
vault key, `state.db` — and two facts are shared on purpose: OAuth logins at the root `auth.json`,
because a copied single-use refresh token is "the same credential with two owners" and the first
refresh revokes the others (`profiles.md:105`), and nothing else. The stated failure of two
processes on one home is compounding memory writes (`profiles.md:15-19`).

**Our state:** one home, one process. `DURABLE_AGENTS_DATA_DIR` names it, and the host opens the
settings document *after* the data-directory lock (`da:docs/architecture.md`, host-settings row),
so the two-writer failure HA only documents is refused here. Reject: profiles separate tenants,
and DA's only tenancy is workspaces in one home — though a tool that can create or destroy a
billed resource must never be reachable from an unattended run.

## Candidates

Ranked by (severity × frequency) ÷ effort. Counts: adopt 0, improve 1, decide 3, diverge 3,
reject 10. Nothing scores **Adopt**: every mechanism here is absent in DA or built differently on
purpose. Pass-1 `GW-1` landed and left the table for `GW-8`.

**GW-2 · A wake that has nothing to say commits no answer** — Decide · S · risk: a model that learns
silence can swallow a real result. Difference: HA decides *delivery* after the record exists
(`gateway/response_filters.py:226-241`), so a silent turn still alternates in the transcript; the
decision keys on the current turn's persisted display kind, never a guessed one; a human message
gets a notice instead of vanishing; and a streamed prefix of a marker is held back so nothing is
shown and retracted (`:248-259`). DA: every settled job and subagent notice is committed as a
sourced user message (`da:packages/contracts/src/notices.ts:12-32`,
`da:apps/backend/src/job-notices.ts:121-155`), so the owner owes an answer to a fact the tool
result already stated, and there is no "not delivered" state for the assistant row
(`grep -rni 'silence' packages apps` → prose only). Files: the notice producers,
`da:packages/host-session-view/src/present.ts` (a quiet form), the entry vocabulary. Question:
host decision (a wake may be marked "may end silent") or model decision (a marker in the final
text)? HA needs both, which is why the machinery/`reply_expected` split exists.

**GW-8 · Clean the `details` channel's artifact** — Improve · S · risk: a cleaned artifact changes
what `read_tool_output` returns for a details spill, which a client render may rely on.
Difference: HA keeps one scrub for text leaving the process and fails **closed** — if the redactor
raises it returns a placeholder, never the raw text (`agent/redact.py:1780-1793`). DA's boundary
has two channels and cleans one: `details` is bounded by `boundDetails`
(`da:packages/host-tools/src/bound-results.ts:79-96`) but the spill text is
`JSON.stringify(result.details)` **uncleaned** (`:162-171`), saved to the same store
`read_tool_output` pages from. `terminal_read` puts the raw transcript in details
(`da:packages/host-tools/src/terminal.ts:655-661`, canonical by design per `:13`), so a
`GITHUB_TOKEN=` line the output channel masks returns verbatim once the result sits between the
inline cap and the details cap (`da:packages/contracts/src/settings.ts:314-319`: 24 000 bytes).
Files: `da:packages/host-tools/src/bound-results.ts` (clean the details JSON before it becomes the
spill), `redact.test.ts`, `apps/backend/src/tools/boundary.test.ts`.

**GW-3 · Credentials as handles** — Decide · L · risk: a store inside the host is a new attack
surface and a new durable file to migrate; scope creep beyond "the agent runs commands".
Difference: HA keeps the value out of tool results, logs, the session DB and every child argv,
returns only `{filled_fields, kind, origin}`, registers the exact bytes with the redactor *before*
injection, and states its own non-guarantees (`credential-vault.md:195-221`). The transferable
part is the shape, not the browser: a handle the model can name, resolution below the transcript,
a use binding checked twice. DA: `secret-path.ts` refuses paths and `jail.ts:196-220` starves the
child env, so the host's own key is already unreachable — pass 1 rated this higher than it now is.
Files: a new `da:packages/host-secrets` (or a `host-tools` seam), a `da:apps/backend/src/open/`
step, `da:packages/contracts/src/settings.ts`. Question: does DA hold a *user's* credential at
all, or stay at "refuse the path, never store, starve the env"?

**GW-4 · One operation over many connection targets** — Decide · M · risk: a state machine with no
consumer. Difference: HA states, per `(kind, from)`, exactly which actor may cause each
transition, so a card can only skip while the backend alone witnesses `connected`; a failed
catalog row resolves instead of holding the turn; settle has four reasons and no others
(`tools/connectors/contract.py:36-74`). DA: absent; the broker queues questions and settles one
head per session (`da:packages/host-interaction/src/decisions.ts:93-113`). Files:
`da:packages/host-interaction`, `da:packages/contracts/src` view facts, one `apps/backend/src/wire/`
read method. Question: does DSR-D1 grow an OAuth authorize step? Its row says stdio-only, so this
waits.

**GW-5 · Keep the reply derived from the committed log** — Diverge · — · risk: a later session
"fixes" this by adding a delivery ledger. HA needs one because a platform send is a separate,
lossy fact. DA's frame is a projection of the log, so a restart re-presents and nothing needs
redelivering (`da:packages/host-session-view/src/present.ts`). Do not add an obligation table.

**GW-6 · Keep relay committed, not mirrored** — Diverge · — · risk: someone ports
`mirror_to_session` and re-creates the assistant→assistant replay bug (HA must choose a role
because its mirror metadata dies at the SQLite boundary, `gateway/mirror.py:36-60`). DA writes
`da.agent-message` with a source and a `relay` form
(`da:packages/contracts/src/notices.ts:19-32`); the role question does not arise.

**GW-7 · The loopback + Origin check is the whole auth model** — Diverge · — · risk: a later
"hardening" pass adds tokens and implies the socket is safe to expose.
`da:packages/host-gateway/src/network.ts:5-34` is load-bearing, not incidental: a browser applies
no same-origin policy to WebSockets, so loopback alone would let any page act as the local
principal. Keep the bind, the peer check, the Origin check, the 4 MiB frame cap and the 32
in-flight cap together; add no port, no proxy, no second listener.

## Landed since pass 1

| id | commit | The contract it now honours |
| --- | --- | --- |
| GW-1 | `f4c91b0` | Clean before measure: invisible characters stripped and secret shapes masked on every model-facing result *before* the cap is computed, so the artifact holds what the model read (`da:packages/host-tools/src/bound-results.ts:141-152`, `result-text.ts:44-53`); five named rules mask only the captured value, outer rule first (`redact.ts:96-171`); false positives are named, not compiled away (`redact.ts:46-67`); `read`/`read_tool_output` keep their window and get the strip without redaction (`bound-results.ts:113-132`); the exact-value registry is typed and empty (`redact.ts:85`). |

The boundary is the tool-result wrap, last in the factory
(`da:packages/host-tools/src/index.ts:787-797`), ahead of the commit, not at the log formatter or
the renderer. The wrap has a second channel: `GW-8`.

## Rejected

| Mechanism | One line |
| --- | --- |
| 26 platform adapters and the plugin path | DA has one client and one localhost transport: the browser is the only ingress |
| Allowlists, DM pairing, admin tiers | one client and one localhost transport, so there is no second principal to admit |
| Delivery ledger, dead-target registry, flood backoff | one client and one localhost transport: a reply is re-presented from the log, never re-sent |
| Circuit breaker, watchdog, systemd/launchd units | one client and one localhost transport; host self-reload is shipped and DSR-18 owns the exit signal |
| Cross-session mirror | one client and one localhost transport; a relay is a committed entry, not a role-chosen mirror |
| MCP `sampling` on by default | a server spending DA's model key with no per-server budget |
| Voice: STT chain, streaming TTS, voice channels | new dependencies and an audio surface for a page that can speak text itself |
| ACP editor server | a second client by definition; `AGENTS.md` fixes `apps/web` as the only one |
| OpenAI-compatible API server | an HTTP RPC and SSE beside the Chord socket |
| Profiles, hosted accounts, billing | tenancy by another name, and no account exists to bill |

## Open questions

1. `GW-2`: silence as a host decision or a model decision? HA needs both — machinery turns *and*
   `reply_expected is False` — because a room can carry a human message that must not vanish.
2. `GW-8`: is `details` model-visible for the "logged ⟺ visible" rule, or client-only? Either way
   the artifact must be cleaned, because `read_tool_output` makes it visible.
3. `GW-3`: does DA hold a *user's* credential now that the child env is starved? No closes this as a
   rule; yes makes it the largest row on the page.
4. Redaction is lossy: `GW-1` landed a mask in a log that is also the export and the FTS source, so
   DA has answered "yes, a mask is acceptable". `GW-3`'s handle would only make it exact.

## Where HA's docs and code disagree

| Claim | Doc | Code |
| --- | --- | --- |
| Where the relay contract lives | `relay.md:36` names `docs/relay-connector-contract.md` | the repo has no top-level `docs/`; the file is `website/docs/developer-guide/relay-connector-contract.md` |
| MCP tool-call timeout | `mcp-config-reference.md:50` gives `timeout` as "default: `300`" | resolution is per-server → `timeouts.mcp.tool_call` → 300 (`tools/mcp_tool_common.py:41-58`), a global layer the table does not name |

Nothing else in scope disagreed when measured; two doc omissions (the ledger's third marker, the
`supported_ops` legacy default) are stated in code and here, not there.

## Sources

| File | Lines that matter |
| --- | --- |
| `gateway/platforms/base.py` | 1802 class; 1928-1930 `MAX_MESSAGE_LENGTH` fallback; 2453-2457 adapter key derivation; 4704 `build_source` |
| `gateway/platforms/ADDING_A_PLATFORM.md` | 5-59 plugin path and hooks; 104-118 required methods; 130 prompts degrade to text |
| `plugins/platforms/{telegram,discord,slack,email}/adapter.py` | 466 / 1184 / 998 / 47 — per-platform caps; telegram 3519, 3670-3690 UTF-16 split |
| `gateway/session.py`, `gateway/platforms/event.py` | 678-697 namespace and participant; 699-745 `build_session_key`; 67 class; 100-135 field set, `edit_revision` |
| `gateway/pairing.py`, `gateway/run_inbound_unauthorized.py` | 1-8 contract; 28-36 constants; 62-74 allowlist write; 462 hash; 502-530 approve; 634-650 lockout; refusal 1-12, 22-28, 53-66, 86-113 |
| `gateway/delivery.py`, `gateway/delivery_ledger.py`, `gateway/response_filters.py` | 39-46/344 partial delivery; 1-12 states; 33-36 caps; 37-50 markers; 59-60 backoff; 62-68 flood; 216-241 silence rule; 248-259 hold-back |
| `gateway/mirror.py`, `gateway/platforms/webhook.py` | 36-60 role rule; 71-73 warning; 100-125 lookup refusal; webhook 236 TTL, 384-390 store, 723-732 duplicate skip |
| `gateway/relay/{descriptor,auth,adapter}.py`, `gateway/platforms/api_server.py`, `tools/mcp_tool_schema.py` | 15-50 descriptor; 8, 34-40 upgrade TTL; 1600-1603 no credential; api 155 port, 1397-1428, 3907-3920; schema 153-183 |
| `tools/mcp_tool_handlers.py` | 53-58 hint; 60-73 approval key; 134-136 gate; 193-196 fail-closed; 356-380, 701-713 replay |
| `tools/mcp_tool_{registration,server_run,common,transport,config}.py`, `tools/connectors/{contract,managed,mcp}.py` | 39-49 trust; 268-276 sampling; 41-58 timeout; 189-232 era; 618-668 transport; 229-234 env; 600-608 fail-closed; connectors 12-74 states, 22-30 watch, 25-33 consent |
| `agent/vault_store.py`, `agent/redact.py`, `tools/browser_vault_tool.py` | 1-18 design; 265-320 key and Fernet; redact 1-6 mask policy, 44-90 registry, 1474-1500, 1780-1793 egress; vault tool 1-27, 242-263 origin guard, 283, 504-511, 642-645 |
| `acp_adapter/gateway_server.py` | 369 `acp-session-mcp-v1` gate; 785-787 submit fingerprint |
| `website/docs/user-guide/messaging/index.md` | 133-157 silence; 386-400 default deny; 430-470 bots and admin tiers; 866-875 circuit breaker |
| `website/docs/user-guide/messaging/{relay,webhooks}.md` | 15-30 relay properties; 36 stale path; 82-91 route keys; 302-305 `X-Gitlab-Token`; 430-431 status codes |
| `website/docs/reference/mcp-config-reference.md` | 44-70 server keys; 72 trust; 90 `${VAR}`; 118-155 filtering; 260-292 mTLS; 335-436 OAuth |
| `website/docs/user-guide/features/credential-vault.md` | 107-113 cards and headless refusal; 123-175 key custody; 195-221 non-guarantees |
| `website/docs/user-guide/features/{api-server,acp}.md`, `user-guide/profiles.md` | 69-103 idempotency; 28-60 toolset; 62-80 editor MCP custody; 11 identity files; 15-19 one-writer caution; 105 shared OAuth |
| `website/docs/developer-guide/{gateway-internals,relay-connector-contract}.md` | 95-105 paused and unknown admissions; 286-299 native HTTP grant; 783 relay frames; 1-85 handshake and descriptor |
