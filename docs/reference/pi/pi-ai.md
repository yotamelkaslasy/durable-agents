# `@earendil-works/pi-ai`

> Provider-neutral LLM client: one message, stream and usage shape over every provider, each provider owning its catalog, auth and wire implementation.

- Package: `@earendil-works/pi-ai` `1.7.0` (upstream `packages/ai/package.json`).
- Source: published 1.7.0 tarball; [immutable upstream](https://github.com/earendil-works/pi/tree/fb0fe823539f6d04850f6e34748c01f01f212e1f). The 1.7.0 section is current; earlier deltas and 1.3.0 line citations are history.
- Status in durable-agents: **pinned dependency at 1.7.0**. The Node backend and host-side packages use it (`apps/backend/package.json`, `packages/host-session-view/package.json`); `apps/web` does not import it. The host configures the OpenRouter provider only.

## 1.7.0 update

Evidence: the published 1.6.0→1.7.0 `dist/providers/data/openrouter.json` and declarations.

- The OpenRouter chat catalog moves from 417 to 415 ids: 11 added and 13 removed. Removed ids include
  `moonshotai/kimi-k2-thinking`, `mistralai/mistral-medium-3`, `mistralai/mistral-medium-3.1` and
  `xiaomi/mimo-v2.5`; a session storing one reaches the existing failed-run/`no_model` path, never a
  substitute model. Ten context windows and seventeen maximum-output limits change; no thinking levels
  change.
- The host default `anthropic/claude-sonnet-4.6` keeps `anthropic-messages`, 1,000,000 context and
  128,000 maximum output tokens, so the pinned output-margin vectors and the saved-default migration are
  unchanged.
- Provider runtime changes are SDK-internal (Anthropic/Bedrock/Gemini/Copilot request fixes and the
  install-telemetry removal below); no imported name or argument shape this host uses changes.

## 1.6.0 update

Evidence: published 1.5.2→1.6.0 declarations, provider JavaScript and catalog JSON;
[immutable AI source](https://github.com/earendil-works/pi/tree/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/ai).

- The host's root imports remain available. Retries now classify connection-closed and bare Node
  socket errors as retryable; host retry limits and the OpenRouter output-clamp policy do not change.
- Strict unknown-type schemas fall back; Anthropic preserves `additionalProperties`; non-OpenAI
  completions default to system rather than developer role. These are SDK changes, not new providers.
- The OpenRouter chat catalog grows from 403 to 417: 12 models removed, 26 added. Shared-model API
  routing is unchanged; `~google/gemini-flash-latest` gains `xhigh`. Seventeen context windows and
  twenty-six maximum-output limits change. Supported levels come from the shipped helper, not a
  host-maintained list.
- The host default `anthropic/claude-sonnet-4.6` remains `anthropic-messages`, with 1,000,000 context
  and 128,000 maximum output tokens. Existing saved-default migration and stored-session model policy
  remain owned by the host; this bump does not rewrite session routes or change reasoning defaults.

## 1.5.1/1.5.2 update (history)

Evidence: the `v1.5.2` `.d.ts` diff and `dist`. No export or member this host imports was removed; the full
workspace typecheck and test suite pass. What reaches this host:

- **OpenRouter output limit changes compaction, and the boundary is pinned.** For the real default model
  (`anthropic/claude-sonnet-4.6`: `contextWindow` 1,000,000, `maxTokens` 128,000) `clampMaxTokensToContext()`
  now computes `margin = max(4096, ceil(0.15 * estimated input))` and `room = window - input - margin`;
  when `room < 32768` it re-clamps `room = min(32768, window - input - 4096)`, and the result is
  `min(maxTokens, max(1, room))`. At an 800k-token estimate that is 80,000: 1.5.0 returned 128,000 there,
  and a 15% input undercount then overflowed the window (920k + 128k > 1M), firing an early overflow
  compaction; 1.5.2 returns 80,000 and 920k + 80k fits. A regression test hardcodes the exact outputs at
  750k/760k/800k/841k/842k/900k/964k/995904/996k token estimates and asserts `buildBaseOptions` puts the
  same clamp on the request path:
  [apps/backend/src/openrouter-output-margin.test.ts](../../../apps/backend/src/openrouter-output-margin.test.ts).
  The test ties the clamp to pi-durable's `contextWindow - reserveTokens` blocking trigger and the overflow
  compaction path. The host passes no explicit `maxTokens`, so this is the one behavioral change in the
  bump that can move a compaction boundary.
- **Anthropic strict-tool rejections are cached per `sessionId`** (`strict-tool-limits` module). A rejected
  `strict: "prefer"` tool no longer costs one 400 per turn.
- **Anthropic message threads** are on by default when the base URL is `api.anthropic.com`;
  `compat.supportsMessageThreads` toggles them, and the adapter falls back to a full request after
  compaction or a tool-list change. The host's OpenRouter base URL does not match, so this default does not
  fire here. Non-strict Anthropic schemas keep root `$defs`/`definitions`, which matters for widened
  TypeBox and MCP-shaped tools.
- **OpenAI-compatible sessions** no longer send `"tools": []` when tools were used earlier and are now
  disabled; new compat flags are `requiresToolsWithToolHistory`, `requiresNonNullAssistantContent` and
  `promptCacheKeyMode`.
- **Retries and headers:** a provider stream reported as cut short after the reply began now retries; the
  `session-id` affinity header spelling is fixed; Sonnet 5 no longer sends `temperature`.
- **Catalog:** the OpenRouter chat catalog grows from 388 to 403 models. `anthropic/claude-sonnet-4.6`
  (the host default) remains. Every model present in both catalogs returns the same
  `getSupportedThinkingLevels()` array. Nine models were removed and twenty-four added.
- **Idle cache warming** arrives as `./cache-warming`; the CLI-layer `cacheWarming: "idle"` default does not
  apply because this host does not run the Pi CLI.

## 1.5.0 update (history)

Evidence: upstream `packages/ai/CHANGELOG.md` and the `v1.5.0` package types. This app's imports are
`createModels`/`MutableModels`, the OpenRouter provider, message/usage types, and the faux provider used by
tests; nothing here imports TypeBox from pi-ai or calls the low-level validators.

- **The main entry no longer re-exports TypeBox** (`Type`, `Static`, `TSchema`), and `typebox` is no
  longer a dependency. `Tool.parameters` is any JSON Schema object (`Tool<TParameters extends object>`);
  `validateToolCall()`/`validateToolArguments()` validate with pi-schema and apply its coercion to every
  schema, including plain JSON Schema tools (MCP), so numeric strings, `null` for a required string and a
  single value where an array is expected now convert before validation. Error text is pi-schema's
  (`- edits.0.oldText: missing`, `- limit: expected number, got string`). `StringEnum()` returns a
  pi-schema `Schema<T>` with the same JSON; the model and compat schemas are rebuilt on pi-schema and
  `ProviderCompat` is exported. In this repo TypeBox stays the builder and `jsonSchema()` is the one
  widening at a pi-ai/Chord/Durable boundary; Durable owns tool-argument validation, so the app does not call
  these validators directly.
- **Streamed tool-call arguments are parsed incrementally:** `StreamingJsonParser` and
  `ToolCallArgumentsStream` are new, every provider uses them, and the faux provider now streams partial
  `toolcall_delta` arguments. `appendGrammarToolInputJsonDelta()` takes the delta (not the whole input so
  far) and no longer closes the input; use `closeGrammarToolInputJson()`. The app does not use constrained
  sampling.
- **Usage gains `Usage.cost.totalFromProvider`** to distinguish provider-billed totals from catalog
  estimates; combined usage is provider-reported only when every part is. Additive for consumers that read
  `Usage.cost`.
- **Pi-messages terminal events gain `responseModel`**, preserving the concrete model a provider reports when
  a virtual model was requested.
- **Model catalog moves to models.dev v2.** Realtime and image-only models are no longer offered as chat
  models; newer OpenAI and Google chat models are included; the default OpenAI model (also after ChatGPT
  sign-in) is `gpt-6.1-sol` instead of `gpt-5.5`. GPT-6.1 Terra is added for OpenAI, Azure OpenAI Responses
  and OpenAI Codex with tool search, mid-conversation thinking-level changes, thinking `off` (Codex 500K
  context). This app names no model id in source; `/model` reads the catalog at runtime.
- **Device-code auth:** providers can set `openBrowserOnConfirm: false` / `copyCodeOnConfirm: false` on
  device-code flows. Additive.

## 1.4.0 update

Evidence: upstream `packages/ai/CHANGELOG.md`, `packages/ai/README.md`, and source under
`packages/ai/src/` at `v1.4.0`. The detailed API descriptions below remain a 1.3.0 baseline except
where this delta updates them.

- **Request telemetry option:** `telemetryContext` is removed and replaced by
  `telemetry?: TelemetrySpan`. Pass the parent span, not the adapter. This matches Chord's new
  explicit `Context.telemetry` and Pi Durable's context forwarding.
- **Client identity:** `createModels({ identity })` sets defaults, while a request-level `identity`
  can override the User-Agent and provider attribution headers. `withClientIdentity()` applies the
  identity to a host-supplied `Models` or `MutableModels`. Attribution is supported for OpenRouter,
  NVIDIA NIM, and OpenCode. Pi Durable's default identity now adds Pi attribution unless the Harness
  identity overrides it.
- **User-Agent change:** default format is now `pi/<version> (<platform>; <runtime>; <arch>)`.
  `getPiUserAgent()` and `@earendil-works/pi-ai/utils/pi-user-agent` are removed; use
  `formatUserAgent()`.
- **Transcript-tool resolution:** `resolveTranscriptTools()` now takes
  `"none" | "additions" | "changes"` instead of a boolean. `anchorsAdditions` is replaced by
  `foldedSystemMessages`, which counts the leading system messages folded into `requestTools`.
- **AI instrumentation:** `AI_TELEMETRY_SCHEMA` and the request/poll spans and metrics were added.
  Request telemetry records content-free event/block/usage facts; provider failures use
  `provider_error`, while cancellation retains `ok` with `stop: "aborted"`. The backend records this
  family by default; `AI_TELEMETRY_SCHEMA=false` filters it out.
- Other additions include classifier image input and client identity helpers. The pi coding-agent
  release notes' compaction-summary and worker-queue fixes are not pi-ai library changes.

The app's `identity: { attribution: null }` setting disables provider attribution. It does not
disable or customize pi-ai's default User-Agent.

## What it is

- Four nouns. `Models` is a mutable collection of providers and the request entry point (`src/models.ts:255`). `Provider` is the runtime unit: id, auth, catalog, stream entry points (`src/models.ts:155`). A wire **API implementation** (`src/api/*.ts`) converts normalized messages to one vendor protocol (`src/types.ts:311`). A generated **catalog** maps model ids to metadata and an api id.
- Two dispatch keys. `Models.stream` normalizes the caller's `Context`, resolves auth, then dispatches on `model.provider`; the provider dispatches on `model.api` to a single implementation or an api map (`src/models.ts:883`, `src/models.ts:1078`). OpenRouter is the mixed case: it serves both `anthropic-messages` and `openai-completions` (`src/providers/openrouter.ts:80`).
- Message model is plain JSON. `Message` is `SystemMessage | UserMessage | AssistantMessage | ToolResultMessage` (`src/types.ts:644`). Content blocks are `TextContent`, `ThinkingContent`, `ImageContent` and `ToolCall` (`src/types.ts:414`). Provider replay bytes live in opaque string fields: `textSignature`, `thinkingSignature`, `thoughtSignature`, `argumentsError` (`src/types.ts:417`, `src/types.ts:423`, `src/types.ts:441`, `src/types.ts:448`).
- Tool results are first-class messages, not strings: `ToolResultMessage` carries text/image content, `isError`, optional `details`, optional nested-call record and an optional tool-local `usage` (`src/types.ts:625`). `details` is JSON-typed, so a host can attach structured UI payloads.
- The stream is the API. `models.stream` returns an `AssistantMessageEventStream` synchronously and encodes **every** failure as an event: setup failures may be a lone `error`, failures after generation start are `start ... error`, success is `start ... done` (`src/types.ts:790`, `src/api/lazy.ts:46`). `complete` is `stream(...).result()` (`src/models.ts:899`). Direct API `streamSimple` calls can throw synchronously on missing auth; the `Models` path never does (`src/types.ts:384`).
- Auth is provider-owned data: at least one of `ProviderAuth.apiKey` / `oauth`, resolved per request as explicit `apiKey` -> stored credential -> ambient env / AWS profile / ADC (`src/auth/types.ts:252`, `src/auth/resolve.ts:46`). Credential stores have one write path, `modify`, so OAuth refresh is serialized (`src/auth/types.ts:65`).
- Accounting is per-response. `Usage` has `input`, `output`, `cacheRead`, `cacheWrite`, optional `cacheWrite1h`, optional `reasoning` (a subset of `output`), `totalTokens`, and a computed `cost` (`src/types.ts:451`). `calculateCost` applies catalog tiers and bills Anthropic 1h cache writes at 2x base input (`src/models.ts:1206`).
- Two coarse token helpers. `estimateContextTokens` anchors on the last assistant `usage` and estimates the rest at 3.5 chars/token (`src/utils/estimate.ts:15`, `src/utils/estimate.ts:97`). Output limits are clamped to the window by `clampMaxTokensToContext` — since 1.5.2 a `max(4096, 15% of estimated input)` margin with a 32,768-output-token floor near a full window, pinned by [the regression test](../../../apps/backend/src/openrouter-output-margin.test.ts).
- Deliberately absent: tool execution, permissions, compaction, session storage, retries across turns, agent loops. `pi-durable` and the host own those.

## When to use it / when not

- Use it in the Node backend for every model call: model listing, streaming completions, usage and cost, abort, thinking levels.
- Use `providers/openrouter` in production; `OPENROUTER_API_KEY` is the only provider key the host reads (`src/providers/openrouter.ts:68`, `src/env-api-keys.ts:100`).
- Use `fauxProvider` for backend tests and child-process fixtures; it needs no key, network or credential store (`src/providers/faux.ts:704`).
- Do not call models from the browser. The web app never imports this package; it receives stream events over Chord. Browser use would require shipping keys or an injected credential store (`packages/ai/README.md:1609`).
- Do not expect tool execution or compaction. `validateToolCall` only validates; the loop is the host's (`src/utils/validation.ts:302`). Overflow detection is a classifier, not a compactor: `isContextOverflow` returns a boolean (`src/utils/overflow.ts:137`).
- Do not use `compat` in new code. It is the deprecated global API plus built-in registration and imports the full catalog surface (`src/index.ts:4`, `src/compat.ts:200`).
- Image generation and classification APIs exist on the same collection (`src/models.ts:960`, `src/models.ts:978`) but this repo does not use them.

## Entrypoints

Declared in `packages/ai/package.json:13-50`. No `./bedrock` export.

| Subpath | Source | Runs in |
|---|---|---|
| `.` | `src/index.ts` | Node and browser. Core only: types, `Models`, auth types, event stream, validation, faux, session resources, TypeBox re-export. No catalogs, factories or SDKs, but it eagerly imports TypeBox (`src/index.ts:1`, `packages/ai/README.md:1651`). |
| `./models` | `src/models.ts` | Both. Collection runtime without TypeBox, catalogs or SDKs (`src/models.ts:998`). The backend imports `getSupportedThinkingLevels` from here. |
| `./compat` | `src/compat.ts` | Both. Deprecated global API; registers all built-in API implementations and imports the catalog surface (`src/compat.ts:200`). |
| `./providers/*` | `src/providers/<id>.ts` | Both except Bedrock. One factory per provider; imports that catalog and a lazy api wrapper only (`src/providers/openrouter.ts:62`). |
| `./api/*` | `src/api/<api-id>.ts` | Adapter-specific. Direct import loads the vendor SDK immediately; `api/<id>.lazy` defers it to first request (`src/api/lazy.ts:74`). |
| `./utils/*` | `src/utils/*.ts` | Both. Helpers; `estimate`, `retry`, `overflow` and `transcript` are consumed as subpaths. |
| `./oauth` | `src/oauth.ts` | Node. Type-only OAuth declarations for extensions; not the login implementation. |
| `./bedrock-provider` | `src/bedrock-provider.ts` | Node only. Bedrock implementation module for single-file bundles. |
| `./bun-oauth` | `src/bun-oauth.ts` | Bun/Node. `registerBunOAuthFlows()`. |
| bin `pi-ai` | `src/cli.ts` | Node. Interactive login/list CLI, not the library API. |

- `sideEffects` lists `./dist/compat.js`, `./dist/images.js` and the image registrations (`packages/ai/package.json:8`).
- Engines: `node >= 22.19.0` (`packages/ai/package.json:98`).

## API surface

Collection, providers, catalog:

| Export | Kind | What it does | Source |
|---|---|---|---|
| `createModels` | fn | Builds a `MutableModels`; inject `credentials`, `modelsStore`, `authContext`. | `src/models.ts:998` |
| `Models` / `MutableModels` | type | Sync catalog reads, async auth, `stream`/`complete`/`streamSimple`/`completeSimple`, deferred ops, images, classify, `refresh`, login/logout. | `src/models.ts:255`, `src/models.ts:366` |
| `Provider` | type | Auth + catalog + stream dispatch + optional image/classifier ops. | `src/models.ts:155` |
| `createProvider` | fn | Builds a provider from `{id, auth, models, api \| images \| classifiers, fetchModels}`. | `src/models.ts:1047`, `src/models.ts:1002` |
| `ModelsError` | class | Typed failure (`provider`, `stream`, `auth`, `oauth`, `model_source`, `model_validation`). | `src/auth/resolve.ts:5` |
| `hasApi` | fn | Narrows `AnyModel` to `Model<TApi>` by api id. | `src/models.ts:1202` |
| `getModelType` / `isModelType` | fn | `type ?? "chat"` and narrowing. | `src/utils/model-operations.ts:18`, `src/utils/model-operations.ts:23` |
| `calculateCost` | fn | Prices `Usage` from catalog rates, tiers and the 1h cache rule. | `src/models.ts:1206` |
| `getSupportedThinkingLevels` / `clampThinkingLevel` | fn | Model's allowed levels; snap a requested level. | `src/models.ts:1230`, `src/models.ts:1241` |
| `modelsAreEqual` | fn | Type + id + provider comparison. | `src/models.ts:1266` |
| `Model` / `AnyModel` / `BaseModel` | type | Catalog entry shapes. | `src/types.ts:839`, `src/types.ts:898`, `src/types.ts:825` |
| `RefreshModelsContext` | type | Dynamic-catalog refresh contract; `baseUrl` is 1.2.0+. | `src/models.ts:80` |
| `ModelsStore` / `InMemoryModelsStore` | type/class | Persisted dynamic catalogs. | `src/models-store.ts:22`, `src/models-store.ts:28` |
| `builtinModels` / `builtinProviders` / `getBuiltinModel` | fn | Whole-catalog entry point (`./providers/all`); heavy, imports every factory. | `src/providers/all.ts:184`, `src/providers/all.ts:136`, `src/providers/all.ts:62` |
| `openrouterProvider` / `personalizeOpenRouterCatalog` | fn | OpenRouter factory; key-scoped catalog narrowing. | `src/providers/openrouter.ts:62`, `src/providers/openrouter.ts:24` |

- `models.generated.ts` is generated from `scripts/generate-models.ts`; never edit it (`src/models.generated.ts:1`). Per-provider wrappers live in `src/providers/<id>.models.ts`; OpenRouter's is `src/providers/openrouter.models.ts`.

Messages, requests, stream:

| Export | Kind | What it does | Source |
|---|---|---|---|
| `Context` | type | `{systemPrompt?, messages, tools?}`. | `src/types.ts:771` |
| `TranscriptContext` | type | Branded normalized request; only `normalizeContext` produces it. | `src/types.ts:785`, `src/utils/transcript.ts:30` |
| `SystemMessage` / `UserMessage` / `AssistantMessage` / `ToolResultMessage` | type | Transcript union members. Assistant carries `api`, `provider`, `model`, `usage`, `stopReason`, `errorMessage`, `diagnostics`, `durationMs`. | `src/types.ts:546`, `src/types.ts:564`, `src/types.ts:570`, `src/types.ts:625` |
| `ToolCall` | type | `id`, `name`, `arguments: JsonObject`, optional `thoughtSignature`/`namespace`/`argumentsError`. | `src/types.ts:436` |
| `Usage` / `StopReason` | type | Accounting; `pending \| stop \| length \| toolUse \| error \| aborted \| deferred`. | `src/types.ts:451`, `src/types.ts:474` |
| `AssistantMessageEvent` | type | 12-variant protocol: `start`, text/thinking/toolcall `*_start \| delta \| end`, `done`, `error`. | `src/types.ts:806` |
| `AssistantMessageEventStream` / `EventStream` / `createAssistantMessageEventStream` | class/fn | Async iterable + `result()`; times the final message (`durationMs`). | `src/utils/event-stream.ts:97`, `src/utils/event-stream.ts:26`, `src/utils/event-stream.ts:133` |
| `lazyStream` / `lazyApi` | fn | Sync-return stream with async setup behind it; wraps dynamic imports. | `src/api/lazy.ts:46`, `src/api/lazy.ts:74` |

- `models.stream` / `complete` / `streamSimple` / `completeSimple` are the four request methods (`src/models.ts:883`, `src/models.ts:899`, `src/models.ts:907`, `src/models.ts:916`).
- Cancellation is a `StreamOptions.signal`; aborted turns end with `stopReason: "aborted"` and keep partial content and usage (`src/types.ts:158`, `packages/ai/README.md:1099`).
- `durationMs` is measured by the stream itself from creation to the terminal message; a message that started elsewhere (deferred fetch) stays untimed (`src/utils/event-stream.ts:115`, `src/types.ts:600`).

Tools and validation:

| Export | Kind | What it does | Source |
|---|---|---|---|
| `Tool` | type | `{name, description, parameters: TypeBox schema, constrainedSampling?}`. | `src/types.ts:754` |
| `validateToolCall` / `validateToolArguments` | fn | Coerce, drop optional nulls, validate against the TypeBox schema; throws a path-formatted message. | `src/utils/validation.ts:302`, `src/utils/validation.ts:317` |
| `parseStreamingJson` | fn | Best-effort partial JSON for streamed deltas; never throws. | `src/utils/json-parse.ts:129` |
| `parseToolCallArguments` | fn | Final arguments parse; malformed input yields `{}` plus `argumentsError`. | `src/utils/json-parse.ts:106` |
| `repairJson` / `parseJsonWithRepair` | fn | Repairs control chars and invalid escapes before parse. | `src/utils/json-parse.ts:33`, `src/utils/json-parse.ts:86` |
| `StringEnum` | fn | String enum schema Google accepts. | `src/utils/typebox-helpers.ts:14` |

- The adapters use `parseStreamingJson` while deltas arrive and `parseToolCallArguments` when the block closes, e.g. Anthropic at `src/api/anthropic-messages.ts:798` and `src/api/anthropic-messages.ts:839`.
- `toolcall_end` is complete but **not** schema-validated; call `validateToolCall` before executing (`packages/ai/README.md:666`).

Auth:

| Export | Kind | What it does | Source |
|---|---|---|---|
| `ProviderAuth` / `ApiKeyAuth` / `OAuthAuth` | type | Provider auth contract: resolve; login/refresh/toAuth. | `src/auth/types.ts:252`, `src/auth/types.ts:170`, `src/auth/types.ts:221` |
| `CredentialStore` / `InMemoryCredentialStore` | type/class | One credential per provider; `modify` is the only write path. | `src/auth/types.ts:65`, `src/auth/credential-store.ts:9` |
| `AuthContext` / `AuthResult` | type | Env and file probes; resolved auth + `source` label. | `src/auth/types.ts:97`, `src/auth/types.ts:104` |
| `resolveProviderAuth` / `refreshStoredOAuthCredential` | fn | Internal (not exported): the resolution tree and the locked refresh that `Models` uses. | `src/auth/resolve.ts:33`, `src/auth/resolve.ts:119` |
| `envApiKeyAuth` / `lazyOAuth` | fn | Standard key auth; lazily loaded OAuth. | `src/auth/helpers.ts:9`, `src/auth/helpers.ts:40` |
| `getEnvApiKey` | fn | Legacy env lookup, reachable only via `./compat`; not used by the `Models` path. | `src/env-api-keys.ts:153` |

Accounting and failure helpers:

| Export | Kind | What it does | Source |
|---|---|---|---|
| `isContextOverflow` / `isRecoverableLength` | fn | Classify overflow and context-truncated length stops. | `src/utils/overflow.ts:137`, `src/utils/overflow.ts:179` |
| `retryAssistantCall` / `isRetryableAssistantError` / `retryDelayMs` / `RetryPolicy` | fn/type | Turn-level retry with backoff; provider text classification. | `src/utils/retry.ts:196`, `src/utils/retry.ts:257`, `src/utils/retry.ts:133`, `src/utils/retry.ts:121` |
| `estimateContextTokens` / `estimateMessageTokens` / `calculateContextTokens` | fn | Token estimation; subpath only (`utils/estimate`). | `src/utils/estimate.ts:97`, `src/utils/estimate.ts:46`, `src/utils/estimate.ts:18` |
| `cleanupSessionResources` / `registerSessionResourceCleanup` | fn | Process-wide cleanup for pooled provider resources. | `src/session-resources.ts:12`, `src/session-resources.ts:5` |

- `resolveProviderAuth` and `refreshStoredOAuthCredential` are internal; hosts get the same behavior through `ProviderAuth` on the provider and a `CredentialStore` / `AuthContext` passed to `createModels`.
- `estimate*`, `retryProviderRequest` (`src/utils/provider-retry.ts`) and `transformMessages` (`src/api/transform-messages.ts:91`) are **not** root exports; import the subpaths.
- Internal: the api-registry and global dispatch exist only under `compat` (`src/compat.ts:128`); the built-in generated catalogs are not exported from the root.

Faux provider (tests):

| Export | Kind | What it does | Source |
|---|---|---|---|
| `fauxProvider` | fn | Scripted in-memory provider as a real `Provider`. | `src/providers/faux.ts:704` |
| `fauxAssistantMessage` / `fauxText` / `fauxThinking` / `fauxToolCall` | fn | Content builders. | `src/providers/faux.ts:78`, `src/providers/faux.ts:54`, `src/providers/faux.ts:58`, `src/providers/faux.ts:62` |
| `FauxResponseStep` / `FauxProviderState` | type | A message or a factory(`context, options, state, model`); call counters. | `src/providers/faux.ts:116`, `src/providers/faux.ts:103` |
| `setResponses` / `appendResponses` / `getPendingResponseCount` | fn | Replace, append or inspect the response queue. | `src/providers/faux.ts:682`, `src/providers/faux.ts:685`, `src/providers/faux.ts:688` |

- Usage is estimated at ~1 token per 4 characters; `sessionId` plus `cacheRetention` simulates prompt-cache reads/writes (`src/providers/faux.ts:245`).
- An empty queue is a normal `error` message, not a throw: `No more faux responses queued` (`src/providers/faux.ts:530`).
- `tokensPerSecond` paces delta delivery; without it every chunk is emitted on its own microtask (`src/providers/faux.ts:348`).

## Minimal example

Offline, executed. It builds a collection whose only provider is scripted, streams a tool call, validates it, feeds the result back and reads usage and `durationMs`. This is the shape the backend tests use.

```ts
import {
  createModels, fauxProvider, fauxAssistantMessage, fauxText, fauxThinking, fauxToolCall,
  Type, validateToolCall, isContextOverflow, cleanupSessionResources,
} from "@earendil-works/pi-ai";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";

const faux = fauxProvider({ provider: "mock", api: "mock", models: [{ id: "mock-1", name: "Mock", reasoning: true }] });
const models = createModels({
  authContext: {
    env: async (name) => { throw new Error("test must not read " + name); },
    fileExists: async () => false,
  },
});
models.setProvider(faux.provider);
const model = faux.getModel();

const tools = [{ name: "echo", description: "Echo text", parameters: Type.Object({ text: Type.String() }) }];
const context = {
  systemPrompt: "You are a test agent.",
  messages: [{ role: "user", content: "Call echo with hello", timestamp: Date.now() }],
  tools,
};

// Turn 1: one streamed tool call.
faux.setResponses([
  fauxAssistantMessage([fauxThinking("Need the echo tool."), fauxToolCall("echo", { text: "hello" })], { stopReason: "toolUse" }),
]);
const events = [];
let validated;
const stream = models.stream(model, context);
for await (const event of stream) {
  events.push(event.type);
  if (event.type === "toolcall_end") validated = validateToolCall(tools, event.toolCall);
}
const first = await stream.result();
console.log("EVENTS:", [...new Set(events)].join(" | "));
console.log("TURN1:", first.stopReason, "| durationMs:", first.durationMs, "| usage:", JSON.stringify(first.usage));
console.log("VALIDATED:", JSON.stringify(validated), "| levels:", getSupportedThinkingLevels(model).join(","));

// Turn 2: feed the tool result back and complete with a reasoning level.
context.messages.push(first);
context.messages.push({
  role: "toolResult", toolCallId: first.content.find((b) => b.type === "toolCall")!.id, toolName: "echo",
  content: [{ type: "text", text: "hello" }], isError: false, timestamp: Date.now(),
});
faux.setResponses([fauxAssistantMessage([fauxText("Echo returned hello.")])]);
const second = await models.completeSimple(model, context, { reasoning: "high" });
console.log("TURN2:", second.content.map((b) => (b.type === "text" ? b.text : "")).join(""), "| stop:", second.stopReason);
console.log("COST:", JSON.stringify(second.usage.cost), "| overflow:", isContextOverflow(second, model.contextWindow));
console.log("PENDING:", faux.getPendingResponseCount(), "| callCount:", faux.state.callCount);
cleanupSessionResources();
```

Executed (exit 0) - exact command and output:

```text
EVENTS: start | thinking_start | thinking_delta | thinking_end | toolcall_start | toolcall_delta | toolcall_end | done
TURN1: toolUse | durationMs: 1 | usage: {"input":49,"output":11,"cacheRead":0,"cacheWrite":0,"totalTokens":60,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}}
VALIDATED: {"text":"hello"} | levels: off,minimal,low,medium,high
TURN2: Echo returned hello. | stop: stop
COST: {"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0} | overflow: false
PENDING: 0 | callCount: 2
```

The event list prints each type once, and `durationMs` is a monotonic sample (0-2 ms here); every other line is deterministic.

Read-verified only, not executed: the production construction the backend uses. It passes a key through `AuthContext` instead of reading the environment, and validates the model id against the pinned catalog.

```ts
import { createModels, type MutableModels } from "@earendil-works/pi-ai";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";

const KEY_NAME = "OPENROUTER_API_KEY";
const MODEL_ID = "anthropic/claude-sonnet-4.6";

export function createOpenRouterModels(apiKey: string, modelId = MODEL_ID): MutableModels {
  const key = apiKey.trim();
  if (key.length === 0) throw new Error(KEY_NAME + " is not set");
  const models = createModels({
    authContext: {
      env: async (name) => (name === KEY_NAME ? key : undefined),
      fileExists: async () => false,
    },
  });
  models.setProvider(openrouterProvider());
  if (models.getModel("openrouter", modelId) === undefined) throw new Error("unknown model: " + modelId);
  return models;
}
```

## Using it in durable-agents

- One collection per backend, created at boot: `apps/backend/src/openrouter.ts` calls `createModels({authContext})`, then `setProvider(openrouterProvider())`, then rejects an unknown `getModel("openrouter", id)`. The key is passed in and never read from the environment by that module, which keeps the "keys live in the backend" rule structural.
- Inject the collection, do not import it from children. The durable harness takes a `Models`-shaped runtime; tests pass a faux collection (repo `apps/backend/src/testing/mock-models.ts`) and production passes the OpenRouter one. The running host never imports the mock module.
- Test fixtures script per-request replies. The repo's mock model registers one factory that calls `faux.appendResponses([step])` before replying, so every turn gets an answer without re-priming the queue; `tokensPerSecond` turns the same fixture into a streaming/interruption test. This uses `FauxResponseStep` factories (`src/providers/faux.ts:116`) and `appendResponses` (`src/providers/faux.ts:685`).
- Deny ambient access in tests. The mock's `AuthContext` rejects `env` and `fileExists` reads (repo `mock-models.ts`). Equivalent guarantee comes from any provider whose `resolve` returns `{auth:{}}`, e.g. faux (`src/providers/faux.ts:708`).
- Model picker and thinking UI are sync reads. `models.getModels(providerId)` and `getSupportedThinkingLevels(model)` are synchronous and safe on the request path (repo `apps/backend/src/host.ts`); the latter comes from the `/models` subpath so the host does not load TypeBox or the built-in catalogs.
- Forward the event stream over Chord, not the client object. Call `models.stream`, forward `text_delta`/`thinking_delta`/`toolcall_*` to the browser, persist the terminal `AssistantMessage`. `contentIndex` identifies the block; do not assume end events are ordered (`packages/ai/README.md:723`).
- Treat `stopReason` as the error channel. Every completed turn is an `AssistantMessage`: check `stopReason` and `errorMessage`; `isContextOverflow` decides whether the turn was a context failure rather than a transient one (`src/utils/overflow.ts:137`). `retryAssistantCall` is the turn-level retry helper if the host retries (`src/utils/retry.ts:196`).
- Abort is the durable cancel path. Pass the run's `AbortSignal` in `options.signal`; the terminal message keeps partial content and usage and reports `aborted` (`packages/ai/README.md:1099`).
- Persist `durationMs` and `usage`. Both are plain fields on the assistant message (`src/types.ts:600`, `src/types.ts:451`); `cost` is already computed by the adapter from the catalog rates.
- Session identity: pass `sessionId` for prompt-cache routing; call `cleanupSessionResources()` at shutdown only if a pooled transport is configured. OpenRouter is SSE, so it registers nothing; the hook exists for WebSocket-pooling adapters (`src/session-resources.ts:5`).
- Browser boundary: `apps/web` depends on `chord` only. Nothing in pi-ai runs in the browser; no key or credential store is shipped (`packages/ai/README.md:1609`).

## Gotchas

- Failures are events, not exceptions. `models.stream` cannot throw, so a `try/catch` around it catches nothing; an unconfigured provider or non-chat model arrives as a lone `error` event with `stopReason: "error"` (`src/models.ts:888`, `src/api/lazy.ts:57`). Inspect `result().stopReason` or you have silently swallowed the error.
- `partial` is the live message. It is not an event-time snapshot; adapters keep mutating it after later events are queued (`src/types.ts:799`). Copy what you need during the event.
- Block end events are not contiguous; pi interleaves blocks by `contentIndex` (`packages/ai/README.md:723`). OpenAI-compatible adapters finalize every block at end of stream (`src/api/openai-completions.ts:687`), so a `text_end` can arrive after a later block's deltas.
- `result()` needs a terminal event. `EventStream` is an unbounded FIFO and silently drops pushes after `done`/`error` (`src/utils/event-stream.ts:43`, `src/utils/event-stream.ts:60`). A custom stream implementation that forgets a terminal event hangs every awaiter. 1.1.0 requires stream functions to return `AssistantMessageEventStream`, so use `createAssistantMessageEventStream` (`src/utils/event-stream.ts:133`).
- A stored credential shadows the environment. Resolution never falls back to env after a stored credential exists, including after a failed refresh (`src/auth/resolve.ts:70`). In this repo the injected `AuthContext` avoids that class entirely.
- Two JSON parsers, two contracts. `parseStreamingJson` is lenient and may return a partial object; `parseToolCallArguments` returns `{}` plus `argumentsError` for a finished malformed call (`src/utils/json-parse.ts:106`). Validate before executing: `validateToolCall` deletes optional nulls, coerces, then checks the schema (`src/utils/validation.ts:317`).
- Cross-model replay rewrites history. On model switch, thinking blocks from another model are dropped, image blocks are downgraded for non-vision models, tool-call ids are normalized to the target alphabet, and orphaned tool calls get synthetic `isError` results (`src/api/transform-messages.ts:128`, `src/api/transform-messages.ts:196`). This is the 1.3.0 behavior (previously thinking was converted to text).
- `reasoning` is a subset of `output`, and `input` semantics differ per provider: OpenAI includes cached tokens inside `input_tokens` and the adapter subtracts them, Anthropic reports no total, Google folds thoughts into output. Use `usage.cost` instead of recomputing (`src/types.ts:458`).
- `estimate*` functions are subpath-only and the estimate is heuristic: 3.5 chars/token, 4800 chars per image (`src/utils/estimate.ts:15`, `src/utils/estimate.ts:97`). `clampMaxTokensToContext` keeps `max(4096, 15% of estimated input)` of output margin (a 32,768 floor near a full window) and clamps `maxTokens` accordingly; [the regression test](../../../apps/backend/src/openrouter-output-margin.test.ts) pins the boundary.
- OpenRouter models are catalog metadata, not live availability. The catalog is static unless `refresh()` runs with network; `personalizeOpenRouterCatalog` narrows it by key via `GET /models/user` and returns the catalog unchanged on 401/403/404 (`src/providers/openrouter.ts:24`). `refresh()` never rejects; it returns `{aborted, errors}` (`src/models.ts:558`).
- Bedrock is Node-only and fails at runtime in browsers; OAuth login flows are Node-only and lazy-loaded (`packages/ai/README.md:1609`).
- `compat` is a trap for bundles: importing it registers every API implementation and pulls the catalog surface (`src/compat.ts:200`).

## What changed in 1.3.0 (baseline)

Only deltas that touch this repo. Line references are to the 1.3.0 changelog and source.

| Change | Effect here | Evidence |
|---|---|---|
| `AssistantMessageFrame`, `AssistantMessageFrameEncoder`, `reduceAssistantMessageFrames` removed (breaking). | No host code persists frames; replace any stream persistence with message snapshots. The 1.2.0-era `docs/reference/pi/pi-ai.md` section documenting frames is obsolete. | `packages/ai/CHANGELOG.md:5-7` |
| `durationMs` added to `AssistantMessage` and `ToolResultMessage` (1.1.0). | New JSONL fields; usable for latency UI. Measured by the stream from creation; deferred fetches stay untimed. | `packages/ai/CHANGELOG.md:55-56`, `src/types.ts:600`, `src/utils/event-stream.ts:126` |
| Malformed final tool arguments now carry `argumentsError` and fail validation; invalid `\u` escapes are parsed correctly (1.3.0). | Tool failures become model-visible instead of silently running a partial call. | `packages/ai/CHANGELOG.md:20`, `packages/ai/CHANGELOG.md:30`, `src/types.ts:448`, `src/utils/json-parse.ts:106` |
| Stream functions must return `AssistantMessageEventStream` (1.1.0 breaking). | Any test double or wrapper must use `createAssistantMessageEventStream()`. | `packages/ai/CHANGELOG.md:51`, `src/utils/event-stream.ts:133` |
| Token estimate is 3.5 chars/token instead of 4 for output limits (1.1.0). | Fewer context-limit failures; `maxTokens` clamping changes slightly. | `packages/ai/CHANGELOG.md:70`, `src/utils/estimate.ts:15` |
| `personalizeOpenRouterCatalog()` and `RefreshModelsContext.baseUrl` (1.2.0). | Optional key-scoped OpenRouter catalog; only relevant if the host calls `refresh()`. | `packages/ai/CHANGELOG.md:37-38`, `src/providers/openrouter.ts:24`, `src/models.ts:100` |
| Model switching drops thinking blocks from a different model instead of converting them to text (1.3.0). | Conversations that switch models no longer leak prior reasoning into the prompt; differs from the 1.2.0-era note. | `packages/ai/CHANGELOG.md:16`, `src/api/transform-messages.ts:128` |
| `kimi-coding` now uses OpenAI Chat Completions; `models.json` base URLs must include `/v1` (1.3.0). | Not used here; matters only if a Kimi model is configured. | `packages/ai/CHANGELOG.md:15` |
| GPT-6 mid-conversation thinking-level changes via `configuration_update` items, gated by `compat.supportsMidConvoEffort` (1.3.0). | Not used with the OpenRouter default; no host change. | `packages/ai/CHANGELOG.md:11`, `src/api/openai-responses.ts:96` |
| `openai-decisions` classifier API (1.1.0); classifier images support (1.1.0). | Out of scope for this host. | `packages/ai/CHANGELOG.md:57`, `packages/ai/CHANGELOG.md:60` |

- Correction against the 1.2.0-era note: frames are gone, and cross-model thinking is dropped (`packages/ai/CHANGELOG.md:5`, `packages/ai/CHANGELOG.md:16`). Both are called out inline above.

## Source map

- `src/models.ts:883` - `Models.stream`: normalization, lazy stream wrapping, auth application, provider dispatch. The single most load-bearing function.
- `src/models.ts:1047` - `createProvider`: single vs api-map dispatch, catalog merge with fetched overlay, deferred capability wiring.
- `src/models.ts:1206` - `calculateCost`: tier selection and the 1h cache-write rule the host's usage UI depends on.
- `src/auth/resolve.ts:46` - the credential resolution tree (explicit key, stored credential, ambient) in one function.
- `src/auth/types.ts:65` - `CredentialStore`: why `modify` is the only write path and OAuth refresh cannot double-run.
- `src/types.ts:790` - the stream event contract in the authors' words; read before consuming or emitting events.
- `src/api/anthropic-messages.ts:701` - how usage is seeded at `message_start` so aborts still report input tokens; tool-call parse at `src/api/anthropic-messages.ts:798`.
- `src/providers/faux.ts:245` - usage/prompt-cache estimation; the reason test fixtures have deterministic cost.
- `src/api/transform-messages.ts:91` - cross-provider replay rules: what is dropped, rewritten and synthesized.
- `src/providers/openrouter.ts:62` - the production provider factory: auth, mixed api map, image and classifier registrations.