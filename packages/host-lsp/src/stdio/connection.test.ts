import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { ConnectionWriter } from "./connection.js";
import { LspConnection } from "./connection.js";
import { FIXTURE_SERVER, sleep, waitFor } from "./fixtures/harness.js";

/** A recorded server→client request the test's handler saw. */
interface SeenRequest {
  method: string;
  params: unknown;
}

const open: LspConnection[] = [];

afterEach(async () => {
  for (const connection of open.splice(0)) {
    connection.terminate();
    await connection.closed;
  }
});

/** Spawn the fixture as a raw connection, with a scripted server-request handler. */
function connect(
  env: Record<string, string> = {},
  onServerRequest: (method: string, params: unknown) => Promise<unknown> = () =>
    Promise.resolve(null),
  seen?: SeenRequest[],
  writer?: ConnectionWriter,
): LspConnection {
  const connection = new LspConnection(
    {
      command: process.execPath,
      args: [FIXTURE_SERVER],
      cwd: process.cwd(),
      env: { ...env },
      maxMessageBytes: 16_000_000,
      maxStderrBytes: 100_000,
      killGraceMs: 3_000,
      configuration: { setting: 42 },
    },
    (method, params) => {
      seen?.push({ method, params });
      return onServerRequest(method, params);
    },
    undefined,
    writer,
  );
  open.push(connection);
  return connection;
}

/** Spawn a raw connection running an inline node script as the "server". */
function connectScript(
  script: string,
  maxStderrBytes = 100_000,
  writer?: ConnectionWriter,
): LspConnection {
  const connection = new LspConnection(
    {
      command: process.execPath,
      args: ["-e", script],
      cwd: process.cwd(),
      env: {},
      maxMessageBytes: 16_000_000,
      maxStderrBytes,
      killGraceMs: 3_000,
      configuration: null,
    },
    () => Promise.resolve(null),
    undefined,
    writer,
  );
  open.push(connection);
  return connection;
}

describe("LspConnection", () => {
  it("completes an initialize request/response round-trip", async () => {
    const connection = connect();
    const result = await connection.request("initialize", { capabilities: {} });
    assert.deepEqual(result, {
      capabilities: {
        positionEncoding: "utf-16",
        textDocumentSync: 1,
        definitionProvider: true,
        referencesProvider: true,
        implementationProvider: true,
        hoverProvider: true,
        typeDefinitionProvider: true,
        documentSymbolProvider: true,
        executeCommandProvider: {
          commands: [
            "typescript.tsserverRequest",
            "typescript.sortImports",
            "_typescript.applyCodeActionCommand",
            "_typescript.applyFixAllCodeAction",
          ],
        },
      },
    });
  });

  it("forwards explicit harness-namespaced env entries to the child", async () => {
    // A configured DURABLE_AGENTS_* fact must reach the child: the host scrub drops only ambient
    // names, and the explicit config entry merges after that scrub. The fixture echoes it back.
    const connection = connect({
      LSP_FAKE_ECHO_ENV: "DURABLE_AGENTS_LSP_TEST_FACT",
      DURABLE_AGENTS_LSP_TEST_FACT: "managed",
    });
    await connection.request("initialize", { capabilities: {} });
    assert.deepEqual(await connection.request("textDocument/hover", {}), { contents: "managed" });
  });

  it("scrubs ambient credential-shaped names unless the config passes one explicitly", async () => {
    const saved = process.env.LSP_TEST_ENV_TOKEN;
    process.env.LSP_TEST_ENV_TOKEN = "ambient-leak";
    try {
      const scrubbed = connect({ LSP_FAKE_ECHO_ENV: "LSP_TEST_ENV_TOKEN" });
      await scrubbed.request("initialize", { capabilities: {} });
      assert.deepEqual(await scrubbed.request("textDocument/hover", {}), {
        contents: "<LSP_TEST_ENV_TOKEN unset>",
      });
      const explicit = connect({
        LSP_FAKE_ECHO_ENV: "LSP_TEST_ENV_TOKEN",
        LSP_TEST_ENV_TOKEN: "explicit",
      });
      await explicit.request("initialize", { capabilities: {} });
      assert.deepEqual(await explicit.request("textDocument/hover", {}), { contents: "explicit" });
    } finally {
      if (saved === undefined) delete process.env.LSP_TEST_ENV_TOKEN;
      else process.env.LSP_TEST_ENV_TOKEN = saved;
    }
  });

  it("rejects a request when the server replies with an error", async () => {
    const connection = connect({ LSP_FAKE_ERROR: "1" });
    await connection.request("initialize", { capabilities: {} });
    await assert.rejects(
      connection.request("textDocument/hover", {}),
      /server refused the request/,
    );
  });

  it("rejects with a fallback message when the error response has no message string", async () => {
    const connection = connectScript(
      'process.stdout.write("Content-Length: 44\\r\\n\\r\\n" + JSON.stringify({jsonrpc:"2.0",id:1,error:{code:-1}})); setInterval(()=>{},1000)',
    );
    await assert.rejects(connection.request("initialize", {}), /LSP error response/);
  });

  it("treats terminating an already-closed child as a teardown race", async () => {
    const connection = connectScript("");
    await connection.closed;
    assert.doesNotThrow(() => {
      connection.terminate();
    });
  });

  it("answers a server workspace/configuration request from the static config", async () => {
    const seen: SeenRequest[] = [];
    const connection = connect(
      { LSP_FAKE_ON_OPEN: "configuration" },
      (method, params) => {
        if (method === "workspace/configuration") {
          const items = (params as { items: unknown[] }).items;
          return Promise.resolve(items.map(() => ({ setting: 42 })));
        }
        return Promise.resolve(null);
      },
      seen,
    );
    await connection.request("initialize", { capabilities: {} });
    await connection.notify("textDocument/didOpen", {
      textDocument: { uri: "file:///x", languageId: "ts", version: 1, text: "" },
    });
    await waitFor(() => seen.some((request) => request.method === "workspace/configuration"));
    assert.equal(seen[0]?.method, "workspace/configuration");
  });

  it("drops a server→client notification without replying", async () => {
    const connection = connect({ LSP_FAKE_ON_OPEN: "notification" });
    await connection.request("initialize", { capabilities: {} });
    await connection.notify("textDocument/didOpen", {
      textDocument: { uri: "file:///x", languageId: "ts", version: 1, text: "" },
    });
    await assert.doesNotReject(connection.request("textDocument/hover", {}));
  });

  it("sends an error response when the server-request handler rejects", async () => {
    const seen: SeenRequest[] = [];
    const connection = connect(
      { LSP_FAKE_ON_OPEN: "applyEdit" },
      (method) =>
        method === "workspace/applyEdit"
          ? Promise.reject(new Error("not permitted"))
          : Promise.resolve(null),
      seen,
    );
    await connection.request("initialize", { capabilities: {} });
    await connection.notify("textDocument/didOpen", {
      textDocument: { uri: "file:///x", languageId: "ts", version: 1, text: "" },
    });
    await waitFor(() => seen.some((request) => request.method === "workspace/applyEdit"));
    await assert.doesNotReject(connection.request("textDocument/hover", {}));
  });

  it("tolerates an unframed garbage line before a valid initialize reply", async () => {
    const connection = connect({ LSP_FAKE_GARBAGE: "1" });
    await assert.doesNotReject(connection.request("initialize", { capabilities: {} }));
  });

  it("ignores framed non-object, unknown-id and string-id frames", async () => {
    const connection = connect({ LSP_FAKE_STRAY_FRAMES: "1" });
    const result = await connection.request("initialize", { capabilities: {} });
    assert.ok(typeof result === "object" && result !== null);
  });

  it("rejects a new request issued after the process closes", async () => {
    const connection = connect();
    await connection.request("initialize", { capabilities: {} });
    connection.terminate();
    await connection.closed;
    await assert.rejects(connection.request("textDocument/hover", {}), /exited|closed/);
  });

  it("cancel is a no-op-safe write after close", async () => {
    const connection = connect();
    await connection.request("initialize", { capabilities: {} });
    connection.terminate();
    await connection.closed;
    assert.doesNotThrow(() => {
      connection.cancel(1);
    });
  });

  it("caps the retained stderr tail", async () => {
    const connection = connect();
    await connection.request("initialize", { capabilities: {} });
    assert.ok(connection.stderrTail.length <= 100_000);
  });

  it("caps the retained stderr tail at maxStderrBytes across chunks", async () => {
    const connection = connectScript(
      'setInterval(()=>process.stderr.write("E".repeat(200)), 5); setInterval(()=>{}, 1000)',
      100,
    );
    await waitFor(() => connection.stderrTail.length >= 100);
    await sleep(50);
    assert.equal(connection.stderrTail.length, 100);
  });

  it("caps the retained stderr tail by bytes for multibyte UTF-8", async () => {
    const connection = connectScript('process.stderr.write("😀😀")', 4);
    await connection.closed;
    assert.equal(connection.stderrTail, "😀");
    assert.equal(Buffer.byteLength(connection.stderrTail), 4);
  });

  it("surfaces the retained stderr tail in the exit error", async () => {
    const connection = connectScript(
      'process.stderr.write("FATAL: boom\\n"); setTimeout(()=>process.exit(1), 50)',
    );
    await assert.rejects(connection.request("initialize", {}), /FATAL: boom/);
  });

  it("fails a request when the command cannot be spawned", async () => {
    const connection = new LspConnection(
      {
        command: "/definitely/not/a/real/binary/xyz",
        args: [],
        cwd: process.cwd(),
        env: {},
        maxMessageBytes: 1_000,
        maxStderrBytes: 1_000,
        killGraceMs: 3_000,
        configuration: null,
      },
      () => Promise.resolve(null),
    );
    open.push(connection);
    await assert.rejects(connection.request("initialize", {}));
  });

  it("kills the process and fails pending requests on a framing error", async () => {
    const connection = connectScript(
      'process.stdout.write("Content-Length: abc\\r\\n\\r\\n{}"); setInterval(()=>{}, 1000)',
    );
    await assert.rejects(connection.request("initialize", {}));
  });

  it("rejects a pending request when the process exits mid-flight", async () => {
    const connection = connectScript("setTimeout(()=>process.exit(0), 100)");
    await assert.rejects(connection.request("initialize", {}), /exited|closed/);
  });

  it("rejects a pending request when child stdin fails but the process stays alive", async () => {
    const failure = new Error("fixture stdin failure");
    const writer: ConnectionWriter = (_stdin, _message, done) => {
      queueMicrotask(() => {
        done(failure);
      });
    };
    const connection = connect(
      { LSP_FAKE_HANG: "1" },
      () => Promise.resolve(null),
      undefined,
      writer,
    );
    await assert.rejects(connection.request("initialize", {}), /fixture stdin failure/);
  });
});
