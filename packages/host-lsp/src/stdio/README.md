# stdio Language-Server Backend

## Overview
The one stdio backend for the LSP seam: `createVtslsServer(config)` builds the vtsls pool from the one `settings.lsp.vtsls` object. It lazily single-flights one server process per canonical workspace, serves transient-open queries through it, and replaces a failed transport once within the same read-only query. Process launch, source reads and environments come from the local host-I/O port in `host.ts`, a node-builtins port of the upstream Cordis providers.

## Interface
- `createVtslsServer(config)` returns `LspBackend` with `extensionToLanguage`, `query(request, signal?)`, `status()`, `warm(workspaceRoot, signal?)`, `restart()`, `logs(limit?)` and idempotent `dispose()` (`index.ts:createVtslsServer`).
- `resolveVtslsConfig(config)` validates the one entry and fills every default, producing `ResolvedLspVtslsConfig` (`index.ts:resolveVtslsConfig`).
- `LspVtslsConfig` fields: `command`, `extensionToLanguage`, `args`, `env`, `initializationOptions`, `configuration`, `maxMessageBytes`, `maxStderrBytes`, `maxDocumentBytes`, `shutdownTimeoutMs`, `killGraceMs` (`index.ts:LspVtslsConfig`).
- Defaults: `DEFAULT_MAX_MESSAGE_BYTES` 16M, `DEFAULT_MAX_STDERR_BYTES` 1M, `DEFAULT_MAX_DOCUMENT_BYTES` 4M, `DEFAULT_SHUTDOWN_TIMEOUT_MS` 5000, `DEFAULT_KILL_GRACE_MS` 2000 (`index.ts`); `DEFAULT_MAX_LOG_ENTRIES` 200 and `DEFAULT_MAX_LOG_BYTES` 64 KiB (`log-ring.ts`); `MAX_TIMER_DELAY_MS` (`abort.ts`).
- Internals: `LspConnection` (id correlation, inbound server requests, fatal close) (`connection.ts`), `LspInstance` (handshake, queue, didOpen→request→didClose, teardown) (`instance.ts`), `VtslsBackend` (pool, generation, retry) (`index.ts`).
- Host port: `canonicalizeWorkspace`, `readHostSource`, `resolveExecutable`, `scrubbedParentEnv`, `childEnv`, `spawnServer` and the `HostWorkspace`/`HostSource`/`ServerProcess` types (`host.ts`).
- Framing: `encodeMessage` and `MessageDecoder` (`framing.ts`). Wire types only in `protocol.ts` (`WireTsserverDiagnostic` keeps the one-based tsserver world apart from the LSP types; `WireDocumentSymbol`/`WireSymbolInformation` are the two document-symbol shapes). Pure translation: `requestMethod` (`undefined` for the command family), `supportsOperation`, `supportsServerCommand`, `supportsTransientOpen`, `negotiatePositionEncoding`, `normalizeLocations`, `normalizeHover`, `normalizeDiagnostics`, `normalizeSymbols` (`translate.ts`). Instance command route: `TSSERVER_REQUEST_COMMAND`, `TSSERVER_DIAGNOSTICS_COMMANDS`, `assertTsserverDiagnosticsCommand`, `settle`, `readCommandBody` (`instance.ts`). Cancellation: `deadline`, `abortable`, `abortError`, `throwIfAborted`, `LspTimeoutError` (`abort.ts`). Log ring: `LspLogRing` (`log-ring.ts`).
- No subdirectories.

## Invariants
- One server process per canonical workspace; one complete read→open→query→close is serialized per workspace, while distinct instances run in parallel (`index.ts:VtslsBackend`; `instance.ts:LspInstance.query`).
- Cancellation is best-effort: `$/cancelRequest` is sent, and a server that does not settle within `killGraceMs` loses the instance so the next query starts cleanly (`instance.ts:raceAbort`).
- One readiness budget (`READINESS_BUDGET_MS`, 30 s) covers the `initialize` handshake plus announced work-done progress; a handshake that never answers fails with `LSP_READINESS_TIMEOUT` and the half-started process is torn down. Every query then calls `settle` inside the workspace queue: a quiet instance answers at once, a later indexing batch is waited for, and `{ expired: true }` is returned only when the per-query deadline passes with tokens active. Navigation proceeds and logs; `diagnostics` refuses with `LSP_NOT_SETTLED` before `didOpen` (`instance.ts:initializeWithinBudget`, `instance.ts:settle`).
- `index.ts`'s `query` dispatches the positionless `diagnostics` arm to `instance.queryDiagnostics`, passing this file's `assertDiagnosticsCapabilities` gate (transient open stays, the position check is skipped); `instance.query` runs the navigation and `documentSymbol` arms. `diagnostics` is the only client→server command path: after that gate and the settlement, it sends `syntacticDiagnosticsSync` then `semanticDiagnosticsSync` through the connection inside one transient open. The allow-list refuses every other tsserver command; `readCommandBody` refuses a non-`success` or missing/non-array body as `LSP_MALFORMED_RESPONSE`; a malformed syntactic answer stops before the semantic send, and a semantic failure discards the syntactic list (`instance.ts:runDiagnostics`).
- Transient open requires legacy `textDocumentSync` Full/Incremental or explicit `openClose: true`; an omitted options field defaults false (`translate.ts:supportsTransientOpen`). Position encoding must be absent or `"utf-16"` (`translate.ts:negotiatePositionEncoding`).
- A query source is resolved, realpath-contained in the workspace, required to be a regular file, byte-capped and decoded as fatal UTF-8 before any server sees it (`host.ts:readHostSource`).
- Child env = ambient minus credential-shaped names (`/KEY|PASSWORD|SECRET|TOKEN/i`), `DURABLE_AGENTS_*` and `WATCH_REPORT_DEPENDENCIES`, then explicit `config.env` merged on top (`host.ts:scrubbedParentEnv`, `host.ts:childEnv`).
- `normalizeSymbols` flattens the hierarchical and flat document-symbol shapes into one pre-order outline: `kind` is the LSP `SymbolKind` name or `unknown`, flat `SymbolInformation` entries are depth 0, and a symbol deeper than `MAX_SYMBOL_DEPTH` is dropped with its subtree and counted in `truncated: { depth: true, count }` (`translate.ts:normalizeSymbols`).
- `goToTypeDefinition` is the fifth cursor request and reuses the locations arm; `documentSymbol` is the second positionless request and goes through the same transient open and per-query settlement (`instance.ts:runQuery`).
- Configuration is all-or-nothing and synchronous: a malformed shape or a nonpositive/non-clamped byte or timer cap throws before the backend is returned. Executable resolution is lazy so a missing binary cannot brick host open (`index.ts:createVtslsServer`, `index.ts:resolveVtslsConfig`).
- Only one transparent transport retry: a dead instance is disposed and evicted before a replacement is tried (`index.ts:query`).
- Framing bounds are real: a header over 64 KiB and a body over `maxMessageBytes` are fatal, decoding stays linear, and malformed JSON fails the connection (`framing.ts:MessageDecoder`).
- Server→client requests are limited: `workspace/configuration` is answered from static config, lifecycle bookkeeping with `null`, and `workspace/applyEdit` and unknown methods are rejected (`instance.ts:answerServerRequest`).

## Side Effects
- Spawns child processes (piped stdio, detached POSIX process group or Windows taskkill tree, SIGTERM→SIGKILL after `killGraceMs`) and retains a bounded stderr tail (`host.ts:LocalServerProcess`).
- Reads workspace source files; canonicalizes paths with realpath.
- Writes protocol frames to server stdin (`initialize`, `initialized`, `didOpen`, the query, `didClose`, `shutdown`, `exit`, cancellation).
- Keeps a process-local, bounded operational log ring that is never durable and never model-visible (`log-ring.ts:LspLogRing`). `dispose()` releases every process; no settings document is written.

## Verification
- Run: `pnpm --filter @durable-agents/host-lsp test`
