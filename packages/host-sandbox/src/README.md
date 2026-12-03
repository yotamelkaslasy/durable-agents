# host-sandbox Source Root

## Overview
Shell confinement for the host: the mode/policy vocabulary, the one per-call policy resolver, the local provider over bubblewrap (Linux) and Seatbelt (macOS), the shared writable-root derivation, the bwrap/SBPL profile builders, the escalation ladder, and runner-failure/denial diagnostics. It is a vocabulary-and-provider package: the fences that apply a policy to the `bash` and file tools live in `host-tools`, and the workspace jail in `host-workspace`. It depends only on `@durable-agents/contracts` and Node builtins.

## Interface
- `SandboxProvider` (`confine(argv, policy, signal?)`, `probe()`) and its fail-closed error `SandboxUnavailableError` with code `SANDBOX_UNAVAILABLE`; `SandboxPolicy`/`SandboxExecutionPolicy` (`mode`, `workspaceRoot`, `additionalWritableRoots`), `ConfinedSandboxMode` (excludes `danger-full-access`), `ConfinedArgv` (`argv`, `enforcement`, `denialSignatures`, `runnerFailureRules`), `RunnerFailureRule` (`allowedExitCodes?`, `fatalSignatures`, `informationalLines?`), `SandboxEnforcement` (`"full" | "partial"`), `SandboxRunnerName` (`bwrap`, `seatbelt`, `runner-command`), `SandboxProbe` (`types.ts`).
- `createLocalSandboxProvider(options?)` and `LocalSandboxOptions`: `platform`, `chain`, `probes.bwrap`/`probes.seatbelt`, `bwrapCommand`, `seatbeltExec`, `probeTimeoutMs`, `runnerCommand`, `runnerFailureSignatures` (`local.ts`). `probeEnvironment()` is exported for its regression test.
- `resolveSandboxPolicy({ approvedMode?, defaultMode, workspaceRoot, additionalWritableRoots })` → `SandboxExecutionPolicy` (`policy.ts`).
- `bwrapProfileArgs(policy)` and `seatbeltProfileArgs(policy)` return runner arguments before the trailing separator and command argv (`profiles.ts`). `writableRoots(policy)` and `canonicalPath(path)` (`roots.ts`).
- Escalation: `WIDER_MODES`, `ESCALATION_TARGETS`, `SANDBOX_ESCALATION`, `SandboxEscalationError` (`code`, `reason`), `SandboxEscalationReason`, `EscalationOutcome`, `EscalationApprover` (`request(reason)`), `EscalationRequest`, `EscalationApproval`, `validateEscalationArgs`, `approveEscalation`, `sandboxDenialMarker`, `escalationHintMarker`, `sandboxPermissionsDescription` (`escalation.ts`).
- Diagnostics: `classifyRunnerFailure(exitCode, stderr, rules)`, `matchesSignature(exitCode, stderr, signatures)`, `isRunnerSpawnFailure(error, runnerProgram, workdir)` (`diagnostics.ts`).
- `index.ts` re-exports the whole surface; there are no subdirectories.

## Invariants
- Confinement is fail-closed: `confine` returns enforcing argv or throws `SandboxUnavailableError`; silent unconfined passthrough is forbidden. `ConfinedSandboxMode` keeps `danger-full-access` out of every provider call, so no runner ever receives a bypass policy (`types.ts:SandboxProvider`, `types.ts:ConfinedSandboxMode`).
- Escalation is strictly-wider only: `read-only → {workspace-write, danger-full-access}`, `workspace-write → {danger-full-access}`, nothing above full access. Repeating the call's effective mode needs no approval; the check runs at execution time against the per-call mode, never in a tool schema (`escalation.ts:WIDER_MODES`, `escalation.ts:approveEscalation`).
- `ESCALATION_TARGETS` is the closed target vocabulary (`workspace-write`, `danger-full-access`); the schema enum stays registry-global while the effective mode is per-call truth (`escalation.ts:ESCALATION_TARGETS`).
- Every escalation failure is a `SandboxEscalationError` with exactly one closed reason: `not-wider`, `no-approver`, `rejected`, `cancelled`, `unavailable`, `invalid-arguments` (`escalation.ts:SandboxEscalationReason`, `escalation.ts:approveEscalation`).
- `sandbox_permissions` and `justification` travel together and the justification must be a non-empty sentence; either alone or blank is `invalid-arguments` (`escalation.ts:validateEscalationArgs`).
- `resolveSandboxPolicy` requires absolute `workspaceRoot` and absolute additional roots, and an approved escalation outranks `defaultMode` (`policy.ts:resolveSandboxPolicy`).
- Runner selection is by platform first, functional probes second; each candidate is probed at most once per provider lifetime and the verdict is cached. A sole candidate is probed too, and a platform with no chain fails closed without spawning (`local.ts:chainVerdict`).
- `runnerCommand` is an operator assertion: its wraps use bwrap-shaped profile args, report `full` enforcement and are never probed. It requires non-empty `runnerFailureSignatures`; signatures require `runnerCommand` and must be non-empty single-line strings. `probeTimeoutMs` must be positive and finite and `bwrapCommand`/`seatbeltExec`/`runnerCommand` non-empty (`local.ts:LocalSandboxProvider`).
- The writable allow-list is the mode's meaning: `read-only` allows nothing; `workspace-write` allows the workspace root, standing extra roots, `/tmp` and `os.tmpdir()`, canonicalized and deduplicated. `canonicalPath` uses native realpath and falls back to the spelling when resolution fails, so a missing root grants nothing (`roots.ts:writableRoots`, `roots.ts:canonicalPath`).
- Denial dialects are per-runner, not a union: `read-only file system` for bwrap, `operation not permitted` for Seatbelt, both for the operator runner (`local.ts:DENIAL_SIGNATURES`). Runner failure outranks denial: a matching fatal line (after exact informational exclusions and the optional exit-code gate) means the command never ran (`diagnostics.ts:classifyRunnerFailure`).
- Exit status alone never proves runner failure; `isRunnerSpawnFailure` needs a `ENOENT`/`EACCES` spawn code, a spawn syscall naming `argv[0]`, and an independently usable workdir (`diagnostics.ts:isRunnerSpawnFailure`).

## Side Effects
- Functional probes spawn the runner synchronously (`spawnSync`) with a positive timeout and a 64 KiB stderr bound; probes run once per provider lifetime, and their environment drops `LD_PRELOAD`/`DYLD_INSERT_LIBRARIES` (`local.ts:defaultProbeBwrap`, `local.ts:defaultProbeSeatbelt`, `local.ts:probeEnvironment`).
- `canonicalPath` resolves symlinks through `realpathSync.native`; `writableRoots` reads `os.tmpdir()`; `isRunnerSpawnFailure` stats and access-checks the workdir (`roots.ts`, `diagnostics.ts`).
- `confine` itself spawns nothing: it returns wrapped argv and classification facts for the caller to execute. No network, no disk writes, no settings document and no environment variable configures it; the only process-environment read is the probe's scrubbed copy (`local.ts:probeEnvironment`).

## Verification
- Run: `pnpm --filter @durable-agents/host-sandbox test`
