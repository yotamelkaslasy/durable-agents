# selfdev — host supervisor for reload

## Overview
`selfdev/` is the restart loop behind `pnpm selfdev`: the backend host cannot respawn itself and a
child holding the data-directory lock must exit before its successor opens the store, so an external
supervisor owns respawns. The loop is kept apart from the entry `../selfdev.ts` so the restart
decision is testable without spawning a real host (`supervisor.ts:runSupervisor`).

## Interface
- `supervisor.ts:SELFDEV_HOST_ARGV` is the child argv: `--env-file-if-exists=.env --import vite-plus/register src/main.ts`.
- `supervisor.ts:runSupervisor` runs hosts until an operator stop or a non-reload exit and returns the process exit code; `supervisor.ts:HostChild`, `HostProcessExit`, `SupervisorOptions` are its contract.
- `supervisor.ts:supervisorAction` makes the one per-exit decision: `"respawn"` only for `HOST_RELOAD_EXIT_CODE` (`../reload.ts:HOST_RELOAD_EXIT_CODE`, 75), else `"exit"`.
- `host-child.ts:spawnHostChild` starts one child with `node` and the marker env; `host-child.ts:hostChildEnv` forces `SELFDEV_ENV=1` (`../reload.ts:SELFDEV_ENV`).
- `supervisor.ts:describeExit` renders the exit facts for the log line.

## Invariants
- One child at a time and one decision per exit; a failed spawn or any non-reload exit ends the loop instead of crash-looping (`supervisor.ts:supervisorAction`).
- A stop request (abort) kills the child with `SIGTERM`, escalates to `SIGKILL` after the grace (default 5 s), and still waits for `exited` (`supervisor.ts:runSupervisor`).
- An abort that lands between the loop check and listener registration still stops the child; the listener is removed after each exit (`supervisor.ts:runSupervisor`).
- The reload marker is added, never read from the inherited environment: the tool exists only under the supervisor (`host-child.ts:hostChildEnv`).
- Exit codes: `0` for an operator stop, the child's own code otherwise, `1` when the spawn failed or the end is unknown (`supervisor.ts:runSupervisor`).

## Side Effects
- Spawns the host as a child process sharing stdio, and sends it `SIGTERM`/`SIGKILL` signals (`host-child.ts:spawnHostChild`, `supervisor.ts:runSupervisor`).
- Runs a grace timer per child and reports supervisor progress lines to stderr (`supervisor.ts:runSupervisor`, `../selfdev.ts`).

## Verification
- Run: `pnpm --filter @durable-agents/backend test`
