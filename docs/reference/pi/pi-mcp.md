# `@earendil-works/pi-mcp`

> A standalone Model Context Protocol client: transport-neutral core, stdio and Streamable HTTP transports, in-memory test transport.

- Package: `@earendil-works/pi-mcp` `1.5.0` (upstream `packages/mcp/package.json`).
- Source: tag `v1.5.0` (`f9a2636`). Detailed line citations below are the `v1.3.0` baseline.
- Status in durable-agents: **not installed (reference only)** — no manifest, lockfile entry, or import in the repo.

## 1.5.0 update

The 1.5.0 changelog has no API change for a client: the README's `AgentTool` example passes the MCP input
schema as plain JSON Schema instead of `Type.Unsafe`; OAuth metadata parsing and `startAuthorization()`
now accept only `http:`/`https:` endpoints (a `file:` or custom-protocol endpoint is refused, closing a
URL-handler launch); an HTTP error-body excerpt no longer keeps the whole response body alive. Not installed
here; the 1.3.0 reference below remains the verified description.

## 1.4.0 update

The 1.4.0 changelog contains no entries and no package API delta was found. The reference below
remains the verified 1.3.0 description; it is not a claim that this package is installed or adopted.

## What it is

- MCP is JSON-RPC 2.0 between a client (the agent host) and servers that expose tools, resources, and prompts; this package implements the client half, with one runtime dependency (`cross-spawn`) and no dependency on the official SDK or other pi packages (`packages/mcp/README.md:3`, `packages/mcp/package.json:52-54`).
- The split is the design: a transport owns framing and I/O and delivers whole JSON-RPC messages; `McpClient` owns request correlation, initialization, timeouts, cancellation, server requests, and pagination (`packages/mcp/README.md:114`, `packages/mcp/src/transports/transport.ts:18-26`).
- The client speaks MCP `2025-11-25` and accepts servers that negotiate `2025-06-18`, `2025-03-26`, or `2024-11-05` (`packages/mcp/src/protocol/types.ts:4-10`).
- Supported surface: initialize, ping, paginated `tools/list`, `tools/call` with structured content, resources, resource templates, progress with timeout renewal, cancellation, Streamable HTTP sessions and resumption, stdio shutdown, server `ping`/`roots/list`, generic notifications, and OAuth (`packages/mcp/README.md:116-131`).
- Out of scope: batch JSON-RPC, legacy HTTP+SSE, servers, sampling, tasks (`packages/mcp/README.md:132`). There is no `listPrompts`, `getPrompt`, `resources/subscribe`, or `logging/setLevel` in `src/`; notification methods are subscribed by name through one generic API (`packages/mcp/README.md:128`).
- `toLlmContent` converts a `CallToolResult` into `@earendil-works/pi-ai`’s `TextContent`/`ImageContent` shapes (`packages/mcp/src/protocol/content.ts:63-77`, `packages/mcp/src/protocol/content.ts:112-118`).
- `@earendil-works/pi-mcp/testing` exports an in-memory transport pair so a client can be driven without processes or sockets (`packages/mcp/src/testing/index.ts:1`, `packages/mcp/src/transports/in-memory.ts:45-51`).

## When to use it / when not

Use it when:

- A Node host needs MCP tools without the official SDK’s Zod schemas and CJS/ESM surface; the package is small and has an in-memory transport for tests (`packages/mcp/README.md:3-5`, `packages/mcp/README.md:134-136`).
- You need per-call control: cancellation signals, per-request timeouts that progress notifications renew, and a specific JSON-RPC error object on failure (`packages/mcp/src/client.ts:54-58`, `packages/mcp/src/client.ts:553-558`).
- A remote server needs OAuth with discovery, PKCE, dynamic registration, refresh, and step-up scope (`packages/mcp/README.md:58-112`, `packages/mcp/src/oauth/flow.ts:430-451`).

Do not use it when:

- The host needs prompts, resource subscriptions, sampling, elicitation, tasks, or batch JSON-RPC; they are explicitly out of scope (`packages/mcp/README.md:132`).
- The code runs in a browser. `StdioTransport` spawns child processes (`packages/mcp/src/transports/stdio.ts:1-3`), and OAuth needs a loopback HTTP listener (`packages/mcp/src/oauth/index.ts:1-6`). Credentials belong in the backend anyway.
- You need the official SDK’s server implementation or its newest spec features.

## Entrypoints

| Subpath | Source | Runs in |
| --- | --- | --- |
| `.` | `src/index.ts` | Node/Bun for `StdioTransport`; Streamable HTTP works anywhere `fetch` exists |
| `./oauth` | `src/oauth/index.ts` | Node/Bun (loopback callback listener, `Buffer`) |
| `./testing` | `src/testing/index.ts` | anywhere (in-memory only) |

- Export map: `packages/mcp/package.json:8-24`. The package is ESM-only with `sideEffects: false` (`packages/mcp/package.json:25`).
- `./oauth` is a separate subpath so a host that does not use OAuth never loads the auth machinery (`packages/mcp/src/oauth/index.ts:1-56`).
- `./testing` is deliberately outside the root export (`packages/mcp/src/testing/index.ts:1`).

## API surface

Root exports (`packages/mcp/src/index.ts:1-73`):

| Export | Kind | What it does | Source |
| --- | --- | --- | --- |
| `McpClient` | class | State machine and protocol methods; connection state, server info, capabilities, instructions | `packages/mcp/src/client.ts:155` |
| `McpClientOptions` | interface | `name`, `version`, `title?`, `capabilities?`, `protocolVersion?`, `requestTimeoutMs?`, `roots?` | `packages/mcp/src/client.ts:47-52` |
| `McpRequestOptions` | interface | `signal?`, `timeoutMs?`, `onProgress?` | `packages/mcp/src/client.ts:54-58` |
| `McpTransport` | interface | `start`, `send(message, options?)`, `close`, `onMessage`, `onError`, `onClose`, optional `setProtocolVersion` | `packages/mcp/src/transports/transport.ts:18-26` |
| `McpTransportSendOptions` | interface | Optional `signal` a transport must honor before dispatching, e.g. when retrying after auth | `packages/mcp/src/transports/transport.ts:9-16` |
| `StdioTransport` / `StdioTransportOptions` | class / type | Child process, newline-delimited JSON | `packages/mcp/src/transports/stdio.ts:69`, `packages/mcp/src/transports/stdio.ts:55-68` |
| `StreamableHttpTransport` | class | POST with JSON or SSE responses, sessions, GET stream, resumption | `packages/mcp/src/transports/streamable-http.ts:194` |
| `McpHttpError`, `McpAuthRequiredError`, `McpSessionExpiredError` | classes | HTTP status failures | `packages/mcp/src/index.ts:59-65` |
| `AuthProvider` | interface | `token()` and optional `onUnauthorized(ctx)` | `packages/mcp/src/auth-provider.ts:13-16` |
| `UnauthorizedContext` | interface | Rejected response, server URL, injected fetch, the token that was rejected | `packages/mcp/src/auth-provider.ts:3-10` |
| `McpFetch` | type | Injectable fetch | `packages/mcp/src/auth-provider.ts:1` |
| `toLlmContent` | function | `CallToolResult` to text/image content | `packages/mcp/src/protocol/content.ts:112-118` |
| `CallToolResult`, `ContentBlock`, `Tool`, `InitializeResult`, `Resource`, … | types | Protocol data model | `packages/mcp/src/protocol/content.ts:63-70`, `packages/mcp/src/protocol/types.ts:45-50`, `packages/mcp/src/protocol/types.ts:76-85` |
| `LATEST_PROTOCOL_VERSION` / `SUPPORTED_PROTOCOL_VERSIONS` | consts | Negotiation | `packages/mcp/src/protocol/types.ts:4-10` |
| `McpError`, `McpAbortError`, `McpTimeoutError`, `McpConnectionClosedError`, `parseJsonRpcMessage`, `JSON_RPC_ERROR_CODES`, `isJsonRpc*` | classes / functions / const | JSON-RPC errors and structural guards | `packages/mcp/src/index.ts:17-35` |

`McpClient` members (`packages/mcp/src/client.ts:155-200` for state, `packages/mcp/src/client.ts:204-390` for the protocol methods):

| Member | Signature | Notes |
| --- | --- | --- |
| `connect` | `(transport) => Promise<InitializeResult>` | Only from `idle`; validates the result, whitelists the version, sends `notifications/initialized` |
| `notify` | `(method, params?) => Promise<void>` | Fire and forget |
| `onNotification` | `(method, listener) => () => void` | Exact method strings |
| `ping` | `(options?) => Promise<void>` | `packages/mcp/src/client.ts:292` |
| `listTools` | `(options?) => Promise<Tool[]>` | Follows all pages, capped at 1000 | `packages/mcp/src/client.ts:296`, `packages/mcp/src/client.ts:39` |
| `listResources` / `listResourcesPage` | `(cursor?, options?)` | All pages vs one page | `packages/mcp/src/client.ts:301-305` |
| `listResourceTemplates` / `listResourceTemplatesPage` | `(cursor?, options?)` | Same pattern | `packages/mcp/src/client.ts:312-335` |
| `readResource` | `(uri, options?)` | Validates `uri` plus `text` or `blob` | `packages/mcp/src/client.ts:337` |
| `callTool` | `(name, args?, options?) => Promise<CallToolResult>` | `arguments` omitted when `args` is undefined | `packages/mcp/src/client.ts:378-386` |
| `close` | `() => Promise<void>` | Idempotent; rejects pending work | `packages/mcp/src/client.ts:388-394` |
| `request` | `<Result>(method, params?, options?)` | Escape hatch for methods without a helper | `packages/mcp/src/client.ts:250-265` |
| getters | `connectionState`, `serverInfo`, `serverCapabilities`, `instructions`, `protocolVersion` | `packages/mcp/src/client.ts:184-202` |

OAuth subpath (`packages/mcp/src/oauth/index.ts:1-56`):

| Export | Kind | What it does | Source |
| --- | --- | --- | --- |
| `McpOAuthProvider` | class | Stateful provider for one server URL; defaults for grants, response types, client auth | `packages/mcp/src/oauth/provider.ts:53` |
| `McpOAuthStateStore` / `MemoryOAuthStateStore` | interface / class | Durable credential storage seam | `packages/mcp/src/oauth/provider.ts:21`, `packages/mcp/src/oauth/provider.ts:40` |
| `adaptOAuthProvider` | function | OAuth provider to `AuthProvider`; one shared refresh per 401 burst | `packages/mcp/src/oauth/flow.ts:452-481` |
| `authorizeMcp` | function | Runs discovery, registration, code exchange, or refresh | `packages/mcp/src/oauth/flow.ts:430-443` |
| `startAuthorization`, `stepUpScope` | functions | Authorization URL and scope union | `packages/mcp/src/oauth/flow.ts:170-201`, `packages/mcp/src/oauth/flow.ts:314-326` |
| `discoverProtectedResourceMetadata`, `discoverAuthorizationServerMetadata`, `selectResource` | functions | RFC 9728/8414 discovery and resource match | `packages/mcp/src/oauth/discovery.ts:70-98`, `packages/mcp/src/oauth/discovery.ts:119-146`, `packages/mcp/src/oauth/discovery.ts:202-215` |
| `OAuthCallbackServer` | class | Loopback redirect listener | `packages/mcp/src/oauth/index.ts:1-6` |
| `OAuthError`, `OAuthIssuerMismatchError`, `OAuthInsecureEndpointError`, `OAuthRegistrationError`, `McpOAuthAuthorizationRequiredError` | classes | Typed auth failures | `packages/mcp/src/oauth/errors.ts:1-55` |

Testing subpath: `createInMemoryTransportPair()` and `InMemoryTransport` (`packages/mcp/src/testing/index.ts:1`). Sending clones the message with `structuredClone` and delivers it on a microtask, so tests cannot share mutable state or re-enter (`packages/mcp/src/transports/in-memory.ts:19-25`).

Internal: `consumeSseStream` and the SSE event types are not exported from the root, and neither are the result validators. Treat `McpTransport` as the extension point.

## Minimal example

In-memory transport, fake server, tool list, a structured result, an `isError` result, a notification, and a JSON-RPC error. Ran against the installed 1.3.0 packages:

~~~ts
import { McpClient, McpError, toLlmContent, type ContentBlock, type JsonRpcMessage } from "@earendil-works/pi-mcp";
import { createInMemoryTransportPair } from "@earendil-works/pi-mcp/testing";

const pair = createInMemoryTransportPair();
const serverTools = [
    { name: "search", description: "Search docs", inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
    { name: "broken", description: "Always fails", inputSchema: { type: "object" } },
];

pair.server.onMessage((message: JsonRpcMessage) => {
    if (!("id" in message) || !("method" in message)) return;
    const id = message.id;
    if (message.method === "initialize") {
        queueMicrotask(() => void pair.server.send({ jsonrpc: "2.0", id, result: {
            protocolVersion: "2025-11-25",
            capabilities: { tools: { listChanged: true } },
            serverInfo: { name: "fake", version: "1.3.0" },
            instructions: "Fake server.",
        } }));
    } else if (message.method === "tools/list") {
        queueMicrotask(() => void pair.server.send({ jsonrpc: "2.0", id, result: { tools: serverTools } }));
    } else if (message.method === "tools/call") {
        const params = message.params as { name: string; arguments?: Record<string, unknown> };
        const result = params.name === "broken"
            ? { content: [{ type: "text", text: "upstream exploded" }], isError: true }
            : {
                content: [{ type: "text", text: "3 hits for " + String(params.arguments?.query) }] as ContentBlock[],
                structuredContent: { hits: 3, ids: ["doc-1", "doc-2", "doc-3"] },
            };
        queueMicrotask(() => void pair.server.send({ jsonrpc: "2.0", id, result }));
    } else {
        queueMicrotask(() => void pair.server.send({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found: " + message.method } }));
    }
});
await pair.server.start();

const client = new McpClient({ name: "durable-agents", version: "0.0.0", requestTimeoutMs: 5_000 });
client.onNotification("notifications/tools/list_changed", () => console.log("notification: tools/list_changed"));
const initialized = await client.connect(pair.client);
console.log("init:", JSON.stringify({ state: client.connectionState, protocol: client.protocolVersion, caps: initialized.capabilities, server: client.serverInfo }));

const tools = await client.listTools();
console.log("tools:", JSON.stringify(tools.map((tool) => ({ name: tool.name, description: tool.description }))));

const found = await client.callTool("search", { query: "durable" });
console.log("callTool:", JSON.stringify({ content: found.content, structuredContent: found.structuredContent }));
console.log("toLlmContent:", JSON.stringify(toLlmContent(found)));

const failed = await client.callTool("broken");
console.log("isError result:", JSON.stringify({ isError: failed.isError, llm: toLlmContent(failed) }));

await pair.server.send({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
await new Promise((resolve) => setTimeout(resolve, 20));

try {
    await client.request("prompts/list");
} catch (error) {
    console.log("rpc error:", error instanceof McpError ? error.name + " " + error.code + " " + error.message : String(error));
}

await client.close();
console.log("after close:", JSON.stringify({ state: client.connectionState }));
~~~

Command and result (Node v24.22.0, scratch directory resolving the 1.3.0 workspace packages):

~~~text
$ node scratch/mcp-example.ts
init: {"state":"connected","protocol":"2025-11-25","caps":{"tools":{"listChanged":true}},"server":{"name":"fake","version":"1.3.0"}}
tools: [{"name":"search","description":"Search docs"},{"name":"broken","description":"Always fails"}]
callTool: {"content":[{"type":"text","text":"3 hits for durable"}],"structuredContent":{"hits":3,"ids":["doc-1","doc-2","doc-3"]}}
toLlmContent: [{"type":"text","text":"3 hits for durable"}]
isError result: {"isError":true,"llm":[{"type":"text","text":"upstream exploded"}]}
notification: tools/list_changed
rpc error: McpError -32601 Method not found: prompts/list
after close: {"state":"closed"}
~~~

The same run also confirmed the 1.2.0 `structuredContent` change: a server returning an array (`[1, 2, null]`) is accepted instead of failing validation, and `toLlmContent` serializes it as JSON because the result has no content blocks (`packages/mcp/src/protocol/content.ts:65-70`, `packages/mcp/src/protocol/content.ts:112-118`).

## Using it in durable-agents

- **Adoption is additive.** Nothing in the repo imports it; adding MCP means adding `"@earendil-works/pi-mcp": "1.3.0"` to `apps/backend/package.json` and connecting servers in the Node host. The package has no pi dependencies (`packages/mcp/README.md:3`), so it does not violate the AGENTS.md ban on `pi-agent-core`/`pi-coding-agent`.
- **Map each MCP tool to a durable `ToolRegistration`.** The rules an adapter must respect are all in the README’s mapping: sanitize the name to `[A-Za-z0-9_-]` and truncate to 64 characters, force an object schema with `properties`, and report tool failure as `isError` in the result rather than throwing (`packages/mcp/README.md:41-53`). The durable side is `defineTool()` (identity function for typing, `packages/durable/src/harness/define.ts:13-17`) returning a `ToolRegistration` (`packages/durable/src/harness/types.ts:293-333`):

~~~ts
import { defineTool } from "@earendil-works/pi-durable";
import { type Tool as McpTool, type McpClient, toLlmContent } from "@earendil-works/pi-mcp";
import { Type } from "typebox";

function mcpTool(client: McpClient, tool: McpTool) {
    return defineTool({
        name: `mcp_${tool.name}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64),
        description: tool.description ?? tool.name,
        parameters: Type.Unsafe({ ...tool.inputSchema, type: "object", properties: tool.inputSchema.properties ?? {} }),
        callers: ["model"],
        replay: "unsafe",
        outputLimits: { maxBytes: 64 * 1024, maxLines: 2_000 },
        execute: async (args, _api, context) => {
            const result = await client.callTool(tool.name, args as Record<string, unknown>, { signal: context.abortSignal });
            return { output: toLlmContent(result), isError: result.isError === true };
        },
    });
}
~~~

- **Choose `callers` deliberately.** `["model"]` offers the tool to the model; `["tools"]` keeps it reachable only through `executeTool()`, which is how a code-mode script would call it (`packages/durable/src/harness/types.ts:312-317`). Add `deferred: true` if the model should see it only after `tool_search` loads it (`packages/durable/src/harness/types.ts:318-322`).
- **Keep `replay: "unsafe"`** (the default, `packages/durable/src/harness/types.ts:297-298`). A recovered run must not silently re-execute an MCP call whose first attempt may have had side effects.
- **Bound output before the transcript.** `outputLimits` caps bytes and lines and chooses which end to keep (`packages/durable/src/harness/types.ts:323-327`); MCP text can be arbitrarily large, so set it rather than relying on the model’s patience.
- **Cancellation flows through `context.abortSignal`.** Durable’s tool `execute` receives chord’s `Context`, which exposes `abortSignal` (`packages/durable/src/harness/types.ts:328-332`, `packages/chord/src/context/index.ts:9-13`); forward it as `McpRequestOptions.signal` (`packages/mcp/src/client.ts:54-58`) so a closed UI turn stops the call.
- **Credentials and processes stay in the backend.** Stdio servers are child processes of the Node host (`packages/mcp/src/transports/stdio.ts:69`), and HTTP auth is a bearer token from `AuthProvider` (`packages/mcp/src/auth-provider.ts:13-16`). Nothing about the client needs to reach the web app; expose results as tool events like any durable tool.

## Gotchas

- `initialize` is never cancellable; aborting or timing out the handshake rejects locally and sends no `notifications/cancelled` (`packages/mcp/src/client.ts:204-250`, `packages/mcp/src/client.ts:553-558`).
- A `timeoutMs` of `0` or a non-finite value silently disables the per-request timer (`packages/mcp/src/client.ts:553-558`). The default is 30 s (`packages/mcp/src/client.ts:38`).
- Transport errors are reported to `onError` but do not fail pending requests; only a close does (`packages/mcp/src/client.ts:597-611`). A half-failed transport leaves the caller waiting for the timeout.
- `send(message, { signal })` exists so a transport can refuse to dispatch a message after the caller stopped waiting — for example when retrying after an authorization refresh (`packages/mcp/src/transports/transport.ts:9-16`, `packages/mcp/src/transports/streamable-http.ts:231-233`). A custom transport that ignores the signal reintroduces the double-execution bug fixed in 1.2.0 (`packages/mcp/CHANGELOG.md:14`).
- `StreamableHttpTransport.close()` reuses the last request’s token instead of calling `AuthProvider.token()`, so closing does not trigger a network refresh (`packages/mcp/src/transports/streamable-http.ts:205`, `packages/mcp/src/transports/streamable-http.ts:268-290`, `packages/mcp/CHANGELOG.md:24`).
- Structured content is `unknown`: any JSON value, including arrays and `null`, is accepted (`packages/mcp/src/protocol/content.ts:65-70`). Do not assume an object.
- `listTools` requires each tool to carry an object `inputSchema`; a server that omits one fails the whole list (`packages/mcp/src/client.ts:296-299`).
- Pagination is bounded: 1000 pages, and a duplicate cursor is a hard error (`packages/mcp/src/client.ts:39`, `packages/mcp/src/client.ts:360-376`).
- The in-memory transport `structuredClone`s every message, so a message with a function or class instance throws; closing either side closes both (`packages/mcp/src/transports/in-memory.ts:19-32`).
- `roots` advertised means the client serves `roots/list`; a slow function-valued `roots` is awaited inside that server request (`packages/mcp/src/client.ts:47-52`).
- OAuth registration derives `application_type` from the redirect URIs — `native` for loopback hosts and custom schemes, otherwise `web` (`packages/mcp/src/oauth/flow.ts:113-117`, `packages/mcp/src/oauth/flow.ts:266-268`) — which is what OpenID Connect servers require for a loopback redirect.

## What changed in 1.3.0 (baseline)

- **Nothing in this package.** The `1.3.0` section of the changelog is empty (`packages/mcp/CHANGELOG.md:3`).
- The changes that matter against 1.2.0-era notes landed earlier: `CallToolResult.structuredContent` became `unknown` (breaking) (`packages/mcp/CHANGELOG.md:9`); `McpTransport.send()` gained the optional `signal` (`packages/mcp/CHANGELOG.md:14`, `packages/mcp/src/transports/transport.ts:9-16`); `authorizeMcp()` and the discovery/registration/token functions gained `signal` (`packages/mcp/CHANGELOG.md:20`); `close()` stopped refreshing tokens (`packages/mcp/CHANGELOG.md:24`); dynamic registration sends `application_type` (`packages/mcp/CHANGELOG.md:30`).
- If the repo’s 1.2.0-era notes describe `structuredContent: Record<string, unknown>`, they are one release behind: at 1.3.0 the type is `unknown` and array/null values pass validation (`packages/mcp/src/protocol/content.ts:65-70`).

## Source map

- `packages/mcp/src/transports/transport.ts:9-26` — the whole transport contract, including the send signal.
- `packages/mcp/src/client.ts:204-250` — connect, validation, version whitelist, `notifications/initialized`.
- `packages/mcp/src/client.ts:396-450` — one request: id, progress token, pending entry, send signal, timeout arming.
- `packages/mcp/src/client.ts:597-611` — `markClosed`, where pending work fails and close listeners fire once.
- `packages/mcp/src/transports/stdio.ts:143-215` — newline framing, the 16 MiB cap, close escalation.
- `packages/mcp/src/transports/streamable-http.ts:231-290` — POST, session/protocol headers, close with the cached token.
- `packages/mcp/src/oauth/flow.ts:430-481` — `authorizeMcp` and the shared-refresh `AuthProvider` adapter.
- `packages/mcp/src/protocol/content.ts:63-118` — the result model and the one conversion that matters for transcripts.
- `packages/mcp/src/transports/in-memory.ts:1-51` — how small a real transport can be; the template for tests.
- `packages/durable/src/harness/types.ts:293-333` — the tool registration an MCP adapter must produce.
