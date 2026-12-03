# `@earendil-works/pi-codemode`

> Runs model-written JavaScript in a QuickJS WebAssembly VM whose only capability is calling host-injected tools.

- Package: `@earendil-works/pi-codemode` `1.7.0` (upstream `packages/codemode/package.json`).
- Source: published 1.7.0 tarball; [immutable upstream](https://github.com/earendil-works/pi/tree/fb0fe823539f6d04850f6e34748c01f01f212e1f). The 1.7.0 section is current; earlier deltas and 1.3.0 line citations are history.
- Status in durable-agents: **direct host-tools dependency at 1.7.0**, also a pi-durable dependency. `packages/host-tools/src/index.ts` already imports `CodemodeSandbox` through the existing catalog-backed manifest entry; this upgrade adds no dependency.

## 1.7.0 update

The published 1.6.0→1.7.0 JavaScript and declarations are byte-identical; only package metadata
changes. `CodemodeSandbox` and its option types are unchanged, so the host-tools wrapper needs no edit.
The release notes' new `models.generateImages()` `{ aspectRatio, size }` argument lives in pi-durable's
code-mode globals, whose declarations are also unchanged.

## 1.6.0 update

The published 1.5.2 and 1.6.0 JavaScript and declaration files are byte-identical; only package metadata
moves. See the [immutable codemode source](https://github.com/earendil-works/pi/tree/faac585884ae2c013a6b1400f3e9e77f10b34bac/packages/codemode).
The changed Code Mode grouping API is in pi-durable (`Extension.namespace`), not pi-codemode, and is
not adopted here. The host-tools sandbox import and existing catalog dependency remain direct.

## 1.5.1/1.5.2 update (history)

Evidence: the `v1.5.2` `.d.ts` and `dist` diff. No export was removed; the delta is additive and internal.

- **`resolveSchemaRef(ref, root)` is exported.** It resolves a local `$ref` (`#`, `#/$defs/Item`) through
  URI-decoded and JSON-Pointer-unescaped segments. A malformed `%` escape now names nothing and renders
  as `unknown`, instead of failing every code-mode run (the pi-durable 1.5.1 fix reaches this helper).
- **The existing `$ref` expansion uses that resolver.** Tool declarations that put local references
  behind `$defs` (the MCP and recursive-schema shapes) now render `unknown` for a malformed escape instead
  of aborting every code-mode run; a referenced definition still expands only when the expansion budget
  allows it.
- **The prelude prints `NaN` and `Infinity` as text** from `console.*` and thrown non-Errors;
  `JSON.stringify` previously turned both into `null`.
- No API removal. The host uses the sandbox directly and pi-durable's Code Mode extension.

## 1.5.0 update (history)

The `pi-codemode` 1.5.0 changelog changes only the README: the tool example builds its parameters with
`@earendil-works/pi-schema` instead of TypeBox. There is no API or source delta; everything below remains
applicable.

## 1.4.0 update

The `pi-codemode` 1.4.0 changelog has no API changes, and the package's source and distribution
have no code delta from 1.3.0. All behavior and limitations below remain applicable. The package
version advances in lockstep with Pi Durable.

## What it is

- A script is the body of an async function in a fresh QuickJS VM per execution. Nested tool calls run on the host and never enter the model's context; only the script's `output` and `value` come back (`packages/codemode/README.md:3`, `packages/codemode/README.md:362-368`).
- On Node and Bun the VM runs in a worker thread; results and `close()` settle once shutdown is *requested*, not once the worker exits (`packages/codemode/README.md:62`, `packages/codemode/src/runtime/host.ts:59-66`).
- Three sandbox classes share one API, script environment, and result type: `CodemodeSandbox` (worker thread), `InlineCodemodeSandbox` (calling thread, interrupt budget), `RemoteCodemodeSandbox` (another isolate, usually a Durable Object) (`packages/codemode/README.md:126-136`, `packages/codemode/src/runtime/execution.ts:460-466`).
- Script surface: `tools.<name>(args)`, `ALL_TOOLS`, `text()`, `image()`, `exit()`, `store()`/`load()`, `console.*`, configured globals, and an optional first line `// @options: {...}` (`packages/codemode/README.md:47-56`, `packages/codemode/src/source.ts:11`). Nothing else: no timers, `fetch`, `process`, `require`, or modules (`packages/codemode/README.md:56`).
- Output items are `{ type: "text", text }` or `{ type: "image", data, mimeType }`; `console.*` text items carry `console: true` (`packages/codemode/src/types.ts:47-49`).
- The result is a union: success has `value`, `output`, `calls`, `storeWrites`; failure has `error.kind` of `script`, `timeout`, `aborted`, or `sandbox` (`packages/codemode/src/types.ts:94-109`, `packages/codemode/src/types.ts:59-73`). `execute()` never rejects for script failures (`packages/codemode/src/runtime/execution.ts:496-499`).
- `sandbox.start()` is the deterministic form: the host answers every call with `run.deliver(seq, now, id, outcome)`, the VM clock reads `startedAt`, randomness comes from `seed`, and results are applied in the caller's `seq` order, so a host can replay a script after a restart (`packages/codemode/README.md:314-343`, `packages/codemode/src/runtime/execution.ts:530-566`).
- No pi dependencies (`packages/codemode/README.md:5`); one runtime dependency, `quickjs-wasi` (`packages/codemode/package.json:69-71`).

## When to use it / when not

Use it when:

- A task is a loop over tools whose intermediate payloads are large and mostly noise. Filtering and aggregation happen inside the sandbox, so the model pays for the summary only (`packages/codemode/README.md:3`).
- The host must bound what generated code can do. The VM has no I/O and no timers; capabilities are exactly the tools, globals, and `store` the host passes (`packages/codemode/README.md:56`, `packages/codemode/src/types.ts:112-132`).
- A durable host must resume a script after a restart without re-running its calls; that is what `start()` and the per-call journal in pi-durable are for (`packages/codemode/README.md:314-326`, `packages/durable/src/codemode/codemode.ts:460-471`).

Do not use it when:

- The work is heavy computation: QuickJS is an interpreter and several times slower than V8 (`packages/codemode/README.md:374`).
- The script needs network, timers, files, or Node APIs. Add a tool instead; the script calls it (`packages/codemode/README.md:56`).
- The model must see each intermediate result to decide the next step. One script has no mid-course correction.
- The bundle has no WebAssembly. `CodemodeSandbox` also needs `node:worker_threads` and the wasm file on disk (`packages/codemode/src/runtime/host.ts:1`, `packages/codemode/README.md:108`).

## Entrypoints

| Subpath | Source | Runs in |
| --- | --- | --- |
| `.` | `src/index.ts` | Node, Bun (worker threads, wasm from disk) |
| `./declarations` | `src/declarations.ts` | anywhere; pure TypeScript-building |
| `./source` | `src/source.ts` | anywhere; parses `@options` |
| `./portable` | `src/portable.ts` | Workers, Durable Objects, browsers; no `node:` imports |
| `./cloudflare` | `src/cloudflare.ts` | Workers built with Wrangler (`cloudflare:workers` plus compiled wasm) |
| `./worker` | `src/runtime/worker.ts` | Node/Bun worker entry, imported for its side effect |

- The exact export map is `packages/codemode/package.json:8-38`. `./portable` deliberately excludes `CodemodeSandbox` (`packages/codemode/src/portable.ts:1-6`); `./cloudflare` re-exports all of `./portable` and adds the Durable Object plus the Wrangler-compiled wasm (`packages/codemode/src/cloudflare.ts:25-40`).
- `./worker` has no named exports; the worker starts when the module is imported (`packages/codemode/src/runtime/worker.ts:1-11`). Bundled hosts pass their own `workerUrl` (`packages/codemode/README.md:110-124`).

## API surface

Sandboxes and their constructors:

| Export | Kind | What it does | Source |
| --- | --- | --- | --- |
| `CodemodeSandbox` | class | Worker thread per execution; Node and Bun | `packages/codemode/src/runtime/host.ts:84-88` |
| `CodemodeSandboxBase` | class | Shared tool table, defaults, `execute`, `start`, `close` | `packages/codemode/src/runtime/execution.ts:460` |
| `InlineCodemodeSandbox` | class | VM on the calling thread; `interruptBudget` is the only limit on pure compute | `packages/codemode/src/runtime/inline.ts:122-125` |
| `RemoteCodemodeSandbox` | class | VM in another isolate; tools stay in the caller | `packages/codemode/src/runtime/remote.ts:77-85` |
| `serveCodemodeRemote` | function | Remote end of `RemoteCodemodeSandbox` | `packages/codemode/src/runtime/remote.ts:104-108` |
| `CodemodeSandboxDurableObject` | class | Durable Object wrapping `serveCodemodeRemote`; caps budget and memory | `packages/codemode/src/cloudflare.ts:61-74` |
| `createInlineCodemodeSandbox` | function | `InlineCodemodeSandbox` with Wrangler’s compiled wasm | `packages/codemode/src/cloudflare.ts:38-40` |

Methods on every sandbox:

| Member | Signature | Notes |
| --- | --- | --- |
| `execute` | `(code, { signal?, timeoutMs?, store? }) => Promise<CodemodeResult>` | Never rejects for script failures; rejects `Sandbox is closed` |
| `start` | `(code, CodemodeRunOptions) => CodemodeRun` | Deterministic; host answers calls |
| `registerTool` / `unregisterTool` | `(tool)` / `(name) => boolean` | Duplicate name throws |
| `tools` / `globals` | getters | Snapshot arrays |
| `close` | `() => Promise<void>` | Aborts in-flight executions |

Sources for the member table: `packages/codemode/src/runtime/execution.ts:479-517`, `packages/codemode/src/runtime/execution.ts:530-566`, `packages/codemode/src/runtime/execution.ts:569-572`, `packages/codemode/src/types.ts:245-254`.

Options and result types:

| Export | Kind | What it covers | Source |
| --- | --- | --- | --- |
| `CodemodeTool` | interface | `name`, `description`, `inputSchema`, `outputSchema`, `execute(args, { signal })`; globals add `spread` and `signature` | `packages/codemode/src/types.ts:14-41` |
| `CodemodeSandboxBaseOptions` | interface | `tools`, `globals`, `timeoutMs` (default 300000), `memoryLimitBytes` (default none) | `packages/codemode/src/types.ts:112-132` |
| `CodemodeSandboxOptions` | interface | Adds `wasm`, `workerUrl`, `acquireWorker()`, `onWorkerStarted(exited)` | `packages/codemode/src/types.ts:135-163` |
| `InlineCodemodeSandboxOptions` | interface | `wasm` (required), `interruptBudget` | `packages/codemode/src/runtime/inline.ts:44-55` |
| `RemoteCodemodeSandboxOptions` | interface | `remote()`, `interruptBudget` | `packages/codemode/src/runtime/remote.ts:77-85` |
| `CodemodeRunOptions` / `CodemodeRun` | interfaces | `startedAt`, `seed`, declared tools/globals, `onCall`, `onIdle`; `deliver`, `result`, `finished` | `packages/codemode/src/types.ts:206-243` |
| `CodemodeResult`, `CodemodeError`, `CodemodeErrorKind` | types | The union and its failure kinds | `packages/codemode/src/types.ts:59-109` |
| `CodemodeOutputItem`, `CodemodeCall`, `CodemodeStoreWrites` | types | Output items, per-call records, store deltas | `packages/codemode/src/types.ts:47-87` |

Declaration rendering and source parsing:

| Export | Kind | What it does | Source |
| --- | --- | --- | --- |
| `renderDeclarations` | function | TypeScript declarations for `tools` and globals, for a tool description | `packages/codemode/src/declarations.ts:45` |
| `renderToolSignature` | function | One `name(args: T): Promise<R>;` line | `packages/codemode/src/declarations.ts:76` |
| `renderToolSample` | function | Description plus fenced declaration; used by tool listings | `packages/codemode/src/declarations.ts:91` |
| `renderToolOutputType` | function | Resolved type from the output schema, or `unknown` | `packages/codemode/src/declarations.ts:100-103` |
| `schemaToType` | function | JSON Schema to TypeScript; constraint tags, local `$ref` expansion, `unknown` past limits | `packages/codemode/src/declarations.ts:139-144` |
| `DEFAULT_INPUT_SCHEMA_MAX_CHARS` | const | 16000 characters before an input type becomes `unknown` | `packages/codemode/src/declarations.ts:10` |
| `toCodemodeIdentifier` | function | Maps a tool name to the script identifier | `packages/codemode/src/identifier.ts:5-12` |
| `parseCodemodeSource` | function | Splits a first-line `@options` from the script | `packages/codemode/src/source.ts:101` |
| `CODEMODE_SOURCE_GRAMMAR` | const | Lark grammar for grammar-constrained tool input | `packages/codemode/src/source.ts:22` |
| `CodemodeSourceError` | class | Bad input, bad options, misplaced options line | `packages/codemode/src/source.ts:45-50` |

Limits and wasm loading: `MAX_OUTPUT_CHARS`, `MAX_OUTPUT_ITEMS`, `MAX_STORE_VALUE_CHARS`, `MAX_STORE_TOTAL_CHARS` (`packages/codemode/src/runtime/prelude-source.ts:34-43`); `loadQuickJSWasm` (`packages/codemode/src/wasm.ts:21`).

Internal, not exported from the root: the worker-thread protocol types (visible only from `./portable`, `packages/codemode/src/portable.ts:20`), the `Execution` class (`packages/codemode/src/runtime/execution.ts:188`), and the worker entry itself. `CodemodeSandboxBase` is exported so a host can implement its own launcher, not as a supported construction path.

Script API:

| Name | Behavior |
| --- | --- |
| `tools.<id>(args)` | Promise; JSON round trip; a throwing tool rejects with its message |
| `ALL_TOOLS` | `{ name, description }` for every tool, name as identifier |
| `text(v)` / `console.*` | Text item; `console` items carry `console: true` |
| `image(v)` | Image item from a base64 data URL or `{ type: "image", data, mimeType }` |
| `exit()` | Ends the script successfully, keeping output and store writes |
| `store(k, v)` / `load(k)` | Synchronous JSON values; sandbox never persists them |
| `return v` | The script's value, JSON round-tripped |

## Minimal example

Ran against the installed 1.3.0 packages. Two tools (one normalized name), a store snapshot, a deadline, a tool error, an options line, and a deterministic `start()` run:

~~~ts
import { CodemodeSandbox, renderDeclarations, type CodemodeTool } from "@earendil-works/pi-codemode";
import { parseCodemodeSource } from "@earendil-works/pi-codemode/source";

const NOTES = new Map([["a", "alpha"], ["b", "beta"]]);

const tools: CodemodeTool[] = [
    {
        name: "notes-list",
        description: "List note ids.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        outputSchema: { type: "array", items: { type: "string" } },
        execute: () => [...NOTES.keys()],
    },
    {
        name: "notes.read",
        description: "Read one note.",
        inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
        outputSchema: { type: "string" },
        execute: (args) => {
            const { id } = args as { id: string };
            const note = NOTES.get(id);
            if (note === undefined) throw new Error("no note " + id);
            return note;
        },
    },
    {
        name: "sleep",
        description: "Resolves after ms.",
        execute: (args) => new Promise((resolve) => setTimeout(() => resolve("slept"), (args as { ms: number }).ms)),
    },
];

const sandbox = new CodemodeSandbox({ tools, timeoutMs: 5_000, memoryLimitBytes: 64 * 1024 * 1024 });

const saved: Record<string, unknown> = { runs: 4 };
const script = `
const ids = await tools.notes_list({});
const notes = [];
for (const id of ids) notes.push(await tools["notes.read"]({ id }));
text(ids.length + " notes: " + notes.join(", "));
store("runs", (load("runs") ?? 0) + 1);
return { runs: load("runs") };
`;
const result = await sandbox.execute(script, { store: saved });
console.log("result:", JSON.stringify({
    ok: result.ok,
    value: result.ok ? result.value : null,
    output: result.output,
    calls: result.calls.map((call) => call.name + ":" + call.status),
    storeWrites: result.ok ? result.storeWrites : null,
}));
console.log(renderDeclarations({ tools: sandbox.tools }).trim());

const timedOut = await sandbox.execute(`await tools.sleep({ ms: 2000 }); text("never");`, { timeoutMs: 200 });
console.log("timeout:", JSON.stringify({ ok: timedOut.ok, kind: timedOut.ok ? null : timedOut.error.kind, calls: timedOut.calls }));

const failed = await sandbox.execute(`await tools.notes_read({ id: "zzz" });`);
console.log("tool error:", JSON.stringify({ ok: failed.ok, kind: failed.ok ? null : failed.error.kind, message: failed.ok ? null : failed.error.message.split("\n")[0] }));

const parsed = parseCodemodeSource('// @options: {"timeout_ms": 50}\nreturn 1');
console.log("parseCodemodeSource:", JSON.stringify(parsed));

let results = 1;
const run = sandbox.start('const a = await tools.fetch({ id: 7 }); text("got " + a.v); return a.v;', {
    startedAt: 0,
    seed: 7,
    tools: [{ name: "fetch" }],
    onCall: (call) => run.deliver(results++, 0, call.id, { ok: true, value: { v: 42 } }),
});
const replayed = await run.result;
console.log("start():", JSON.stringify({ ok: replayed.ok, value: replayed.ok ? replayed.value : null, output: replayed.output, calls: replayed.calls, finished: run.finished }));

await sandbox.close();
~~~

Observed output (Node v24.22.0, from a scratch directory whose `node_modules` resolves the 1.3.0 workspace packages; the `--- renderDeclarations ---` separator is printed by the scratch script, and `durationMs` values are samples):

~~~text
result: {"ok":true,"value":{"runs":5},"output":[{"type":"text","text":"2 notes: alpha, beta"}],"calls":["notes-list:ok","notes.read:ok","notes.read:ok"],"storeWrites":{"set":{"runs":5},"delete":[]}}
--- renderDeclarations ---
declare const tools: {
  /** List note ids. */
  notes_list(args: {}): Promise<Array<string>>;
  /** Read one note. */
  notes_read(args: { id: string; }): Promise<string>;
  /** Resolves after ms. */
  sleep(args: unknown): Promise<unknown>;
};
timeout: {"ok":false,"kind":"timeout","calls":[{"name":"sleep","status":"cancelled","durationMs":163.42}]}
tool error: {"ok":false,"kind":"script","message":"no note zzz"}
parseCodemodeSource: {"code":"\nreturn 1","options":{"timeoutMs":50}}
start(): {"ok":true,"value":42,"output":[{"type":"text","text":"got 42"}],"calls":[{"name":"fetch","status":"ok","durationMs":0.08}],"finished":true}
~~~

## Using it in durable-agents

- **The harness needs a sandbox instance.** `createCodemodeExtension(options)` takes a required `sandbox: CodemodeSandboxBase`, documented as “`CodemodeSandbox` on Node, `RemoteCodemodeSandbox` on Cloudflare”, plus `namespaces`, `inlineBudget`, `models`, and internal `globals` (`packages/durable/src/codemode/codemode.ts:210-226`). The extension and tool are exported from `@earendil-works/pi-durable/codemode` (`packages/durable/src/codemode/index.ts:1-13`).
- **Every script call goes through `start()`, not `execute()`.** The harness records the start data, answers calls from its journal, delivers results in order, and replays on recovery (`packages/durable/src/codemode/codemode.ts:460-471`). The replay contract is versioned by `CODEMODE_MODULE_VERSION`, currently 2 (`packages/durable/src/codemode/codemode.ts:86`); a script started under another version is not resumed (`packages/durable/src/codemode/codemode.ts:444-450`). Do not cache or share a sandbox across incompatible harness versions.
- **Declare the dependency.** `apps/backend/package.json` must add `"@earendil-works/pi-codemode": "1.3.0"` to import `CodemodeSandbox` under pnpm, even though pi-durable already pulls it in (`packages/durable/package.json:148`). No other package needs it.
- **Keep it in the backend.** The main entry imports `node:worker_threads` (`packages/codemode/src/runtime/host.ts:1`) and reads `quickjs-wasm` from disk (`packages/codemode/README.md:108`). `apps/web` should not import it: the code-mode transcript is host-produced data, like other tool events. If a browser or Worker host ever runs a script, import `InlineCodemodeSandbox` or `RemoteCodemodeSandbox` from `@earendil-works/pi-codemode/portable`, not the root (`packages/codemode/src/portable.ts:1-6`).
- **Bound concurrency and memory per backend process.** One worker per execution is the default (`packages/codemode/README.md:362`); use `acquireWorker()`/`onWorkerStarted()` to hold an admission slot until the worker actually exits (`packages/codemode/src/types.ts:149-162`), and set `memoryLimitBytes` — the default is no limit beyond wasm32’s 4 GiB (`packages/codemode/src/types.ts:127-131`).
- **Store and output stay the harness’s.** The sandbox never persists the store; the caller passes `store` and applies `result.storeWrites` (`packages/codemode/README.md:82-90`). pi-durable persists those values as the `CodemodeStoreDoc` document kind `pi.codemode.store` (`packages/durable/src/codemode/codemode.ts:159`), so the JSONL pipeline, not this package, owns durability.

## Gotchas

- `// @options:` must be the first line. Any other position throws `CodemodeSourceError`, as do empty input, unknown fields, bad JSON, and an options line with no code (`packages/codemode/README.md:104`).
- The sandbox does not act on `@options`. `timeout_ms` and `max_output_tokens` are for the caller; pass `timeoutMs` to `execute()` yourself (`packages/codemode/src/source.ts:32-43`, `packages/codemode/README.md:104`).
- `execute()` rejects only when the sandbox is closed; script failures are values (`packages/codemode/src/runtime/execution.ts:501-502`). A caller that only handles rejections silently drops failures.
- Output limits are terminal. Past `MAX_OUTPUT_CHARS` or `MAX_OUTPUT_ITEMS` the script fails with a `RangeError` even if it catches it (`packages/codemode/README.md:356`).
- Tool names collide after normalization and the first registration wins. Register `my-tool` then `my_tool` and the second tool is unreachable: both keys resolve to the first (`packages/codemode/src/runtime/prelude-source.ts:217-222`).
- Unawaited calls are aborted when the script returns and reported `cancelled` (`packages/codemode/README.md:356`). A tool that ignores its signal keeps running after the result exists.
- Results and `close()` no longer wait for worker exit (`packages/codemode/CHANGELOG.md:7`, `packages/codemode/src/runtime/host.ts:59-66`). On Bun a non-interruptible built-in can keep the worker computing after the result; count capacity with `onWorkerStarted` (`packages/codemode/README.md:62-76`).
- `start()` has no deadline unless you pass `timeoutMs` — the sandbox default does not apply (`packages/codemode/src/types.ts:215-216`). It rejects non-finite `startedAt`, a non-32-bit `seed`, and duplicate names or script names (`packages/codemode/src/runtime/execution.ts:532-541`).
- `deliver()` requires contiguous `seq` numbers starting at 1; the VM waits for the missing number (`packages/codemode/src/types.ts:236-242`).
- Schemas shape declarations, they never validate. The tool validates its own arguments (`packages/codemode/src/types.ts:11`). Recursive and remote `$ref`s render as `unknown` (`packages/codemode/src/declarations.ts:134-144`).
- `CodemodeSandbox` needs wasm on disk and `node:worker_threads`; in a bundled binary pass `wasm` and `workerUrl` (`packages/codemode/README.md:108-124`).
- Inline compute is bounded only by `interruptBudget` (`packages/codemode/src/runtime/inline.ts:11-20`); the default 100,000 polls is roughly 2–10 seconds (`packages/codemode/src/runtime/inline.ts:16-20`, `packages/codemode/src/runtime/inline.ts:39`). Keep it under the platform CPU limit.
- With `RemoteCodemodeSandbox` a computing remote VM cannot be interrupted; it stops at its next tool exchange or when its budget is exhausted (`packages/codemode/src/runtime/remote.ts:31-36`).

## What changed in 1.3.0 (baseline)

- Breaking: worker-backed results and `close()` settle after *requesting* shutdown, not after worker exit. Hosts that need actual exit must use `onWorkerStarted(exited)` or hold capacity through `acquireWorker()`’s release callback (`packages/codemode/CHANGELOG.md:7`).
- Added `CodemodeSandbox.onWorkerStarted(exited)` and `CodemodeSandbox.acquireWorker()` (`packages/codemode/CHANGELOG.md:11-12`, `packages/codemode/src/types.ts:149-162`).
- Fixed aborts, timeouts, and `close()` hanging on Bun while a non-interruptible built-in ran; termination is requested without waiting (`packages/codemode/CHANGELOG.md:16`).
- Still relevant to notes written against 1.2.0: the sandbox split and `./portable`/`./cloudflare` entries, `start()`, constraint tags in declarations, and the `parseCodemodeSource` first-line rule arrived in 1.2.0 (`packages/codemode/CHANGELOG.md:22-40`); `MCP_TYPESCRIPT_PREAMBLE` and `mcpStructuredContentSchema()` were **removed** in 1.2.0, so any 1.2.0-era snippet that imported them no longer compiles (`packages/codemode/CHANGELOG.md:22`).
- `console: true` on console output items came in 1.1.0 (`packages/codemode/CHANGELOG.md:46`, `packages/codemode/src/types.ts:47-49`).

## Source map

- `packages/codemode/src/runtime/execution.ts:460-573` — the shared sandbox API: tool table, `execute`, `start`, `close`. Start here.
- `packages/codemode/src/types.ts:94-163` — result union and the options split between base, worker, and Cloudflare sandboxes.
- `packages/codemode/src/runtime/host.ts:20-75` — the worker launcher: wasm, interrupt flag, `acquireWorker`, `onWorkerStarted`, stop-without-wait.
- `packages/codemode/src/runtime/inline.ts:1-33` — why an interrupt budget exists and what it costs.
- `packages/codemode/src/runtime/remote.ts:1-40` — the RPC protocol diagram and its termination limits.
- `packages/codemode/src/runtime/prelude-source.ts:217-222` — tool-name normalization and shadowing inside the VM.
- `packages/codemode/src/declarations.ts:134-144` — how schemas become types, tags, and `unknown`.
- `packages/codemode/README.md:314-343` — the deterministic-run contract in the authors’ words.
- `packages/durable/src/codemode/codemode.ts:210-260` — how pi-durable consumes the sandbox (required option, `start()`, exports).
- `packages/durable/src/codemode/codemode.ts:444-471` — version check, deadline, and the `start` call.
