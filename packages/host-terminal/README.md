# @durable-agents/host-terminal

## Overview
The persistent PTY: the owner-scoped session service seam and the local node-pty backend. `TerminalSessionService` owns ids, publication, the owner fence, the sandbox-mode fence and awaited cleanup; `LocalPtyBackend` runs one sandboxed interactive bash per session, takes its confinement argv from the host's sandbox seam at spawn, and implements the controlled-prompt readiness contract. The package is host-side only (dependencies `@durable-agents/contracts`, `@durable-agents/host-sandbox` and node-pty) and supports Linux and macOS only (`./package.json:dependencies`, `./src/backend.ts:LOCAL_PTY_PLATFORMS`). Its only entry is `./src/index.ts` (`./package.json:exports`); the code contract is `./src/README.md`.

## Interface
- `TerminalSessionService` — the session registry, owner fence and disposal: `registerBackend`, `listBackends`, `spawn`, `startSend`, `read`, `signal`, `kill`, `list`, `hasOwnerActivity`, `hasActivity`, `applyModeChange`, `disposeOwner`, `close`; with `TerminalSessionServiceOptions` and `ApplyModeChangeOptions` (`./src/service.ts:TerminalSessionService`).
- `createLocalPtyBackend`/`LocalPtyBackend` — the node-pty backend; `LOCAL_PTY_PLATFORMS`, `supportsLocalPty`, `LocalPtyBackendOptions`, `LocalPtySandboxOptions`, `LocalPtyPlatform` (`./src/backend.ts`).
- `resolvePtyConfig`/`validatePtyConfig`, `DEFAULT_PTY_CONFIG`, `DEFAULT_BACKEND_TYPE`, `DEFAULT_SHELL_PATH`, `DEFAULT_SHELL_ARGS`, `PtyConfig`, `PtyConfigInput`, `ShellDialect` (`./src/config.ts`).
- `createProcessInspector` and the `ProcessInspector`, `ProcessInspectorInternals`, `ProcessIdentity`, `ProcessSnapshot` types (`./src/process-inspector.ts`).
- `TerminalSanitizer`/`normalizeTerminalText`, `CONTROLLED_PROMPT` (`da> `), `PROMPT_MARKER_PREFIX` and `SanitizedChunk` (`./src/sanitize.ts`).
- The seam types `TerminalBackend`, `TerminalBackendSession`, `TerminalBackendSpawnSpec`, `TerminalSpawnRequest`/`TerminalSpawnResult`, `TerminalSendRequest`/`TerminalSendResult`/`TerminalSendRead`/`TerminalSendOperation`, `TerminalReadRequest`/`TerminalReadResult`, `TerminalSignal`/`TERMINAL_SIGNALS`/`TerminalSignalResult`, `TerminalSessionId`/`terminalSessionId`, `TerminalSessionStatus`/`TerminalOutcome`/`TerminalSessionSnapshot`, `TerminalWaitReason`, `TERMINAL_ERROR_CODES`/`TerminalErrorCode`/`TerminalError` and `TerminalBackendCleanupError` (`./src/types.ts`).
- Config: constructor options are `PtyConfigInput`/`LocalPtyBackendOptions` — shell path and args, scrollback limits, read size, timeouts and the readiness bounds — resolved from `DEFAULT_PTY_CONFIG` and validated at construction and at every spawn. The app maps `settings.json` `terminal` into this config (scrollback lines and send timeout), the spawn-time sandbox mode and extra writable roots arrive as `defaultMode`/`additionalWritableRoots` getters, and the host's safe shell environment allowlist is injected (`apps/backend/src/open/terminals.ts:ptyConfigFor`, `./src/backend.ts:LocalPtySandboxOptions`). No environment read.
- Extension points: the `TerminalBackend` seam. `createLocalPtyBackend` is the shipped backend, registered on the one `TerminalSessionService`; the app registers it under type `shell` on Linux/macOS and leaves the service backend-less elsewhere so a request fails closed with `NO_BACKEND` (`./src/service.ts:registerBackend`, `apps/backend/src/open/terminals.ts:openTerminals`).
- Subdirectories: [./src/README.md](./src/README.md) — the package's only code home.

## Invariants
- The one owner of a terminal is the owning Session's public id string; a foreign owner gets `FOREIGN_SESSION`, an unknown id `NO_SESSION`, a disposing service `SERVICE_DISPOSING`, a disposed or not-live owner `OWNER_NOT_LIVE` (`./src/service.ts:expectOwned`).
- A spawn is published only after backend setup and the cancellation/owner-liveness re-checks; a failed spawn closes the backend session it created and rethrows the cancellation, and failed cleanup stays counted as owner activity until disposal consumes it (`./src/service.ts:TerminalSessionService.spawn`, `./src/service.ts:reserveSpawn`).
- The sandbox-mode fence spans the asynchronous `settings.json` write: a spawn during the write is `SERVICE_BUSY`, an actual mode change while any owner has terminal activity is `MODE_CHANGE_REFUSED`, and a no-change write is admitted (`./src/service.ts:applyModeChange`).
- At most one active send per session (`SEND_ACTIVE`), and the five allowed signals are `SIGINT`, `SIGTERM`, `SIGKILL`, `SIGTSTP`, `SIGHUP`, delivered to the verified foreground process group (`./src/service.ts:startSend`, `./src/types.ts:TERMINAL_SIGNALS`).
- A confined spawn must get enforcing argv from the sandbox provider; the backend never runs the shell unconfined as a fallback, and the confinement mode is the process boundary for the terminal's life — there is no per-command escalation inside a terminal (`./src/backend.ts:LocalPtyBackend.spawn`).
- Only Linux and macOS are supported: another platform throws at backend construction (`./src/backend.ts:LOCAL_PTY_PLATFORMS`), and the backend type is the registry key the service selects.
- Validation rejects every non-positive numeric bound except `promptTailGraceMs` (zero allowed), plus `maxReadBytes > scrollbackMaxBytes`, `handoffGraceMs < pollIntervalMs` and a nonzero `promptTailGraceMs < pollIntervalMs` (`./src/config.ts:validatePtyConfig`).
- The six model-facing `terminal_*` tools (`terminal_open`, `terminal_send`, `terminal_read`, `terminal_signal`, `terminal_list`, `terminal_close`) and their cards live in `host-tools`/`client-tools`, not here (`packages/host-tools/src/index.ts`, `packages/client-tools/src/chat-terminal-card.tsx`).

## Side Effects
- Spawns node-pty processes running an interactive bash in the session cwd with the controlled prompt, delivers signals to the verified foreground process group, and tears the observed process tree down with `SIGTERM` then `SIGKILL` after the grace period, using the platform process table (`/proc` on Linux, `/bin/ps` on macOS) (`./src/backend.ts`, `./src/process-inspector.ts`).
- Layers its terminal overrides after the host's environment allowlist (`TERM=dumb`, pager overrides, `PS1` and `PROMPT_COMMAND` for the prompt marker), so no ambient credential reaches the shell through this path (`./src/backend.ts:terminalEnvironment`).
- `disposeOwner`/`close` abort unpublished spawns, close every owned process tree and clear the registry, aggregating cleanup failures rather than hiding them; `close()` rejects with the aggregate after attempting every cleanup (`./src/service.ts:disposeOwner`, `./src/service.ts:close`).
- Makes no network call and reads no environment of its own.

## Verification
- Run: `pnpm --filter @durable-agents/host-terminal test`
