# host-lsp Source Root

## Overview
The seam half of the LSP capability plus the composition root: a single-backend holder with per-query, order-independent selection by file extension over the closed query union, and the settings-composing wrapper that publishes the one stdio backend and owns its teardown. Composition is plain objects, not a Cordis service context: the seam returns the backend it replaced and the caller owns its disposer.

## Interface
- `createLspService(): LspService` and `finalExtension(filePath)`; the implementation `SingleBackendSeam` is private (`service.ts`). The returned seam has `setBackend(backend | undefined)` and `query(request, signal?)`.
- `createConfiguredLsp(config | undefined): ConfiguredLsp` (`configure.ts`). `ConfiguredLsp` extends `LspOperations` with `service`, `hasBackend()`, `reconfigure(config | undefined)` and idempotent `dispose()`.
- `LspError` and `LSP_ERROR_CODES` / `LspErrorCode` (`errors.ts`): `LSP_UNAVAILABLE`, `LSP_DISPOSED`, `LSP_RESTARTED`, `LSP_NOT_SETTLED`, `LSP_INVALID_WORKSPACE`, `LSP_READINESS_TIMEOUT`, `LSP_UNSUPPORTED_OPERATION`, `LSP_MALFORMED_RESPONSE`, `LSP_WORKSPACE_REQUIRED`.
- `types.ts`: `LSP_OPERATIONS`/`LspOperation` with the `POSITION_OPERATIONS` (definition, references, implementation, hover, goToTypeDefinition) and `POSITIONLESS_OPERATIONS` (`diagnostics`, `documentSymbol`) families, `LspRequest` (one arm per family), `LspPosition`, `LspRange`, `LspProviderQuery` (distributive over the request arm), `LspLocation`, `LspHover`, `LspDiagnostic`, `LspSymbol`, `MAX_SYMBOL_DEPTH`, `LSP_DIAGNOSTIC_SEVERITIES`, `LspQueryResult` (locations carry `resolvedWorkspaceUri`; hover is `LspHover | null`; diagnostics is a list; symbols carry `truncated` when the depth clamp dropped any), `LspBackend`, `LSP_SERVER_STATES`/`LspServerState`/`LspWorkspaceState`, `LspWorkspaceStatus`, `LspServerStatus`, `LSP_LOG_LEVELS`/`LspLogLevel`, `LspLogEntry`, `LspOperations` and `LspService`.
- `index.ts` is the package surface: it re-exports the above plus the stdio factory, config resolver, constants and config types from `./stdio/index.js`.
- Subdirectories: [./stdio/README.md](./stdio/README.md) — the stdio language-server backend (framing, connection, instance lifecycle, host I/O, translation, log ring).

## Invariants
- `setBackend` validates and admits everything before mutating: no extensions, an invalid or duplicated extension, or an empty language id throws and publishes nothing, so the previous backend keeps serving (`service.ts:SingleBackendSeam.setBackend`).
- Selection is by the file's final extension only, lowercased with a leading dot; a dotfile or a name with no extension yields `""` and never matches; selection never depends on publication order and a miss is `LSP_UNAVAILABLE` naming the path, the extension and `settings.lsp.vtsls.extensionToLanguage` (`service.ts:finalExtension`, `service.ts:SingleBackendSeam.query`).
- The query union is closed: adding an operation is a compile-enforced change across seam, backend and tool, and the seam exposes no protocol types or JSON-RPC escape hatch (`types.ts:LSP_OPERATIONS`).
- Reconfiguration is serialized and swaps whole: `reconfigure` validates the next config before the queue, publishes the one backend whole and closes the replaced backend's processes after the swap; a rejected config leaves the old backend serving, and `reconfigure(undefined)` publishes none (`configure.ts:createConfiguredLsp`).
- The backend is unpublished before its processes close, so no query can enter a draining backend; `dispose()` is idempotent and returns the same teardown (`configure.ts:createConfiguredLsp`).
- `warm` maps a non-`LspError` failure to `LSP_INVALID_WORKSPACE` while a cancellation rethrows unchanged, and answers `null` when no backend is live (`configure.ts:warm`).
- `normalizeSymbols` flattens both document-symbol wire shapes into one pre-order outline, maps `kind` to the LSP `SymbolKind` name (or `unknown`), and clamps nesting at `MAX_SYMBOL_DEPTH` with a counted `truncated: { depth: true, count }`; `goToTypeDefinition` reuses the locations arm (`stdio/translate.ts:normalizeSymbols`).
- The query contract admits two server commands and nothing else: `TSSERVER_DIAGNOSTICS_COMMANDS` is the allow-list, `assertTsserverDiagnosticsCommand` refuses every other name, and the instance's command sender is the only client→server command path (`stdio/instance.ts`). `settle` is per query and `LSP_NOT_SETTLED` is a query refusal, never an operator-surface one.

## Side Effects
- `createConfiguredLsp` starts and stops language-server processes through the stdio backend; `reconfigure` closes the previous backend's processes after the swap.
- Backend queries read source files through the stdio host; the seam itself does no I/O and `service.ts` holds no process state.
- It never writes the settings document: the caller supplies the one config and owns persistence (see `configure.ts`).

## Verification
- Run: `pnpm --filter @durable-agents/host-lsp test`
