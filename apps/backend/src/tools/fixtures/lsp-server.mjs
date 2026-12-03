/**
 * The deterministic stdio language server the app's real-harness lsp test drives.
 *
 * It implements just enough of the protocol to exercise the ported provider end to end:
 * initialize capability negotiation, transient didOpen/didClose, definition, references
 * and hover. It deliberately declares implementationProvider: false, so a
 * goToImplementation query is the unsupported-operation case (an absent capability is not
 * capability-gated by the host's supportsOperation rule).
 *
 * Positions are LSP's zero-based UTF-16 coordinates. The definition/references locations
 * point at the workspace's subject.ts through process.cwd(), because the provider spawns
 * the server with the canonical workspace as its cwd.
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

let buffered = Buffer.alloc(0);

function frame(message) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }));
  return Buffer.concat([Buffer.from("Content-Length: " + body.length + "\r\n\r\n"), body]);
}

function location(line, character) {
  return {
    uri: pathToFileURL(resolve(process.cwd(), "subject.ts")).href,
    range: { start: { line, character }, end: { line, character: character + 6 } },
  };
}

function handle(message) {
  switch (message.method) {
    case "initialize":
      process.stdout.write(
        frame({
          id: message.id,
          result: {
            capabilities: {
              positionEncoding: "utf-16",
              textDocumentSync: 1,
              definitionProvider: true,
              referencesProvider: true,
              implementationProvider: false,
              hoverProvider: true,
            },
            serverInfo: { name: "durable-agents-lsp-fixture" },
          },
        }),
      );
      break;
    case "textDocument/definition": {
      // A cursor far past the file is the successful no-result case.
      const beyondFile = (message.params?.position?.line ?? 0) >= 90;
      process.stdout.write(
        frame({ id: message.id, result: beyondFile ? [] : [location(0, 6), location(1, 6)] }),
      );
      break;
    }
    case "textDocument/references":
      process.stdout.write(frame({ id: message.id, result: [location(0, 6)] }));
      break;
    case "textDocument/hover":
      process.stdout.write(
        frame({
          id: message.id,
          result: {
            contents: { kind: "markdown", value: "**answer**: number" },
            range: { start: { line: 0, character: 13 }, end: { line: 0, character: 19 } },
          },
        }),
      );
      break;
    case "textDocument/didOpen":
    case "textDocument/didClose":
    case "$/cancelRequest":
      break;
    case "shutdown":
      process.stdout.write(frame({ id: message.id, result: null }));
      break;
    case "exit":
      process.exit(0);
      break;
    default:
      if (message.id !== undefined) {
        process.stdout.write(
          frame({
            id: message.id,
            error: { code: -32601, message: "method not found: " + String(message.method) },
          }),
        );
      }
  }
}

process.stdin.on("data", (chunk) => {
  buffered = Buffer.concat([buffered, chunk]);
  for (;;) {
    const headerEnd = buffered.indexOf("\r\n\r\n");
    if (headerEnd < 0) return;
    const match = /Content-Length: (\d+)/i.exec(buffered.toString("ascii", 0, headerEnd));
    if (match === null) throw new Error("missing Content-Length");
    const length = Number(match[1]);
    const bodyStart = headerEnd + 4;
    if (buffered.length < bodyStart + length) return;
    const message = JSON.parse(buffered.toString("utf8", bodyStart, bodyStart + length));
    buffered = buffered.subarray(bodyStart + length);
    handle(message);
  }
});
