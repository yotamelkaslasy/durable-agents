#!/usr/bin/env node
/**
 * A scriptable fake LSP server over stdio for the host-lsp stdio tests. It speaks the real
 * `Content-Length`-framed base protocol so tests exercise the client's framing, initialize
 * handshake, transient open/close, request mapping, cancellation and teardown without a real
 * language server. Adapted from upstream packages/lsp/lsp-stdio/tests/fixture-server.ts:1-200.
 *
 * Behavior is driven by env vars so one file backs many scenarios:
 * - LSP_FAKE_ENCODING: advertised positionEncoding (default utf-16; "utf-8" forces a mismatch).
 * - LSP_FAKE_SYNC: textDocumentSync value as JSON (default 1/Full).
 * - LSP_FAKE_CAPS: JSON of extra capability flags merged into the defaults.
 * - LSP_FAKE_DEF / LSP_FAKE_REFS / LSP_FAKE_IMPL / LSP_FAKE_HOVER / LSP_FAKE_TYPE_DEF: JSON
 *   result per request.
 * - LSP_FAKE_SYMBOLS / LSP_FAKE_SYMBOLS_FLAT / LSP_FAKE_SYMBOLS_DEPTH: the documentSymbol
 *   answer (verbatim JSON, the flat SymbolInformation shape, or a nested chain).
 * - LSP_FAKE_HANG: "1" makes textDocument/* requests never respond.
 * - LSP_FAKE_RESPOND_DELAY_MS: delay every textDocument/* response by this many ms.
 * - LSP_FAKE_CRASH_ON_OPEN: "1" exits the process when a didOpen arrives.
 * - LSP_FAKE_EXIT_AFTER_REPLY: "1" exits the process right after answering a textDocument/* request.
 * - LSP_FAKE_OPEN_MARKER: appends each didOpen document text as one JSON line to this path.
 * - LSP_FAKE_REQUEST_MARKER: appends each textDocument/* request (method + params) as one JSON line.
 * - LSP_FAKE_INIT_DELAY_MS: delays the initialize reply by this many ms.
 * - LSP_FAKE_PROGRESS_MS: after the initialize reply, announces a `$/progress` token and ends it
 *   after this many ms (readiness tracking).
 * - LSP_FAKE_LOG_MESSAGE: sends this text as a `window/logMessage` notification after initialize.
 * - LSP_FAKE_INITIALIZED_MARKER: records initialized receipt.
 * - LSP_FAKE_PAUSE_STDIN_AFTER_INITIALIZED: "1" stops consuming stdin after initialized.
 * - LSP_FAKE_EXIT_DELAY_MS / LSP_FAKE_EXIT_MARKER: delay protocol exit and record exit events.
 * - LSP_FAKE_NO_SHUTDOWN: "1" ignores the shutdown request (forces kill escalation).
 * - LSP_FAKE_TRAP_SIGTERM: "1" ignores SIGTERM (forces SIGKILL escalation).
 * - LSP_FAKE_ON_OPEN: server→client request to emit when a didOpen arrives, one of
 *   "configuration" | "applyEdit" | "lifecycle" | "notification" | "unknown".
 * - LSP_FAKE_ERROR: "1" answers textDocument/* requests with a JSON-RPC error response.
 * - LSP_FAKE_GARBAGE: "1" emits an unframed garbage line before the initialize reply.
 * - LSP_FAKE_ECHO_ENV: names a variable whose VALUE becomes the hover contents, so a test can
 *   assert exactly what env reached this process.
 * - LSP_FAKE_EVENT_MARKER: appends one line per protocol event ("open", "request", "close", "exit")
 *   so a test can assert the transient didOpen→request→didClose ordering.
 * - LSP_FAKE_BAD_HEADER: "1" answers initialize with an invalid Content-Length header (fatal framing).
 * - LSP_FAKE_STRAY_FRAMES: "1" emits framed non-object / unknown-id / string-id frames before the
 *   initialize reply, to pin dispatch tolerance.
 * - LSP_FAKE_EXIT_AFTER_MS: exits this many ms after startup, before answering anything.
 * - LSP_FAKE_CANCEL_ACK: "1" answers $/cancelRequest by settling the pending textDocument request
 *   with a JSON-RPC cancellation error (proves the cancel-grace path without force termination).
 * - LSP_FAKE_STDERR_FATAL: writes this text to stderr then exits 1 shortly after startup, before
 *   answering anything (diagnosable-exit test).
 * - LSP_FAKE_PROGRESS_NEVER_END: "1" announces a $/progress token and never ends it, so the
 *   per-query settlement can expire with a token active.
 * - LSP_FAKE_NO_COMMAND_PROVIDER: "1" omits executeCommandProvider from the capabilities.
 * - LSP_FAKE_COMMAND_MARKER: appends each workspace/executeCommand { command, arguments } as JSON.
 * - LSP_FAKE_SYNTACTIC_DIAGNOSTICS / LSP_FAKE_SEMANTIC_DIAGNOSTICS: JSON body arrays answered for
 *   the two tsserver commands (default []).
 * - LSP_FAKE_SYNTACTIC_RESPONSE / LSP_FAKE_SEMANTIC_RESPONSE / LSP_FAKE_COMMAND_RESPONSE: JSON
 *   envelope overrides for the answer (malformed-envelope cases).
 * - LSP_FAKE_COMMAND_ERROR_ON: a tsserver command name answered with a JSON-RPC error.
 *
 * Run: node lsp-server.mjs
 */

import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const enc = process.env.LSP_FAKE_ENCODING ?? "utf-16";
const sync = process.env.LSP_FAKE_SYNC !== undefined ? JSON.parse(process.env.LSP_FAKE_SYNC) : 1;
const extraCaps =
  process.env.LSP_FAKE_CAPS !== undefined ? JSON.parse(process.env.LSP_FAKE_CAPS) : {};
const hang = process.env.LSP_FAKE_HANG === "1";
const respondDelayMs = Number(process.env.LSP_FAKE_RESPOND_DELAY_MS ?? 0);
const crashOnOpen = process.env.LSP_FAKE_CRASH_ON_OPEN === "1";
const exitAfterReply = process.env.LSP_FAKE_EXIT_AFTER_REPLY === "1";
const openMarker = process.env.LSP_FAKE_OPEN_MARKER;
const requestMarker = process.env.LSP_FAKE_REQUEST_MARKER;
const initDelayMs = Number(process.env.LSP_FAKE_INIT_DELAY_MS ?? 0);
const progressMs = Number(process.env.LSP_FAKE_PROGRESS_MS ?? 0);
const logMessage = process.env.LSP_FAKE_LOG_MESSAGE;
const initializedMarker = process.env.LSP_FAKE_INITIALIZED_MARKER;
const pauseStdinAfterInitialized = process.env.LSP_FAKE_PAUSE_STDIN_AFTER_INITIALIZED === "1";
const exitDelayMs = Number(process.env.LSP_FAKE_EXIT_DELAY_MS ?? 0);
const exitMarker = process.env.LSP_FAKE_EXIT_MARKER;
const noShutdown = process.env.LSP_FAKE_NO_SHUTDOWN === "1";
const trapSigterm = process.env.LSP_FAKE_TRAP_SIGTERM === "1";
const onOpen = process.env.LSP_FAKE_ON_OPEN;
const errorReply = process.env.LSP_FAKE_ERROR === "1";
const garbage = process.env.LSP_FAKE_GARBAGE === "1";
const eventMarker = process.env.LSP_FAKE_EVENT_MARKER;
const badHeader = process.env.LSP_FAKE_BAD_HEADER === "1";
const strayFrames = process.env.LSP_FAKE_STRAY_FRAMES === "1";
const exitAfterMs = Number(process.env.LSP_FAKE_EXIT_AFTER_MS ?? 0);
const cancelAck = process.env.LSP_FAKE_CANCEL_ACK === "1";
const stderrFatal = process.env.LSP_FAKE_STDERR_FATAL;
const progressNeverEnd = process.env.LSP_FAKE_PROGRESS_NEVER_END === "1";
const noCommandProvider = process.env.LSP_FAKE_NO_COMMAND_PROVIDER === "1";
const commandMarker = process.env.LSP_FAKE_COMMAND_MARKER;
const syntacticDiagnostics = envJson("LSP_FAKE_SYNTACTIC_DIAGNOSTICS", []);
const semanticDiagnostics = envJson("LSP_FAKE_SEMANTIC_DIAGNOSTICS", []);
const syntacticResponse = process.env.LSP_FAKE_SYNTACTIC_RESPONSE;
const semanticResponse = process.env.LSP_FAKE_SEMANTIC_RESPONSE;
const commandResponse = process.env.LSP_FAKE_COMMAND_RESPONSE;
const commandErrorOn = process.env.LSP_FAKE_COMMAND_ERROR_ON;
const symbolsJson = process.env.LSP_FAKE_SYMBOLS;
const flatSymbols = process.env.LSP_FAKE_SYMBOLS_FLAT === "1";
const symbolsDepth = Number(process.env.LSP_FAKE_SYMBOLS_DEPTH ?? 0);
let lastTextDocumentRequestId = null;

let serverRequestId = 10_000;
const pendingServerRequests = new Map();

process.on("SIGTERM", () => {
  markExit("TERM");
  if (!trapSigterm) process.exit(0);
});

if (exitAfterMs > 0) setTimeout(() => process.exit(0), exitAfterMs);

if (stderrFatal !== undefined) {
  process.stderr.write(stderrFatal + "\n");
  setTimeout(() => process.exit(1), 50);
}

function resultFor(method) {
  switch (method) {
    case "textDocument/definition":
      return envJson("LSP_FAKE_DEF", null);
    case "textDocument/references":
      return envJson("LSP_FAKE_REFS", null);
    case "textDocument/implementation":
      return envJson("LSP_FAKE_IMPL", null);
    case "textDocument/hover": {
      const echoName = process.env.LSP_FAKE_ECHO_ENV;
      if (echoName !== undefined)
        return { contents: process.env[echoName] ?? `<${echoName} unset>` };
      return envJson("LSP_FAKE_HOVER", null);
    }
    case "textDocument/typeDefinition":
      return envJson("LSP_FAKE_TYPE_DEF", null);
    case "textDocument/documentSymbol":
      return symbolsResult();
    default:
      return null;
  }
}

/** One symbol range; the outline tests only assert presence and depth, not real positions. */
const SYMBOL_RANGE = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };

/** One hierarchical symbol with optional children. */
function symbolNode(name, kind, children) {
  return {
    name,
    kind,
    range: SYMBOL_RANGE,
    ...(children === undefined ? {} : { children }),
  };
}

/**
 * The document outline answer. LSP_FAKE_SYMBOLS overrides it verbatim; LSP_FAKE_SYMBOLS_FLAT
 * answers the flat SymbolInformation shape; LSP_FAKE_SYMBOLS_DEPTH builds a nested chain for
 * the depth clamp. The default tree is two levels deep.
 */
function symbolsResult() {
  if (symbolsJson !== undefined) return JSON.parse(symbolsJson);
  if (flatSymbols) {
    const uri = pathToFileURL(resolve(process.cwd(), "a.ts")).href;
    return [
      { name: "answer", kind: 13, location: { uri, range: SYMBOL_RANGE } },
      { name: "run", kind: 12, location: { uri, range: SYMBOL_RANGE } },
    ];
  }
  if (symbolsDepth > 0) {
    let node = symbolNode("leaf", 13);
    for (let index = symbolsDepth - 2; index >= 0; index -= 1) {
      node = symbolNode("level" + String(index), 5, [node]);
    }
    return [node];
  }
  return [
    symbolNode("Answer", 5, [
      symbolNode("answer", 7),
      symbolNode("run", 6, [symbolNode("local", 13)]),
    ]),
  ];
}

function envJson(name, fallback) {
  const raw = process.env[name];
  return raw === undefined ? fallback : JSON.parse(raw);
}

let buffer = Buffer.alloc(0);
process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const sep = buffer.indexOf("\r\n\r\n");
    if (sep < 0) break;
    const header = buffer.toString("ascii", 0, sep);
    const match = /content-length:\s*(\d+)/i.exec(header);
    if (!match) {
      buffer = buffer.subarray(sep + 4);
      continue;
    }
    const length = Number(match[1]);
    const start = sep + 4;
    if (buffer.length < start + length) break;
    const body = buffer.toString("utf8", start, start + length);
    buffer = buffer.subarray(start + length);
    handle(JSON.parse(body));
  }
});

function handle(message) {
  const { id, method } = message;
  // A frame with an id but no method is the client's REPLY to a server→client request; log it.
  if (method === undefined && id !== undefined && pendingServerRequests.has(id)) {
    const kind = pendingServerRequests.get(id);
    pendingServerRequests.delete(id);
    process.stderr.write(
      `REPLY ${kind} ${JSON.stringify({ result: message.result, error: message.error })}\n`,
    );
    return;
  }
  if (method === "initialize") {
    if (badHeader) {
      process.stdout.write("Content-Length: abc\r\n\r\n{}");
      setInterval(() => {}, 1_000);
      return;
    }
    if (stderrFatal !== undefined) return;
    if (strayFrames) {
      rawFrame(42);
      rawFrame(null);
      rawFrame({ jsonrpc: "2.0", id: 999, result: { stray: true } });
      rawFrame({ jsonrpc: "2.0", id: "str-id" });
    }
    if (garbage) process.stdout.write("this is not a framed message\r\n");
    const announce = () => {
      if (logMessage !== undefined) {
        send({ method: "window/logMessage", params: { type: 3, message: logMessage } });
      }
      if (progressMs > 0) {
        send({
          method: "$/progress",
          params: { token: "index", value: { kind: "begin", title: "Indexing" } },
        });
        if (!progressNeverEnd) {
          setTimeout(() => {
            send({ method: "$/progress", params: { token: "index", value: { kind: "end" } } });
          }, progressMs);
        }
      }
      if (progressNeverEnd) {
        send({
          method: "$/progress",
          params: { token: "never", value: { kind: "begin", title: "Indexing forever" } },
        });
      }
    };
    const respond = () => {
      send({
        id,
        result: {
          capabilities: {
            positionEncoding: enc,
            textDocumentSync: sync,
            definitionProvider: true,
            referencesProvider: true,
            implementationProvider: true,
            hoverProvider: true,
            typeDefinitionProvider: true,
            documentSymbolProvider: true,
            ...(noCommandProvider
              ? {}
              : {
                  executeCommandProvider: {
                    commands: [
                      "typescript.tsserverRequest",
                      "typescript.sortImports",
                      "_typescript.applyCodeActionCommand",
                      "_typescript.applyFixAllCodeAction",
                    ],
                  },
                }),
            ...extraCaps,
          },
        },
      });
      announce();
    };
    if (initDelayMs > 0) setTimeout(respond, initDelayMs);
    else respond();
    return;
  }
  if (method === "shutdown") {
    if (noShutdown) return;
    send({ id, result: null });
    return;
  }
  if (method === "exit") {
    markExit("EXIT");
    markEvent("exit");
    if (exitDelayMs > 0) {
      setTimeout(() => {
        markExit("CLEAN");
        process.exit(0);
      }, exitDelayMs);
      return;
    }
    markExit("CLEAN");
    process.exit(0);
  }
  if (method === "textDocument/didOpen") {
    if (crashOnOpen) process.exit(1);
    markEvent("open");
    if (openMarker !== undefined) {
      appendFileSync(openMarker, `${JSON.stringify(message.params?.textDocument?.text)}\n`);
    }
    if (onOpen !== undefined) emitServerRequest(onOpen);
    return;
  }
  if (method === "initialized") {
    if (pauseStdinAfterInitialized) process.stdin.pause();
    if (initializedMarker !== undefined) appendFileSync(initializedMarker, "INITIALIZED\n");
    return;
  }
  if (method === "textDocument/didClose") {
    markEvent("close");
    return;
  }
  if (method === "workspace/executeCommand") {
    markEvent("command");
    const params = message.params ?? {};
    const command = params.command;
    const args = Array.isArray(params.arguments) ? params.arguments : [];
    if (commandMarker !== undefined) {
      appendFileSync(commandMarker, `${JSON.stringify({ command, arguments: args })}\n`);
    }
    if (hang) return;
    const tsserver = args[0];
    const respond = () => {
      if (commandErrorOn !== undefined && tsserver === commandErrorOn) {
        send({ id, error: { code: -32_000, message: `command ${tsserver} failed` } });
        return;
      }
      const override =
        tsserver === "syntacticDiagnosticsSync"
          ? syntacticResponse
          : tsserver === "semanticDiagnosticsSync"
            ? semanticResponse
            : undefined;
      if (override !== undefined) {
        send({ id, result: JSON.parse(override) });
        return;
      }
      if (commandResponse !== undefined) {
        send({ id, result: JSON.parse(commandResponse) });
        return;
      }
      const body =
        tsserver === "syntacticDiagnosticsSync"
          ? syntacticDiagnostics
          : tsserver === "semanticDiagnosticsSync"
            ? semanticDiagnostics
            : [];
      send({ id, result: { success: true, body } });
    };
    if (respondDelayMs > 0) setTimeout(respond, respondDelayMs);
    else respond();
    return;
  }
  if (method === "$/cancelRequest") {
    if (cancelAck && lastTextDocumentRequestId !== null) {
      send({
        id: lastTextDocumentRequestId,
        error: { code: -32800, message: "request cancelled" },
      });
      lastTextDocumentRequestId = null;
    }
    return;
  }
  if (method?.startsWith("textDocument/")) {
    markEvent("request");
    if (cancelAck) lastTextDocumentRequestId = id;
    if (requestMarker !== undefined) {
      appendFileSync(requestMarker, `${JSON.stringify({ method, params: message.params })}\n`);
    }
    if (hang) return;
    const respond = () => {
      if (errorReply) {
        send({ id, error: { code: -32000, message: "server refused the request" } });
      } else {
        send({ id, result: resultFor(method) });
      }
      // Simulate an idle death: answer this request, then exit before the next one arrives so the
      // pool is left holding a dead instance.
      if (exitAfterReply) setTimeout(() => process.exit(0), 20);
    };
    if (respondDelayMs > 0) setTimeout(respond, respondDelayMs);
    else respond();
    return;
  }
  // Unknown request with an id: answer null so the client never stalls.
  if (id !== undefined) send({ id, result: null });
}

/** Append one protocol event when the fixture is configured to expose ordering. */
function markEvent(event) {
  if (eventMarker !== undefined) appendFileSync(eventMarker, `${event}\n`);
}

/** Append one teardown event when the fixture is configured to expose process ordering. */
function markExit(event) {
  if (exitMarker !== undefined) appendFileSync(exitMarker, `${event}\n`);
}

/** Emit a server→client request and log the client's reply to stderr for the test to assert. */
function emitServerRequest(kind) {
  if (kind === "notification") {
    send({ method: "window/logMessage", params: { type: 3, message: "hello" } });
    return;
  }
  const id = serverRequestId++;
  const method =
    kind === "configuration"
      ? "workspace/configuration"
      : kind === "applyEdit"
        ? "workspace/applyEdit"
        : kind === "lifecycle"
          ? "client/registerCapability"
          : "window/showMessageRequest";
  const params = kind === "configuration" ? { items: [{ section: "a" }, { section: "b" }] } : {};
  pendingServerRequests.set(id, method);
  send({ id, method, params });
}

function send(message) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }), "utf8");
  process.stdout.write(
    Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii"), body]),
  );
}

/** Emit one arbitrary framed JSON value (non-object and string-id frames included). */
function rawFrame(value) {
  const body = Buffer.from(JSON.stringify(value), "utf8");
  process.stdout.write(
    Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii"), body]),
  );
}

process.stdin.resume();
if (pauseStdinAfterInitialized) {
  setInterval(() => {}, 1000);
}
