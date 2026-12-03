# Upgrading a pinned dependency

The five `@earendil-works` packages — `chord`, `pi-durable`, `pi-ai`, `pi-codemode`, `pi-telemetry` —
are pinned as one reviewed set by [AGENTS.md](../../AGENTS.md). The version lives only in
[`pnpm-workspace.yaml`](../../pnpm-workspace.yaml); Renovate is disabled for the scope. This page is the
repeatable procedure. The Chord v1→v2 transport migration is the worked example: its decision and its
deliberate behavior changes are in the retired notes corpus (git history).

## The pin set

The catalog resolves one exact version per package, and the lockfile carries one copy of each dependency
(`pi-schema` is transitive through the five). Check the resolved set, not only the catalog:

| Package | Pin | Pin-shape note |
| --- | --- | --- |
| `@earendil-works/chord` | `1.7.0` | Chord v2; protocol 2, matching page/host builds required |
| `@earendil-works/pi-durable` | `1.7.0` | Depends on the other four at `1.7.0` exactly |
| `@earendil-works/pi-ai` | `1.7.0` | |
| `@earendil-works/pi-codemode` | `1.7.0` | Direct host-tools dependency through the existing catalog entry |
| `@earendil-works/pi-telemetry` | `1.7.0` | |
| `@earendil-works/pi-schema` | `1.7.0` (transitive) | Policy/validation layer; not a direct dependency |

## Before changing a pin

1. Read the upstream changelog **and** diff the published tarballs. Release notes have contradicted the
   shipped artifact before (Chord's “v1 moved to `/old`” line in 1.5.1 did not ship).
2. Diff the `.d.ts` files, not only the README. Check every name this repository imports from the package
   against the new declarations.
3. Check `pi-durable`'s exact dependencies. A bump can pull a second copy of `chord`, `pi-schema` or
   `pi-telemetry` even when this repository's direct pin does not move. Prefer the range-free exact
   dependencies pnpm already records, and inspect `node_modules/.pnpm` after install.
4. For Chord, remember that `1.5.1` and later are Chord v2. The root entrypoint, `./old`, `./next` and the
   v1 API are gone; a v2 move is the playbook below, not a drop-in bump.

## The bump

1. Edit the `catalog:` block and the matching `minimumReleaseAgeExclude` entries in
   `pnpm-workspace.yaml`. Keep every version exact; `scripts/check-workspace-constraints.ts` rejects a
   range, a literal version in a manifest, or a lockfile that disagrees with the catalog.
2. Run `vp install`. Then run it again and confirm `pnpm-lock.yaml` is unchanged; a lock that moves twice
   means a resolution is not pinned.
3. Run `vp run typecheck` before fixing anything else. A missing declaration is a source-compatibility
   break; a passing tree with two copies of a package is still a runtime review item.
4. Re-verify the model-facing contract:
   - diff `read`/`write`/`edit`/`bash`'s implementation and declarations against the previous tarball
     and update the hand transcription in [`packages/host-tools/README.md`](../../packages/host-tools/README.md)
     if the wire shape moved (`TC-R1`);
   - compare `getSupportedThinkingLevels()` for every catalog model the host serves, not only the default;
   - check the OpenRouter compaction output limit when `pi-ai` changes it; the pinned 1.5.2 boundary is
     [`apps/backend/src/openrouter-output-margin.test.ts`](../../apps/backend/src/openrouter-output-margin.test.ts).
5. If Chord moves, compare its telemetry schema before changing the reader and fixtures. The 1.6.0
   bump keeps store version 2 and needs no reader migration. Version 2 keeps span times in
   `started_us`/`ended_us` integers; old `started_ms` queries fail. A recorder migrates a version 1
   file in place at open; a read-only reader cannot.
6. Update [the Pi reference index](pi/README.md) and the affected package page with the released delta, and
   record a design under [`docs/designs`](../designs/README.md).
7. Run `pnpm verify`. It covers formatting, lint, typecheck, knip, docs and note checks, the unit and
   integration suites, the real-runner sandbox cases and the build.

## The 1.6.0 cutover and rollback boundary

The 1.7.0 upgrade uses this procedure unchanged. Chord 1.7 announces protocol 2 and changed
fingerprints, so an older page or host is refused at hello; that refusal is detection, not a
mixed-version support claim.

Authority: published 1.5.2/1.6.0 artifacts, explained by
[immutable upstream faac585](https://github.com/earendil-works/pi/tree/faac585884ae2c013a6b1400f3e9e77f10b34bac)
and the [approved upgrade design](../designs/2026-11-22-pi-ecosystem-1-6-0.md).
The bounded upgrade accepts Major follow-ups #214–221; optional #210–212 are not included.

1. **Before the first live 1.6.0 open:** stop work and the old host cleanly, close all app tabs and
   other clients, and take a restorable backup of the complete data directory. Retain the old code,
   exact lockfile and matching browser build. Do not experiment on the live directory or open a
   second writer. Local fixture validation is not authorization for a live reload.
2. **Cut over together:** install/build the reviewed set, replace the stopped host and serve its
   matching browser build, then reopen clients. Chord stays protocol 1 and the existing contracts
   keep their fingerprints, so neither handshake nor contract mismatch promises to reject 1.5.2/
   1.6.0 mixing. Mixed-version probes and rolling compatibility are deferred in #217, not verified here.
3. **Know what changes:** `pi.tool` v4 and `pi.generation` v3 forward-migrate logical task records;
   sleeping `until` is optional for signal-only waits. Physical journal encoding and Durable storage
   JavaScript do not change; Chord telemetry stays v2. Format stability is not task downgrade safety:
   old code may report `task_too_old` or mishandle new sleeps.
4. **Rollback is data-aware:** stop the upgraded host/clients, preserve newer journals and receipts,
   and reconcile effects before restoring the pre-upgrade backup with the matching old code, lockfile
   and page build. Do not just lower pins. Restoring data does **not** undo actual workspace files,
   commits, process actions or remote effects; do not blindly resubmit work whose newer receipt says
   it happened. Complete reconciliation automation/runbook work remains deferred in #219.

The selected Chord window is 10,000 per origin on an untrusted link, not a host-wide capacity promise
(#218). Tool sleep/wait pass-through is defensive only (#214); stock jobs stay non-parking, and an
unexpected park uses typed `JobError`/`JOB_TOOL_PARK_UNSUPPORTED` plus held-context cancellation,
not a generic producer callback invoked through an expired API (#215).

## The Chord v1→v2 playbook (landed 1.5.0 → 1.5.2)

The migration is a transport rewrite: v1 is deleted, so there is no compatibility layer to lean on. The
order that worked, and why each rung matters:

1. **Map every import before writing code.** Read the shipped `dist/` declarations and `docs/design.md`;
   grep the repo for `@earendil-works/chord` and classify each import as root module, foundation subpath
   (`/context`, `/delta`, `/json`, `/watch`, `/output`) or optional component. v2 keeps the
   foundation subpaths and code; the root is a different API, and `/old`, `/next` and `/node` do not
   exist.
2. **Contracts first.** v1's `input` becomes a flat required `params` record (`str`/`int`/`bool`/`oneOf`)
   and `hostNamed` becomes a `hostKind` address returned by `hostAddress(params)`. Wrap `method` so every
   object schema reachable from arguments is closed (`closedArgumentsSchema`), and make `jsonSchema()` hand
   Chord a strict-JSON copy: the declaration snapshot walk refuses TypeBox's non-enumerable `~kind` markers.
   Identical JSON keeps the fingerprint.
3. **Then the server.** One host at the kind's address with a principal, `principalKey` and
   `nodeCompression`; one `defineFacet` serving every contract; `await chord.load(...)` once before any
   socket binds; each accepted socket becomes `chord.accept(webSocketLink(socket), { principal }, ctx)`
   after the loopback/origin checks (v1's `acceptWebSockets` is gone); shutdown closes the socket server
   and then awaits `chord.close(ctx)`.
4. **Then the client, link first.** A client host has no address and no principal: `createHost({ onError })`,
   `await host.load([])`, `host.connect(link, { principal }, ctx)`, then `host.get`/`host.root`. Construct
   `webSocketLink` **before** the socket opens — Chord sends its hello as soon as the host accepts the link,
   and a late listener loses the handshake. One parent link per host: a reconnect is a new host and link,
   not a second `connect` on the old one.
5. **References and state.** v1's `Ref` is `Reference`/`Held`; a remote reference's `variant` is the
   variant literal. A state member is a `Watchable`: read `.value` first, then `watch(ctx)` and
   `start(listener)`, which delivers only later changes; deliver one more frame if the acquisition
   revision differs. Release is lifetime: a released object ends unless the serve option's `linger` holds
   it.
6. **Map the object model.** v1 cells become object-rooted `defineState` documents projected by
   `self.derive` (per-member deltas survive because derives diff their values); a `resource` becomes a
   `self.open` native; `self.on(name, source, select, handler)` becomes
   `self.follow(...)` + `self.on(source, handler)`. Methods write their document before answering so a
   method's answer follows its state. A native `open` that throws `broken()` makes an activation refusal
   reject the caller's `get` at once instead of waiting out `readyTimeout`.
7. **Rewrite the error vocabulary.** Chord v2's codes/reasons are a closed wire table. App refusals become
   `PluginError(code, message)`; the page's argument mistakes become `invalid("args", message)`; a host
   fault stays `unavailable` with the domain code in `details.reason`; a refused principal is
   `forbidden(message)`. Consumers that switched on a v1 code must move to `PluginError` or the Chord code
   (the repo's client re-exports `PluginError` and checks its code).
8. **Accept the transport behavior deltas.** At 1.5.2, the per-peer 32-call cap gave way to a fixed
   256-call window (1.6.0 changes that default to 10,000 per origin); a call past the window waits, so a test that pinned `unavailable/too_many_calls` is now wrong. The
   browser's client-side linger is gone: move it to the served Session's `{ linger: 30_000 }`. Messages
   and error text are the host's raw words, without v1's `code/reason: ` prefix.
9. **Telemetry store v2 in the same change.** `createSqliteTelemetry` migrates a version 1 file in place
   on open (one transaction, rows kept), so the recorder needs no code change. The reader and CLI switch to
   `started_us`/`ended_us`, present milliseconds from the integer microseconds, multiply `--since` by
   1000 for the query, and refuse a version 1 file with the migrate remedy. Check the fixture files.
10. **Then the lockfile.** With all five pins moving together, the lockfile should carry one copy each of
    `chord`, `pi-schema` and `pi-telemetry`; the duplicates of the previous dual-Chord bump (retired notes corpus, git history)
    are the signal to check. Re-running `vp install` must leave the lock byte-identical.

### Verification order that caught things

1. **A spike first, outside the suites**: a memory-link Chord v2 host/client pair and a real-WebSocket one
   (host.load/accept/connect/get/reference state/method/deltas). This is what surfaced the link-before-open
   handshake loss — a suite failure would have reported it as an unrelated readiness hang.
2. **Focused suites next**: the gateway and session-actions suites (contracts, errors, state documents),
   the feed delta unit tests (ops vs root replacement), the telemetry suites (recorder migration, reader
   columns/refusals, CLI), and the pi-ai OpenRouter regression test.
3. **Workspace typecheck**: the declaration boundary is where a missed schema widening or a v1 name shows
   up as a type error rather than a runtime wait.
4. **`pnpm verify` last**: formatting/lint, knip, Markdown links, workspace constraints,
   docs index, the full test suite and the build. The focused rungs keep its failure list short.

## Historical Chord v1→v2 rollback

For the current 1.7.0 upgrade (and its 1.6.0 predecessor) use the [data-aware rollback boundary](#the-160-cutover-and-rollback-boundary)
above; physical format stability is not task downgrade safety. For the historical v1→v2 migration:

Revert the catalog and lockfile together, run `vp install`, and confirm the old resolved versions are
back. A package that migrated an on-disk format needs its own rollback note; reverting a version does not
reverse a schema migration. For Chord there is no version-only rollback: v1 code was deleted, so a return
to 1.5.0 is a code revert plus the pin, and the telemetry store's in-place migration to version 2 stays.
