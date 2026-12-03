# Pi SDK reference

Pi SDK reference at **1.7.0** ([source `fb0fe823539f6d04850f6e34748c01f01f212e1f`](https://github.com/earendil-works/pi/tree/fb0fe823539f6d04850f6e34748c01f01f212e1f), published 2026-11-27)
for all five pinned `@earendil-works` packages: `pi-durable`, `pi-ai`, `pi-codemode`, `pi-telemetry`
and **`chord` 1.7.0, still Chord v2**, plus the transitive `pi-schema`. The earlier exception that
held `chord` at `1.5.0` is history: the v2 transport migration landed the same day, and
the retired notes corpus (git history)
owns that decision. The repository pins all five packages through one catalog
([AGENTS.md](../../../AGENTS.md)); this page records the versions that catalog resolves.

- **Source of record:** published npm tarball JavaScript, declarations and catalog JSON,
  not Pi CLI release assumptions. Registry version metadata supplies `dist.tarball` and
  `dist.integrity` (for example [pi-durable 1.7.0](https://registry.npmjs.org/@earendil-works/pi-durable/1.7.0)).
  The package pages put the 1.7.0 delta first; older deltas and baseline line citations remain history.
  The [approved 1.6.0 design](../../designs/2026-11-22-pi-ecosystem-1-6-0.md) owns that upgrade's bounded
  scope and accepted Major follow-ups #214–221, not claims that they were fixed.
- **Previous pins:** `v1.6.0` = `faac585884ae2c013a6b1400f3e9e77f10b34bac`; `v1.5.2` = `b4afdddf44e059c67ccf5097e5317d913521b470`; `v1.5.0` = `f9a26365568127461c47a07a37dcb42c140a3ac5`, `v1.4.0` =
  `4a080252f06caf63a525d7873c5d94d3c23887e0`, and the `v1.3.0` baseline
  `71023aec1546d6d677a65669c5665c0927ce0dd0`.
- **Scope:** the SDK surface — imports, types, entrypoints, patterns, gotchas. Not the Pi CLI. No
  `pi-agent-core`, `pi-coding-agent`, `pi-tui`, or the pinned-commit-only `protocol`/`client`/`server`
  packages (`AGENTS.md` owns the exclusions).
- **Schema layer:** 1.5.0 replaced TypeBox inside Chord, pi-ai and pi-durable with
  `@earendil-works/pi-schema`; it accepts any JSON Schema object at those boundaries. This repository keeps
  TypeBox as its schema builder and widens once at the boundary with `jsonSchema()` from
  `packages/contracts`. The rationale and the trap in widening TypeBox's `TSchema` are in
  [the upgrade playbook](../upgrades.md).
- **Upgrade procedure:** [../upgrades.md](../upgrades.md) — the ordered checklist, the lockfile and
  duplicate-copy checks, the TypeBox-to-pi-schema boundary, and the landed Chord v1→v2 playbook.
- **JSONL record format:** owned by the shipped `@durable-agents/host-storage` journal and the
  nested-session-store note, not by a separate reference page.

## Repo constraints that shape every example

From [AGENTS.md](../../../AGENTS.md):

- Pin all five `@earendil-works` packages at `1.7.0` as one catalog set; Chord remains v2.
  Do not fork Pi. Do not add `pi-agent-core` or `pi-coding-agent`.
- One local user. No auth, no login, not multi-tenant.
- The Node backend owns `~/.durable-agents` (override `DURABLE_AGENTS_DATA_DIR`); the page never opens that directory.
- Browser transport is the accepted localhost Chord WebSocket. Do not also build SSE or HTTP RPC.
- The backend hosts the durable harness; the web client is a Chord client.

## Documents

| Doc | Question it answers | Status here |
| --- | --- | --- |
| [chord.md](./chord.md) | Contracts, facets, hosts, references, documents/derives/natives/follows, links, WebSocket transport, telemetry store | Pinned 1.7.0 — Chord v2, protocol 2, matching builds required |
| [pi-durable.md](./pi-durable.md) | Harness, conversations, entries, tasks, documents, storage commits, watches, extensions, tools | Pinned 1.7.0 |
| [pi-ai.md](./pi-ai.md) | One model API, provider/model routing, streaming, usage, auth | Pinned 1.7.0 |
| [pi-codemode.md](./pi-codemode.md) | Sandboxed model-written JavaScript whose only capability is injected tools | Direct host-tools catalog dependency; JavaScript/declarations unchanged from 1.5.2 |
| [pi-telemetry.md](./pi-telemetry.md) | Span links, propagation, metrics, stored traces, typed schemas | Pinned 1.7.0; JavaScript/declarations unchanged, telemetry store still v2 |
| [pi-mcp.md](./pi-mcp.md) | Model Context Protocol client (stdio, Streamable HTTP, OAuth) | Not installed — reference only; last reviewed at 1.5.0 |
| [pi-env.md](./pi-env.md) | Remote execution environment over SSH (Rust daemon + `ExecutionEnv`) | Not installed — reference only; last reviewed at 1.5.0 |
| [building-agent-systems.md](./building-agent-systems.md) | How the pieces compose into this product: a durable harness behind a Chord gateway, with a browser client | Orientation |

## What changed in 1.7.0

| Package | Current delta |
| --- | --- |
| chord | Remote contracts lose per-caller variants: one shape per caller, `grantable(...)` members and flags (not adopted), `admit` only for contracts with grants. Protocol **2** and all remote fingerprints change, so an older page or host is refused at hello. Contract versions and this host's schemas are unchanged. |
| pi-durable | Tagged `CommitResult`, flat tagged `ToolPark` (`kind: "sleep" \| "wait"`), tagged `Wrap`, tagged `beforeCompact` results; `onYield`/`SignalState` tags unused here. No entry/task version change (`pi.tool` v4, `pi.generation` v3). |
| pi-ai | OpenRouter chat catalog 417→415 (11 added, 13 removed); ten context windows and seventeen maximum-output limits change; no thinking-level change. Default Claude stays `anthropic-messages`, 1M context / 128k output. |
| pi-codemode / pi-telemetry / pi-schema | JavaScript and declarations byte-identical to 1.6.0. Metadata versions advance; telemetry store remains v2, and the install-telemetry removal is Pi CLI surface only. |

## What changed in 1.6.0 (history)

| Package | Delta at 1.6.0 |
| --- | --- |
| pi-durable | ToolPark sleep/wait control; optional sleep deadline and signals/wakes; root hookTask rename; Extension.namespace grouping (not adopted); pi.tool v4 and pi.generation v3 forward migration. Physical storage contract unchanged. |
| chord | Selected default callWindow 10,000 per origin on untrusted links; shared remote holds and derive-frame fix. Protocol still 1, existing fingerprints unchanged: coordinated matching-build cutover, not mixed-version support. |
| pi-ai | Broader connection/socket retries; OpenRouter 403→417 models (12 removed, 26 added), one shared model gains xhigh. Default Claude stays anthropic-messages, 1M context / 128k output. |
| pi-codemode / pi-telemetry / pi-schema | JavaScript and declarations byte-identical to 1.5.2. Metadata versions advance; telemetry store remains v2. |
| coding tools | Image read retains content and exposes imageUnsupportedByModel metadata; no permanent stale-vision warning. Stock bash/write/edit unchanged. |

Back up cleanly stopped data before a live upgrade; close every app tab/client, replace the host and
matching page build together, then reopen. New logical task records make pin-only downgrade unsafe;
data restore does not undo workspace or remote effects. The [upgrade playbook](../upgrades.md#the-160-cutover-and-rollback-boundary)
owns the procedure. No new signals, namespaces, events, queries or suspendable jobs are adopted.

## What changed in 1.5.1/1.5.2 (history)

Only the changes that reach this repository. The package pages carry the verified detail.

| Package | Change that matters here |
| --- | --- |
| pi-durable | Scheduler notification fix for parallel waits; `tool_search` reads property names behind a local `$ref` in `$defs`; code-mode `URI malformed` fixed; `SqliteStorage.commit()` drops to a few statements per batch; read-only JSONL open; `Tx.submission(id)`; per-conversation `configure({ compaction })`; an unparseable stored document is a storage failure. |
| pi-ai | OpenRouter output limit keeps 15% of the estimated input free (up to a 32,768-token floor near a full window), so compaction no longer fires at ~20% of the window; a regression test now pins the clamp boundary. Anthropic strict-tool rejections are cached per session; Anthropic non-strict schemas keep root `$defs`; message threads are on by default for `api.anthropic.com`; retries cover a provider stream cut short; catalog moves to 403 OpenRouter chat models, default `anthropic/claude-sonnet-4.6` still present. No declaration export or member was removed. |
| pi-schema | `unsafe<T>()`, `recursive<T>()`, `Validator.validate(value)`, `equal(a, b)`; TypeBox `Enum`/`Tuple`/`BigInt`/`Undefined` typing; `bigint`/`undefined` validate and coerce like TypeBox; `NaN`/`Infinity` refused; relative root `$id` fixed; `LICENSES/` renamed `THIRD_PARTY_NOTICES/`. |
| pi-telemetry | `telemetryNow()` (wall-clock milliseconds at microsecond resolution, monotonic-anchored) and span/event times at that resolution. Additive. |
| pi-codemode | Tool declarations render `$ref` behind `$defs`; `console.*` and thrown non-Errors print `NaN`/`Infinity`. No export removed. |
| chord | **Adopted at 1.5.2 (Chord v2).** v2 is the root and v1 is deleted; the repo now uses `hostKind`/`params`/`hostAddress`, one facet with `load`, `accept`/`connect` per link, `Reference`/`Held`, documents/derives/natives/follows, `PluginError` for app codes, the 256-call window and the version 2 telemetry store. Deliberate behavior changes are in the retired notes corpus (git history). |
| pi-mcp / pi-env | Reference only; no reviewed delta here. |

## 1.7.0 artifact verification

Checked against the published 1.7.0 tarballs, independently of workspace test status:

- The lockfile resolves one copy each of `chord`, `pi-durable`, `pi-ai`, `pi-codemode`, `pi-telemetry`
  and `pi-schema` at 1.7.0; a second `vp install` leaves the lock byte-identical.
- `pi-codemode` and `pi-telemetry` `dist/` trees are byte-identical to 1.6.0; `pi-ai`'s OpenRouter
  catalog deltas are the counts above; other providers' catalogs are out of scope for this host.
- Installed declarations confirm protocol 2, the one-shape remote, the tagged `CommitResult`,
  `ToolPark`, `Wrap` and `beforeCompact`, and unchanged `pi.tool` v4 / `pi.generation` v3 versions.

## 1.6.0 artifact verification

Re-run against published tarballs, independently of workspace test status:

- Registry SHA-512 integrity matched all twelve artifacts (six packages, both versions).
  pi-codemode, pi-telemetry and pi-schema have zero JavaScript/declaration deltas; Durable's storage
  JavaScript and stock bash/write/edit JavaScript/declarations are unchanged.
- Evaluating each version's shipped `getSupportedThinkingLevels()` helper over all shared OpenRouter
  chat models finds exactly one changed array: `~google/gemini-flash-latest` gains `xhigh`.
  The catalog is 403→417 (12 removed, 26 added), and the default Claude API/window/output facts above hold.
- Installed 1.6.0 declarations confirm ToolPark, wake/signal APIs, hookTask and Extension.namespace;
  Chord source confirms default 10,000 and protocol 1. These are SDK facts, not a full-gate verdict or
  evidence of mixed-version interoperability.

## Historical 1.5.2 verification

The 1.5.2 refresh was checked against the published tarballs:

- Every `.d.ts` export and member the repository imports from `pi-durable`, `pi-ai`, `pi-codemode` and
  `pi-telemetry` still exists. `vp run typecheck` passes across the workspace.
- The five Chord foundation modules (`./context`, `./delta`, `./json`, `./watch`, `./output`) are
  byte-identical in JavaScript and entry declarations between 1.5.0 and 1.5.2, and pi-durable's only
  runtime imports of the Chord root are in its unused `./storage/store` subpath. Chord then moved to 1.5.2
  with the same-day transport migration, so the lockfile now carries one copy each of `chord`, `pi-schema`
  and `pi-telemetry`.
- `read`, `write`, `edit` and `bash` are byte-identical in 1.5.0 and 1.5.2 JavaScript; bash's declaration
  changed only its `Context` import path. The hand transcription in `packages/host-tools/README.md` stands.
- For every OpenRouter chat model present in both catalogs, `getSupportedThinkingLevels()` returns the same
  array. Nine models were removed and twenty-four added; the default model is still in the catalog.
- After the v2 migration, `pnpm verify` passes end to end: the full suite (backend 715 tests, 713 pass and
  2 skipped; web 690/690 over 53 files; the client and UI package suites; the root 93 plus 4 sandbox tests),
  the docs/notes gates and the build. The migration's focused evidence is in the retired notes corpus (git history).
