# `@earendil-works/pi-env`

> A Rust daemon plus a client class that let a Durable agent's tools run on another machine while the host, storage, and credentials stay local.

- Package: `@earendil-works/pi-env` `1.5.0` (upstream `packages/env/package.json`).
- Source: tag `v1.5.0` (`f9a2636`). Detailed line citations below are the `v1.3.0` baseline.
- Status in durable-agents: **not installed** (reference only). Adoption requirements are below.

## 1.5.0 update

- **Breaking: `RemoteWatcher` follows Durable's `FileWatcher`.** `close(context)` is `stop(context)`,
  and changes are tagged by `kind`: `{ kind: "paths", paths }`, `{ kind: "overflow" }`, or
  `{ kind: "failed", error }` (was `{ paths }`, `{ overflow: true }`, `{ error }`). The daemon's
  `watch` protocol is unchanged. Durable's own `@earendil-works/pi-durable/env` `FileSystem.watch()`
  carries the same tagged `FileChange` and `stop()` contract; this app's workspace jail uses that
  entrypoint and is migrated.
- `exec`/`pty` fail with `spawn_error` instead of hanging when the daemon cannot start a helper thread, and
  `Connection.close()` no longer leaves running commands behind on Unix (it kills their process groups on
  `SIGTERM`/`SIGINT`/`SIGHUP` before exiting). Not installed here.

## 1.4.0 update

The 1.4.0 changelog contains no entries and no package API delta was found. The reference below
remains the verified 1.3.0 description; the package is not installed or adopted here.

## What it is

Two halves:

- **The daemon** (packages/env/daemon/src/main.rs:1) is a small Rust program started as `pi-env serve --token <hex>`, usually over `ssh`. It speaks a length-prefixed frame protocol on stdin/stdout and performs file operations, commands, watches, and pseudo-terminals on the remote machine (docs/protocol.md:3-4).
- **`RemoteExecutionEnv`** (packages/env/src/remote-env.ts:354) is a Durable `ExecutionEnv` that drives that daemon through a `Connection`. It implements the same interface as `NodeExecutionEnv`: `FileSystem` and `Shell` (packages/durable/src/env/index.ts:374).

The contract is not "similar behaviour": it is the same semantics. The reference is Durable's `NodeExecutionEnv` running on the remote machine, and Durable's env conformance plus a differential test check each rule (docs/semantics.md:1-4). The split is explicit: path resolution, error-code mapping, read sizes, line readers, and result precedence run in the client; system calls, processes, spill files, line scans, command decoding, and watching run in the daemon (docs/semantics.md:8-19).

The wire format is one frame shape in both directions (docs/protocol.md:14-23):

```text
u32 length | u8 type | u32 id | u32 jsonLength | json | raw payload
```

All integers big-endian, frames at most 16 MiB, and six types: request, result, error, event, cancel, ping (docs/protocol.md:25-35; packages/env/daemon/src/frame.rs:6-11). Events carry progress for a running request without finishing it — command output, terminal output, watch changes.

## When to use it / when not

Use it when the agent's tools must see a filesystem or machine that is not the host process: a remote repository, a GPU box, a build server, a mobile device over SSH. The durable worker, its JSONL or SQLite storage, the model credentials, and the browser connection stay where they are; only effects travel.

Do not use it when:

- The workspace is local. Durable's own `NodeExecutionEnv` needs no daemon, no SSH trust store, and no deployment step: it is the same-machine environment in `@earendil-works/pi-durable/env/node` (packages/durable/src/env/node.ts:1).
- You need interactive terminals on Windows: `pty` answers `ENOTSUP` there (CHANGELOG.md:12, README.md:55-56).
- You cannot deploy and verify a binary on the remote host, or cannot own a known-hosts file: every start verifies the daemon by SHA-256 and fails otherwise (packages/env/src/ssh.ts:405-420).
- You want containers instead of a remote login: a per-conversation container implements `ExecutionEnv` more directly (Durable's README shows one env function per conversation).

Adoption in a host like durable-agents requires: the package, daemon binaries for each target (built with `npm run build:daemon` or taken from the published `bin/`), an SSH target the user trusts, a known-hosts file the application owns, and a place to deploy the daemon.

## Entrypoints

| Subpath | Source | Runs in |
| --- | --- | --- |
| `.` | src/index.ts | Node only: spawns processes and opens SSH |

`package.json` declares a single export map entry; the daemon is not a JS entrypoint but a binary the client ships and deploys (`files` includes `bin`; packages/env/package.json:17-19).

## API surface

### Connection

| Export | Kind | What it does | Source |
| --- | --- | --- | --- |
| `new Connection({ command, onLog? })` | class | One daemon session over a child process; `command` is argv or an async factory called at each start | packages/env/src/connection.ts:66-75, 181 |
| `connection.info()` | method | The daemon's `hello`: protocol, version, os, arch, home, tmpdir, cwd, features | packages/env/src/connection.ts:194 |
| `connection.request(op, json, options?)` | method | One operation: `{ json, payload, session }`; cancellation sends `cancel` | packages/env/src/connection.ts:203 |
| `connection.close()` | method | Stop the daemon and fail pending requests | packages/env/src/connection.ts:216 |
| `isConnectionLost(error)` | function | True for the `{ code: "unknown", lost: true }` failure of a dropped connection | packages/env/src/connection.ts:126-128 |
| `RemoteError` | class | A daemon failure with its Node-style `code`, `path`, and raw fields | packages/env/src/connection.ts:22-35 |
| `nodePlatform(info)` | function | Daemon names to Node's: `linux`/`macos`/`windows` → `linux`/`darwin`/`win32`, `x86_64`/`aarch64` → `x64`/`arm64` | packages/env/src/connection.ts:60 |

### Execution environments

| Export | Kind | What it does | Source |
| --- | --- | --- | --- |
| `new RemoteExecutionEnv({ connection, id, cwd, shellPath?, shellEnv?, watch? })` | class | A Durable `ExecutionEnv` on the daemon's machine; `id` is the file namespace | packages/env/src/remote-env.ts:51-61, 354-372 |
| `env.listFiles(path, options?, context?)` | method | Optional Durable capability: bounded, gitignore-aware tree listing with `truncated` | packages/env/src/remote-env.ts:726; docs/protocol.md:101-112 |
| `LocalExecutionEnv` | class | `NodeExecutionEnv` plus `listFiles` through a daemon on this machine | packages/env/src/list-files.ts:74,84 |
| `localDaemon()` | function | Path to the daemon binary for this machine | packages/env/src/ssh.ts:362 |

`RemoteExecutionEnv` keeps the whole `ExecutionEnv` surface: file and directory operations, binary and line readers, `exec` with optional output `window`, `watch`, `cleanup()`, and the optional `listFiles`. Errors are mapped to Durable's `FileError` codes exactly as `NodeExecutionEnv` maps Node's (packages/env/src/errors.ts:12-34).

### SSH bootstrap and host keys

| Export | Kind | What it does | Source |
| --- | --- | --- | --- |
| `SshTarget` | type | `{ host, user?, port?, identityFile?, knownHostsFile, hostKeyAlias, ssh?, configFile? }` | packages/env/src/ssh.ts:23-38 |
| `scanHostKey(target)` | function | `{ lines, fingerprints }` for the owner to compare out of band | packages/env/src/ssh.ts:182 |
| `acceptHostKey(target, lines)` / `forgetHostKey(target)` | function | Add the scanned key to the app's known-hosts file / remove it | packages/env/src/ssh.ts:258, 282 |
| `detectPlatform(target)` | function | Remote os, arch, shell, home, tmpdir, and setup warnings | packages/env/src/ssh.ts:329 |
| `deployDaemon(target, remote, binary?)` | function | Upload by `ssh` if the SHA-256-named file is missing or differs; returns the remote path | packages/env/src/ssh.ts:405 |
| `connectSsh(options)` | function | Detect, deploy, and return `{ connection, remote }`; failures reject here | packages/env/src/ssh.ts:532 |
| `sshConnection(options)` | function | The same lazily: nothing happens until the first request | packages/env/src/ssh.ts:519 |
| `packagedDaemon(remote)` | function | The shipped binary for a remote platform | packages/env/src/ssh.ts:356 |
| `SshConnectOptions` | type | `SshTarget` plus `binary?`, `loginShell?`, `onLog?` | packages/env/src/ssh.ts:464-473 |

`ssh` runs with `BatchMode`, strict host-key checking against the application's own known-hosts file under a fixed alias, no forwarding, no shared connections, and no configured commands (README.md:31-34). A changed host key is never accepted without removing the old one (CHANGELOG.md:22).

### Terminals and watchers

| Export | Kind | What it does | Source |
| --- | --- | --- | --- |
| `openTerminal(connection, options)` | function | Run `argv` (default: the user's login shell) in a daemon PTY | packages/env/src/terminal.ts:93 |
| `TerminalOptions` | type | `{ cwd, argv?, env?, inheritEnv?, cols, rows, onData }` | packages/env/src/terminal.ts:6-20 |
| `RemoteTerminal` | class | `pid`, `exited`, `write`, `resize`, `close()`, `foreground()` | packages/env/src/terminal.ts:30-77 |
| `RemoteWatcher` | class | A daemon-side `FileWatcher`; reconnects after a lost connection and reports `overflow` | packages/env/src/watch.ts:23 |
| `RemoteWatchOptions` | type | `{ mode?, pollIntervalMs?, maxDirectories? }` | packages/env/src/watch.ts:7-13 |

### Errors

`SshError`, `HostKeyUnknownError`, and `HostKeyChangedError` cover the SSH path (packages/env/src/ssh.ts:40-46); `RemoteError` and `isConnectionLost()` cover the daemon path; everything the environments return is mapped into Durable's `FileError`/`ExecutionError` vocabulary, so host code that already handles `NodeExecutionEnv` needs no new error cases.

## Minimal example

Read-verified against the 1.3.0 types and README, **not executed**: this checkout has no daemon binary (`packages/env/bin/` is produced at publish time; `daemon/target/` does not exist), and there is no SSH target here.

```ts
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { acceptHostKey, connectSsh, RemoteExecutionEnv, scanHostKey } from "@earendil-works/pi-env";
import { Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

const context = BACKGROUND_CONTEXT;
const target = { host: "gpu-box", knownHostsFile: "/data/ssh/known_hosts", hostKeyAlias: "pi-env-gpu" };

// Once, with the owner: show the fingerprint, then trust it.
const { lines } = await scanHostKey(target);
await acceptHostKey(target, lines);

// Detect the remote system, deploy the daemon if missing, start it over ssh.
const { connection } = await connectSsh(target);
const env = new RemoteExecutionEnv({ connection, id: "pi-env:gpu", cwd: "/home/me/project" });

const harness = await Harness.open(await openNodeSqliteStorage("./session.sqlite"), {
  models,
  registry,
  env: () => env, // one remote namespace for every conversation
}, context);

await harness.root(context, { agent: { cwd: "/home/me/project" } });
await harness.close(context);
env.cleanup();      // kill remote process groups this environment started
connection.close(); // stop the daemon
```

Notes that matter when you do run it:

- `connectSsh` rejects with `HostKeyUnknownError` if the key is not trusted yet; `sshConnection` defers the same failure to the first tool call (packages/env/src/ssh.ts:519-538).
- `deployDaemon` needs `sha256sum`, `shasum`, or `openssl` on the remote host and fails with `<host> has no sha256sum...` otherwise (packages/env/src/ssh.ts:416).
- `env.id` must be stable per remote host: Durable serializes `edit`/`write` on one file by `id` plus path (Durable README.md:345).
- `cleanup()` kills the process groups the environment started; `connection.close()` stops the daemon, which kills everything it started anyway (docs/protocol.md:64-66).

## Using it in durable-agents

Status: **not installed**. The backend currently builds a local, confined `ExecutionEnv` per conversation from the workspace root (`apps/backend/src/host.ts`). pi-env is the supported way to move that root to another machine, and adopting it would change these things:

- **Where files are.** The workspace root becomes a remote path; `git`, `read`, `edit`, and `bash` then act there. Nothing else in the product moves: JSONL under `~/.durable-agents`, model keys, and the Chord WebSocket stay in the Node backend.
- **Where the daemon lives.** Add the package, and either build daemons with `npm run build:daemon` or rely on the published package's `bin/`. The deployed copy is named by its SHA-256 and verified before every start, so a rebuilt daemon redeploys on the next connection (packages/env/src/ssh.ts:405-420).
- **What the user trusts.** Ship the `scanHostKey`/`acceptHostKey` flow as host UI, and keep `knownHostsFile` inside the data directory so the single local user owns the trust store (packages/env/src/ssh.ts:182-282).
- **How the env is built.** Replace the `env` callback's body with `new RemoteExecutionEnv({ connection, id: "pi-env:<target>", cwd: target.cwd })`. Keep one `Connection` per target for the process lifetime; a tool call never needs a new daemon.
- **What the UI gains.** `env.listFiles()` is the optional Durable capability the backend's file tree can call; when a daemon predates it the call returns `not_supported` and the current local walk still works (README.md:36-41).
- **What not to add.** `pi-agent-core`/`pi-coding-agent` are still not needed, and nothing about pi-env changes the browser transport or the single-user rule.

## Gotchas

- **The source checkout has no `bin/`.** `deployDaemon` throws `No pi-env daemon for <platform>-<arch> at <path>` before it touches the network (packages/env/src/ssh.ts:410-411). Build the daemon or install the published package.
- **A frame is at most 16 MiB**, and larger transfers are split by the client; a framing error ends the connection (docs/protocol.md:25-26).
- **A dropped connection stops remote work.** Each side pings every 5 s; the daemon kills every process group it started and exits after 30 s without bytes (docs/protocol.md:64-66). The client fails pending requests with `{ code: "unknown", lost: true }` and starts a fresh daemon on the next request.
- **Handles belong to one daemon session.** After a reconnect, a handle from the old session fails instead of reaching the new daemon (docs/protocol.md:66-67).
- **Timeouts and aborts are errors; a nonzero exit is not.** `exec` returns `{ exitCode, spillPath? }`, and only `timeout`/`aborted`/`shell_unavailable`/`spawn_error` are failures (docs/protocol.md:120-126). `cleanup()` kills without aborting, so the command settles with `137` (docs/semantics.md:57).
- **`listFiles` is feature-gated.** Older daemons omit it from `hello.features` and answer `not_supported`; callers fall back to their own walk (README.md:39-40).
- **Terminals are Unix-only** (`ENOTSUP` on Windows) and are not persisted: a lost connection kills the terminal, daemon-side (packages/env/src/terminal.ts:26-29, CHANGELOG.md:12).
- **Watching reconnects with `overflow`**: after a lost connection the client opens the watcher again and reports an overflow, so consumers must rescan (docs/semantics.md:68).
- **Windows string commands run through Git Bash**, argv commands run directly (README.md:58-59).
- **The daemon is deployed per user and path**, not per workspace: `daemonPath` keys by remote home, so two hosts with the same home do not collide only because they are different machines.

## What changed in 1.3.0 (baseline)

- **1.3.0 has no pi-env entries** (CHANGELOG.md:3-5). The newest features are 1.2.0's: `listFiles` in the daemon and on `RemoteExecutionEnv`, `LocalExecutionEnv`, `nodePlatform()`, pseudo-terminals with `openTerminal()`/`RemoteTerminal`, and `RemoteTerminal.foreground()` (CHANGELOG.md:7-13).
- **1.1.0 is empty** (CHANGELOG.md:15-16); 1.0.4 is the initial release with `RemoteExecutionEnv`, `Connection`, and the SSH bootstrap (CHANGELOG.md:19-22).
- Against 1.2.0-era notes: if a note says pi-env cannot list a tree or open a terminal, that is now wrong — both exist, and `listFiles` is the same optional method Durable checks for.

## Source map

- packages/env/src/remote-env.ts:51 — `RemoteExecutionEnvOptions`: the whole surface a host configures.
- packages/env/src/remote-env.ts:354 — the class: how it composes `FileSystem` and `Shell` over one connection.
- packages/env/src/connection.ts:66 — `ConnectionOptions`, including the `command` factory used by the SSH bootstrap.
- packages/env/src/ssh.ts:405 — `deployDaemon`: hashing, remote path, and the failure modes.
- packages/env/src/ssh.ts:519 — `sshConnection`: lazy detection, deploy, and retry semantics.
- packages/env/src/terminal.ts:6 — `TerminalOptions` and the raw-output contract.
- packages/env/src/watch.ts:7 — `RemoteWatchOptions`: native versus polling.
- packages/env/docs/protocol.md:14 — the frame layout and the six message types.
- packages/env/docs/semantics.md:8 — the client/daemon split of work; read this before debugging a difference from `NodeExecutionEnv`.
- packages/env/daemon/src/main.rs:1 — the Rust entry point: same protocol, other side.
