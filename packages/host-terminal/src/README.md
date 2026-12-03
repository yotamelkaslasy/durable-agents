# host-terminal source

## Overview
The persistent PTY capability. `TerminalSessionService` is the owner-scoped registry (ids, publication, authorization, the sandbox-mode fence and awaited cleanup), `LocalPtyBackend` is the shipped node-pty provider, and the surrounding modules own the seam types, the validated config, the process handle and inspector, the streaming sanitizer, bounded text retention and the per-session readiness contract. The shipped backend runs one interactive bash per session, sandboxed at spawn with argv from the host's sandbox seam; the surface is line-oriented, with no terminal emulator and no DA/DSR reply channel.

## Interface
- `service.ts`: `TerminalSessionService` (`registerBackend`, `listBackends`, `spawn`, `hasOwnerActivity`, `hasActivity`, `applyModeChange`, `startSend`, `read`, `signal`, `kill`, `list`, `disposeOwner`, `close`), `TerminalSessionServiceOptions` (`isOwnerLive?`, `idPrefix?`), `ApplyModeChangeOptions` (`isNoChange?`).
- `backend.ts`: `LocalPtyBackend`/`createLocalPtyBackend`, `LocalPtyBackendOptions` (`sandbox`, `environment`, `config?`, `platform?`, `allocation?`, `inspector?`), `LocalPtySandboxOptions` (`provider`, `defaultMode()`, `additionalWritableRoots()`), `LOCAL_PTY_PLATFORMS`, `supportsLocalPty`.
- `config.ts`: `PtyConfig`, `PtyConfigInput` (`backendType`, `shellPath`, `shellArgs`, `rows`, `cols`, `scrollbackLines`, `scrollbackMaxBytes`, `maxReadBytes`, `pollIntervalMs`, `exactProbeAfterMs`, `idleSilenceMs`, `handoffGraceMs`, `promptTailGraceMs`, `timeoutMs`, `disposeGraceMs`), `DEFAULT_PTY_CONFIG`, `DEFAULT_BACKEND_TYPE`, `DEFAULT_SHELL_PATH`, `DEFAULT_SHELL_ARGS`, `resolvePtyConfig`, `validatePtyConfig`, `ShellDialect`.
- `types.ts`: `TerminalBackend`, `TerminalBackendSession`, `TerminalBackendSpawnSpec`, `TerminalSpawnRequest`/`TerminalSpawnResult`, `TerminalSendRequest`/`TerminalSendResult`/`TerminalSendRead`/`TerminalSendOperation`, `TerminalReadRequest`/`TerminalReadResult`, `TerminalSignal`/`TERMINAL_SIGNALS`/`TerminalSignalResult`, `TerminalSessionId`/`terminalSessionId`, `TerminalSessionStatus`/`TerminalOutcome`/`TerminalSessionSnapshot`, `TerminalWaitReason`, `TERMINAL_ERROR_CODES`/`TerminalErrorCode`/`TerminalError`, `TerminalBackendCleanupError`.
- `session.ts`: `LocalPtySession` (the `TerminalBackendSession` implementation, exclusive sends and the readiness tiers); `process.ts`: `LocalPtyProcess`/`PtyProcessHandle`, `PtyAllocation`, `TerminalForeground`; `process-inspector.ts`: `createProcessInspector`, `ProcessInspector`, `ProcessSnapshot`, `ProcessIdentity`, `ProcessInspectorInternals`.
- `sanitize.ts`: `TerminalSanitizer`, `normalizeTerminalText`, `CONTROLLED_PROMPT` (`da> `), `PROMPT_MARKER_PREFIX` (`133;D;`), `SanitizedChunk`; `buffer.ts`: `BoundedTextBuffer`, `utf8Tail`.
- `index.ts` re-exports the public surface; `buffer.ts` and `process.ts` symbols are package-internal. Subdirectories: none.

## Invariants
- The owner is the owning Session's public id string, compared by equality; a foreign owner gets `FOREIGN_SESSION`, an unknown id `NO_SESSION`, a disposing service `SERVICE_DISPOSING`, and a disposed or not-live owner `OWNER_NOT_LIVE` (`service.ts:expectOwned`, `service.ts:assertOwnerLive`).
- At most one active send per session: a second start is refused `SEND_ACTIVE`, and the record clears when the operation settles (`service.ts:startSend`, `session.ts:LocalPtySession.startSend`).
- A spawn is published only after backend setup plus cancellation and owner-liveness re-checks; every failure path rolls the backend session back, rethrows the cancellation, and aggregates a rollback failure (`service.ts:TerminalSessionService.spawn`).
- Failed backend cleanup stays tracked as owner activity until owner or service disposal consumes it, so the sandbox-mode fence cannot mistake failed cleanup for quiescence (`service.ts:reserveSpawn`).
- The sandbox-mode fence serializes the settings write with every spawn: a spawn during the write is `SERVICE_BUSY`, an actual change while any owner has activity is `MODE_CHANGE_REFUSED`, and a no-change write is admitted (`service.ts:applyModeChange`).
- Readiness settles in a fixed order: the private prompt marker plus its printable tail with the shell owning the foreground, the exact syscall wait after `exactProbeAfterMs` (both `stdin_read`), output silence after `idleSilenceMs` plus the handoff/prompt-tail graces (`inferred_idle`), then `timeout`; a top-level exit settles `session_exit` (`session.ts:pollReadiness`, `session.ts:settleActive`).
- Only ownership evidence counts for a send: a stdin wait already present before the write is not evidence, and only a departure followed by a return makes a later wait post-write (`session.ts:LocalSendOperation.acceptsStdinWait`).
- The buffer retains UTF-16 verbatim (it never decodes or re-encodes, so it cannot introduce U+FFFD), evicting whole code units once either the byte cap or the line cap is crossed and setting `truncated` (`buffer.ts:BoundedTextBuffer`).
- The sanitizer resumes a control sequence split across chunks, holds a trailing CR for the next chunk, and discards an unterminated sequence past its bound through its terminator (`sanitize.ts:TerminalSanitizer`).
- Config validation rejects every non-positive numeric field except `promptTailGraceMs` (zero allowed), plus `maxReadBytes > scrollbackMaxBytes`, `handoffGraceMs < pollIntervalMs` and a nonzero `promptTailGraceMs < pollIntervalMs` (`config.ts:validatePtyConfig`).
- A spawn resolves the live config again, refuses a missing or relative cwd, and for any mode other than `danger-full-access` requires the sandbox provider's enforcing argv; it never runs the shell unconfined as a fallback (`backend.ts:LocalPtyBackend.spawn`).

## Side Effects
- Allocates node-pty processes and starts a shell in the session cwd; signals the verified foreground process group; tears the observed process tree down with `SIGTERM` then `SIGKILL` after `disposeGraceMs`, reporting a startup-plus-cleanup failure as `TerminalBackendCleanupError` (`backend.ts`, `process.ts:LocalPtyProcess`).
- Layers its terminal overrides after the host's environment allowlist: `TERM=dumb`, `PAGER=cat`, `GIT_PAGER=cat`, `PS1` = the controlled prompt, and a `PROMPT_COMMAND` that re-asserts `PS1` before each prompt (`backend.ts:terminalEnvironment`).
- Reads the platform process table (`/proc` on Linux, `/bin/ps` on macOS) and delivers owned signals; reads no environment of its own and touches no network (`process-inspector.ts`, `process.ts`).
- `disposeOwner`/`close` abort unpublished spawns, close every owned process tree and clear the registry, aggregating failures instead of hiding them (`service.ts:disposeOwner`, `service.ts:close`).

## Verification
- Run: `pnpm --filter @durable-agents/host-terminal test`
